use std::{net::Ipv6Addr, time::Duration};

#[cfg(target_os = "linux")]
use reqwest::Proxy;
use reqwest::{
    Client, ClientBuilder, StatusCode,
    cookie::{CookieStore, Jar},
    header::{COOKIE, HeaderValue},
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use tauri::{Url, Webview, async_runtime, webview::Cookie};

use crate::config::ServerUrl;

/// On Windows and macOS, a client keeps the proxy that the system had when it was made. So nobody keeps a client.
pub fn client() -> Client {
    configure(Client::builder()).build().expect("http client")
}

/// For all requests of the shell, including those of the updater.
pub fn configure(builder: ClientBuilder) -> ClientBuilder {
    // Requests that may take longer, such as downloads, still end when nothing arrives anymore.
    let timeout = Duration::from_secs(30);
    let builder = builder.connect_timeout(timeout).read_timeout(timeout);
    #[cfg(target_os = "linux")]
    let builder = builder.proxy(Proxy::custom(system_proxy));
    builder
}

/// Asks the same source as WebKitGTK. By itself, reqwest would only look at environment variables.
#[cfg(target_os = "linux")]
fn system_proxy(url: &Url) -> Option<String> {
    use gtk::{gio, prelude::*};

    let proxies = gio::ProxyResolver::default().lookup(url.as_str(), gio::Cancellable::NONE).ok()?;
    let proxy = proxies.first().filter(|proxy| *proxy != "direct://")?;
    // As in GIO, such a proxy gets the name of the host, not its address. That is what the "h" means to reqwest.
    Some(match proxy.split_once("://") {
        Some(("socks" | "socks5", address)) => format!("socks5h://{address}"),
        _ => proxy.to_string(),
    })
}

#[derive(Serialize)]
pub struct Health {
    ok: bool,
    body: Option<Value>,
}

/// None when the server cannot be reached; native/shell-ui decides what an answer means.
#[tauri::command]
pub async fn check_server(url: ServerUrl) -> Result<Option<Health>, String> {
    let request = client().get(format!("{url}/api/health")).timeout(Duration::from_secs(5));
    let Ok(response) = request.send().await else { return Ok(None) };
    Ok(Some(Health { ok: response.status().is_success(), body: response.json().await.ok() }))
}

/// Something that is gone already counts as deleted.
pub async fn delete(url: Url, cookie: Option<HeaderValue>) -> reqwest::Result<()> {
    let mut request = client().delete(url).timeout(Duration::from_secs(3));
    if let Some(cookie) = cookie {
        request = request.header(COOKIE, cookie);
    }
    let response = request.send().await?;
    if response.status() == StatusCode::NOT_FOUND { Ok(()) } else { response.error_for_status().map(drop) }
}

/// None when the thing is gone, or no longer there for this user.
pub async fn get<T: DeserializeOwned>(client: &Client, url: Url, jar: &Jar) -> reqwest::Result<Option<T>> {
    let mut request = client.get(url.clone());
    if let Some(cookie) = jar.cookies(&url) {
        request = request.header(COOKIE, cookie);
    }
    let response = request.send().await?;
    // The same as for the web app when it reconnects (src/components/chat/chat-pool.ts).
    if [401, 403, 404, 410].contains(&response.status().as_u16()) {
        return Ok(None);
    }
    response.error_for_status()?.json().await.map(Some)
}

/// The Cookie header that the pages in a view would send to this address.
pub async fn cookie_header(view: &Webview, url: &Url) -> Option<HeaderValue> {
    cookies(view, url).await?.cookies(url)
}

/// What the pages in a view would send to the server with this address.
pub async fn cookies(view: &Webview, server: &Url) -> Option<Jar> {
    let view = view.clone();
    // The answer comes from the event loop, so waiting for it there would never end.
    let cookies = async_runtime::spawn_blocking(move || view.cookies()).await.ok()?.ok()?;
    Some(jar(cookies, server))
}

/// Leaves the rules about domains, paths, `Secure` and expiry to the jar. The jar itself must not go to the client:
/// it ignores ports, so a redirect to another port of the same host would take the session along.
fn jar(cookies: Vec<Cookie<'static>>, server: &Url) -> Jar {
    let jar = Jar::default();
    for mut cookie in cookies {
        // libsoup leaves out the brackets that belong to an IPv6 address in a URL.
        if let Some(Ok(address)) = cookie.domain().map(str::parse::<Ipv6Addr>) {
            cookie.set_domain(format!("[{address}]"));
        }
        jar.add_cookie_str(&cookie.to_string(), server);
    }
    jar
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sorted, because the jar keeps no order.
    fn sent(cookies: &[&'static str], url: &str) -> Vec<String> {
        let cookies = cookies.iter().map(|cookie| Cookie::parse(*cookie).unwrap()).collect();
        let url = url.parse().unwrap();
        let Some(header) = jar(cookies, &url).cookies(&url) else { return Vec::new() };
        let mut sent: Vec<_> = header.to_str().unwrap().split("; ").map(str::to_owned).collect();
        sent.sort();
        sent
    }

    #[test]
    fn cookies_go_only_to_their_own_domain() {
        let cookies =
            ["a=1; Domain=chat.example.com; Path=/", "b=2; Domain=.example.com; Path=/", "c=3; Domain=other.com"];
        assert_eq!(sent(&cookies, "https://chat.example.com/x"), ["a=1", "b=2"]);
        assert_eq!(sent(&cookies, "https://example.com/x"), ["b=2"]);
        assert_eq!(sent(&cookies, "https://badexample.com/x"), [""; 0]);
    }

    #[test]
    fn cookies_work_for_addresses() {
        assert_eq!(sent(&["a=1; Domain=10.0.0.2; Path=/"], "http://10.0.0.2:3000/x"), ["a=1"]);
        assert_eq!(sent(&["a=1; Domain=10.0.0.3; Path=/"], "http://10.0.0.2:3000/x"), [""; 0]);
        assert_eq!(sent(&["a=1; Domain=::1; Path=/"], "http://[::1]:3000/x"), ["a=1"]);
        assert_eq!(sent(&["a=1; Domain=[::1]; Path=/"], "http://[::1]:3000/x"), ["a=1"]);
    }

    #[test]
    fn cookies_respect_path_and_secure() {
        let cookies = ["a=1; Domain=h.com; Path=/api", "b=2; Domain=h.com; Path=/; Secure"];
        assert_eq!(sent(&cookies, "http://h.com/api/topics/1"), ["a=1"]);
        assert_eq!(sent(&cookies, "http://h.com/apis"), [""; 0]);
        assert_eq!(sent(&cookies, "https://h.com/apis"), ["b=2"]);
        assert_eq!(
            sent(&["a=1; Domain=h.com; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT"], "http://h.com/"),
            [""; 0]
        );
    }
}
