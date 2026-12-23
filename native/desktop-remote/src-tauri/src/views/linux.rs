use std::{path::PathBuf, sync::atomic::Ordering};

use gtk::{gdk, prelude::*};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Webview, Window, Wry, webview::WebviewBuilder};
use uuid::Uuid;
use webkit2gtk::{NetworkError, PolicyError, WebProcessTerminationReason, WebViewExt};

use super::{EXPANDED, Incident, TITLEBAR};
use crate::shell::on_incident;

pub fn profile_dir(app: &AppHandle, server: Uuid) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("profiles").join(server.to_string()))
}

pub fn add_chrome(window: &Window, builder: WebviewBuilder<Wry>) -> tauri::Result<()> {
    window.add_child(builder, LogicalPosition::new(0, 0), LogicalSize::new(0, 0))?;

    // An empty title bar makes GTK draw the window's shadow and resize it by its edges, but nothing else.
    let gtk_window = window.gtk_window()?;
    if gtk_window.titlebar().is_none() {
        gtk_window.set_titlebar(Some(&gtk::EventBox::new()));
    }
    gtk_window.set_decorated(true);
    let css = gtk::CssProvider::new();
    css.load_from_data(b"decoration, window.csd { border-radius: 0; }").expect("valid css");
    let screen = GtkWindowExt::screen(&gtk_window).expect("window without a screen");
    gtk::StyleContext::add_provider_for_screen(&screen, &css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);

    // Tauri puts every view into one container. Move the shell view out, into a layer above that container:
    // vbox > container > chrome  becomes  vbox > overlay > [container, chrome]
    let vbox = window.default_vbox()?;
    let container = vbox.children()[0].clone().downcast::<gtk::Container>().expect("tauri's view container");
    let chrome = container.children()[0].clone();
    container.remove(&chrome);
    chrome.set_size_request(-1, -1);
    vbox.remove(&container);
    container.set_margin_top(TITLEBAR as i32);
    let overlay = gtk::Overlay::new();
    overlay.add(&container);
    overlay.add_overlay(&chrome);
    overlay.connect_get_child_position(|overlay, _| {
        let height = if EXPANDED.load(Ordering::Relaxed) { overlay.allocated_height() } else { TITLEBAR as i32 };
        Some(gdk::Rectangle::new(0, 0, overlay.allocated_width(), height))
    });
    // The minimum in tauri.conf.json, which GTK takes to include the shadow.
    overlay.set_size_request(640, 480);
    vbox.pack_start(&overlay, true, true, 0);
    overlay.show_all();
    Ok(())
}

pub fn add_remote(window: &Window, chrome: &Webview, builder: WebviewBuilder<Wry>) -> tauri::Result<Webview> {
    // Not the window's size: that one includes the shadow.
    let room = container(window)?.allocation();
    let size = LogicalSize::new(room.width(), room.height());
    let view = window.add_child(builder.auto_resize(), LogicalPosition::new(0, 0), size)?;
    arrange(window, chrome)?;
    Ok(view)
}

/// The parent of the server view.
fn container(window: &Window) -> tauri::Result<gtk::Container> {
    let overlay = window.default_vbox()?.children()[0].clone().downcast::<gtk::Overlay>().expect("our overlay");
    Ok(overlay.child().and_downcast().expect("tauri's view container"))
}

/// GTK sizes both views; the shell view only has to ask for a new height.
pub fn arrange(window: &Window, chrome: &Webview) -> tauri::Result<()> {
    // Tauri only knows about full screen that it has asked for itself, unlike a page.
    let state = window.gtk_window()?.window().map(|window| window.state());
    let has_titlebar = !state.is_some_and(|state| state.contains(gdk::WindowState::FULLSCREEN));
    let container = container(window)?;
    container.set_margin_top(if has_titlebar { TITLEBAR as i32 } else { 0 });
    // Tab goes on to the next view after the end of a page. Keep the keyboard out of a server page that is covered,
    // and out of the title bar.
    let expanded = EXPANDED.load(Ordering::Relaxed);
    container.foreach(|view| view.set_can_focus(!expanded));
    chrome.with_webview(move |view| {
        view.inner().set_can_focus(expanded);
        view.inner().set_visible(has_titlebar || expanded);
        view.inner().queue_resize();
    })
}

pub fn watch(view: &Webview) -> tauri::Result<()> {
    let (failed, crashed) = (view.clone(), view.clone());
    view.with_webview(move |view| {
        view.inner().connect_load_failed(move |_, _, _, error| {
            // The navigation gave way to another one, was refused, or turned into a download.
            let is_over = error.matches(NetworkError::Cancelled)
                || error.matches(PolicyError::FrameLoadInterruptedByPolicyChange);
            if !is_over {
                on_incident(&failed, Incident::Unreachable);
            }
            // Keeps WebKit from showing its own error page.
            !is_over
        });
        view.inner().connect_web_process_terminated(move |_, reason| {
            if reason != WebProcessTerminationReason::TerminatedByApi {
                on_incident(&crashed, Incident::Crashed);
            }
        });
    })
}
