//! What the window shows: the shell view on top, and the server view below it.

use std::{
    collections::HashSet,
    fmt, fs, io,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::Instant,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url, Webview, async_runtime};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::{
    config::{self, Config, Server, ServerId, ServerUrl},
    connection::{self, Remote},
    i18n::STRINGS,
    logger, menus,
    theme::{Appearance, Mode, Theme},
    toast,
    views::{self, Incident},
    window,
};

pub const PLATFORM: &str = if cfg!(windows) {
    "win32"
} else if cfg!(target_os = "macos") {
    "darwin"
} else {
    "linux"
};

/// Whether this is the full app, which also has a server of its own, or the remote-only one.
pub const LOCAL: bool = cfg!(feature = "local");

pub const APP_NAME: &str = if LOCAL { "Pika Chat" } else { "Pika Chat Remote" };

pub type CommandResult<T = ()> = Result<T, String>;

/// Where the server menu opens, measured from the top left corner of the server page. The page counts in its own
/// pixels, which its zoom enlarges.
#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Anchor {
    pub x: f64,
    pub y: f64,
}

pub enum Screen {
    /// Only the title bar; the server page has the rest of the window.
    Strip,
    /// A shell page, by its query string, over the whole window.
    Page(String),
    /// The server menu over the server page.
    Menu(Anchor),
}

pub struct Shell {
    pub config: Config,
    config_path: PathBuf,
    pub screen: Screen,
    /// Counts the scenes sent to the shell view, which reports each one after rendering it; late reports are ignored.
    scene: u32,
    pub remote: Option<Remote>,
    /// Counts the attempts to connect.
    pub attempts: u32,
    /// Why the last one failed, or its page was lost.
    pub connect_error: Option<String>,
    /// Servers whose pages may already call the shell. Tauri cannot take a permission back, so each is given once.
    pub allowed: HashSet<ServerUrl>,
    /// Where a click on a notification has started the app. Waits for the first connection.
    pub linked_page: Option<Url>,
    pub shell_theme: Theme,
    pub server_theme: Theme,
    /// Not known until the first screen is ready.
    pub visible: Option<bool>,
    pub lost_focus: Option<Instant>,
    pub is_quitting: bool,
    chrome_crashed: Option<Instant>,
    /// Set when the shell view kept crashing and was left alone.
    pub chrome_is_gone: bool,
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
    active_server_id: Option<ServerId>,
    /// Only the full app has the field at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    local_name: Option<&'static str>,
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
    pub fn active_server_id(&self) -> Option<Uuid> {
        self.remote.as_ref().filter(|remote| remote.is_connected()).map(|remote| remote.server_id)
    }

    /// The shell's appearance as the web app stores it (src/lib/theme.ts).
    pub fn theme_cookie(&self) -> String {
        let Appearance { mode, preset } = &self.config.appearance;
        format!("{}:{}:{preset}", mode.name(), if self.shell_theme.is_dark { "dark" } else { "light" })
    }

    fn titlebar(&self) -> Titlebar {
        let on_page = matches!(self.screen, Screen::Page(_));
        let server = self.active_server_id().filter(|_| !on_page).and_then(|id| self.config.server(id));
        Titlebar {
            platform: PLATFORM,
            title: server.map_or(APP_NAME.into(), |server| format!("{} · {APP_NAME}", server.name)),
            is_maximized: self.config.window.maximized,
            theme: if on_page { &self.shell_theme } else { &self.server_theme }.clone(),
        }
    }

    fn menu(&self) -> Option<MenuData<'_>> {
        let Screen::Menu(anchor) = self.screen else { return None };
        Some(MenuData {
            servers: &self.config.servers,
            active_server_id: self.active_server_id().map(ServerId),
            local_name: LOCAL.then_some(STRINGS.this_computer),
            anchor,
            theme: &self.server_theme,
        })
    }

    pub fn save(&self) -> tauri::Result<()> {
        Ok(self.config.save(&self.config_path)?)
    }
}

pub fn state(app: &AppHandle) -> MutexGuard<'_, Shell> {
    app.state::<Mutex<Shell>>().inner().lock().expect("shell state")
}

