//! The state of the window: what the shell view shows, and which server view lies below it.

use std::{
    collections::HashSet,
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Webview, Window, WindowEvent};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::{
    config::{Config, Server, ServerUrl},
    page,
    theme::{Appearance, Mode, PageTheme, Theme},
    views,
};

pub const PLATFORM: &str = if cfg!(windows) {
    "win32"
} else if cfg!(target_os = "macos") {
    "darwin"
} else {
    "linux"
};

const APP_NAME: &str = "Pika Chat Remote";

pub type CommandResult<T = ()> = Result<T, String>;

/// Where the server menu opens, measured from the top left corner of the server page.
#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Anchor {
    pub x: f64,
    pub y: f64,
}

enum Screen {
    /// Only the title bar; the server page has the rest of the window.
    Strip,
    /// A shell page, by its query string, over the whole window.
    Page(String),
    /// The server menu over the server page.
    Menu(Anchor),
}

struct Remote {
    view: Webview,
    server_id: Uuid,
    /// Set by the first message from the server's page. "Load finished" events also report failed loads.
    connected: bool,
}

struct Shell {
    config: Config,
    config_path: PathBuf,
    screen: Screen,
    /// Counts the scenes sent to the shell view, which reports each one after rendering it; late reports are ignored.
    scene: u32,
    remote: Option<Remote>,
    views_opened: u32,
    /// Servers whose pages may already call the shell. Tauri cannot take a permission back, so each is given once.
    allowed: HashSet<ServerUrl>,
    shell_theme: Theme,
    server_theme: Theme,
    maximized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Titlebar {
    platform: &'static str,
    title: String,
    is_maximized: bool,
    theme: Theme,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MenuData<'a> {
    servers: &'a [Server],
    active_server_id: Option<Uuid>,
    anchor: Anchor,
    theme: &'a Theme,
}

#[derive(Serialize)]
struct Scene<'a> {
    number: u32,
    appearance: &'a Appearance,
    page: Option<&'a str>,
    menu: Option<MenuData<'a>>,
}

impl Shell {
    fn active_server_id(&self) -> Option<Uuid> {
        self.remote.as_ref().filter(|remote| remote.connected).map(|remote| remote.server_id)
    }

    fn titlebar(&self) -> Titlebar {
        let on_page = matches!(self.screen, Screen::Page(_));
        let server = self.active_server_id().filter(|_| !on_page).and_then(|id| self.config.server(id));
        Titlebar {
            platform: PLATFORM,
            title: server.map_or(APP_NAME.into(), |server| format!("{} · {APP_NAME}", server.name)),
            is_maximized: self.maximized,
            theme: if on_page { &self.shell_theme } else { &self.server_theme }.clone(),
        }
    }

    fn menu(&self) -> Option<MenuData<'_>> {
        let Screen::Menu(anchor) = self.screen else { return None };
        Some(MenuData {
            servers: &self.config.servers,
            active_server_id: self.active_server_id(),
            anchor,
            theme: &self.server_theme,
        })
    }

    fn save(&self) -> tauri::Result<()> {
        Ok(self.config.save(&self.config_path)?)
    }
}

fn state(app: &AppHandle) -> MutexGuard<'_, Shell> {
    app.state::<Mutex<Shell>>().inner().lock().expect("shell state")
}

/// Runs a command's work in the event loop. Views belong to the main thread, and creating one directly inside a
/// command deadlocks on Windows.
async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce(&AppHandle) -> tauri::Result<T> + Send + 'static,
) -> CommandResult<T> {
    let (sender, receiver) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || drop(sender.send(work(&handle)))).map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?.map_err(|error| error.to_string())
}

