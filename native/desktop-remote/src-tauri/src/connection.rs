//! The server whose page lies below the shell view: connecting to it, leaving it, and what happens to its view.

use std::{
    io,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{
    AppHandle, Manager, Url, Webview, async_runtime,
    webview::{
        Cookie,
        cookie::{SameSite, time},
    },
};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

use crate::{
    config::{Server, ServerId, ServerUrl, THIS_COMPUTER},
    http, local, menus,
    oauth::SignIn,
    page::{self, Zoom},
    shell::{self, CommandResult, LOCAL, Screen, ServersPage, on_main, state},
    theme::PageTheme,
    views::{self, Incident},
    watcher::Tracked,
};

/// How long a server may take to show its page.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const THEME_COOKIE: &str = "pika_theme";
const CONNECT_LOCAL: &str = "?connect=local";

pub struct Remote {
    pub view: Webview,
    pub server_id: Uuid,
    pub url: ServerUrl,
    /// Which attempt to connect opened the view. Whatever belongs to another one comes too late.
    attempt: u32,
    /// Completes `connect`, with the first message from the server's page. "Load finished" events would not do: they
    /// also report failed loads.
    arrival: Option<oneshot::Sender<()>>,
    connected_since: u64,
    pub temporary_topic: Option<String>,
    pub tracked: Tracked,
    pub sign_in: Option<SignIn>,
    crashed: Option<Instant>,
}

impl Remote {
    pub fn is_connected(&self) -> bool {
        self.arrival.is_none()
    }
}

/// Whether a process crashed twice in a short time, so that reloading its page does not help.
pub fn crashed_again(last: &mut Option<Instant>) -> bool {
    last.replace(Instant::now()).is_some_and(|last| last.elapsed() < Duration::from_secs(10))
}

/// Completes when the server's page has arrived. Fails when it does not, or when something else is wanted by then.
#[tauri::command]
pub async fn connect(app: AppHandle, id: ServerId) -> CommandResult {
    let (attempt, previous) = on_main(&app, move |app| {
        let mut shell = state(app);
        shell.attempts += 1;
        shell.connect_error = None;
        log::info!("attempt {} connects to {id}", shell.attempts);
        Ok((shell.attempts, shell.remote.take()))
    })
    .await?;
    let Err(error) = open_page_of(&app, id.0, attempt, previous).await else { return Ok(()) };
    let reason = error.clone();
    on_main(&app, move |app| lose(app, attempt, reason)).await?;
    Err(error)
}

async fn open_page_of(app: &AppHandle, id: Uuid, attempt: u32, previous: Option<Remote>) -> CommandResult {
    if let Some(remote) = previous {
        leave(app, remote).await?;
    }
    if LOCAL && id == THIS_COMPUTER {
        local::start(app).await.map_err(|error| error.to_string())?;
    }
    #[cfg(windows)]
    views::profile_released(app, id).await.map_err(|error| error.to_string())?;
    let (sender, arrival) = oneshot::channel();
    let (view, url, theme) = on_main(app, move |app| open(app, id, attempt, sender)).await?;
    let page = url.to_url();
    let (seeded, server) = (view.clone(), url.clone());
    async_runtime::spawn_blocking(move || seed_theme(&seeded, &url, theme)).await.map_err(|error| error.to_string())?;
    if LOCAL && id == THIS_COMPUTER {
        // The other systems never send requests to this computer through a proxy.
        #[cfg(target_os = "linux")]
        views::spare_proxies(&view).await.map_err(|error| error.to_string())?;
        local::sign_in(&view, &server).await.map_err(|error| error.to_string())?;
    }
    on_main(app, move |app| {
        let linked = {
            let mut shell = state(app);
            if shell.attempts != attempt {
                return Err(io::Error::other("gave up").into());
            }
            shell.linked_page.take().filter(|linked| linked.origin() == page.origin())
        };
        view.navigate(linked.unwrap_or(page))
    })
    .await?;
    match timeout(CONNECT_TIMEOUT, arrival).await {
        Ok(arrival) => arrival.map_err(|_| "gave up".into()),
        Err(_) => Err("The page did not load in time.".into()),
    }
}

fn open(
    app: &AppHandle,
    id: Uuid,
    attempt: u32,
    arrival: oneshot::Sender<()>,
) -> tauri::Result<(Webview, ServerUrl, String)> {
    let (server, background, theme, connected_since, is_new) = {
        let mut shell = state(app);
        if shell.attempts != attempt {
            return Err(io::Error::other("gave up").into());
        }
        let server = shell.config.server(id).ok_or_else(|| io::Error::other("unknown server"))?;
        let connected_since = if shell.config.last_server_id == Some(ServerId(id)) {
            shell.config.connected_since
        } else {
            SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as u64)
        };
        let is_new = shell.allowed.insert(server.url.clone());
        (server, shell.shell_theme.background(), shell.theme_cookie(), connected_since, is_new)
    };
    if is_new {
        app.add_capability(page::capability(&server))?;
    }
    let view = views::open_remote(app, &server, connected_since, background)?;
    let url = server.url.clone();
    state(app).remote = Some(Remote {
        view: view.clone(),
        server_id: id,
        url: server.url,
        attempt,
        arrival: Some(arrival),
        connected_since,
        temporary_topic: None,
        tracked: Tracked::new(),
        sign_in: None,
        crashed: None,
    });
    Ok((view, url, theme))
}

