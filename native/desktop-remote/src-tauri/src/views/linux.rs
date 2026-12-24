use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::{Path, PathBuf},
    rc::Rc,
    sync::atomic::Ordering,
};

use gdkx11::{X11Window, x11_get_server_time};
use gtk::{
    ButtonsType, DialogFlags, FileChooserAction, FileChooserNative, MessageDialog, MessageType, ResponseType, gdk, gio,
    glib::{MainContext, TimeSpan},
    prelude::*,
};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Webview, Window, Wry, async_runtime, webview::WebviewBuilder,
};
use tokio::sync::oneshot;
use uuid::Uuid;
use webkit2gtk::{
    FileChooserRequestExt, NetworkError, NetworkProxyMode, NetworkProxySettings, PolicyError, SettingsExt,
    WebInspectorExt, WebProcessTerminationReason, WebView, WebViewExt, WebsiteDataManager, WebsiteDataManagerExt,
    WebsiteDataManagerExtManual, WebsiteDataTypes,
};

use super::{EXPANDED, Incident, TITLEBAR};
use crate::{
    config::{Bounds, WindowState},
    http,
    shell::{APP_NAME, log_error, on_incident, on_main},
};

thread_local! {
    /// The profiles that have been opened, by their folders. WebKit keeps them in use until the app ends.
    static OPENED: RefCell<HashMap<PathBuf, WebsiteDataManager>> = RefCell::default();
}

pub fn is_wayland() -> bool {
    gdk::Display::default().is_some_and(|display| display.backend().is_wayland())
}

pub fn profile_dir(app: &AppHandle, server: Uuid) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("profiles").join(server.to_string()))
}

/// Has WebKit clear its disk cache of a server. Nothing if the server has not been opened, so that its files are free.
pub fn clear_cache(app: &AppHandle, server: Uuid) -> tauri::Result<Option<oneshot::Receiver<()>>> {
    let folder = profile_dir(app, server)?;
    let Some(profile) = OPENED.with_borrow(|opened| opened.get(&folder).cloned()) else { return Ok(None) };
    let (sender, cleared) = oneshot::channel();
    profile.clear(WebsiteDataTypes::DISK_CACHE, TimeSpan(0), gio::Cancellable::NONE, move |result| {
        log_error("cache", result);
        let _ = sender.send(());
    });
    Ok(Some(cleared))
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
    css.load_from_data(b"window decoration, window.csd { border-radius: 0; }").expect("valid css");
    let screen = GtkWindowExt::screen(&gtk_window).expect("window without a screen");
    gtk::StyleContext::add_provider_for_screen(&screen, &css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);

    // Tauri puts every view into one container. Move the shell view out, into a layer above that container:
    // vbox > container > chrome  becomes  vbox > overlay > [container, chrome]
    let vbox = window.default_vbox()?;
    let container = vbox.children()[0].clone().downcast::<gtk::Container>().expect("tauri's view container");
    let chrome = container.children()[0].clone();
    // Developer tools that dock in the shell view would leave no room for the title bar. They get a window instead.
    let inspector = chrome.downcast_ref::<WebView>().and_then(WebViewExt::inspector).expect("a view has an inspector");
    inspector.connect_attach(|inspector| {
        inspector.detach();
        true
    });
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
    vbox.show_all();
    Ok(())
}

pub fn add_remote(window: &Window, chrome: &Webview, builder: WebviewBuilder<Wry>) -> tauri::Result<Webview> {
    // Not the window's size: that one includes the shadow.
    let room = container(window)?.allocation();
    let size = LogicalSize::new(room.width(), room.height());
    let view = window.add_child(builder.auto_resize(), LogicalPosition::new(0, 0), size)?;
    view.with_webview(|view| {
        // WebKit does not treat capturing the screen as a permission.
        WebViewExt::settings(&view.inner()).expect("a view has settings").set_enable_media_stream(false);
        pass_on_dropped_files(&view.inner());
        let profile = view.inner().website_data_manager().expect("a view has a profile");
        let folder = profile.base_data_directory().expect("a profile of a server has a folder");
        OPENED.with_borrow_mut(|opened| opened.insert(folder.as_str().into(), profile));
    })?;
    arrange(window, chrome)?;
    Ok(view)
}