/// Runs a request from a server page, unless the page no longer belongs to the current server.
pub async fn from_page(
    webview: Webview,
    work: impl FnOnce(&AppHandle) -> tauri::Result<()> + Send + 'static,
) -> CommandResult {
    on_main(&webview.app_handle().clone(), move |app| {
        let url = webview.url()?;
        let is_current = {
            let shell = state(app);
            shell.remote.as_ref().is_some_and(|remote| {
                remote.view.label() == webview.label()
                    && shell.config.server(remote.server_id).is_some_and(|server| server.url.is_origin_of(&url))
            })
        };
        if is_current { work(app) } else { Ok(()) }
    })
    .await
}

/// Calls a function of `window.pikaChrome` (src/chrome/main.ts).
fn call(function: &str, argument: &impl Serialize) -> String {
    format!("pikaChrome.{function}({})", serde_json::to_string(argument).expect("plain data"))
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let config_dir = app.path().app_config_dir()?;
    fs::create_dir_all(&config_dir)?;
    let config_path = config_dir.join("config.json");
    let config = Config::load(&config_path);

    let window = views::open_window(app)?;
    let theme = Theme::fallback(match config.appearance.mode {
        Mode::Light => false,
        Mode::Dark => true,
        Mode::System => window.theme()? == tauri::Theme::Dark,
    });
    app.manage(Mutex::new(Shell {
        config,
        config_path,
        screen: Screen::Page(String::new()),
        scene: 0,
        remote: None,
        views_opened: 0,
        allowed: HashSet::new(),
        shell_theme: theme.clone(),
        server_theme: theme,
        maximized: false,
    }));
    views::add_chrome(&window)
}

fn show(app: &AppHandle, screen: Screen) -> tauri::Result<()> {
    let is_strip = matches!(screen, Screen::Strip);
    let script = {
        let mut shell = state(app);
        shell.screen = screen;
        shell.scene += 1;
        call(
            "show",
            &Scene {
                number: shell.scene,
                appearance: &shell.config.appearance,
                page: if let Screen::Page(query) = &shell.screen { Some(query) } else { None },
                menu: shell.menu(),
            },
        )
    };
    // Give the space back before the shell view drops its content. Any other scene gets its space in `shell_shown`.
    if is_strip {
        views::expand(app, false)?;
    }
    views::chrome(app)?.eval(script)?;
    refresh(app)
}

/// Brings the window's title and colors in line with the current screen.
fn refresh(app: &AppHandle) -> tauri::Result<()> {
    let titlebar = state(app).titlebar();
    let window = views::window(app)?;
    window.set_title(&titlebar.title)?;
    window.set_background_color(Some(titlebar.theme.window_background()))?;
    views::chrome(app)?.eval(call("titlebar", &titlebar))
}

/// Gives keyboard input to the view that shows the current screen.
fn focus(app: &AppHandle) -> tauri::Result<()> {
    let server_view = {
        let shell = state(app);
        shell.remote.as_ref().filter(|_| matches!(shell.screen, Screen::Strip)).map(|remote| remote.view.clone())
    };
    match server_view {
        Some(view) => views::focus(&view),
        None => views::focus(&views::chrome(app)?),
    }
}

/// Uncovers the server page, which has stayed loaded underneath.
fn uncover(app: &AppHandle) -> tauri::Result<()> {
    show(app, Screen::Strip)?;
    focus(app)
}

/// Covers the server page with a shell page.
pub fn show_page(app: &AppHandle, query: impl Into<String>) -> tauri::Result<()> {
    cancel_connection(app)?;
    show(app, Screen::Page(query.into()))
}

pub fn show_menu(app: &AppHandle, anchor: Anchor) -> tauri::Result<()> {
    if !matches!(state(app).screen, Screen::Strip) {
        return Ok(());
    }
    show(app, Screen::Menu(anchor))
}

fn dismiss_menu(app: &AppHandle) -> tauri::Result<()> {
    if !matches!(state(app).screen, Screen::Menu(_)) {
        return Ok(());
    }
    uncover(app)
}

/// Drops a server view that has not connected yet, so that it can no longer take over the window.
fn cancel_connection(app: &AppHandle) -> tauri::Result<()> {
    let pending = state(app).remote.take_if(|remote| !remote.connected);
    pending.map_or(Ok(()), |remote| remote.view.close())
}