/// A server that was never opened here has no theme cookie, so its sign-in page would show the web app's default. Give
/// it the shell's appearance. After signing in, the account's own preference replaces it.
fn seed_theme(view: &Webview, url: &ServerUrl, theme: String) {
    if view.cookies().is_ok_and(|cookies| cookies.iter().any(|cookie| cookie.name() == THEME_COOKIE)) {
        return;
    }
    let cookie = Cookie::build((THEME_COOKIE, theme))
        .domain(url.cookie_domain())
        .path("/")
        .same_site(SameSite::Lax)
        .max_age(time::Duration::days(365));
    shell::log_error("theme cookie", view.set_cookie(cookie.build()));
}

/// Closes a server view that is no longer wanted.
pub async fn leave(app: &AppHandle, remote: Remote) -> CommandResult {
    if let Some(deletion) = delete_temporary_topic(&remote).await {
        async_runtime::spawn(deletion);
    }
    on_main(app, move |app| {
        menus::refresh(app)?;
        remote.view.close()
    })
    .await
}

/// Reads the cookies for deleting the page's temporary chat, for which the view must still be open, and returns the
/// request. If that fails, the server deletes the chat in the end.
pub async fn delete_temporary_topic(remote: &Remote) -> Option<impl Future<Output = ()> + use<>> {
    let url = remote.url.at(&["api", "topics", remote.temporary_topic.as_ref()?]);
    let cookie = http::cookie_header(&remote.view, &url).await;
    Some(async move { shell::log_error("temporary chat", http::delete(url, cookie).await) })
}

/// Drops a server view that has not connected yet, so that it can no longer take over the window.
pub fn cancel(app: &AppHandle) -> tauri::Result<()> {
    let pending = {
        let mut shell = state(app);
        if shell.remote.as_ref().is_some_and(Remote::is_connected) {
            return Ok(());
        }
        shell.attempts += 1;
        shell.remote.take()
    };
    pending.map_or(Ok(()), |remote| remote.view.close())
}

pub fn on_incident(view: &Webview, incident: Incident) -> tauri::Result<()> {
    let app = view.app_handle();
    let (attempt, reloads) = {
        let mut shell = state(app);
        let Some(remote) = shell.remote.as_mut().filter(|remote| remote.view.label() == view.label()) else {
            return Ok(());
        };
        (remote.attempt, matches!(incident, Incident::Crashed) && !crashed_again(&mut remote.crashed))
    };
    if reloads {
        return view.reload();
    }
    let reason = match incident {
        Incident::Crashed => "The page keeps crashing.",
        Incident::Unreachable => "The page did not load.",
    };
    lose(app, attempt, reason.into())
}

