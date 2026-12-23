//! WebKit gives videos the whole screen in a window of its own. `main` handles crashed views, and nothing tells about
//! failed loads, so that a server that does not answer only runs out of time.

use objc2_app_kit::{NSView, NSWindowOrderingMode};
use tauri::{LogicalPosition, LogicalSize, Webview, Window, Wry, webview::WebviewBuilder};

pub(super) use super::set_bounds as arrange;
use crate::config::{Bounds, WindowState};

pub fn add_chrome(window: &Window, builder: WebviewBuilder<Wry>) -> tauri::Result<()> {
    let chrome = window.add_child(builder, LogicalPosition::new(0, 0), LogicalSize::new(0, 0))?;
    arrange(window, &chrome)
}

pub fn add_remote(window: &Window, chrome: &Webview, builder: WebviewBuilder<Wry>) -> tauri::Result<Webview> {
    let view = window.add_child(builder, LogicalPosition::new(0, 0), LogicalSize::new(0, 0))?;
    // A new view starts above the others. Move it, not the shell view, which would lose the keyboard focus.
    let remote = view.clone();
    chrome.with_webview(move |chrome| {
        let chrome = chrome.inner() as usize;
        let _ = remote.with_webview(move |remote| unsafe {
            let (chrome, remote) = (&*(chrome as *const NSView), &*(remote.inner() as *const NSView));
            if let Some(parent) = remote.superview() {
                parent.addSubview_positioned_relativeTo(remote, NSWindowOrderingMode::Below, Some(chrome));
            }
        });
    })?;
    arrange(window, chrome)?;
    Ok(view)
}

/// A zoomed window is like one that the user has made as large.
pub fn bounds(window: &Window) -> tauri::Result<Option<Bounds>> {
    if window.is_fullscreen()? {
        return Ok(None);
    }
    let scale = window.scale_factor()?;
    let position = window.outer_position()?.to_logical(scale);
    let size = window.inner_size()?.to_logical(scale);
    Ok(Some(Bounds { position: Some((position.x, position.y)), size: (size.width, size.height) }))
}

pub fn restore(window: &Window, WindowState { bounds, .. }: WindowState) -> tauri::Result<()> {
    let Some(Bounds { position, size: (width, height) }) = bounds else { return Ok(()) };
    window.set_size(LogicalSize::new(width, height))?;
    if let Some((x, y)) = position
        && super::is_reachable(window, (x, y), width)?
    {
        window.set_position(LogicalPosition::new(x, y))?;
    }
    Ok(())
}
