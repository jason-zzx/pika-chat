//! What a server page may ask of the shell (src/remote-bridge.ts).

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{Manager, Webview, ipc::CapabilityBuilder};

use crate::{
    config::{CloseAction, Server, THIS_COMPUTER},
    connection, files,
    hotkey::{self, Hotkey},
    local, logger,
    shell::{self, Anchor, CommandResult, LOCAL, ServersPage},
    storage::{self, Category, Usage},
    theme::PageTheme,
    updates,
};

/// Lets pages of this server, in any server view, use the commands below and nothing else.
pub fn capability(server: &Server) -> CapabilityBuilder {
    CapabilityBuilder::new(format!("server {}", server.url))
        .local(false)
        .remote(server.url.to_pattern())
        .webview("remote-*")
        .permission("allow-page-cancel-oauth")
        .permission("allow-page-check-for-updates")
        .permission("allow-page-clear-storage")
        .permission("allow-page-clear-tracked-generations")
        .permission("allow-page-open-dev-tools")
        .permission("allow-page-open-local-data-folder")
        .permission("allow-page-open-log")
        .permission("allow-page-open-oauth")
        .permission("allow-page-open-servers")
        .permission("allow-page-prepare-oauth")
        .permission("allow-page-set-close-action")
        .permission("allow-page-set-developer-mode")
        .permission("allow-page-set-hotkey")
        .permission("allow-page-set-notifications-enabled")
        .permission("allow-page-set-temporary-topic")
        .permission("allow-page-settings")
        .permission("allow-page-show-server-menu")
        .permission("allow-page-storage-usage")
        .permission("allow-page-theme")
        .permission("allow-page-track-generation")
        .permission("allow-page-zoom")
}

pub fn script(server: &Server, connected_since: u64) -> String {
    let argument = json!({
        "origin": server.url,
        "platform": shell::PLATFORM,
        "serverName": server.name,
        "connectedSince": connected_since,
        "isFullApp": LOCAL,
        "isLocal": server.id == THIS_COMPUTER,
    });
    format!("((__PIKA__) => {{ {} }})({argument});", include_str!("../../dist/remote-bridge.js"))
}

#[tauri::command]
pub async fn page_theme(webview: Webview, theme: PageTheme) -> CommandResult {
    shell::from_page(webview, move |app| connection::report_theme(app, theme)).await
}

#[tauri::command]
pub async fn page_show_server_menu(webview: Webview, anchor: Anchor) -> CommandResult {
    shell::from_page(webview, move |app| shell::show_menu(app, anchor)).await
}

#[tauri::command]
pub async fn page_open_servers(webview: Webview, screen: ServersPage) -> CommandResult {
    shell::from_page(webview, move |app| shell::show_page(app, screen.query())).await
}

/// The id of a topic or a generation, as far as the shell needs to know: something to put into a path.
#[derive(Deserialize)]
#[serde(try_from = "String")]
pub struct Id(String);

impl TryFrom<String> for Id {
    type Error = &'static str;

    fn try_from(id: String) -> Result<Self, Self::Error> {
        (1..=64).contains(&id.len()).then_some(Self(id)).ok_or("expected an id")
    }
}

#[tauri::command]
pub async fn page_set_temporary_topic(webview: Webview, id: Option<Id>) -> CommandResult {
    shell::from_page(webview, move |app| {
        if let Some(remote) = &mut shell::state(app).remote {
            remote.temporary_topic = id.map(|id| id.0);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn page_track_generation(webview: Webview, id: Id) -> CommandResult {
    shell::from_page(webview, move |app| {
        if let Some(remote) = &mut shell::state(app).remote {
            remote.tracked.entry(id.0).or_insert_with(|| Some(HashSet::new()));
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn page_clear_tracked_generations(webview: Webview) -> CommandResult {
    shell::from_page(webview, |app| {
        if let Some(remote) = &mut shell::state(app).remote {
            remote.tracked.clear();
        }
        Ok(())
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Zoom {
    In,
    Out,
    Reset,
}

#[tauri::command]
pub async fn page_zoom(webview: Webview, zoom: Zoom) -> CommandResult {
    shell::from_page(webview, move |app| connection::zoom(app, zoom)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    close_action: CloseAction,
    hotkey: Option<Hotkey>,
    notifications_enabled: bool,
    developer_mode: bool,
}

#[tauri::command]
pub async fn page_settings(webview: Webview) -> CommandResult<Settings> {
    shell::from_page(webview, |app| {
        let config = &shell::state(app).config;
        Ok(Settings {
            close_action: config.close_action,
            hotkey: config.hotkey.clone(),
            notifications_enabled: config.notifications_enabled,
            developer_mode: config.developer_mode,
        })
    })
    .await
}

#[tauri::command]
pub async fn page_set_close_action(webview: Webview, action: CloseAction) -> CommandResult {
    shell::from_page(webview, move |app| {
        let mut shell = shell::state(app);
        shell.config.close_action = action;
        shell.save()
    })
    .await
}

#[tauri::command]
pub async fn page_set_notifications_enabled(webview: Webview, enabled: bool) -> CommandResult {
    shell::from_page(webview, move |app| {
        let mut shell = shell::state(app);
        shell.config.notifications_enabled = enabled;
        shell.save()
    })
    .await
}

/// Answers whether the shortcut could be had.
#[tauri::command]
pub async fn page_set_hotkey(webview: Webview, hotkey: Option<Hotkey>) -> CommandResult<bool> {
    let app = webview.app_handle().clone();
    shell::from_page(webview, |_| Ok(())).await?;
    hotkey::replace(&app, hotkey).await
}

#[tauri::command]
pub async fn page_storage_usage(webview: Webview) -> CommandResult<Usage> {
    let app = webview.app_handle().clone();
    shell::from_page(webview, |_| Ok(())).await?;
    storage::measure(&app).map_err(|error| error.to_string())
}

/// Answers with what is left.
#[tauri::command]
pub async fn page_clear_storage(webview: Webview, category: Category) -> CommandResult<Usage> {
    let app = webview.app_handle().clone();
    shell::from_page(webview, |_| Ok(())).await?;
    storage::clear(&app, category).await?;
    storage::measure(&app).map_err(|error| error.to_string())
}

/// Answers once the user has read the outcome.
#[tauri::command]
pub async fn page_check_for_updates(webview: Webview) -> CommandResult {
    let app = webview.app_handle().clone();
    shell::from_page(webview, |_| Ok(())).await?;
    updates::check(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn page_set_developer_mode(webview: Webview, enabled: bool) -> CommandResult {
    shell::from_page(webview, move |app| shell::develop(app, enabled)).await
}

#[tauri::command]
pub async fn page_open_dev_tools(webview: Webview) -> CommandResult {
    shell::from_page(webview, shell::show_dev_tools).await
}

#[tauri::command]
pub async fn page_open_log(webview: Webview) -> CommandResult {
    shell::from_page(webview, logger::reveal).await
}

#[tauri::command]
pub async fn page_open_local_data_folder(webview: Webview) -> CommandResult {
    shell::from_page(webview, |app| Ok(files::open(local::dir(app)?)?)).await
}
