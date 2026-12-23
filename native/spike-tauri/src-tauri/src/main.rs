#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod local;
mod toast;
mod watcher;

use std::{
    collections::HashSet,
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

use local::LocalServer;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    ipc::CapabilityBuilder,
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
};
use uuid::Uuid;
use watcher::Tracked;

#[derive(Clone, Serialize, Deserialize)]
struct Server {
    id: Uuid,
    url: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Config {
    servers: Vec<Server>,
    last_server: Option<Uuid>,
}

/// "This computer" has a fixed profile id: its port, and so its URL, can change.
const LOCAL_ID: Uuid = Uuid::nil();

struct Shell {
    config: Mutex<Config>,
    next_window: AtomicUsize,
    /// Origin of the server the current window shows; None on the server list.
    active: Mutex<Option<String>>,
    local: Mutex<Option<LocalServer>>,
}

type CommandResult<T = ()> = Result<T, String>;

fn text(error: impl ToString) -> String {
    error.to_string()
}

fn config_path(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().expect("app data dir").join("config.json")
}

fn save(app: &AppHandle, config: &Config) -> CommandResult {
    let path = config_path(app);
    fs::create_dir_all(path.parent().expect("config dir")).map_err(text)?;
    fs::write(path, serde_json::to_vec_pretty(config).map_err(text)?).map_err(text)
}

/// A profile can only be chosen when a webview is created, so every switch opens a new window
/// and closes the others.
fn replace_window(app: &AppHandle, keep: &WebviewWindow) -> CommandResult {
    for (label, window) in app.webview_windows() {
        if label != keep.label() {
            window.destroy().map_err(text)?;
        }
    }
    keep.set_focus().map_err(text)
}

fn next_label(app: &AppHandle, kind: &str) -> String {
    format!("{kind}-{}", app.state::<Shell>().next_window.fetch_add(1, Ordering::Relaxed))
}

pub fn active_server(app: &AppHandle) -> Option<(String, WebviewWindow)> {
    let server = app.state::<Shell>().active.lock().expect("active").clone()?;
    let window = app.webview_windows().into_iter().find(|(label, _)| label.starts_with("remote-"))?.1;
    Some((server, window))
}

fn set_active(app: &AppHandle, server: Option<String>) {
    *app.state::<Shell>().active.lock().expect("active") = server;
    app.state::<Tracked>().0.lock().expect("tracked").clear();
}

pub fn show_window(app: &AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Tests drive every page through this script; empty in normal use.
fn test_script() -> CommandResult<String> {
    std::env::var_os("SPIKE_INJECT").map_or(Ok(String::new()), |path| fs::read_to_string(path).map_err(text))
}

fn show_shell(app: &AppHandle) -> CommandResult {
    set_active(app, None);
    let window = WebviewWindowBuilder::new(app, next_label(app, "shell"), WebviewUrl::App("index.html".into()))
        .title("Pika Chat Spike")
        .inner_size(1100.0, 760.0)
        .initialization_script(test_script()?)
        .build()
        .map_err(text)?;
    replace_window(app, &window)
}

fn open_server(app: &AppHandle, server: &Server) -> CommandResult<WebviewWindow> {
    let label = next_label(app, "remote");
    let mut capability = CapabilityBuilder::new(&label)
        .local(false)
        .remote(format!("{}/*", server.url))
        .window(&label)
        .permission("allow-open-servers")
        .permission("allow-track-generation");
    if std::env::var_os("SPIKE_INJECT").is_some() {
        // Lets a test script close the window the way the user would.
        capability = capability.permission("core:window:allow-close");
    }
    app.add_capability(capability).map_err(text)?;

    let host = serde_json::json!({
        "origin": server.url,
        "serverName": server.url,
        "appVersion": app.package_info().version.to_string(),
    });
    let mut script = include_str!("bridge.js").replace("__PIKA__", &host.to_string());
    script.push_str(&test_script()?);

    // SPIKE_SIZE=<width>x<height> lets the benchmark compare equal pixel counts.
    let (width, height) = std::env::var("SPIKE_SIZE")
        .ok()
        .and_then(|size| size.split_once('x').map(|(w, h)| (w.parse().ok(), h.parse().ok())))
        .and_then(|(w, h)| Some((w?, h?)))
        .unwrap_or((1100.0, 760.0));
    let origin = Url::parse(&server.url).map_err(text)?.origin();
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().expect("url")))
        .title("Pika Chat Spike")
        .inner_size(width, height)
        .initialization_script(script)
        .on_navigation(move |url| url.as_str() == "about:blank" || url.origin() == origin);
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(
        app.path().app_data_dir().map_err(text)?.join("profiles").join(server.id.to_string()),
    );
    #[cfg(not(target_os = "linux"))]
    let builder = builder.profile_identifier(*server.id.as_bytes());

