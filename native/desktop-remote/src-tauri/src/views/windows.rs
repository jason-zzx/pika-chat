use std::{
    fs::OpenOptions,
    os::windows::fs::OpenOptionsExt,
    path::PathBuf,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Webview, Window, Wry, webview::WebviewBuilder};
use tokio::{sync::oneshot, time::sleep};
use uuid::Uuid;
use webview2_com::{
    ClearBrowsingDataCompletedHandler, ContainsFullScreenElementChangedEventHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler, ProcessFailedEventHandler,
    ScreenCaptureStartingEventHandler,
};
use windows::{
    Win32::{
        Foundation::{ERROR_SHARING_VIOLATION, HWND, RECT},
        UI::{
            Input::KeyboardAndMouse::GetFocus,
            WindowsAndMessaging::{
                FindWindowExW, GetForegroundWindow, GetWindowPlacement, HWND_TOP, IsChild, IsWindowVisible, SW_HIDE,
                SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPlacement, SetWindowPos, WINDOWPLACEMENT,
            },
        },
    },
    core::{BOOL, Interface, w},
};

use super::Incident;
pub(super) use super::set_bounds as arrange;
use crate::{
    config::{Bounds, WindowState},
    shell::{log_error, on_incident, state},
};

/// Where WebView2 keeps the profile that Tauri names after the identifier.
pub fn profile_dir(app: &AppHandle, server: Uuid) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("EBWebView").join(format!("WV2Profile_{}", server.simple())))
}

/// Completes when WebView2 has let go of a server's profile. It still saves the cookies for a while after a view has
/// closed. A view that opens in the meantime finds none, as if the user had signed out, and loses its own.
pub async fn profile_released(app: &AppHandle, server: Uuid) -> tauri::Result<()> {
    let cookies = profile_dir(app, server)?.join("Network").join("Cookies");
    let is_in_use = || {
        let opened = OpenOptions::new().read(true).share_mode(0).open(&cookies);
        opened.is_err_and(|error| error.raw_os_error() == Some(ERROR_SHARING_VIOLATION.0 as i32))
    };
    let since = Instant::now();
    while is_in_use() && since.elapsed() < Duration::from_secs(10) {
        sleep(Duration::from_millis(20)).await;
    }
    Ok(())
}

/// Has WebView2 clear its disk cache of the current server. Nothing for others: that takes a view.
pub fn clear_cache(app: &AppHandle, server: Uuid) -> tauri::Result<Option<oneshot::Receiver<()>>> {
    let current =
        state(app).remote.as_ref().filter(|remote| remote.server_id == server).map(|remote| remote.view.clone());
    let Some(view) = current else { return Ok(None) };
    let (sender, cleared) = oneshot::channel();
    view.with_webview(move |view| {
        let started = (|| unsafe {
            let profile = view.controller().CoreWebView2()?.cast::<ICoreWebView2_13>()?.Profile()?;
            let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                log_error("cache", result);
                let _ = sender.send(());
                Ok(())
            }));
            let profile = profile.cast::<ICoreWebView2Profile2>()?;
            profile.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, &handler)
        })();
        log_error("cache", started);
    })?;
    Ok(Some(cleared))
}

pub fn add_chrome(window: &Window, builder: WebviewBuilder<Wry>) -> tauri::Result<()> {
    let chrome = window.add_child(builder, PhysicalPosition::new(0, 0), PhysicalSize::new(0, 0))?;
    // Tauri adds the strip that resizes a borderless window by its top edge only together with a view that fills
    // the window. Setting the decorations again adds it for child views.
    window.set_decorations(false)?;
    raise(window, &chrome)?;
    arrange(window, &chrome)
}

pub fn add_remote(window: &Window, chrome: &Webview, builder: WebviewBuilder<Wry>) -> tauri::Result<Webview> {
    // A new view starts above the others, so it stays empty until the shell view is back on top.
    let view = window.add_child(builder, PhysicalPosition::new(0, 0), PhysicalSize::new(0, 0))?;
    raise(window, chrome)?;
    arrange(window, chrome)?;
    Ok(view)
}

/// The window's focus events do not tell: it also "loses" the focus when the keyboard moves from one view to the other.
/// After hiding, Windows sometimes leaves it in the foreground.
pub fn is_active(window: &Window) -> bool {
    window.hwnd().is_ok_and(|window| unsafe { window == GetForegroundWindow() && IsWindowVisible(window).as_bool() })
}

/// Leaves a view alone that has the keyboard already. WebView2 would report its focus as lost and regained, and the
/// shell answers the latter by focusing the view again, without end.
pub fn focus(view: &Webview) -> tauri::Result<()> {
    view.with_webview(|view| unsafe {
        let controller = view.controller();
        let mut container = HWND::default();
        if controller.ParentWindow(&mut container).is_ok() && !IsChild(container, GetFocus()).as_bool() {
            // Fails while the window is minimized. The view gets the keyboard when the window comes back.
            let _ = controller.MoveFocus(Default::default());
        }
    })
}

fn placement() -> WINDOWPLACEMENT {
    WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() }
}

