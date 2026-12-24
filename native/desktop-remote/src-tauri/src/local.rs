//! The server on this computer: the web app with a Node of its own, which come with the full app.

use std::{
    env,
    error::Error,
    fs::{self, File, OpenOptions},
    io,
    net::{Ipv4Addr, TcpListener},
    path::PathBuf,
    pin::Pin,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

use reqwest::header::{COOKIE, ORIGIN, SET_COOKIE};
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, Url, Webview, async_runtime,
    utils::{config::BundleType, platform::bundle_type},
    webview::Cookie,
};
use tauri_plugin_opener::reveal_item_in_dir;
use tokio::{sync::Mutex, time::sleep};

use crate::{
    config::{self, ServerUrl},
    http,
    secrets::{self, Secrets},
    shell::{CommandResult, state},
};

type Result<T = ()> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
/// For what others only await `if LOCAL`. The box keeps it out of their own state, and so out of the remote-only app.
type Task<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

const READY_TIMEOUT: Duration = Duration::from_secs(60);
/// Longer than `END_TIMEOUT`: the user may have quit the app and started it again at once.
const PORT_TIMEOUT: Duration = Duration::from_secs(10);
const END_TIMEOUT: Duration = Duration::from_secs(5);

/// All that the server gets to know of the user's environment. Variables such as `DATABASE_URL`, `S3_BUCKET` or
/// `NODE_OPTIONS` would change what it does. As in native/desktop/src/local-server.ts.
const INHERITED: &[&str] = &["PATH", "HOME", "USERPROFILE", "TMP", "TEMP", "TMPDIR", "SystemRoot", "LANG", "TZ"];

struct Server {
    process: Child,
    admin_password: String,
}

/// Locked while it starts, so that everyone who wants it waits for the same one.
static SERVER: Mutex<Option<Server>> = Mutex::const_new(None);

/// Starts the server, unless it is running.
pub fn start(app: &AppHandle) -> Task<'_, Result> {
    Box::pin(async {
        let mut current = SERVER.lock().await;
        if let Some(server) = &mut *current
            && server.process.try_wait()?.is_none()
        {
            return Ok(());
        }
        *current = Some(launch(app).await?);
        Ok(())
    })
}

async fn launch(app: &AppHandle) -> Result<Server> {
    let folder = dir(app)?;
    let files = folder.join("files");
    fs::create_dir_all(&files)?;
    let log = log_path(app)?;
    File::create(&log)?;
    // With `append`, the server goes on from the new end when the log is cleared.
    let log = OpenOptions::new().append(true).open(log)?;
    let Secrets { auth_secret, encryption_secret, admin_password } =
        secrets::load_or_create(&config::dir(app)?).await?;
    let last_port = state(app).config.local_port;
    let port = choose_port(last_port).await?;
    if last_port != Some(port) {
        let mut shell = state(app);
        shell.config.local_port = Some(port);
        shell.save()?;
    }
    let url: ServerUrl = format!("http://127.0.0.1:{port}").try_into()?;

    let server = if bundle_type() == Some(BundleType::AppImage) {
        // Not among the resources: the tool that makes the AppImage would change the programs there.
        env::current_exe()?.with_file_name("../share/pika-chat-server")
    } else {
        app.path().resource_dir()?.join("pika-chat-server")
    };
    let mut command = Command::new(server.join(if cfg!(windows) { "node.exe" } else { "node" }));
    command
        .arg("server.js")
        .current_dir(server)
        .env_clear()
        .envs(INHERITED.iter().filter_map(|name| Some((name, env::var_os(name)?))))
        .env("NODE_ENV", "production")
        .env("HOSTNAME", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("APP_URL", url.to_string())
        .env("LOCAL_MODE", "1")
        .env("LOCAL_STDIN_SHUTDOWN", "1")
        .env("DATABASE_PATH", folder.join("pika-chat.db"))
        .env("FILE_STORAGE_DIR", files)
        .env("BETTER_AUTH_SECRET", auth_secret)
        .env("CREDENTIAL_ENCRYPTION_SECRET", encryption_secret)
        .env("LOCAL_ADMIN_PASSWORD", &admin_password)
        .stdin(Stdio::piped())
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(
        &mut command,
        windows::Win32::System::Threading::CREATE_NO_WINDOW.0,
    );
    let mut process = command.spawn()?;
    if let Err(error) = wait_until_ready(&mut process, url.at(&["api", "health"])).await {
        // It would go on without us.
        let _ = process.kill();
        process.wait()?;
        return Err(error);
    }
    Ok(Server { process, admin_password })
}

/// The one of the last time if possible, since the site data of the pages belongs to it.
async fn choose_port(last: Option<u16>) -> io::Result<u16> {
    let since = Instant::now();
    while let Some(port) = last
        && since.elapsed() < PORT_TIMEOUT
    {
        if TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok() {
            return Ok(port);
        }
        sleep(Duration::from_millis(100)).await;
    }
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?.local_addr()?.port())
}