/// Keeps the requests to our own server from the system's proxy, which could not pass them on. GNOME does so itself, but
/// on other desktops there is nothing to say so. All others still go through the proxy. WebKit remembers these settings
/// for the profile until the app ends, so this also takes them back when the proxy is gone.
pub async fn spare_proxies(view: &Webview) -> tauri::Result<()> {
    // This may have to download the settings first.
    let proxies = async_runtime::spawn_blocking(|| {
        ["http", "https"].map(|scheme| http::system_proxy(&format!("{scheme}://127.0.0.1")))
    });
    let [http, https] = proxies.await?;
    view.with_webview(|view| {
        let profile = view.inner().website_data_manager().expect("a view has a profile");
        let Some(http) = http else { return profile.set_network_proxy_settings(NetworkProxyMode::Default, None) };
        let mut settings = NetworkProxySettings::new(None, &["127.0.0.1"]);
        settings.add_proxy_for_scheme("http", &http);
        if let Some(https) = https {
            settings.add_proxy_for_scheme("https", &https);
        }
        profile.set_network_proxy_settings(NetworkProxyMode::Custom, Some(&mut settings));
    })
}

/// WebKitGTK hides dropped files from pages since 2.50.2 (https://bugs.webkit.org/show_bug.cgi?id=323277). So this
/// tells the script in src/dropped-files.ts about them, which gets them through a file input: WebKit asks which files
/// the user has chosen for it, and here are the answers.
fn pass_on_dropped_files(view: &WebView) {
    fn tell(view: &WebView, detail: &str, done: impl FnOnce() + 'static) {
        let script = format!("dispatchEvent(new CustomEvent('pika-drag', {{ detail: '{detail}' }}))");
        view.evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| done());
    }
    let is_over = Rc::new(Cell::new(false));
    let [dragged, dropped] = [(); 2].map(|()| Rc::<RefCell<Vec<String>>>::default());

    let (over, files) = (is_over.clone(), dragged.clone());
    view.connect_drag_motion(move |view, _, _, _, _| {
        if !over.replace(true) {
            files.take();
            tell(view, "start", || ());
        }
        false
    });
    // Comes before a drop as well.
    view.connect_drag_leave(move |_, _, _| is_over.set(false));
    let files = dragged.clone();
    view.connect_drag_data_received(move |view, drag, _, _, data, _, _| {
        let path = |uri| gio::File::for_uri(uri).path()?.to_str().map(String::from);
        let paths = data.uris().iter().filter_map(|uri| path(uri)).collect::<Vec<_>>();
        // A page can say of something that the user drags inside it that it is any file on the disk.
        if !paths.is_empty() && drag.drag_get_source_widget().is_none() {
            files.replace(paths);
            tell(view, "files", || ());
        }
    });
    let answers = dropped.clone();
    view.connect_drag_drop(move |view, _, _, _, _| {
        let files = dragged.take();
        if !files.is_empty() {
            dropped.replace(files);
            let dropped = dropped.clone();
            tell(view, "drop", move || drop(dropped.take()));
        }
        false
    });
    view.connect_run_file_chooser(move |_, request| {
        let files = answers.take();
        if !files.is_empty() {
            request.select_files(&files.iter().map(String::as_str).collect::<Vec<_>>());
        }
        !files.is_empty()
    });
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

pub fn present(window: &Window) -> tauri::Result<()> {
    let window = window.gtk_window()?;
    if !is_wayland() || !window.is_active() {
        raise(window.upcast_ref());
    }
    // They would stay behind the window.
    let toplevels = gtk::Window::list_toplevels().into_iter().filter(|widget| widget.is_visible());
    for dialog in toplevels.filter_map(|widget| widget.downcast::<gtk::Dialog>().ok()) {
        raise(dialog.upcast_ref());
    }
    Ok(())
}

