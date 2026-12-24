//! The window itself: when it shows, where it is, and how the app ends.

use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::{AppHandle, Manager, Window, WindowEvent, async_runtime};

use crate::{
    config::CloseAction,
    connection, local, menus,
    shell::{self, CommandResult, LOCAL, Screen, focus, log_error, on_main, state},
    views, watcher,
};

/// Shows the window, above those of other apps.
pub fn present(app: &AppHandle) -> tauri::Result<()> {
    let (was_visible, saved) = {
        let mut shell = state(app);
        if shell.is_quitting {
            return Ok(());
        }
        (shell.visible.replace(true), shell.config.window)
    };
    let window = views::window(app)?;
    // On X11, a hidden window forgets more than on the other systems.
    if was_visible.is_none() || cfg!(target_os = "linux") && was_visible == Some(false) {
        views::restore(&window, saved)?;
    }
    views::present(&window)?;
    menus::refresh(app)
}

/// Leaves only the tray icon. The page goes on, so that its replies finish.
fn hide(app: &AppHandle) -> tauri::Result<()> {
    shell::dismiss_menu(app)?;
    {
        let mut shell = state(app);
        shell.visible = Some(false);
        log_error("settings", shell.save());
    }
    views::hide(&views::window(app)?)?;
    menus::refresh(app)
}

pub fn is_visible(app: &AppHandle) -> bool {
    state(app).visible == Some(true)
}

pub fn show_or_hide(app: &AppHandle) -> tauri::Result<()> {
    if is_visible(app) { hide(app) } else { present(app) }
}

/// Hides the window if the user is working in it, and otherwise brings it to the front.
pub fn toggle(app: &AppHandle) -> tauri::Result<()> {
    // A click on the tray icon has already taken the focus away.
    let was_active = state(app).lost_focus.is_some_and(|at| at.elapsed() < Duration::from_millis(300));
    if was_active || views::is_active(&views::window(app)?) { show_or_hide(app) } else { present(app) }
}

/// Ends the app, after what `shut_down` leaves to be done.
pub fn quit(app: &AppHandle) -> tauri::Result<()> {
    if state(app).is_quitting {
        return Ok(());
    }
    let rest = shut_down(app)?;
    // Whoever starts the app again in the meantime gets a new one.
    tauri_plugin_single_instance::destroy(app);
    let app = app.clone();
    async_runtime::spawn(async move {
        rest.await;
        app.exit(0);
    });
    Ok(())
}

/// Takes everything away from the screen and lets go of the page. Deleting its temporary chat and then ending the local
/// server is left to the caller.
pub fn shut_down(app: &AppHandle) -> tauri::Result<impl Future<Output = ()> + use<>> {
    let remote = {
        let mut shell = state(app);
        shell.is_quitting = true;
        log_error("settings", shell.save());
        shell.remote.take()
    };
    views::hide(&views::window(app)?)?;
    menus::remove_tray(app);
    Ok(async move {
        if let Some(remote) = remote
            && let Some(deletion) = connection::delete_temporary_topic(&remote).await
        {
            deletion.await;
        }
        if LOCAL {
            local::stop().await;
        }
    })
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let result = match event {
        WindowEvent::Resized(_) => resized(app, window),
        WindowEvent::Moved(_) if is_visible(app) => remember(app, window),
        WindowEvent::Focused(true) if std::mem::take(&mut state(app).chrome_is_gone) => {
            views::chrome(app).and_then(|chrome| chrome.reload())
        }
        WindowEvent::Focused(true) => focus(app),
        WindowEvent::Focused(false) => lost_focus(app, window),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let hides = cfg!(target_os = "macos") || state(app).config.close_action == CloseAction::Tray;
            if hides { hide(app) } else { quit(app) }
        }
        _ => Ok(()),
    };
    log_error("window event", result);
}

fn resized(app: &AppHandle, window: &Window) -> tauri::Result<()> {
    shell::dismiss_menu(app)?;
    views::arrange(app)?;
    // A hidden window is not maximized, but will be again.
    if !is_visible(app) {
        return Ok(());
    }
    remember(app, window)?;
    let maximized = window.is_maximized()?;
    if std::mem::replace(&mut state(app).config.window.maximized, maximized) == maximized {
        return Ok(());
    }
    shell::refresh(app)
}

/// Keeps the place of the window for the next start. `hide` and `quit` save it.
fn remember(app: &AppHandle, window: &Window) -> tauri::Result<()> {
    // While it appears, X11 reports a size for a maximized window before saying that it is one.
    if views::is_active(window)
        && let Some(bounds) = views::bounds(window)?
    {
        state(app).config.window.bounds = Some(bounds);
    }
    Ok(())
}

fn lost_focus(app: &AppHandle, window: &Window) -> tauri::Result<()> {
    state(app).lost_focus = Some(Instant::now());
    if matches!(state(app).screen, Screen::Page(_)) || views::is_active(window) {
        return Ok(());
    }
    watcher::catch_up(app);
    if !matches!(state(app).screen, Screen::Menu(_)) {
        return Ok(());
    }
    // Leaves the focus alone: taking it back now could pull it from the window the user went to.
    shell::show(app, Screen::Strip)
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
        shell::dismiss_menu(app)?;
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
