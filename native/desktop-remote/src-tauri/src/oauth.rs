//! Lets a page sign in to an MCP server with the user's own browser, which then comes back to a port on this computer.
//! The same as native/desktop/src/mcp-oauth.ts.

use std::{io, net::Ipv4Addr, time::Duration};

use httparse::{EMPTY_HEADER, Request, Status};
use serde::Deserialize;
use tauri::{AppHandle, Manager, Url, Webview};
use tauri_plugin_opener::open_url;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    select,
    sync::oneshot,
    task::JoinSet,
    time::timeout,
};

use crate::{
    i18n::STRINGS,
    shell::{CommandResult, from_page, on_main, state},
    window,
};

const TIMEOUT: Duration = Duration::from_secs(10 * 60);
const MAX_REQUEST_BYTES: usize = 16 * 1024;

/// A sign-in of the current page. Dropping it closes the port, and the page hears that nobody came.
pub enum SignIn {
    Prepared(TcpListener),
    Open(#[expect(dead_code)] oneshot::Sender<()>),
}

/// 32 random bytes, in base64.
fn is_id(text: &str) -> bool {
    text.len() == 43 && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

#[derive(Deserialize)]
#[serde(try_from = "String")]
pub struct RequestId(String);

impl TryFrom<String> for RequestId {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        if is_id(&text) { Ok(Self(text)) } else { Err("expected the id of a request") }
    }
}

#[derive(Deserialize)]
#[serde(try_from = "String")]
pub struct AuthorizationUrl(Url);

impl TryFrom<String> for AuthorizationUrl {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let is_plain = |url: &Url| url.username().is_empty() && url.password().is_none() && url.fragment().is_none();
        Url::parse(&text)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https") && is_plain(url))
            .map(Self)
            .ok_or("expected the address of a sign-in page")
    }
}

/// Answers with the port, which the server needs to know before it can start the sign-in.
#[tauri::command]
pub async fn page_prepare_oauth(webview: Webview) -> CommandResult<u16> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.map_err(|error| error.to_string())?;
    from_page(webview, move |app| {
        let port = listener.local_addr()?.port();
        if let Some(remote) = &mut state(app).remote {
            remote.sign_in = Some(SignIn::Prepared(listener));
        }
        Ok(port)
    })
    .await
}

/// Opens the browser, and answers with the ticket that it brings back.
#[tauri::command]
pub async fn page_open_oauth(
    webview: Webview,
    authorization_url: AuthorizationUrl,
    request_id: RequestId,
) -> CommandResult<Option<String>> {
    let app = webview.app_handle().clone();
    let (sender, canceled) = oneshot::channel();
    let prepared = from_page(webview, move |app| {
        let mut shell = state(app);
        let Some(remote) = &mut shell.remote else { return Ok(None) };
        let prepared = remote.sign_in.take_if(|sign_in| matches!(sign_in, SignIn::Prepared(_)));
        if prepared.is_some() {
            remote.sign_in = Some(SignIn::Open(sender));
        }
        Ok(prepared)
    })
    .await?;
    let Some(SignIn::Prepared(listener)) = prepared else { return Ok(None) };
    open_url(authorization_url.0, None::<&str>).map_err(|error| error.to_string())?;
    let ticket = select! {
        ticket = timeout(TIMEOUT, wait_for_ticket(listener, request_id.0)) => {
            ticket.ok().transpose().map_err(|error| error.to_string())?
        }
        _ = canceled => None,
    };
    if ticket.is_some() {
        on_main(&app, window::present).await?;
    }
    Ok(ticket)
}

#[tauri::command]
pub async fn page_cancel_oauth(webview: Webview) -> CommandResult {
    from_page(webview, |app| {
        cancel(app);
        Ok(())
    })
    .await
}

pub fn cancel(app: &AppHandle) {
    if let Some(remote) = &mut state(app).remote {
        remote.sign_in = None;
    }
}

async fn wait_for_ticket(listener: TcpListener, request_id: String) -> io::Result<String> {
    let host = listener.local_addr()?.to_string();
    // Browsers open connections that they may never use, so none of them can hold up the others.
    let mut visits = JoinSet::new();
    loop {
        select! {
            visit = listener.accept() => drop(visits.spawn(answer(visit?.0, host.clone(), request_id.clone()))),
            Some(ticket) = visits.join_next() => if let Ok(Some(ticket)) = ticket {
                return Ok(ticket);
            },
        }
    }
}

