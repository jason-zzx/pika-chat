use std::sync::atomic::Ordering;

use gtk::{gdk, prelude::*};
use tauri::{LogicalPosition, LogicalSize, Webview, Window, Wry, webview::WebviewBuilder};

use super::{EXPANDED, TITLEBAR};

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

pub fn add_remote(window: &Window, _chrome: &Webview, builder: WebviewBuilder<Wry>) -> tauri::Result<Webview> {
    // Not the window's size: that one includes the shadow.
    let overlay = window.default_vbox()?.children()[0].clone().downcast::<gtk::Overlay>().expect("our overlay");
    let room = overlay.child().expect("tauri's view container").allocation();
    let size = LogicalSize::new(room.width(), room.height());
    window.add_child(builder.auto_resize(), LogicalPosition::new(0, 0), size)
}

/// GTK sizes both views; the shell view only has to ask for a new height.
pub fn arrange(_window: &Window, chrome: &Webview) -> tauri::Result<()> {
    chrome.with_webview(|view| view.inner().queue_resize())
}
