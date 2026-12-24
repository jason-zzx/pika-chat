//! The shortcut that shows and hides the window from every other app.

use std::error::Error;

#[cfg(target_os = "linux")]
use gtk::gdk::keys::Key;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, async_runtime};
use tauri_plugin_global_shortcut::{Builder, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::{
    shell::{log_error, on_main, state},
    views, window,
};

/// A key with its modifiers, as the web app records it (src/lib/desktop-hotkey.ts). At least one modifier is not Shift:
/// any page may set this, and must not take over a key that the user types with.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(try_from = "String")]
pub struct Hotkey(String);

impl TryFrom<String> for Hotkey {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let hotkey = Self(text);
        let shortcut = hotkey.to_shortcut().parse::<Shortcut>();
        let has_modifier = shortcut.is_ok_and(|shortcut| !shortcut.mods.difference(Modifiers::SHIFT).is_empty());
        if has_modifier && hotkey.0.len() <= 100 { Ok(hotkey) } else { Err("expected modifiers and a key") }
    }
}

impl Default for Hotkey {
    fn default() -> Self {
        Self("CommandOrControl+Shift+Space".into())
    }
}

impl Hotkey {
    /// As the plugin spells it.
    fn to_shortcut(&self) -> String {
        self.0.replace("Return", "Enter")
    }

    /// As the shortcuts portal of Linux spells it, which has the names of X for the keys.
    #[cfg(target_os = "linux")]
    fn to_trigger(&self) -> String {
        let parts = self.0.split('+').map(|part| match part {
            "CommandOrControl" | "Control" => "CTRL".into(),
            "Super" => "LOGO".into(),
            "Alt" | "Shift" => part.to_uppercase(),
            "Space" => "space".into(),
            "Backspace" => "BackSpace".into(),
            "PageUp" => "Page_Up".into(),
            "PageDown" => "Page_Down".into(),
            // Characters have names such as `a` and `minus`. The other keys are called the same.
            _ => {
                let character = part.to_lowercase().parse().ok();
                character.and_then(|key| Key::from_unicode(key).name()).map_or(part.into(), String::from)
            }
        });
        parts.collect::<Vec<_>>().join("+")
    }
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    if !views::is_wayland() {
        let plugin = Builder::new().with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                pressed(app);
            }
        });
        app.plugin(plugin.build())?;
    }
    let app = app.clone();
    async_runtime::spawn(async move { restore(&app).await });
    Ok(())
}

fn pressed(app: &AppHandle) {
    let handle = app.clone();
    log_error("shortcut", app.run_on_main_thread(move || log_error("shortcut", window::toggle(&handle))));
}

/// Replaces the shortcut. If the new one is not to be had, the old one stays.
pub async fn replace(app: &AppHandle, hotkey: Option<Hotkey>) -> Result<bool, String> {
    let is_bound = bind(app, hotkey.clone()).await.unwrap_or_else(|error| {
        log::warn!("the new shortcut is not available: {error}");
        false
    });
    if is_bound {
        remember(app, hotkey).await?;
    } else {
        restore(app).await;
    }
    Ok(is_bound)
}

/// Binds the shortcut from the settings. Someone else may have it already, such as the other one of our two apps.
async fn restore(app: &AppHandle) {
    let hotkey = state(app).config.hotkey.clone();
    match bind(app, hotkey).await {
        Ok(true) => {}
        // Otherwise the desktop would ask again at every start.
        Ok(false) => log_error("shortcut", remember(app, None).await),
        Err(error) => log::warn!("the shortcut is not available: {error}"),
    }
}

async fn remember(app: &AppHandle, hotkey: Option<Hotkey>) -> Result<(), String> {
    on_main(app, |app| {
        let mut shell = state(app);
        shell.config.hotkey = hotkey;
        shell.save()
    })
    .await
}

/// Answers whether the user agreed, where the desktop asks.
async fn bind(app: &AppHandle, hotkey: Option<Hotkey>) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    if on_main(app, |_| Ok(views::is_wayland())).await? {
        return portal::bind(app, hotkey).await.map_err(|error| error.to_string());
    }
    on_main(app, move |app| Ok(register(app, hotkey).map_err(|error| error.to_string()))).await?.map(|()| true)
}

