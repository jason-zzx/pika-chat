use std::{fmt, fs, io, path::Path};

use serde::{Deserialize, Serialize};
use tauri::Url;
use uuid::Uuid;

use crate::theme::Appearance;

/// The address of a server, without a path: `https://chat.example.com`.
#[derive(Clone, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(try_from = "String", into = "String")]
pub struct ServerUrl(Url);

impl TryFrom<String> for ServerUrl {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        Url::parse(&text)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https"))
            .and_then(|url| Url::parse(&url.origin().ascii_serialization()).ok())
            .map(Self)
            .ok_or("invalid server address")
    }
}

impl From<ServerUrl> for String {
    fn from(url: ServerUrl) -> Self {
        url.to_string()
    }
}

impl fmt::Display for ServerUrl {
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str(&self.0.origin().ascii_serialization())
    }
}

impl ServerUrl {
    pub fn is_origin_of(&self, page: &Url) -> bool {
        self.0.origin() == page.origin()
    }

    pub fn to_url(&self) -> Url {
        self.0.clone()
    }

    /// The origin as a URL pattern, where the colons of an IPv6 address would start a named group.
    pub fn to_pattern(&self) -> String {
        let host = self.0.host_str().expect("http and https URLs have a host").replace(':', r"\:");
        let port = self.0.port().map(|port| format!(":{port}")).unwrap_or_default();
        format!("{}://{host}{port}", self.0.scheme())
    }

    /// The host and port, which name a server that was saved without a name.
    pub fn host(&self) -> String {
        self.0.authority().to_owned()
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Server {
    pub id: Uuid,
    pub name: String,
    pub url: ServerUrl,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub servers: Vec<Server>,
    pub last_server_id: Option<Uuid>,
    pub appearance: Appearance,
}

impl Config {
    pub fn load(path: &Path) -> Self {
        fs::read(path).ok().and_then(|json| serde_json::from_slice(&json).ok()).unwrap_or_default()
    }

    /// Renames a finished file into place, so that a crash cannot leave half of one behind.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let draft = path.with_extension("tmp");
        fs::write(&draft, serde_json::to_vec_pretty(self)?)?;
        fs::rename(draft, path)
    }

    pub fn server(&self, id: Uuid) -> Option<&Server> {
        self.servers.iter().find(|server| server.id == id)
    }
}

#[cfg(test)]
mod tests {
    use tauri::utils::url::UrlPattern;

    use super::*;

    fn url(text: &str) -> Option<String> {
        ServerUrl::try_from(text.to_owned()).ok().map(|url| url.to_url().into())
    }

    #[test]
    fn server_urls_keep_only_the_origin() {
        assert_eq!(url("https://Chat.Example.com:443/login?x=1").as_deref(), Some("https://chat.example.com/"));
        assert_eq!(url("http://user:secret@10.0.0.2:3000/").as_deref(), Some("http://10.0.0.2:3000/"));
        assert_eq!(url("http://[::1]:3000").as_deref(), Some("http://[::1]:3000/"));
        assert_eq!(url("file:///etc/passwd"), None);
        assert_eq!(url("chat.example.com"), None);
    }

    #[test]
    fn patterns_match_only_their_own_server() {
        for (server, other) in [
            ("https://chat.example.com", "https://chat.example.com:8443"),
            ("http://10.0.0.2:3000", "http://10.0.0.2:3001"),
            ("http://[fe80::1]:3000", "http://[fe80::2]:3000"),
        ] {
            let pattern = ServerUrl::try_from(server.to_owned()).unwrap().to_pattern();
            let pattern: UrlPattern = pattern.parse().unwrap();
            let matches = |origin: &str| pattern.test(&Url::parse(&format!("{origin}/chat/1?a=b#c")).unwrap());
            assert!(matches(server), "{server}");
            assert!(!matches(other), "{other}");
        }
    }
}