async fn wait_until_ready(process: &mut Child, health: Url) -> Result {
    let client = http::client(&health);
    let since = Instant::now();
    while since.elapsed() < READY_TIMEOUT {
        if let Some(status) = process.try_wait()? {
            return Err(format!("The local server has ended by itself ({status}).").into());
        }
        match client.get(health.clone()).timeout(Duration::from_secs(2)).send().await {
            Ok(answer) if answer.status().is_success() => return Ok(()),
            // Next.js tries to start only once. If that fails, it goes on and answers everything with an error.
            Ok(_) => return Err("The local server could not start. Its log has the reason.".into()),
            Err(_) => sleep(Duration::from_millis(100)).await,
        }
    }
    Err("The local server does not answer.".into())
}

/// Gives a view the cookies of a new sign-in, unless it still has those of the last one.
pub fn sign_in<'a>(view: &'a Webview, url: &'a ServerUrl) -> Task<'a, Result> {
    Box::pin(async {
        let session = url.at(&["api", "auth", "get-session"]);
        let client = http::client(&session);
        let mut request = client.get(session.clone());
        if let Some(cookie) = http::cookie_header(view, &session).await {
            request = request.header(COOKIE, cookie);
        }
        let response = request.send().await?.error_for_status()?;
        // This also extends a session that is a day old. Without the new cookie, the page would lose it in the end.
        let headers = response.headers().clone();
        let headers = if response.json::<Value>().await?.is_null() {
            let admin_password = SERVER.lock().await.as_ref().map(|server| server.admin_password.clone());
            let request = client
                .post(url.at(&["api", "auth", "sign-in", "username"]))
                .header(ORIGIN, url.to_string())
                .json(&json!({ "username": "local", "password": admin_password }));
            request.send().await?.error_for_status()?.headers().clone()
        } else {
            headers
        };
        let mut cookies = Vec::new();
        for header in headers.get_all(SET_COOKIE) {
            let mut cookie = Cookie::parse(header.to_str()?.to_owned())?;
            cookie.set_domain(url.cookie_domain());
            cookies.push(cookie);
        }
        let view = view.clone();
        // Each one waits for the event loop.
        let stored =
            async_runtime::spawn_blocking(move || cookies.into_iter().try_for_each(|cookie| view.set_cookie(cookie)));
        Ok(stored.await??)
    })
}

/// Ends the server. It takes the end of its input as the sign, which also comes when this app crashes, or quits before
/// the server is ready.
pub fn stop() -> Task<'static, ()> {
    Box::pin(async {
        let Ok(mut current) = SERVER.try_lock() else { return };
        let Some(Server { mut process, .. }) = current.take() else { return };
        drop(process.stdin.take());
        let since = Instant::now();
        while let Ok(None) = process.try_wait() {
            if since.elapsed() > END_TIMEOUT {
                log::warn!("the local server does not end by itself");
                let _ = process.kill();
                let _ = process.wait();
                return;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
}

/// Where the server keeps the chats and all other data.
pub fn dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(config::dir(app)?.join("local"))
}

pub fn log_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(dir(app)?.join("server.log"))
}

/// Shows the server's log in the file manager.
#[tauri::command]
pub async fn open_local_log(app: AppHandle) -> CommandResult {
    let path = log_path(&app).map_err(|error| error.to_string())?;
    reveal_item_in_dir(path).map_err(|error| error.to_string())
}

/// Why the server could not be opened the last time.
#[tauri::command]
pub fn local_error(app: AppHandle) -> Option<String> {
    state(&app).connect_error.clone()
}
