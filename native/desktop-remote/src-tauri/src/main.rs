#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod connection;
mod files;
mod hotkey;
mod http;
mod i18n;
mod local;
mod logger;
mod menus;
mod oauth;
mod page;
mod secrets;
mod shell;
mod storage;
mod theme;
mod toast;
mod updates;
mod views;
mod watcher;
mod window;

use shell::log_error;
use tauri::{AppHandle, RunEvent};

fn main() {
    let builder = tauri::Builder::default()
        // Comes first, so that a second instance ends before it does anything.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            // The user has started the app while it was running.
            let handle = app.clone();
            let open = move || log_error("start", toast::open(&handle, toast::linked_page(&handle, arguments)));
            log_error("start", app.run_on_main_thread(open));
        }));
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(menus::menu_bar)
        .on_web_content_process_terminate(|view| shell::on_incident(view, views::Incident::Crashed));
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(files::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            connection::connect,
            connection::list_servers,
            connection::remove_server,
            connection::return_to_server,
            connection::save_server,
            connection::select_server,
            http::check_server,
            local::local_error,
            local::open_local_log,
            oauth::page_cancel_oauth,
            oauth::page_open_oauth,
            oauth::page_prepare_oauth,
            page::page_check_for_updates,
            page::page_clear_storage,
            page::page_clear_tracked_generations,
            page::page_open_dev_tools,
            page::page_open_local_data_folder,
            page::page_open_log,
            page::page_open_servers,
            page::page_set_close_action,
            page::page_set_developer_mode,
            page::page_set_hotkey,
            page::page_set_notifications_enabled,
            page::page_set_temporary_topic,
            page::page_settings,
            page::page_show_server_menu,
            page::page_storage_usage,
            page::page_theme,
            page::page_track_generation,
            page::page_zoom,
            shell::close_menu,
            shell::developer_mode,
            shell::open_dev_tools,
            shell::open_log,
            shell::open_servers,
            shell::set_developer_mode,
            shell::set_shell_theme,
            shell::shell_ready,
            shell::shell_shown,
            shell::titlebar_state,
            updates::check_for_updates,
            window::window_control,
        ])
        .on_menu_event(menus::on_event)
        .on_window_event(window::on_event)
        .setup(|app| {
            logger::start(app.handle())?;
            files::clean_up(app.handle());
            shell::start(app.handle())?;
            watcher::start(app.handle());
            // Not every desktop has a place for it. Without it, starting the app again brings the window back.
            log_error("tray", menus::add_tray(app.handle()));
            Ok(hotkey::start(app.handle())?)
        })
        .build(tauri::generate_context!())
        .expect("failed to start")
        .run(on_event);
}

fn on_event(app: &AppHandle, event: RunEvent) {
    match event {
        // Without a code it does not come from `window::quit`.
        RunEvent::ExitRequested { code: None, api, .. } => {
            api.prevent_exit();
            log_error("quit", window::quit(app));
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => log_error("reopen", window::present(app)),
        _ => {}
    }
}