/// The page of our own server wants to go to its sign-in page, but only the shell can sign in there. So this connects
/// once more, unless the shell has only just signed in, or shows something else.
pub fn signed_out(app: &AppHandle) -> tauri::Result<()> {
    let (attempt, connects) = {
        let shell = state(app);
        let Some(remote) = shell.remote.as_ref().filter(|remote| remote.server_id == THIS_COMPUTER) else {
            return Ok(());
        };
        let page = match &shell.screen {
            Screen::Page(page) => Some(page.as_str()),
            _ => None,
        };
        // It is about to connect.
        if remote.is_connected() && page == Some(CONNECT_LOCAL) {
            return Ok(());
        }
        (remote.attempt, remote.is_connected() && page.is_none())
    };
    if connects {
        log::info!("attempt {attempt} is no longer signed in");
        return shell::show_page(app, CONNECT_LOCAL);
    }
    lose(app, attempt, "The local server does not keep you signed in.".into())
}

/// Gives up a server that cannot be reached, or whose page does not load or keeps crashing. When it is about to connect,
/// `connect` then fails and comes here once more, but the first reason counts.
fn lose(app: &AppHandle, attempt: u32, reason: String) -> tauri::Result<()> {
    let (remote, is_visible) = {
        let mut shell = state(app);
        if shell.attempts != attempt {
            return Ok(());
        }
        if shell.connect_error.is_none() {
            log::warn!("attempt {attempt} has failed: {reason}");
            shell.connect_error = Some(reason);
        }
        let Some(remote) = shell.remote.take() else { return Ok(()) };
        (remote, !matches!(shell.screen, Screen::Page(_)))
    };
    let id = ServerId(remote.server_id);
    let handle = app.clone();
    async_runtime::spawn(async move { shell::log_error("lost server", leave(&handle, remote).await) });
    // A shell page that waits for the connection shows the error itself, once `connect` has failed.
    if is_visible { shell::show_page(app, format!("?failed={id}")) } else { Ok(()) }
}

pub fn report_theme(app: &AppHandle, theme: PageTheme) -> tauri::Result<()> {
    let arrival = {
        let mut shell = state(app);
        let shell = &mut *shell;
        let Some(remote) = &mut shell.remote else { return Ok(()) };
        let arrival = remote.arrival.take();
        let appearance = theme.appearance().filter(|appearance| *appearance != shell.config.appearance);
        shell.server_theme = theme.colors;
        if arrival.is_some() {
            log::info!("attempt {} is connected", remote.attempt);
        }
        if arrival.is_some() || appearance.is_some() {
            shell.config.last_server_id = Some(ServerId(remote.server_id));
            shell.config.connected_since = remote.connected_since;
            shell.config.appearance = appearance.unwrap_or_else(|| shell.config.appearance.clone());
            shell.save()?;
        }
        arrival
    };
    let Some(arrival) = arrival else { return shell::repaint(app) };
    let _ = arrival.send(());
    shell::uncover(app)
}