fn raise(window: &gtk::Window) {
    // Wayland does not let apps raise their windows, but a window that appears comes to the front.
    if is_wayland() {
        window.hide();
    }
    if let Some(x_window) = window.window().and_downcast_ref::<X11Window>() {
        // The window manager compares this with the last time that the user did something in another window.
        x_window.set_user_time(x11_get_server_time(x_window));
    }
    window.present();
}

pub fn hide(window: &Window) -> tauri::Result<()> {
    let window = window.gtk_window()?;
    window.hide();
    // X11 forgets the size that a maximized window goes back to, so `restore` starts over. See there.
    if !is_wayland() {
        window.unmaximize();
    }
    Ok(())
}

/// Nothing while the window fills the screen.
pub fn bounds(window: &Window) -> tauri::Result<Option<Bounds>> {
    let window = window.gtk_window()?;
    let filling = gdk::WindowState::MAXIMIZED | gdk::WindowState::FULLSCREEN;
    if window.window().is_none_or(|window| window.state().intersects(filling)) {
        return Ok(None);
    }
    // Tauri would count the shadow as well.
    Ok(Some(Bounds { position: (!is_wayland()).then(|| window.position()), size: window.size() }))
}

pub fn restore(window: &Window, WindowState { bounds, maximized }: WindowState) -> tauri::Result<()> {
    let gtk_window = window.gtk_window()?;
    // On X11, a window that was hidden while maximized keeps telling that it has no shadow. The window manager would
    // take the room for the shadow as a part of the window.
    if let Some(x_window) = gtk_window.window().filter(|_| !is_wayland()) {
        let shadow = (x_window.width() - gtk_window.size().0) / 2;
        x_window.set_shadow_width(shadow, shadow, shadow, shadow);
    }
    if let Some(Bounds { position, size }) = bounds {
        gtk_window.resize(size.0, size.1);
        if let Some(position) = position
            && super::is_reachable(window, position, size.0)?
        {
            gtk_window.move_(position.0, position.1);
        }
    }
    if maximized {
        gtk_window.maximize();
    }
    Ok(())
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

/// Answers whether the user agrees.
pub async fn ask(app: &AppHandle, text: String, yes: &'static str, no: Option<&'static str>) -> bool {
    let (sender, answer) = oneshot::channel();
    let shown = on_main(app, move |_| {
        // With a parent, it would disappear together with the window.
        let (parent, flags) = (None::<&gtk::Window>, DialogFlags::empty());
        let dialog = MessageDialog::new(parent, flags, MessageType::Info, ButtonsType::None, &text);
        dialog.set_title(APP_NAME);
        if let Some(no) = no {
            dialog.add_button(no, ResponseType::Cancel);
        }
        dialog.add_button(yes, ResponseType::Accept);
        dialog.set_default_response(ResponseType::Accept);
        MainContext::default().spawn_local(async move {
            let response = dialog.run_future().await;
            dialog.close();
            let _ = sender.send(response == ResponseType::Accept);
        });
        Ok(())
    });
    log_error("dialog", shown.await);
    answer.await.unwrap_or(false)
}

/// Answers with nothing if the user cancels.
pub fn ask_where_to_save(
    app: &AppHandle,
    folder: &Path,
    name: &str,
) -> tauri::Result<oneshot::Receiver<Option<PathBuf>>> {
    let window = super::window(app)?.gtk_window()?;
    let dialog = FileChooserNative::new(None, Some(&window), FileChooserAction::Save, None, None);
    dialog.set_modal(true);
    dialog.set_do_overwrite_confirmation(true);
    dialog.set_current_folder(folder);
    dialog.set_current_name(name);
    let (sender, receiver) = oneshot::channel();
    let answer = Cell::new(Some((sender, dialog.clone())));
    // The handler keeps the dialog alive until the user has answered.
    dialog.connect_response(move |_, response| {
        if let Some((sender, dialog)) = answer.take() {
            let _ = sender.send(dialog.filename().filter(|_| response == ResponseType::Accept));
        }
    });
    dialog.show();
    Ok(receiver)
}