/// Runs a command's work in the event loop. Views belong to the main thread, and creating one directly inside a
/// command deadlocks on Windows.
pub async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce(&AppHandle) -> tauri::Result<T> + Send + 'static,
) -> CommandResult<T> {
    let (sender, receiver) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || drop(sender.send(work(&handle)))).map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?.map_err(|error| error.to_string())
}

/// Runs a request from a server page, unless the page no longer belongs to the current server.
pub async fn from_page<T: Send + 'static>(
    webview: Webview,
    work: impl FnOnce(&AppHandle) -> tauri::Result<T> + Send + 'static,
) -> CommandResult<T> {
    on_main(&webview.app_handle().clone(), move |app| {
        let url = webview.url()?;
        let is_current = state(app)
            .remote
            .as_ref()
            .is_some_and(|remote| remote.view.label() == webview.label() && remote.url.is_origin_of(&url));
        if is_current { work(app) } else { Err(io::Error::other("no longer the current page").into()) }
    })
    .await
}

/// For work that nobody waits for.
pub fn log_error<E: fmt::Display>(context: &str, result: Result<(), E>) {
    if let Err(error) = result {
        log::error!("{context}: {error}");
    }
}

/// Calls a function of `window.pikaChrome` (src/chrome/main.ts).
fn call(function: &str, argument: &impl Serialize) -> String {
    format!("pikaChrome.{function}({})", serde_json::to_string(argument).expect("plain data"))
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let config_dir = config::dir(app)?;
    fs::create_dir_all(&config_dir)?;
    let config_path = config_dir.join("config.json");
    let mut config = Config::load(&config_path);
    let removed = std::mem::take(&mut config.removed_servers);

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
        attempts: 0,
        connect_error: None,
        allowed: HashSet::new(),
        linked_page: toast::linked_page(app, std::env::args()),
        shell_theme: theme.clone(),
        server_theme: theme,
        visible: None,
        lost_focus: None,
        is_quitting: false,
        chrome_crashed: None,
        chrome_is_gone: false,
    }));
    if !removed.is_empty() {
        state(app).save()?;
    }
    for id in removed {
        let app = app.clone();
        async_runtime::spawn(async move { log_error("site data", views::remove_profile(&app, id).await) });
    }
    views::add_chrome(&window)
}

pub fn on_incident(view: &Webview, incident: Incident) {
    log::warn!("{} is {incident:?}", view.label());
    log_error(
        view.label(),
        if view.label() == "chrome" { chrome_crashed(view) } else { connection::on_incident(view, incident) },
    );
}

/// The shell view loads again and shows the current screen, see `shell_ready`. If that does not help, it stays away
/// until the user comes back to the window.
fn chrome_crashed(chrome: &Webview) -> tauri::Result<()> {
    let is_gone = {
        let mut shell = state(chrome.app_handle());
        shell.chrome_is_gone = connection::crashed_again(&mut shell.chrome_crashed);
        shell.chrome_is_gone
    };
    if is_gone { Ok(()) } else { chrome.reload() }
}

pub fn show(app: &AppHandle, screen: Screen) -> tauri::Result<()> {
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
    menus::refresh(app)?;
    refresh(app)
}

/// Brings the window's title and colors in line with the current screen.
pub fn refresh(app: &AppHandle) -> tauri::Result<()> {
    let titlebar = state(app).titlebar();
    let window = views::window(app)?;
    window.set_title(&titlebar.title)?;
    window.set_background_color(Some(titlebar.theme.window_background()))?;
    views::chrome(app)?.eval(call("titlebar", &titlebar))
}

/// The view that shows the current screen.
fn active_view(app: &AppHandle) -> tauri::Result<Webview> {
    let shell = state(app);
    let remote = shell.remote.as_ref().filter(|_| matches!(shell.screen, Screen::Strip));
    remote.map_or_else(|| views::chrome(app), |remote| Ok(remote.view.clone()))
}