/// Zooms the server's pages in Electron's steps, and remembers it for the server.
pub fn zoom(app: &AppHandle, zoom: Zoom) -> tauri::Result<()> {
    let (view, factor) = {
        let mut shell = state(app);
        let shell = &mut *shell;
        let Some(remote) = &shell.remote else { return Ok(()) };
        let id = remote.server_id;
        let level = if id == THIS_COMPUTER {
            Some(&mut shell.config.local_zoom)
        } else {
            shell.config.servers.iter_mut().find(|server| server.id == id).map(|server| &mut server.zoom)
        };
        let Some(level) = level else { return Ok(()) };
        *level = match zoom {
            Zoom::In => (*level + 0.5).min(8.5),
            Zoom::Out => (*level - 0.5).max(-7.5),
            Zoom::Reset => 0.0,
        };
        shell.save()?;
        let factor = shell.config.server(id).map_or(1.0, |server| server.zoom_factor());
        (remote.view.clone(), factor)
    };
    view.set_zoom(factor)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerList {
    servers: Vec<Server>,
    last_server_id: Option<ServerId>,
    active_server_id: Option<ServerId>,
}

/// Also how the shell pages leave a connection attempt: every way back goes through here or `return_to_server`.
#[tauri::command]
pub async fn list_servers(app: AppHandle) -> CommandResult<ServerList> {
    on_main(&app, |app| {
        cancel(app)?;
        let shell = state(app);
        Ok(ServerList {
            servers: shell.config.servers.clone(),
            last_server_id: shell.config.last_server_id,
            active_server_id: shell.active_server_id().map(ServerId),
        })
    })
    .await
}

/// A new address makes it a new server, with a sign-in of its own: cookies do not tell the ports of a host apart, so
/// the old ones would go to the new address.
#[tauri::command]
pub async fn save_server(app: AppHandle, id: Option<Uuid>, name: String, url: ServerUrl) -> CommandResult<Server> {
    let (server, outdated) = on_main(&app, move |app| {
        let name = Some(name.trim()).filter(|name| !name.is_empty()).map_or_else(|| url.host(), str::to_owned);
        let mut shell = state(app);
        let shell = &mut *shell;
        let Some(server) = shell.config.servers.iter_mut().find(|server| Some(server.id) == id) else {
            let server = Server { id: Uuid::new_v4(), name, url, zoom: 0.0 };
            shell.config.servers.push(server.clone());
            shell.save()?;
            return Ok((server, None));
        };
        server.name = name;
        let outdated = (server.url != url).then(|| std::mem::replace(&mut server.id, Uuid::new_v4()));
        server.url = url;
        let server = server.clone();
        if let Some(outdated) = outdated {
            shell.config.removed_servers.push(outdated);
            if shell.config.last_server_id == Some(ServerId(outdated)) {
                shell.config.last_server_id = Some(ServerId(server.id));
            }
        }
        shell.save()?;
        Ok((server, outdated))
    })
    .await?;
    on_main(&app, menus::refresh).await?;
    if let Some(id) = outdated {
        forget(&app, id).await?;
    }
    Ok(server)
}

#[tauri::command]
pub async fn remove_server(app: AppHandle, id: Uuid) -> CommandResult {
    on_main(&app, move |app| {
        {
            let mut shell = state(app);
            shell.config.servers.retain(|server| server.id != id);
            shell.config.last_server_id.take_if(|last| last.0 == id);
            shell.config.removed_servers.push(id);
            shell.save()?;
        }
        menus::refresh(app)
    })
    .await?;
    forget(&app, id).await
}

/// Closes a removed server and deletes its cookies and site data. The files may still be in use, or be written once
/// more, so the next start repeats the deletion.
async fn forget(app: &AppHandle, id: Uuid) -> CommandResult {
    let open = on_main(app, move |app| Ok(state(app).remote.take_if(|remote| remote.server_id == id))).await?;
    if let Some(remote) = open {
        leave(app, remote).await?;
    }
    if let Err(error) = views::remove_profile(app, id).await {
        log::info!("the site data of {id} stays until the next start: {error}");
    }
    Ok(())
}

#[tauri::command]
pub async fn return_to_server(app: AppHandle) -> CommandResult {
    on_main(&app, |app| {
        cancel(app)?;
        if state(app).remote.is_none() {
            return shell::show_page(app, ServersPage::List.query());
        }
        shell::uncover(app)
    })
    .await
}

/// Goes to a page of the current server. One of another server changes nothing.
pub fn open_page(app: &AppHandle, page: Url) -> tauri::Result<()> {
    let view = {
        let shell = state(app);
        let remote = shell.remote.as_ref().filter(|remote| remote.is_connected() && remote.url.is_origin_of(&page));
        let Some(remote) = remote else { return Ok(()) };
        remote.view.clone()
    };
    shell::uncover(app)?;
    view.navigate(page)
}

pub fn select(app: &AppHandle, id: Uuid) -> tauri::Result<()> {
    if state(app).active_server_id() == Some(id) {
        return shell::uncover(app);
    }
    shell::show_page(app, format!("?connect={}", ServerId(id)))
}

#[tauri::command]
pub async fn select_server(app: AppHandle, id: ServerId) -> CommandResult {
    on_main(&app, move |app| select(app, id.0)).await
}
