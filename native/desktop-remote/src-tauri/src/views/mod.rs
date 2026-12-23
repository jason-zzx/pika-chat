//! The two web views in the window. The shell view lies on top: normally it is as tall as the title bar, and it takes
//! the whole window while it shows a shell page or the server menu. The server view fills the rest, below the title bar.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    AppHandle, Manager, Webview, WebviewUrl, Window,
    webview::WebviewBuilder,
    window::{Color, WindowBuilder},
};

use crate::{config::Server, page};

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "windows.rs"]
mod platform;

/// As in native/shell-ui/src/style.css and src/chrome/style.css.
const TITLEBAR: f64 = 34.0;

static EXPANDED: AtomicBool = AtomicBool::new(false);

pub fn window(app: &AppHandle) -> tauri::Result<Window> {
    app.get_window("main").ok_or(tauri::Error::WindowNotFound)
}

pub fn chrome(app: &AppHandle) -> tauri::Result<Webview> {
    app.get_webview("chrome").ok_or(tauri::Error::WebviewNotFound)
}

pub fn open_window(app: &AppHandle) -> tauri::Result<Window> {
    let builder = WindowBuilder::from_config(app, &app.config().app.windows[0])?;
    // macOS keeps its own title bar, without a background.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    builder.build()
}

pub fn add_chrome(window: &Window) -> tauri::Result<()> {
    let builder = WebviewBuilder::new("chrome", WebviewUrl::App("index.html".into()))
        .transparent(true)
        .initialization_script_for_all_frames(include_str!("../../../dist/shell-frame.js"));
    platform::add_chrome(window, builder)
}

/// Opens a server below the shell view, with cookies and site data of its own.
pub fn open_remote(app: &AppHandle, label: &str, server: &Server, background: Color) -> tauri::Result<Webview> {
    let url = server.url.clone();
    let builder = WebviewBuilder::new(label, WebviewUrl::External("about:blank".parse().expect("url")))
        .background_color(background)
        // The shell page keeps the keyboard until the server's page is there, so that Escape can cancel.
        .focused(false)
        .initialization_script(page::script(server))
        .on_navigation(move |target| target.as_str() == "about:blank" || url.is_origin_of(target));
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(app.path().app_local_data_dir()?.join("profiles").join(server.id.to_string()));
    #[cfg(not(target_os = "linux"))]
    let builder = builder.profile_identifier(*server.id.as_bytes());

    let view = platform::add_remote(&window(app)?, &chrome(app)?, builder)?;
    view.navigate(server.url.to_url())?;
    Ok(view)
}

/// Gives a view the keyboard.
#[cfg(not(windows))]
pub fn focus(view: &Webview) -> tauri::Result<()> {
    view.set_focus()
}

/// Whether the user is working in the window.
#[cfg(not(windows))]
pub fn is_active(window: &Window) -> bool {
    window.is_focused().unwrap_or(false)
}

#[cfg(windows)]
pub use platform::{focus, is_active};

pub fn expand(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    EXPANDED.store(expanded, Ordering::Relaxed);
    arrange(app)
}

pub fn arrange(app: &AppHandle) -> tauri::Result<()> {
    platform::arrange(&window(app)?, &chrome(app)?)
}

/// Positions both views, for the platforms where Tauri places child views at fixed coordinates.
#[cfg(not(target_os = "linux"))]
fn set_bounds(window: &Window, chrome: &Webview) -> tauri::Result<()> {
    use tauri::{PhysicalPosition, PhysicalSize, Rect};

    // Windows gives a minimized window a size of its own, less than the title bar. The pages keep their layout.
    if cfg!(windows) && window.is_minimized()? {
        return Ok(());
    }
    let size = window.inner_size()?;
    let titlebar = (TITLEBAR * window.scale_factor()?).round() as u32;
    let bounds = |top: u32, bottom: u32| Rect {
        position: PhysicalPosition::new(0, top).into(),
        size: PhysicalSize::new(size.width, bottom - top).into(),
    };
    chrome.set_bounds(bounds(0, if EXPANDED.load(Ordering::Relaxed) { size.height } else { titlebar }))?;
    for view in window.webviews() {
        if view.label() != chrome.label() {
            view.set_bounds(bounds(titlebar, size.height))?;
        }
    }
    Ok(())
}