/// Gives keyboard input to the view that shows the current screen.
pub fn focus(app: &AppHandle) -> tauri::Result<()> {
    views::focus(&active_view(app)?)
}

/// Runs one of the shortcuts in src/shortcuts.ts.
pub fn press(app: &AppHandle, key: &str) -> tauri::Result<()> {
    active_view(app)?.eval(format!("dispatchEvent(new CustomEvent('pika-shortcut', {{ detail: '{key}' }}))"))
}

pub fn develop(app: &AppHandle, enabled: bool) -> tauri::Result<()> {
    {
        let mut shell = state(app);
        shell.config.developer_mode = enabled;
        shell.save()?;
    }
    menus::refresh(app)
}

/// The engine always has them ready, but nothing else leads there: the pages replace its context menu, and its
/// shortcuts are off.
pub fn show_dev_tools(app: &AppHandle) -> tauri::Result<()> {
    if !state(app).config.developer_mode {
        return Err(io::Error::other("developer mode is off").into());
    }
    active_view(app)?.open_devtools();
    Ok(())
}

/// Uncovers the server page, which has stayed loaded underneath.
pub fn uncover(app: &AppHandle) -> tauri::Result<()> {
    show(app, Screen::Strip)?;
    focus(app)
}

/// Covers the server page with a shell page.
pub fn show_page(app: &AppHandle, query: impl Into<String>) -> tauri::Result<()> {
    connection::cancel(app)?;
    let server_view = {
        let mut shell = state(app);
        // The shell pages mirror the server's appearance, but only report their colors after loading.
        if !matches!(shell.screen, Screen::Page(_)) {
            shell.shell_theme = shell.server_theme.clone();
        }
        shell.remote.as_ref().map(|remote| remote.view.clone())
    };
    if let Some(view) = server_view {
        // Without this, the window would stay in full screen, without a title bar, after changing to another server.
        view.eval("document.exitFullscreen().catch(() => {})")?;
    }
    show(app, Screen::Page(query.into()))
}

pub fn show_menu(app: &AppHandle, anchor: Anchor) -> tauri::Result<()> {
    let factor = {
        let shell = state(app);
        let Screen::Strip = shell.screen else { return Ok(()) };
        shell.active_server_id().and_then(|id| shell.config.server(id)).map_or(1.0, |server| server.zoom_factor())
    };
    show(app, Screen::Menu(Anchor { x: (anchor.x * factor).round(), y: (anchor.y * factor).round() }))
}

pub fn dismiss_menu(app: &AppHandle) -> tauri::Result<()> {
    if !matches!(state(app).screen, Screen::Menu(_)) {
        return Ok(());
    }
    uncover(app)
}

/// Shows new colors from the server page.
pub fn repaint(app: &AppHandle) -> tauri::Result<()> {
    refresh(app)?;
    let menu = state(app).menu().map(|menu| call("menu", &menu));
    menu.map_or(Ok(()), |script| views::chrome(app)?.eval(script))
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
        if state(app).visible.is_none() {
            window::present(app)?;
        }
        focus(app)
    })
    .await
}

#[tauri::command]
pub fn titlebar_state(app: AppHandle) -> Titlebar {
    state(&app).titlebar()
}

#[tauri::command]
pub async fn set_shell_theme(app: AppHandle, theme: Theme) -> CommandResult {
    on_main(&app, move |app| {
        state(app).shell_theme = theme;
        refresh(app)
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
pub async fn close_menu(app: AppHandle) -> CommandResult {
    on_main(&app, dismiss_menu).await
}

#[tauri::command]
pub fn developer_mode(app: AppHandle) -> bool {
    state(&app).config.developer_mode
}

#[tauri::command]
pub async fn set_developer_mode(app: AppHandle, enabled: bool) -> CommandResult {
    on_main(&app, move |app| develop(app, enabled)).await
}

#[tauri::command]
pub async fn open_dev_tools(app: AppHandle) -> CommandResult {
    on_main(&app, show_dev_tools).await
}

#[tauri::command]
pub async fn open_log(app: AppHandle) -> CommandResult {
    on_main(&app, logger::reveal).await
}