fn open_server(app: &AppHandle, id: Uuid) -> tauri::Result<()> {
    let (server, label, background, is_new, previous) = {
        let mut shell = state(app);
        let server = shell.config.server(id).cloned().ok_or_else(|| std::io::Error::other("unknown server"))?;
        shell.views_opened += 1;
        (
            server.clone(),
            format!("remote-{}", shell.views_opened),
            shell.shell_theme.background(),
            shell.allowed.insert(server.url),
            shell.remote.take(),
        )
    };
    if let Some(remote) = previous {
        remote.view.close()?;
    }
    if is_new {
        app.add_capability(page::capability(&server))?;
    }
    let view = views::open_remote(app, &label, &server, background)?;
    state(app).remote = Some(Remote { view, server_id: id, connected: false });
    Ok(())
}

pub fn report_theme(app: &AppHandle, theme: PageTheme) -> tauri::Result<()> {
    let is_first = {
        let mut shell = state(app);
        let shell = &mut *shell;
        let Some(remote) = &mut shell.remote else { return Ok(()) };
        let is_first = !remote.connected;
        remote.connected = true;
        let appearance = theme.appearance().filter(|appearance| *appearance != shell.config.appearance);
        shell.server_theme = theme.colors;
        if is_first || appearance.is_some() {
            shell.config.last_server_id = Some(remote.server_id);
            shell.config.appearance = appearance.unwrap_or_else(|| shell.config.appearance.clone());
            shell.save()?;
        }
        is_first
    };
    if is_first {
        return uncover(app);
    }
    refresh(app)?;
    let menu = state(app).menu().map(|menu| call("menu", &menu));
    menu.map_or(Ok(()), |script| views::chrome(app)?.eval(script))
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let result = match event {
        WindowEvent::Resized(_) => resized(app, window),
        WindowEvent::Focused(true) => focus(app),
        // Leaves the focus alone: taking it back now could pull it from the window the user went to.
        WindowEvent::Focused(false) if matches!(state(app).screen, Screen::Menu(_)) && !views::is_active(window) => {
            show(app, Screen::Strip)
        }
        _ => Ok(()),
    };
    if let Err(error) = result {
        log::error!("{event:?}: {error}");
    }
}

fn resized(app: &AppHandle, window: &Window) -> tauri::Result<()> {
    dismiss_menu(app)?;
    views::arrange(app)?;
    let maximized = window.is_maximized()?;
    if std::mem::replace(&mut state(app).maximized, maximized) == maximized {
        return Ok(());
    }
    refresh(app)
}

/// The shell view has loaded.
#[tauri::command]
pub async fn shell_ready(app: AppHandle) -> CommandResult {
    on_main(&app, |app| {
        let page = match &state(app).screen {
            Screen::Page(query) => Some(query.clone()),
            _ => None,
        };
        show(app, page.map_or(Screen::Strip, Screen::Page))
    })
    .await
}

/// The shell view has rendered a scene and can have the whole window.
#[tauri::command]
pub async fn shell_shown(app: AppHandle, scene: u32) -> CommandResult {
    on_main(&app, move |app| {
        if state(app).scene != scene {
            return Ok(());
        }
        views::expand(app, true)?;
        views::window(app)?.show()?;
        focus(app)
    })
    .await
}