async fn answer(mut stream: TcpStream, host: String, request_id: String) -> Option<String> {
    let mut received = Vec::with_capacity(MAX_REQUEST_BYTES);
    let ticket = loop {
        if stream.read_buf(&mut received).await.ok()? == 0 || received.len() > MAX_REQUEST_BYTES {
            return None;
        }
        let mut headers = [EMPTY_HEADER; 100];
        let mut request = Request::new(&mut headers);
        if let Status::Complete(_) = request.parse(&received).ok()? {
            break ticket(&request, &host, &request_id).map(str::to_owned);
        }
    };
    let (status, text) = if ticket.is_some() { ("200 OK", STRINGS.signed_in.as_str()) } else { ("404 Not Found", "") };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: private, no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
    // The ticket counts, even if the browser does not wait for the answer.
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
    ticket
}

/// The ticket, if this is the address that the server has sent the browser to, and nothing else. Other pages and
/// programs can also reach the port.
fn ticket<'a>(request: &Request<'_, 'a>, host: &str, request_id: &str) -> Option<&'a str> {
    let hosts = request.headers.iter().filter(|header| header.name.eq_ignore_ascii_case("host"));
    if request.method != Some("GET") || !hosts.map(|header| header.value).eq([host.as_bytes()]) {
        return None;
    }
    let mut query = request.path?.strip_prefix("/mcp/oauth/return?")?.split('&').collect::<Vec<_>>();
    query.sort_unstable();
    let [id, ticket] = query[..] else { return None };
    let ticket = ticket.strip_prefix("ticket=")?;
    (id.strip_prefix("requestId=")? == request_id && is_id(ticket)).then_some(ticket)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN_1";
    const TICKET: &str = "0123456789-0123456789-0123456789-0123456789";

    fn ticket_in(head: &str) -> Option<String> {
        let head = format!("{head}\r\n\r\n");
        let mut headers = [EMPTY_HEADER; 8];
        let mut request = Request::new(&mut headers);
        assert!(request.parse(head.as_bytes()).unwrap().is_complete());
        ticket(&request, "127.0.0.1:5000", ID).map(str::to_owned)
    }

    #[test]
    fn only_the_address_of_this_request_brings_a_ticket() {
        let path = format!("/mcp/oauth/return?ticket={TICKET}&requestId={ID}");
        let get = |path: &str| ticket_in(&format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:5000"));
        assert_eq!(get(&path).as_deref(), Some(TICKET));
        assert_eq!(get(&format!("/mcp/oauth/return?requestId={ID}&ticket={TICKET}")).as_deref(), Some(TICKET));
        for wrong in [
            path.replace("/return", "/other"),
            path.replace(TICKET, "short"),
            path.replace(TICKET, &TICKET.replace('-', "%")),
            path.replace(ID, TICKET),
            format!("{path}&ticket={TICKET}"),
            format!("{path}&code=1"),
            format!("/mcp/oauth/return?ticket={TICKET}"),
            format!("http://127.0.0.1:5000{path}"),
        ] {
            assert_eq!(get(&wrong), None, "{wrong}");
        }
        for wrong in [
            format!("POST {path} HTTP/1.1\r\nHost: 127.0.0.1:5000"),
            format!("GET {path} HTTP/1.1\r\nHost: example.com:5000"),
            format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:5000\r\nHost: example.com"),
            format!("GET {path} HTTP/1.1"),
        ] {
            assert_eq!(ticket_in(&wrong), None, "{wrong}");
        }
    }

    #[test]
    fn only_web_pages_open_for_signing_in() {
        let is_accepted = |url: &str| AuthorizationUrl::try_from(url.to_owned()).is_ok();
        assert!(is_accepted("https://example.com/authorize?state=1"));
        assert!(is_accepted("http://127.0.0.1:8000/authorize"));
        for url in ["file:///etc/passwd", "mailto:a@example.com", "custom:app", "https://u@h.com/", "https://h.com/#a"]
        {
            assert!(!is_accepted(url), "{url}");
        }
    }
}
