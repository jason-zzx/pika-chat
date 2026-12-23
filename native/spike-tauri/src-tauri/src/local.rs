//! The bundled Node server behind "This computer". Only the local package ships its files.

use std::{
    fs::{self, File},
    net::TcpListener,
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, WebviewWindow, webview::Cookie};

use crate::{CommandResult, text};

/// The user's shell environment (S3_*, DEMO_MODE, NODE_OPTIONS, ...) must not reconfigure the server.
const INHERITED_ENV: [&str; 9] = ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP", "TMPDIR", "SystemRoot", "LANG", "TZ"];

pub struct LocalServer {
    child: Child,
    pub origin: String,
    password: String,
}

/// Kept in plain text: this data directory belongs to the spike only.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    port: u16,
    auth_secret: String,
    encryption_secret: String,
    admin_password: String,
}

fn files(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    let server = app.path().resource_dir().ok()?.join("server");
    let node = server.join(if cfg!(windows) { "node.exe" } else { "node" });
    (node.exists() && server.join("server.js").exists()).then_some((node, server))
}

pub fn available(app: &AppHandle) -> bool {
    files(app).is_some()
}

fn secret() -> CommandResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(text)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn free_port(preferred: u16) -> CommandResult<u16> {
    let listener = TcpListener::bind(("127.0.0.1", preferred)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)));
    Ok(listener.map_err(text)?.local_addr().map_err(text)?.port())
}

impl LocalServer {
    pub fn start(app: &AppHandle) -> CommandResult<Self> {
        let (node, server) = files(app).ok_or("this package has no local server")?;
        let root = app.path().app_data_dir().map_err(text)?.join("local");
        fs::create_dir_all(root.join("files")).map_err(text)?;
        let settings_file = root.join("settings.json");
        let mut settings: Settings = match fs::read(&settings_file) {
            Ok(raw) => serde_json::from_slice(&raw).map_err(text)?,
            Err(_) => Settings { port: 0, auth_secret: secret()?, encryption_secret: secret()?, admin_password: secret()? },
        };
        // Same port every time, or the page loses its origin-bound storage.
        settings.port = free_port(settings.port)?;
        fs::write(&settings_file, serde_json::to_vec(&settings).map_err(text)?).map_err(text)?;

        let origin = format!("http://127.0.0.1:{}", settings.port);
        let log = File::create(root.join("server.log")).map_err(text)?;
        let mut command = Command::new(node);
        command
            .arg("server.js")
            .current_dir(server)
            .env_clear()
            .envs(INHERITED_ENV.iter().filter_map(|key| Some((key, std::env::var_os(key)?))))
            .env("NODE_ENV", "production")
            .env("HOSTNAME", "127.0.0.1")
            .env("PORT", settings.port.to_string())
            .env("APP_URL", &origin)
            .env("LOCAL_MODE", "1")
            .env("LOCAL_STDIN_SHUTDOWN", "1")
            .env("DATABASE_PATH", root.join("pika-chat.db"))
            .env("FILE_STORAGE_DIR", root.join("files"))
            .env("BETTER_AUTH_SECRET", &settings.auth_secret)
            .env("CREDENTIAL_ENCRYPTION_SECRET", &settings.encryption_secret)
            .env("LOCAL_ADMIN_PASSWORD", &settings.admin_password)
            .stdin(Stdio::piped())
            .stdout(log.try_clone().map_err(text)?)
            .stderr(log);
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
        let mut local = Self { child: command.spawn().map_err(text)?, origin, password: settings.admin_password };

        let deadline = Instant::now() + Duration::from_secs(60);
        while ureq::get(format!("{}/api/health", local.origin)).call().is_err() {
            if let Some(status) = local.child.try_wait().map_err(text)? {
                return Err(format!("the local server exited: {status}"));
            }
            if Instant::now() > deadline {
                return Err("the local server did not become ready".into());
            }
            thread::sleep(Duration::from_millis(50));
        }
        Ok(local)
    }

    /// Signs the window's own profile in unless it still has a session.
    pub fn sign_in(&self, window: &WebviewWindow) -> CommandResult {
        let url = self.origin.parse().map_err(text)?;
        let cookies = window.cookies_for_url(url).map_err(text)?;
        let cookie = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
        let session: Value = ureq::get(format!("{}/api/auth/get-session", self.origin))
            .header("cookie", cookie)
            .call()
            .and_then(|mut response| response.body_mut().read_json())
            .map_err(text)?;
        if !session.is_null() {
            return Ok(());
        }
        let response = ureq::post(format!("{}/api/auth/sign-in/username", self.origin))
            .header("origin", &self.origin)
            .send_json(json!({ "username": "local", "password": self.password }))
            .map_err(text)?;
        for header in response.headers().get_all("set-cookie") {
            let mut cookie = Cookie::parse(header.to_str().map_err(text)?.to_owned()).map_err(text)?;
            cookie.set_domain("127.0.0.1");
            window.set_cookie(cookie).map_err(text)?;
        }
        Ok(())
    }

    /// Closing stdin asks the server to close SQLite and exit; the same happens if this process dies.
    pub fn stop(mut self) {
        drop(self.child.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(5);
        while matches!(self.child.try_wait(), Ok(None)) {
            if Instant::now() > deadline {
                let _ = self.child.kill();
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}