/// Windows itself knows the place of a maximized or minimized window.
pub fn bounds(window: &Window) -> tauri::Result<Option<Bounds>> {
    if window.is_fullscreen()? {
        return Ok(None);
    }
    let mut placement = placement();
    let known = unsafe { GetWindowPlacement(window.hwnd()?, &mut placement) };
    let RECT { left, top, right, bottom } = placement.rcNormalPosition;
    Ok(known.is_ok().then_some(Bounds { position: Some((left, top)), size: (right - left, bottom - top) }))
}

/// Windows moves a window that would be out of sight. The window must still be hidden.
pub fn restore(window: &Window, WindowState { bounds, maximized }: WindowState) -> tauri::Result<()> {
    if let Some(Bounds { position: Some((left, top)), size }) = bounds {
        let placement = WINDOWPLACEMENT {
            showCmd: SW_HIDE.0 as u32,
            rcNormalPosition: RECT { left, top, right: left + size.0, bottom: top + size.1 },
            ..placement()
        };
        // On a monitor with another scale, arriving there changes the size. The second time it stays.
        for _ in 0..2 {
            log_error("window", unsafe { SetWindowPlacement(window.hwnd()?, &placement) });
        }
    }
    if maximized { window.maximize() } else { Ok(()) }
}

pub fn watch(view: &Webview) -> tauri::Result<()> {
    let (label, watched_since) = (view.label().to_owned(), Instant::now());
    let (failed, crashed, fullscreen) = (view.clone(), view.clone(), view.clone());
    view.with_webview(move |view| {
        let watched = (|| unsafe {
            let view = view.controller().CoreWebView2()?;
            let token = &mut 0;
            let handler = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                if args.is_some_and(|args| got_no_answer(&args).unwrap_or(false)) {
                    on_incident(&failed, Incident::Unreachable);
                }
                Ok(())
            }));
            view.add_NavigationCompleted(&handler, token)?;
            let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                if let Some(args) = args {
                    args.ProcessFailedKind(&mut kind)?;
                    process_failed(&crashed, watched_since, kind);
                }
                Ok(())
            }));
            view.add_ProcessFailed(&handler, token)?;
            let handler = ContainsFullScreenElementChangedEventHandler::create(Box::new(move |view, _| {
                let mut is_fullscreen = BOOL::default();
                if let Some(view) = view {
                    view.ContainsFullScreenElement(&mut is_fullscreen)?;
                    log_error("full screen", fullscreen.window().set_fullscreen(is_fullscreen.as_bool()));
                }
                Ok(())
            }));
            view.add_ContainsFullScreenElementChanged(&handler, token)?;
            // WebView2 does not treat capturing the screen as a permission.
            let handler = ScreenCaptureStartingEventHandler::create(Box::new(|_, args| {
                args.map_or(Ok(()), |args| args.SetCancel(true))
            }));
            view.cast::<ICoreWebView2_27>()?.add_ScreenCaptureStarting(&handler, token)
        })();
        log_error(&label, watched);
    })
}

/// Whether a navigation failed without an answer from the server. It did not if it gave way to another one, was
/// refused, or turned into a download.
fn got_no_answer(args: &ICoreWebView2NavigationCompletedEventArgs) -> windows::core::Result<bool> {
    let (mut succeeded, mut status, mut error) = (BOOL::default(), 0, COREWEBVIEW2_WEB_ERROR_STATUS::default());
    unsafe {
        args.IsSuccess(&mut succeeded)?;
        args.cast::<ICoreWebView2NavigationCompletedEventArgs2>()?.HttpStatusCode(&mut status)?;
        args.WebErrorStatus(&mut error)?;
    }
    let is_over = [COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED, COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED]
        .contains(&error);
    Ok(!succeeded.as_bool() && status == 0 && !is_over)
}

/// `watched_since` tells for how long the app has been running, as far as the shell view is concerned.
fn process_failed(view: &Webview, watched_since: Instant, kind: COREWEBVIEW2_PROCESS_FAILED_KIND) {
    match kind {
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => on_incident(view, Incident::Crashed),
        // Closes every view, and each one reports it. Only starting over helps, unless that has just been tried.
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED if view.label() == "chrome" => {
            if watched_since.elapsed() < Duration::from_secs(10) {
                view.app_handle().exit(1);
            } else {
                view.app_handle().request_restart();
            }
        }
        // WebView2 replaces its other processes itself.
        _ => {}
    }
}

/// Puts the shell view above the server view, and the resize strip above both.
fn raise(window: &Window, chrome: &Webview) -> tauri::Result<()> {
    let window = window.hwnd()?.0 as isize;
    chrome.with_webview(move |view| unsafe {
        let mut chrome = HWND::default();
        if view.controller().ParentWindow(&mut chrome).is_err() {
            return;
        }
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        let _ = SetWindowPos(chrome, Some(HWND_TOP), 0, 0, 0, 0, flags);
        if let Ok(strip) = FindWindowExW(Some(HWND(window as _)), None, w!("TAURI_DRAG_RESIZE_BORDERS"), None) {
            let _ = SetWindowPos(strip, Some(HWND_TOP), 0, 0, 0, 0, flags);
        }
    })
}
