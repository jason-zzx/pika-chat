use std::{
    fmt, fs, io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Manager, Url};
use uuid::Uuid;

use crate::{hotkey::Hotkey, shell::LOCAL, theme::Appearance};

/// Where the settings are. The full app takes over the folder of the Electron version, chats and keys included, which a
/// debug build must not touch.
pub fn dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    if LOCAL {
        return Ok(app.path().config_dir()?.join(if cfg!(debug_assertions) { "Pika Chat Dev" } else { "Pika Chat" }));
    }
    app.path().app_config_dir()
}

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

    /// An address on the server, by the segments of its path.
    pub fn at(&self, path: &[&str]) -> Url {
        let mut url = self.0.clone();
        url.path_segments_mut().expect("http and https URLs have a path").pop_if_empty().extend(path);
        url
    }

    /// The origin as a URL pattern, where the colons of an IPv6 address would start a named group.
    pub fn to_pattern(&self) -> String {
        let host = self.0.host_str().expect("http and https URLs have a host").replace(':', r"\:");
        let port = self.0.port().map(|port| format!(":{port}")).unwrap_or_default();
        format!("{}://{host}{port}", self.0.scheme())
    }

    /// The host as cookies name it.
    pub fn cookie_domain(&self) -> String {
        let host = self.0.host_str().expect("http and https URLs have a host");
        // libsoup leaves out the brackets of an IPv6 address.
        if cfg!(target_os = "linux") { host.trim_matches(['[', ']']) } else { host }.to_owned()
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
    /// In Electron's zoom levels: each one is a factor of 1.2.
    #[serde(default)]
    pub zoom: f64,
}

impl Server {
    pub fn zoom_factor(&self) -> f64 {
        1.2_f64.powf(self.zoom)
    }
}

/// What the button in the title bar does. On macOS it only hides the window, as the system's own does.
#[derive(Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CloseAction {
    #[default]
    Tray,
    Quit,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct WindowState {
    pub bounds: Option<Bounds>,
    pub maximized: bool,
}

/// Where the window is while it does not fill the screen, in whatever unit the platform's code measures it.
#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Bounds {
    /// Wayland does not tell.
    pub position: Option<(i32, i32)>,
    pub size: (i32, i32),
}

#[derive(Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub servers: Vec<Server>,
    pub last_server_id: Option<Uuid>,
    /// When the app switched to that server, in milliseconds since 1970. The web app drops older drafts.
    pub connected_since: u64,
    pub appearance: Appearance,
    pub hotkey: Option<Hotkey>,
    pub close_action: CloseAction,
    pub notifications_enabled: bool,
    pub developer_mode: bool,
    pub window: WindowState,
    /// Their site data gets deleted again at the next start.
    pub removed_servers: Vec<Uuid>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            servers: Vec::new(),
            last_server_id: None,
            connected_since: 0,
            appearance: Appearance::default(),
            hotkey: Some(Hotkey::default()),
            close_action: CloseAction::default(),
            notifications_enabled: true,
            developer_mode: false,
            window: WindowState::default(),
            removed_servers: Vec::new(),
        }
    }
}

impl Config {
    pub fn load(path: &Path) -> Self {
        // There is none before the first server.
        fs::read(path).map_or_else(|_| Self::default(), |json| Self::parse(&json))
    }

    /// Every field that is not valid falls back on its own, so that it does not take the list of servers with it.
    fn parse(json: &[u8]) -> Self {
        let mut fields: Map<String, Value> = serde_json::from_slice(json).unwrap_or_else(|error| {
            log::error!("settings: {error}");
            Map::new()
        });
        fields.retain(|name, value| {
            let error = Self::deserialize(json!({ name: value })).err();
            if let Some(error) = &error {
                log::error!("settings: {name}: {error}");
            }
            error.is_none()
        });
        Self::deserialize(Value::Object(fields)).expect("every field is valid")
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

    const SETTINGS: &str = r#"{
        "servers": [{ "id": "11111111-1111-4111-8111-111111111111", "name": "Office", "url": "http://localhost:3101" }],
        "lastServerId": "11111111-1111-4111-8111-111111111111",
        "hotkey": "CommandOrControl+Shift+K",
        "closeAction": "quit",
        "developerMode": true
    }"#;

    fn parsed(json: &str) -> Value {
        serde_json::to_value(Config::parse(json.as_bytes())).unwrap()
    }

    #[test]
    fn an_invalid_setting_falls_back_alone() {
        let defaults = parsed("{}");
        let valid = parsed(SETTINGS);
        for (name, invalid) in [
            ("servers", json!([{ "id": "1", "name": "Office", "url": "http://localhost:3101" }])),
            ("lastServerId", json!("elsewhere")),
            ("hotkey", json!("Space")),
            ("closeAction", json!("explode")),
            ("developerMode", Value::Null),
        ] {
            let mut settings: Value = serde_json::from_str(SETTINGS).unwrap();
            settings[name] = invalid;
            let mut expected = valid.clone();
            expected[name] = defaults[name].clone();
            assert_eq!(parsed(&settings.to_string()), expected, "{name}");
        }
        assert_eq!(parsed("[]"), defaults);
        assert_eq!(parsed(&SETTINGS[..100]), defaults);
    }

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
