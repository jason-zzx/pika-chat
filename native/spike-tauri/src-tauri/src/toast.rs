//! System notifications that open their topic, which tauri-plugin-notification lacks on desktop.

use tauri::{AppHandle, Url};

/// Handles `<identifier>:<topic url>`, which arrives as an argument when a Windows notification is
/// clicked. Any web page can send such a link too, so it only opens topics of the connected server.
pub fn open_link(app: &AppHandle, args: impl IntoIterator<Item = String>) {
    let prefix = format!("{}:", app.config().identifier);
    if let Some(url) = args.into_iter().find_map(|arg| arg.strip_prefix(&prefix)?.parse::<Url>().ok())
        && url.path().starts_with("/assistant/")
        && let Some((server, window)) = crate::active_server(app)
        && url.origin().ascii_serialization() == server
    {
        let _ = window.navigate(url);
    }
}

#[cfg(target_os = "linux")]
pub fn show(app: &AppHandle, title: &str, body: &str, url: String) {
    let url = format!("{}:{url}", app.config().identifier);
    let shown = notify_rust::Notification::new()
        .appname("Pika Chat Spike")
        .summary(title)
        .body(body)
        .action("default", "Open")
        .show();
    let app = app.clone();
    match shown {
        Ok(handle) => {
            std::thread::spawn(move || {
                handle.wait_for_action(|action| {
                    if action == "default" {
                        open_link(&app, [url]);
                        crate::show_window(&app);
                    }
                });
            });
        }
        Err(error) => eprintln!("notification failed: {error}"),
    }
}

#[cfg(windows)]
pub fn show(app: &AppHandle, title: &str, body: &str, url: String) {
    if let Err(error) = show_toast(&app.config().identifier, title, body, &url) {
        eprintln!("notification failed: {error}");
    }
}

/// Clicks reach the app through its link scheme: an in-process handler misses those made after the
/// notification has moved to the notification center.
#[cfg(windows)]
fn show_toast(app_id: &str, title: &str, body: &str, url: &str) -> windows::core::Result<()> {
    use windows::{
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
        core::{HSTRING, h},
    };
    let xml = XmlDocument::new()?;
    xml.LoadXml(h!(
        r#"<toast activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>"#
    ))?;
    xml.DocumentElement()?.SetAttribute(h!("launch"), &HSTRING::from(format!("{app_id}:{url}")))?;
    let texts = xml.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.SetInnerText(&HSTRING::from(title))?;
    texts.Item(1)?.SetInnerText(&HSTRING::from(body))?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?
        .Show(&ToastNotification::CreateToastNotification(&xml)?)
}

#[cfg(target_os = "macos")]
pub fn show(_app: &AppHandle, _title: &str, _body: &str, _url: String) {
    // Not part of this spike: there is no macOS device to verify on (PRD D6).
}
