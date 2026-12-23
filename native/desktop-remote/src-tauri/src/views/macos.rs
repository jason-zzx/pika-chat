//! WebKit gives videos the whole screen in a window of its own. `main` handles crashed views, and nothing tells about
//! failed loads, so that a server that does not answer only runs out of time.

use objc2_app_kit::{NSView, NSWindowOrderingMode};
use tauri::{LogicalPosition, LogicalSize, Webview, Window, Wry, webview::WebviewBuilder};

pub(super) use super::set_bounds as arrange;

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
