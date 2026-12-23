//! Follows the turns the page registered and posts their notifications, so nothing depends on
//! page timers while the window is hidden.

use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    thread,
    time::Duration,
};

use serde::Deserialize;
use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::toast;

const POLL: Duration = Duration::from_secs(10);

/// Generation id -> approvals already announced.
#[derive(Default)]
pub struct Tracked(pub Mutex<HashMap<String, HashSet<String>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Generation {
    status: String,
    topic_id: Option<String>,
    #[serde(default)]
    pending_approval_ids: Vec<String>,
    target_deleted: bool,
}

#[derive(Deserialize)]
struct GenerationResponse {
    generation: Generation,
}

/// Also the source of the assistant id for the link: a finished generation no longer carries one.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Topic {
    title: String,
    assistant_id: String,
}

enum Fetched<T> {
    Found(T),
    /// The server answered that there is nothing to follow (deleted, signed out).
    Gone,
    /// Offline or a server error: ask again later.
    Retry,
}

fn fetch<T: for<'de> Deserialize<'de>>(window: &WebviewWindow, server: &str, path: &str) -> Fetched<T> {
    let Ok(url) = Url::parse(&format!("{server}{path}")) else { return Fetched::Gone };
    let Ok(cookies) = window.cookies_for_url(url.clone()) else { return Fetched::Retry };
    let cookie = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
    match ureq::get(url.as_str()).header("cookie", cookie).call() {
        Ok(mut response) => response.body_mut().read_json().map_or(Fetched::Retry, Fetched::Found),
        Err(ureq::Error::StatusCode(400..=499)) => Fetched::Gone,
        Err(_) => Fetched::Retry,
    }
}

/// Handles one turn; true when there is nothing left to follow.
fn check(app: &AppHandle, window: &WebviewWindow, server: &str, id: &str) -> bool {
    let generation = match fetch::<GenerationResponse>(window, server, &format!("/api/chat/generations/{id}")) {
        Fetched::Found(response) => response.generation,
        Fetched::Retry => return false,
        Fetched::Gone => return true,
    };
    let ended = !matches!(generation.status.as_str(), "queued" | "running" | "stopping");
    let body = match generation.status.as_str() {
        "completed" => "Reply finished",
        "failed" | "interrupted" => "Reply failed",
        "stopped" => return true,
        _ => {
            let tracked = app.state::<Tracked>();
            let tracked = tracked.0.lock().expect("tracked");
            let announced = tracked.get(id);
            if generation.pending_approval_ids.iter().all(|approval| announced.is_none_or(|seen| seen.contains(approval))) {
                return false;
            }
            "Waiting for your approval"
        }
    };
    let in_front = window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false);
    if !in_front && !generation.target_deleted {
        let Some(topic_id) = generation.topic_id else { return ended };
        let topic = match fetch::<Topic>(window, server, &format!("/api/topics/{topic_id}")) {
            Fetched::Found(topic) => topic,
            Fetched::Retry => return false,
            Fetched::Gone => return true,
        };
        // Switching servers clears the map while these requests are in flight.
        if !app.state::<Tracked>().0.lock().expect("tracked").contains_key(id) {
            return true;
        }
        toast::show(app, &topic.title, body, format!("{server}/assistant/{}/{topic_id}", topic.assistant_id));
    }
    if let Some(announced) = app.state::<Tracked>().0.lock().expect("tracked").get_mut(id) {
        announced.extend(generation.pending_approval_ids);
    }
    ended
}

fn poll(app: &AppHandle) {
    let ids: Vec<String> = app.state::<Tracked>().0.lock().expect("tracked").keys().cloned().collect();
    let Some((server, window)) = crate::active_server(app) else { return };
    for id in ids {
        if check(app, &window, &server, &id) {
            app.state::<Tracked>().0.lock().expect("tracked").remove(&id);
        }
    }
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        loop {
            thread::sleep(POLL);
            if !app.state::<Tracked>().0.lock().expect("tracked").is_empty() {
                poll(&app);
            }
        }
    });
}
