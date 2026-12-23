#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod http;
mod page;
mod shell;
mod theme;
mod views;

fn main() {
    tauri::Builder::default()
        .manage(http::client())
        .invoke_handler(tauri::generate_handler![
            http::check_server,
            page::page_open_servers,
            page::page_show_server_menu,
            page::page_theme,
            shell::close_menu,
            shell::connect,
            shell::list_servers,
            shell::open_servers,
            shell::remove_server,
            shell::return_to_server,
            shell::save_server,
            shell::select_server,
            shell::set_shell_theme,
            shell::shell_ready,
            shell::shell_shown,
            shell::titlebar_state,
            shell::window_control,
        ])
        .on_window_event(shell::on_window_event)
        .setup(|app| Ok(shell::start(app.handle())?))
        .run(tauri::generate_context!())
        .expect("failed to start");
}
