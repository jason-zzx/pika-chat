fn main() {
    // Listing the commands makes each one need a permission: the shell view gets its own from
    // capabilities/shell.json, server pages get theirs in src/page.rs.
    let commands = &[
        "check_for_updates",
        "check_server",
        "close_menu",
        "connect",
        "developer_mode",
        "list_servers",
        "open_dev_tools",
        "open_log",
        "open_servers",
        "page_cancel_oauth",
        "page_check_for_updates",
        "page_clear_storage",
        "page_clear_tracked_generations",
        "page_open_dev_tools",
        "page_open_log",
        "page_open_oauth",
        "page_open_servers",
        "page_prepare_oauth",
        "page_set_close_action",
        "page_set_developer_mode",
        "page_set_hotkey",
        "page_set_notifications_enabled",
        "page_set_temporary_topic",
        "page_settings",
        "page_show_server_menu",
        "page_storage_usage",
        "page_theme",
        "page_track_generation",
        "page_zoom",
        "remove_server",
        "return_to_server",
        "save_server",
        "select_server",
        "set_developer_mode",
        "set_shell_theme",
        "shell_ready",
        "shell_shown",
        "titlebar_state",
        "window_control",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri build script failed");
}
