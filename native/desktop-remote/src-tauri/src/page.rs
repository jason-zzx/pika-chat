//! What a server page may ask of the shell (src/remote-bridge.ts).

use serde_json::json;
use tauri::{Webview, ipc::CapabilityBuilder};

use crate::{
    config::Server,
    shell::{self, Anchor, CommandResult, ServersPage},
    theme::PageTheme,
};

/// Lets pages of this server, in any server view, use the commands below and nothing else.
pub fn capability(server: &Server) -> CapabilityBuilder {
    CapabilityBuilder::new(format!("server {}", server.url))
        .local(false)
        .remote(server.url.to_pattern())
        .webview("remote-*")
        .permission("allow-page-open-servers")
        .permission("allow-page-show-server-menu")
        .permission("allow-page-theme")
}

pub fn script(server: &Server) -> String {
    let argument = json!({ "origin": server.url, "platform": shell::PLATFORM, "serverName": server.name });
    format!("((__PIKA__) => {{ {} }})({argument});", include_str!("../../dist/remote-bridge.js"))
}

#[tauri::command]
pub async fn page_theme(webview: Webview, theme: PageTheme) -> CommandResult {
    shell::from_page(webview, move |app| shell::report_theme(app, theme)).await
}

#[tauri::command]
pub async fn page_show_server_menu(webview: Webview, anchor: Anchor) -> CommandResult {
    shell::from_page(webview, move |app| shell::show_menu(app, anchor)).await
}

#[tauri::command]
pub async fn page_open_servers(webview: Webview, screen: ServersPage) -> CommandResult {
    shell::from_page(webview, move |app| shell::show_page(app, screen.query())).await
}
