//! Tells the user about replies while they are not looking at the page. The page only says which ones it follows; asking
//! the server about them is up to the shell.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use reqwest::{Client, cookie::Jar};
use serde::Deserialize;
use tauri::{AppHandle, async_runtime};
use tokio::time::{sleep, timeout};

use crate::{
    config::ServerUrl,
    http,
    i18n::STRINGS,
    shell::{CommandResult, Screen, log_error, on_main, state},
    toast::{self, Toast},
    views,
};

const ROUND: Duration = Duration::from_secs(10);
/// For all questions about one reply. Shorter than a round, so that rounds hardly ever overlap.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(8);

/// Replies, by the ids of their generations, with the approvals that the user has already heard about. None once a reply
/// has ended: a page that was offline until then reports it again.
pub type Tracked = HashMap<String, Option<HashSet<String>>>;

/// As in src/lib/schemas/generation.ts.
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Queued,
    Running,
    Stopping,
    Completed,
    Stopped,
    Failed,
    Interrupted,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Generation {
    status: Status,
    topic_id: Option<String>,
    #[serde(default)]
    pending_approval_ids: Vec<String>,
}

#[derive(Deserialize)]
struct GenerationAnswer {
    generation: Generation,
}

/// A generation that has ended no longer tells its assistant.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Topic {
    title: String,
    assistant_id: String,
}

impl Generation {
    fn is_over(&self) -> bool {
        !matches!(self.status, Status::Queued | Status::Running | Status::Stopping)
    }

    /// What the user should hear about.
    fn news(&self, known: &HashSet<String>) -> Option<&'static str> {
        match self.status {
            Status::Completed => Some(STRINGS.reply_finished),
            Status::Failed | Status::Interrupted => Some(STRINGS.reply_failed),
            // By the user.
            Status::Stopped => None,
            Status::Queued | Status::Running | Status::Stopping => {
                let has_new = self.pending_approval_ids.iter().any(|id| !known.contains(id));
                has_new.then_some(STRINGS.approval_needed)
            }
        }
    }
}

/// Takes note of an answer, so that the same is no news the next time. False if it is none by now, because an earlier
/// round took longer, or because the page no longer follows the reply.
fn note(tracked: &mut Tracked, id: &str, generation: Option<Generation>) -> bool {
    let Some(known) = tracked.get_mut(id).and_then(Option::as_mut) else { return false };
    match generation {
        Some(generation) if !generation.is_over() => {
            let heard = known.len();
            known.extend(generation.pending_approval_ids);
            known.len() > heard
        }
        Some(_) => tracked.insert(id.to_owned(), None).is_some(),
        None => tracked.remove(id).is_some(),
    }
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    async_runtime::spawn(async move {
        loop {
            let next = sleep(ROUND);
            ask_about_all(&app, false).await;
            next.await;
        }
    });
}

/// The user turns away from the page. They have seen the end of every reply that is over by now.
pub fn catch_up(app: &AppHandle) {
    let app = app.clone();
    async_runtime::spawn(async move { ask_about_all(&app, true).await });
}

async fn ask_about_all(app: &AppHandle, was_watching: bool) {
    let (view, server, tracked) = {
        let shell = state(app);
        let Some(remote) = &shell.remote else { return };
        let running = remote.tracked.iter().filter_map(|(id, known)| Some((id.clone(), known.clone()?)));
        (remote.view.clone(), remote.url.clone(), running.collect::<Vec<_>>())
    };
    if tracked.is_empty() {
        return;
    }
    let Some(jar) = http::cookies(&view, &server.to_url()).await.map(Arc::new) else { return };
    let client = http::client(&server.to_url());
    for (id, known) in tracked {
        let (app, client, server, jar) = (app.clone(), client.clone(), server.clone(), jar.clone());
        async_runtime::spawn(async move {
            // Without an answer, such as while offline, the next round asks again.
            let answer = ask(&client, &server, &jar, &id, &known, was_watching);
            if let Ok(Ok(answer)) = timeout(ANSWER_TIMEOUT, answer).await {
                log_error("notification", settle(&app, id, answer, was_watching).await);
            }
        });
    }
}

