//! The two web views in the window. The shell view lies on top: normally it is as tall as the title bar, and it takes
//! the whole window while it shows a shell page or the server menu. The server view fills the rest, below the title bar.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    AppHandle, Manager, Webview, WebviewUrl, Window,
    utils::config::BackgroundThrottlingPolicy,
    webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, WebviewBuilder},
    window::{Color, WindowBuilder},
};
use uuid::Uuid;

use crate::{
    config::{Server, THIS_COMPUTER},
    connection, files, oauth, page,
    shell::{APP_NAME, LOCAL, log_error},
};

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

/// For WebView2, which wants the same for all views. The last one keeps the timers of a hidden page at full speed, the
/// others are wry's own.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling";

static EXPANDED: AtomicBool = AtomicBool::new(false);

/// What happens to a view, apart from the messages of its page.
#[derive(Clone, Copy, Debug)]
pub enum Incident {
    /// No answer to a navigation. An error page from the server is an answer.
    #[cfg_attr(target_os = "macos", expect(dead_code))]
    Unreachable,
    /// The process of the page is gone.
    Crashed,
}

pub fn window(app: &AppHandle) -> tauri::Result<Window> {
    app.get_window("main").ok_or(tauri::Error::WindowNotFound)
}

pub fn chrome(app: &AppHandle) -> tauri::Result<Webview> {
    app.get_webview("chrome").ok_or(tauri::Error::WebviewNotFound)
}

pub fn open_window(app: &AppHandle) -> tauri::Result<Window> {
    let builder = WindowBuilder::from_config(app, &app.config().app.windows[0])?.title(APP_NAME);
    // macOS keeps its own title bar, without a background.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    builder.build()
}

pub fn add_chrome(window: &Window) -> tauri::Result<()> {
    let builder = WebviewBuilder::new("chrome", WebviewUrl::App("index.html".into()))
        .transparent(true)
        .additional_browser_args(BROWSER_ARGS)
        .browser_accelerator_keys(false)
        .on_navigation(|target| target.scheme() == "tauri" || target.host_str() == Some("tauri.localhost"))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .initialization_script(format!("window.pikaIsLocal = {LOCAL};"))
        .initialization_script_for_all_frames(include_str!("../../../dist/shell-frame.js"));
    platform::add_chrome(window, builder)?;
    #[cfg(not(target_os = "macos"))]
    platform::watch(&chrome(window.app_handle())?)?;
    Ok(())
}

/// Opens an empty view for a server below the shell view, with cookies and site data of its own.
pub fn open_remote(
    app: &AppHandle,
    server: &Server,
    connected_since: u64,
    background: Color,
) -> tauri::Result<Webview> {
    // The same for every view of a server. On Linux, downloads keep going to the handler of its first view, for which
    // Tauri looks up the current view by this label.
    let label = format!("remote-{}", server.id);
    let (origin, opener, opener_label) = (server.url.clone(), app.clone(), label.clone());
    let (id, url, navigator) = (server.id, server.url.clone(), app.clone());
    let builder = WebviewBuilder::new(label, WebviewUrl::External("about:blank".parse().expect("url")))
        .background_color(background)
        .additional_browser_args(BROWSER_ARGS)
        // The same for macOS.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .browser_accelerator_keys(false)
        .general_autofill_enabled(false)
        // The page takes dropped files itself.
        .disable_drag_drop_handler()
        // The shell page keeps the keyboard until the server's page is there, so that Escape can cancel.
        .focused(false)
        .initialization_script(page::script(server, connected_since))
        .on_navigation(move |target| {
            if target.scheme() == "about" {
                return true;
            }
            if !url.is_origin_of(target) {
                files::open_external(target);
                return false;
            }
            let is_signed_out =
                LOCAL && id == THIS_COMPUTER && matches!(target.path().split('/').nth(1), Some("sign-in" | "setup"));
            if is_signed_out {
                log_error("sign-in", connection::signed_out(&navigator));
            }
            !is_signed_out
        })
        // A sign-in belongs to the page that has asked for it.
        .on_page_load(|view, load| {
            if load.event() == PageLoadEvent::Started {
                oauth::cancel(view.app_handle());
            }
        })
        .on_new_window(move |target, _| {
            if !origin.is_origin_of(&target) {
                files::open_external(&target);
            } else if files::is_attachment(&target)
                && let Some(view) = opener.get_webview(&opener_label)
            {
                files::open_attachment(view, target);
            }
            NewWindowResponse::Deny
        })
        .on_download(files::on_download)
        .on_permission_request(|_, permission| match permission {
            PermissionKind::AutomaticDownloads => PermissionResponse::Allow,
            _ => PermissionResponse::Deny,
        });
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(platform::profile_dir(app, server.id)?);
    #[cfg(not(target_os = "linux"))]
    let builder = builder.profile_identifier(*server.id.as_bytes());

    let view = platform::add_remote(&window(app)?, &chrome(app)?, builder)?;
    #[cfg(not(target_os = "macos"))]
    platform::watch(&view)?;
    view.set_zoom(server.zoom_factor())?;
    Ok(view)
}