    let window = builder.build().map_err(text)?;
    replace_window(app, &window)?;
    set_active(app, Some(server.url.clone()));
    Ok(window)
}

#[tauri::command]
async fn list_servers(shell: State<'_, Shell>) -> CommandResult<Vec<Server>> {
    Ok(shell.config.lock().map_err(text)?.servers.clone())
}

#[tauri::command]
async fn save_server(app: AppHandle, shell: State<'_, Shell>, url: String) -> CommandResult {
    let url = Url::parse(&url).map_err(text)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http and https servers are supported".into());
    }
    let mut config = shell.config.lock().map_err(text)?;
    config.servers.push(Server { id: Uuid::new_v4(), url: url.origin().ascii_serialization() });
    save(&app, &config)
}

#[tauri::command]
async fn connect(app: AppHandle, shell: State<'_, Shell>, id: Uuid) -> CommandResult {
    let server = {
        let mut config = shell.config.lock().map_err(text)?;
        let server = config.servers.iter().find(|server| server.id == id).cloned().ok_or("unknown server")?;
        config.last_server = Some(id);
        save(&app, &config)?;
        server
    };
    let window = open_server(&app, &server)?;
    window.navigate(server.url.parse().map_err(text)?).map_err(text)
}

/// Blocks until the server answers, so it must not run on the main thread.
fn open_local(app: &AppHandle) -> CommandResult {
    let shell = app.state::<Shell>();
    let mut slot = shell.local.lock().map_err(text)?;
    if slot.is_none() {
        *slot = Some(LocalServer::start(app)?);
    }
    let local = slot.as_ref().expect("just started");
    let window = open_server(app, &Server { id: LOCAL_ID, url: local.origin.clone() })?;
    local.sign_in(&window)?;
    window.navigate(local.origin.parse().map_err(text)?).map_err(text)?;
    let mut config = shell.config.lock().map_err(text)?;
    config.last_server = Some(LOCAL_ID);
    save(app, &config)
}

#[tauri::command]
async fn has_local(app: AppHandle) -> bool {
    local::available(&app)
}

#[tauri::command]
async fn connect_local(app: AppHandle) -> CommandResult {
    open_local(&app)
}

#[tauri::command]
async fn open_servers(app: AppHandle) -> CommandResult {
    show_shell(&app)
}

#[tauri::command]
async fn track_generation(tracked: State<'_, Tracked>, generation_id: String) -> CommandResult {
    tracked.0.lock().map_err(text)?.entry(generation_id).or_insert_with(HashSet::new);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            toast::open_link(app, args);
            show_window(app);
        }))
        .invoke_handler(tauri::generate_handler![
            has_local,
            list_servers,
            save_server,
            connect,
            connect_local,
            open_servers,
            track_generation
        ])
        .manage(Tracked::default())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let config: Config = fs::read(config_path(&handle))
                .ok()
                .and_then(|raw| serde_json::from_slice(&raw).ok())
                .unwrap_or_default();
            let local = config.last_server == Some(LOCAL_ID) && local::available(&handle);
            let last = config.servers.iter().find(|server| Some(server.id) == config.last_server).cloned();
            app.manage(Shell {
                config: Mutex::new(config),
                next_window: AtomicUsize::new(0),
                active: Mutex::new(None),
                local: Mutex::new(None),
            });
            let show = MenuItemBuilder::with_id("show", "Show Pika Chat").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("bundled icon").clone())
                .tooltip("Pika Chat Spike")
                .menu(&MenuBuilder::new(app).items(&[&show, &quit]).build()?)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_window(app),
                    _ => app.exit(0),
                })
                .build(app)?;
            watcher::start(handle.clone());
            match last {
                _ if local => {
                    std::thread::spawn(move || {
                        if let Err(error) = open_local(&handle) {
                            eprintln!("local server: {error}");
                            let _ = show_shell(&handle);
                        }
                        toast::open_link(&handle, std::env::args());
                    });
                }
                Some(server) => {
                    open_server(&handle, &server)?.navigate(server.url.parse()?)?;
                    toast::open_link(&handle, std::env::args());
                }
                None => show_shell(&handle)?,
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the spike shell")
        .run(|app, event| {
            if let RunEvent::Exit = event
                && let Some(local) = app.state::<Shell>().local.lock().expect("local").take()
            {
                local.stop();
            }
        });
}
