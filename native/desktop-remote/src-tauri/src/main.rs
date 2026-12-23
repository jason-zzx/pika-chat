#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod connection;
mod http;
mod logger;
mod page;
mod shell;
mod theme;
mod views;

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|view| shell::on_incident(view, views::Incident::Crashed));
    builder
        .manage(http::client())
        .invoke_handler(tauri::generate_handler![
            connection::connect,
            connection::list_servers,
            connection::remove_server,
            connection::return_to_server,
            connection::save_server,
            connection::select_server,
            http::check_server,
            page::page_open_servers,
            page::page_set_temporary_topic,
            page::page_show_server_menu,
            page::page_theme,
            page::page_zoom,
            shell::close_menu,
            shell::open_servers,
            shell::set_shell_theme,
            shell::shell_ready,
            shell::shell_shown,
            shell::titlebar_state,
            shell::window_control,
        ])
        .on_window_event(shell::on_window_event)
        .setup(|app| {
            logger::start(app.handle())?;
            Ok(shell::start(app.handle())?)
        })
        .run(tauri::generate_context!())
        .expect("failed to start");
}