/// Deletes the cookies and site data of a server. Its view must be closed.
pub async fn remove_profile(app: &AppHandle, id: Uuid) -> tauri::Result<()> {
    #[cfg(not(target_os = "linux"))]
    return app.remove_profile(*id.as_bytes()).await;
    #[cfg(target_os = "linux")]
    match std::fs::remove_dir_all(platform::profile_dir(app, id)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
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

/// Brings the window to the front, wherever it was.
#[cfg(not(target_os = "linux"))]
pub fn present(window: &Window) -> tauri::Result<()> {
    // Always: tao misses some ways to restore a window on Windows, and ignores `set_focus` while it thinks it minimized.
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

#[cfg(not(target_os = "linux"))]
pub fn hide(window: &Window) -> tauri::Result<()> {
    window.hide()
}

/// Whether the title bar would be within reach at this place. Monitors come and go.
#[cfg(not(windows))]
fn is_reachable(window: &Window, (x, y): (i32, i32), width: i32) -> tauri::Result<bool> {
    let middle = (x + width / 2, y + TITLEBAR as i32 / 2);
    Ok(window.available_monitors()?.iter().any(|monitor| {
        let position = monitor.position().to_logical::<i32>(monitor.scale_factor());
        let size = monitor.size().to_logical::<i32>(monitor.scale_factor());
        (position.x..position.x + size.width).contains(&middle.0)
            && (position.y..position.y + size.height).contains(&middle.1)
    }))
}

#[cfg(windows)]
pub use platform::{focus, is_active, profile_released};

#[cfg(target_os = "linux")]
pub use platform::{ask, ask_where_to_save, hide, is_wayland, present, spare_proxies};

#[cfg(not(target_os = "linux"))]
pub fn is_wayland() -> bool {
    false
}

pub use platform::{bounds, clear_cache, profile_dir, restore};

/// Answers with nothing if the user cancels.
#[cfg(not(target_os = "linux"))]
pub fn ask_where_to_save(
    app: &AppHandle,
    folder: &std::path::Path,
    name: &str,
) -> tauri::Result<tokio::sync::oneshot::Receiver<Option<std::path::PathBuf>>> {
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window(app)?).set_directory(folder).set_file_name(name);
    let answer = dialog.save_file();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    tauri::async_runtime::spawn(async move { sender.send(answer.await.map(|file| file.path().to_owned())) });
    Ok(receiver)
}

/// Answers whether the user agrees. The dialog has no parent: the window may be hidden.
#[cfg(not(target_os = "linux"))]
pub async fn ask(_: &AppHandle, text: String, yes: &'static str, no: Option<&'static str>) -> bool {
    use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};

    let yes = yes.to_owned();
    let buttons = match no {
        Some(no) => MessageButtons::OkCancelCustom(yes.clone(), no.into()),
        None => MessageButtons::OkCustom(yes.clone()),
    };
    let dialog = AsyncMessageDialog::new().set_title(APP_NAME).set_description(text).set_buttons(buttons);
    dialog.show().await == MessageDialogResult::Custom(yes)
}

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
    let titlebar = if window.is_fullscreen()? { 0 } else { (TITLEBAR * window.scale_factor()?).round() as u32 };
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