#[tauri::command]
pub fn titlebar_state(app: AppHandle) -> Titlebar {
    state(&app).titlebar()
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WindowAction {
    Minimize,
    ToggleMaximize,
    Close,
    Drag,
    /// Takes the keyboard back from the title bar, for the view that shows the current screen.
    Focus,
}

#[tauri::command]
pub async fn window_control(app: AppHandle, action: WindowAction) -> CommandResult {
    on_main(&app, move |app| {
        dismiss_menu(app)?;
        let window = views::window(app)?;
        match action {
            WindowAction::Minimize => window.minimize(),
            WindowAction::ToggleMaximize if window.is_maximized()? => window.unmaximize(),
            WindowAction::ToggleMaximize => window.maximize(),
            WindowAction::Close => window.close(),
            WindowAction::Drag => {
                window.start_dragging()?;
                focus(app)
            }
            WindowAction::Focus => focus(app),
        }
    })
    .await
}

#[tauri::command]
pub async fn set_shell_theme(app: AppHandle, theme: Theme) -> CommandResult {
    on_main(&app, move |app| {
        state(app).shell_theme = theme;
        refresh(app)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerList {
    servers: Vec<Server>,
    last_server_id: Option<Uuid>,
    active_server_id: Option<Uuid>,
}

/// Also how the shell pages leave a connection attempt: every way back goes through here or `return_to_server`.
#[tauri::command]
pub async fn list_servers(app: AppHandle) -> CommandResult<ServerList> {
    on_main(&app, |app| {
        cancel_connection(app)?;
        let shell = state(app);
        Ok(ServerList {
            servers: shell.config.servers.clone(),
            last_server_id: shell.config.last_server_id,
            active_server_id: shell.active_server_id(),
        })
    })
    .await
}

#[tauri::command]
pub async fn save_server(app: AppHandle, id: Option<Uuid>, name: String, url: ServerUrl) -> CommandResult<Server> {
    on_main(&app, move |app| {
        let name = Some(name.trim()).filter(|name| !name.is_empty()).map_or_else(|| url.host(), str::to_owned);
        let (server, outdated) = {
            let mut shell = state(app);
            let shell = &mut *shell;
            let existing = shell.config.servers.iter_mut().find(|server| Some(server.id) == id);
            let server = Server { id: existing.as_ref().map_or_else(Uuid::new_v4, |server| server.id), name, url };
            let moved = existing.as_ref().is_some_and(|existing| existing.url != server.url);
            match existing {
                Some(existing) => *existing = server.clone(),
                None => shell.config.servers.push(server.clone()),
            }
            shell.save()?;
            let outdated = shell.remote.take_if(|remote| moved && remote.server_id == server.id);
            (server, outdated)
        };
        if let Some(remote) = outdated {
            remote.view.close()?;
        }
        Ok(server)
    })
    .await
}

#[tauri::command]
pub async fn remove_server(app: AppHandle, id: Uuid) -> CommandResult {
    on_main(&app, move |app| {
        let removed = {
            let mut shell = state(app);
            shell.config.servers.retain(|server| server.id != id);
            shell.config.last_server_id.take_if(|last| *last == id);
            shell.save()?;
            shell.remote.take_if(|remote| remote.server_id == id)
        };
        removed.map_or(Ok(()), |remote| remote.view.close())
    })
    .await
}

#[tauri::command]
pub async fn connect(app: AppHandle, id: Uuid) -> CommandResult {
    on_main(&app, move |app| open_server(app, id)).await
}

#[tauri::command]
pub async fn return_to_server(app: AppHandle) -> CommandResult {
    on_main(&app, |app| {
        cancel_connection(app)?;
        if state(app).remote.is_none() {
            return show_page(app, ServersPage::List.query());
        }
        uncover(app)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServersPage {
    Add,
    List,
}

impl ServersPage {
    pub fn query(&self) -> &'static str {
        match self {
            Self::Add => "?add",
            Self::List => "?list",
        }
    }
}

#[tauri::command]
pub async fn open_servers(app: AppHandle, screen: ServersPage) -> CommandResult {
    on_main(&app, move |app| show_page(app, screen.query())).await
}

#[tauri::command]
pub async fn select_server(app: AppHandle, id: Uuid) -> CommandResult {
    on_main(&app, move |app| {
        if state(app).active_server_id() == Some(id) {
            return uncover(app);
        }
        show_page(app, format!("?connect={id}"))
    })
    .await
}

#[tauri::command]
pub async fn close_menu(app: AppHandle) -> CommandResult {
    on_main(&app, dismiss_menu).await
}
