use std::time::Duration;

use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::config::ServerUrl;

pub fn client() -> Client {
    Client::new()
}

#[derive(Serialize)]
pub struct Health {
    ok: bool,
    body: Option<Value>,
}

/// None when the server cannot be reached; native/shell-ui decides what an answer means.
#[tauri::command]
pub async fn check_server(client: State<'_, Client>, url: ServerUrl) -> Result<Option<Health>, String> {
    let request = client.get(format!("{url}/api/health")).timeout(Duration::from_secs(5));
    let Ok(response) = request.send().await else { return Ok(None) };
    Ok(Some(Health { ok: response.status().is_success(), body: response.json().await.ok() }))
}
