//! The tray icon with its menu, and the menu bar of macOS.

#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{
    AppHandle, Wry, include_image,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
};
use uuid::Uuid;

use crate::{
    config::THIS_COMPUTER,
    connection,
    i18n::STRINGS,
    logger,
    shell::{self, APP_NAME, LOCAL, ServersPage, log_error, state},
    updates, window,
};

const TRAY: &str = if LOCAL { "pika-chat" } else { "pika-chat-remote" };

pub fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    let builder = TrayIconBuilder::with_id(TRAY).tooltip(APP_NAME).menu(&tray_menu(app)?);
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(include_image!("../../desktop/assets/trayTemplate@2x.png"));
    // Elsewhere the menu belongs to the right button.
    #[cfg(not(target_os = "macos"))]
    let builder = builder
        .icon(if LOCAL { include_image!("icons/local/tray.png") } else { include_image!("icons/tray.png") })
        // The name of the icon in the settings of KDE. macOS would show it in the menu bar.
        .title(APP_NAME)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                log_error("tray", window::toggle(tray.app_handle()));
            }
        });
    builder.build(app)?;
    Ok(())
}

pub fn remove_tray(app: &AppHandle) {
    app.remove_tray_by_id(TRAY);
}

/// Brings the tray's menu in line with the servers, the connection and the window.
pub fn refresh(app: &AppHandle) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY) else { return Ok(()) };
    tray.set_menu(Some(tray_menu(app)?))
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let (servers, active, is_visible, developer_mode) = {
        let shell = state(app);
        let is_visible = shell.visible == Some(true);
        (shell.config.servers.clone(), shell.active_server_id(), is_visible, shell.config.developer_mode)
    };
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let switch = Submenu::new(app, STRINGS.switch_server, LOCAL || !servers.is_empty())?;
    // A single `&` would underline the next letter.
    let servers = servers.into_iter().map(|server| (server.id, server.name.replace('&', "&&")));
    let this_computer = LOCAL.then(|| (THIS_COMPUTER, STRINGS.this_computer.to_owned()));
    for (id, name) in this_computer.into_iter().chain(servers) {
        switch.append(&CheckMenuItem::with_id(app, id, name, true, active == Some(id), None::<&str>)?)?;
    }
    let menu = Menu::with_items(
        app,
        &[
            &item("show-or-hide", if is_visible { &STRINGS.hide } else { &STRINGS.show })?,
            &PredefinedMenuItem::separator(app)?,
            &switch,
            &item("servers", STRINGS.servers)?,
            &item("updates", STRINGS.check_for_updates)?,
        ],
    )?;
    if developer_mode {
        menu.append_items(&[
            &PredefinedMenuItem::separator(app)?,
            &item("dev-tools", STRINGS.open_dev_tools)?,
            &item("log", STRINGS.open_log)?,
        ])?;
    }
    menu.append_items(&[&PredefinedMenuItem::separator(app)?, &item("quit", STRINGS.quit)?])?;
    Ok(menu)
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let result = match event.id().as_ref() {
        "show-or-hide" => window::show_or_hide(app),
        "servers" => window::present(app).and_then(|()| shell::show_page(app, ServersPage::List.query())),
        "updates" => {
            updates::start(app);
            Ok(())
        }
        "dev-tools" => window::present(app).and_then(|()| shell::show_dev_tools(app)),
        "log" => logger::reveal(app),
        "quit" => window::quit(app),
        id => match Uuid::parse_str(id) {
            Ok(server) => window::present(app).and_then(|()| connection::select(app, server)),
            // One of the shortcuts in the menu bar of macOS.
            Err(_) => shell::press(app, id),
        },
    };
    log_error("menu", result);
}

/// Has the shortcuts that the pages handle themselves on the other systems. Without the edit menu, the pages would not
/// even get those for copying and pasting.
#[cfg(target_os = "macos")]
pub fn menu_bar(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let text = &STRINGS.menu_bar;
    let item = |id: &str, text: &str, key: Option<&str>| MenuItem::with_id(app, id, text, true, key);
    let separator = PredefinedMenuItem::separator(app)?;
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                APP_NAME,
                true,
                &[
                    &PredefinedMenuItem::about(app, None, None)?,
                    &separator,
                    &PredefinedMenuItem::services(app, None)?,
                    &separator,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &separator,
                    // The system's own item would end the app at once, without deleting a temporary chat.
                    &item("quit", &format!("{} {APP_NAME}", STRINGS.quit), Some("Cmd+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text.file,
                true,
                &[
                    &item("servers", STRINGS.servers, Some("Cmd+Shift+L"))?,
                    &item("updates", STRINGS.check_for_updates, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text.edit,
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &separator,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text.view,
                true,
                &[
                    &item("back", text.back, Some("Cmd+["))?,
                    &item("R", text.reload, Some("Cmd+R"))?,
                    &separator,
                    &item("=", text.zoom_in, Some("Cmd+="))?,
                    &item("-", text.zoom_out, Some("Cmd+-"))?,
                    &item("0", text.reset_zoom, Some("Cmd+0"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text.window,
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                    &separator,
                    &PredefinedMenuItem::close_window(app, None)?,
                ],
            )?,
        ],
    )
}
