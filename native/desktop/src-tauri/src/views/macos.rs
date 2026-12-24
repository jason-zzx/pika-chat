//! WebKit gives videos the whole screen in a window of its own. `main` handles crashed views, and nothing tells about
//! failed loads, so that a server that does not answer only runs out of time.

use std::{cell::Cell, path::PathBuf};

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSView, NSWindowOrderingMode};
use objc2_foundation::{NSDate, NSSet, NSUUID};
use objc2_web_kit::{WKWebsiteDataStore, WKWebsiteDataTypeDiskCache};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Webview, Window, Wry, webview::WebviewBuilder};
use tokio::sync::oneshot;
use uuid::Uuid;

pub(super) use super::set_bounds as arrange;
use crate::config::{Bounds, WindowState};

/// Where WebKit keeps a data store that has an identifier.
pub fn profile_dir(app: &AppHandle, server: Uuid) -> tauri::Result<PathBuf> {
    let webkit = app.path().home_dir()?.join("Library/WebKit").join(&app.config().identifier);
    Ok(webkit.join("WebsiteDataStore").join(server.to_string()))
}

/// Has WebKit clear its disk cache of a server, which does not need to be open.
pub fn clear_cache(_: &AppHandle, server: Uuid) -> tauri::Result<Option<oneshot::Receiver<()>>> {
    let (sender, cleared) = oneshot::channel();
    let sender = Cell::new(Some(sender));
    let done = RcBlock::new(move || {
        let _ = sender.take().map(|sender| sender.send(()));
    });
    let main_thread = MainThreadMarker::new().expect("runs on the main thread");
    let id = NSUUID::from_bytes(*server.as_bytes());
    unsafe {
        WKWebsiteDataStore::dataStoreForIdentifier(&id, main_thread).removeDataOfTypes_modifiedSince_completionHandler(
            &NSSet::setWithObject(WKWebsiteDataTypeDiskCache),
            &NSDate::distantPast(),
            &done,
        );
    }
    Ok(Some(cleared))
}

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