fn register(app: &AppHandle, hotkey: Option<Hotkey>) -> Result<(), Box<dyn Error>> {
    app.global_shortcut().unregister_all()?;
    if let Some(hotkey) = hotkey {
        app.global_shortcut().register(hotkey.to_shortcut().as_str())?;
    }
    Ok(())
}

/// Wayland leaves shortcuts to the desktop, which offers them through a portal and may ask the user first.
#[cfg(target_os = "linux")]
mod portal {
    use std::pin::pin;

    use ashpd::desktop::{
        Session,
        global_shortcuts::{GlobalShortcuts, NewShortcut},
    };
    use futures_util::StreamExt;
    use tauri::{
        AppHandle,
        async_runtime::{self, JoinHandle},
    };
    use tokio::sync::{Mutex, OnceCell};

    use super::Hotkey;
    use crate::i18n::STRINGS;

    static REGISTERED: OnceCell<()> = OnceCell::const_new();
    static BOUND: Mutex<Option<(Session<GlobalShortcuts>, JoinHandle<()>)>> = Mutex::const_new(None);

    pub async fn bind(app: &AppHandle, hotkey: Option<Hotkey>) -> ashpd::Result<bool> {
        // The user has not answered the last question yet.
        let mut bound = BOUND.try_lock().map_err(|_| ashpd::Error::NoResponse)?;
        if let Some((session, listener)) = bound.take() {
            listener.abort();
            // It is already gone if the portal has been restarted.
            let _ = session.close().await;
        }
        let Some(hotkey) = hotkey else { return Ok(true) };
        // The desktop keeps the user's answer under this id, and wants a .desktop file of that name.
        let id = app.config().identifier.parse()?;
        let register = async || {
            if let Err(error) = ashpd::register_host_app(id).await {
                log::warn!("the desktop does not know this app: {error}");
            }
        };
        REGISTERED.get_or_init(register).await;

        let portal = GlobalShortcuts::new().await?;
        let session = portal.create_session(Default::default()).await?;
        let presses = portal.receive_activated().await?;
        let trigger = hotkey.to_trigger();
        // The answer also belongs to this name, so that another key gets a new question.
        let wanted = NewShortcut::new(hotkey.0, STRINGS.hotkey.as_str()).preferred_trigger(trigger.as_str());
        let request = portal.bind_shortcuts(&session, &[wanted], None, Default::default()).await?;
        if let Err(error) = request.response() {
            let _ = session.close().await;
            // GNOME does not say that it was the user who refused.
            return if let ashpd::Error::Response(_) = error { Ok(false) } else { Err(error) };
        }
        let app = app.clone();
        let listener = async_runtime::spawn(async move {
            let mut presses = pin!(presses);
            while presses.next().await.is_some() {
                super::pressed(&app);
            }
        });
        *bound = Some((session, listener));
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hotkey(text: &str) -> Option<Hotkey> {
        Hotkey::try_from(text.to_owned()).ok()
    }

    #[test]
    fn needs_a_modifier_other_than_shift_and_one_known_key() {
        for text in ["Space", "Shift+A", "Alt", "Alt+", "Alt+Shift", "A+Alt", "Alt+A+B", "Alt+F25", "Hyper+A"] {
            assert!(hotkey(text).is_none(), "{text}");
        }
        assert!(hotkey(&format!("{}A", "Alt+".repeat(30))).is_none());
    }

    #[test]
    fn every_key_that_the_web_app_records_has_a_shortcut() {
        let named = "Space Tab Backspace Delete Insert Home End PageUp PageDown Return Up Down Left Right F1 F24";
        let characters = ('A'..='Z').chain('0'..='9').chain(r"-=,./`;'[]\".chars()).map(String::from);
        for key in named.split(' ').map(String::from).chain(characters) {
            assert!(hotkey(&format!("Super+Alt+Shift+{key}")).is_some(), "{key}");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn portal_triggers_use_the_names_of_x() {
        for (text, trigger) in [
            ("CommandOrControl+Shift+Space", "CTRL+SHIFT+space"),
            ("CommandOrControl+Super+Alt+A", "CTRL+LOGO+ALT+a"),
            ("Alt+PageUp", "ALT+Page_Up"),
            ("Alt+F12", "ALT+F12"),
            ("Alt+-", "ALT+minus"),
            ("Alt+0", "ALT+0"),
        ] {
            assert_eq!(hotkey(text).map(|hotkey| hotkey.to_trigger()).as_deref(), Some(trigger));
        }
    }
}
