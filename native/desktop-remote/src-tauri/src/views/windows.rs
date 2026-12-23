use tauri::{PhysicalPosition, PhysicalSize, Webview, Window, Wry, webview::WebviewBuilder};
use windows::{
    Win32::{
        Foundation::HWND,
        UI::{
            Input::KeyboardAndMouse::GetFocus,
            WindowsAndMessaging::{
                FindWindowExW, GetForegroundWindow, HWND_TOP, IsChild, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                SetWindowPos,
            },
        },
    },
    core::w,
};

pub(super) use super::set_bounds as arrange;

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
pub fn is_active(window: &Window) -> bool {
    window.hwnd().is_ok_and(|window| window == unsafe { GetForegroundWindow() })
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