/// None when there is nothing to follow anymore: the topic is deleted, or the user has signed out.
async fn ask(
    client: &Client,
    server: &ServerUrl,
    jar: &Jar,
    id: &str,
    known: &HashSet<String>,
    was_watching: bool,
) -> reqwest::Result<Option<(Generation, Option<Toast>)>> {
    let url = server.at(&["api", "chat", "generations", id]);
    let Some(GenerationAnswer { generation }) = http::get(client, url, jar).await? else { return Ok(None) };
    let news = generation.news(known).filter(|_| !was_watching);
    let Some(body) = news else { return Ok(Some((generation, None))) };
    let Some(topic_id) = &generation.topic_id else { return Ok(None) };
    let url = server.at(&["api", "topics", topic_id]);
    let Some(Topic { title, assistant_id }) = http::get(client, url, jar).await? else { return Ok(None) };
    let page = server.at(&["assistant", &assistant_id, topic_id]);
    Ok(Some((generation, Some(Toast { title, body, page }))))
}

async fn settle(
    app: &AppHandle,
    id: String,
    answer: Option<(Generation, Option<Toast>)>,
    was_watching: bool,
) -> CommandResult {
    on_main(app, move |app| {
        let is_active = views::is_active(&views::window(app)?);
        let (generation, toast) = answer.unzip();
        // An approval still waits for the user, so that the next round reminds them.
        if was_watching && generation.as_ref().is_some_and(|generation| !generation.is_over()) {
            return Ok(());
        }
        let is_wanted = {
            let mut shell = state(app);
            let is_visible = is_active && matches!(shell.screen, Screen::Strip);
            let is_wanted = shell.config.notifications_enabled && !is_visible;
            // While asking, the user may have signed out or changed to another server.
            shell.remote.as_mut().is_some_and(|remote| note(&mut remote.tracked, &id, generation)) && is_wanted
        };
        if let Some(toast) = toast.flatten().filter(|_| is_wanted) {
            toast::show(app, toast);
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the user hears about in this round.
    fn round(tracked: &mut Tracked, status: Status, approvals: &[&str]) -> Option<&'static str> {
        let pending_approval_ids = approvals.iter().map(|id| (*id).to_owned()).collect();
        let generation = Generation { status, topic_id: None, pending_approval_ids };
        let news = generation.news(&tracked.get("g").cloned().flatten().unwrap_or_default());
        note(tracked, "g", Some(generation)).then_some(news).flatten()
    }

    fn tracked() -> Tracked {
        HashMap::from([("g".to_owned(), Some(HashSet::new()))])
    }

    #[test]
    fn every_approval_is_news_once() {
        let mut tracked = tracked();
        assert_eq!(round(&mut tracked, Status::Running, &[]), None);
        assert_eq!(round(&mut tracked, Status::Running, &["a", "b"]), Some(STRINGS.approval_needed));
        assert_eq!(round(&mut tracked, Status::Running, &["b"]), None);
        assert_eq!(round(&mut tracked, Status::Running, &["b", "c"]), Some(STRINGS.approval_needed));
        assert_eq!(round(&mut tracked, Status::Running, &["b", "c"]), None);
        assert_eq!(round(&mut tracked, Status::Completed, &[]), Some(STRINGS.reply_finished));
    }

    /// The computer may be too busy for one round to end before the next.
    #[test]
    fn rounds_that_overlap_tell_the_same_news_once() {
        for (status, approvals) in [(Status::Running, vec!["a".to_owned()]), (Status::Completed, Vec::new())] {
            let mut tracked = tracked();
            let answer = || Generation { status, topic_id: None, pending_approval_ids: approvals.clone() };
            assert!(answer().news(&HashSet::new()).is_some());
            assert!(note(&mut tracked, "g", Some(answer())));
            assert!(!note(&mut tracked, "g", Some(answer())));
        }
    }

    #[test]
    fn a_reply_ends_with_news_unless_the_user_stopped_it() {
        for (status, news) in [
            (Status::Completed, Some(STRINGS.reply_finished)),
            (Status::Failed, Some(STRINGS.reply_failed)),
            (Status::Interrupted, Some(STRINGS.reply_failed)),
            (Status::Stopped, None),
        ] {
            let mut tracked = tracked();
            assert_eq!(round(&mut tracked, status, &[]), news);
            assert_eq!(round(&mut tracked, status, &[]), None);
        }
    }

    #[test]
    fn nobody_hears_about_a_reply_that_is_no_longer_followed() {
        assert_eq!(round(&mut Tracked::new(), Status::Completed, &[]), None);
        let mut tracked = tracked();
        assert!(note(&mut tracked, "g", None));
        assert!(tracked.is_empty());
    }
}
