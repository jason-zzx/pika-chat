//! Notifications of the system that open a page of the server.

use std::error::Error;

use tauri::{AppHandle, Url, async_runtime};

use crate::{
    connection,
    shell::{log_error, on_main},
    window,
};

pub struct Toast {
    pub title: String,
    pub body: &'static str,
    pub page: Url,
}

pub fn show(app: &AppHandle, toast: Toast) {
    let app = app.clone();
    async_runtime::spawn(async move {
        match show_until_clicked(&app, &toast).await {
            Ok(true) => log_error("notification", on_main(&app, move |app| open(app, Some(toast.page))).await),
            Ok(false) => {}
            Err(error) => log::warn!("notification: {error}"),
        }
    });
}

/// Shows the window, with this page if it belongs to the current server.
pub fn open(app: &AppHandle, page: Option<Url>) -> tauri::Result<()> {
    window::present(app)?;
    page.map_or(Ok(()), |page| connection::open_page(app, page))
}

/// The page of the notification that the user has clicked on Windows, which then starts the app with a link. Every page
/// on the web can open such links, so that they only lead to topics.
pub fn linked_page(app: &AppHandle, arguments: impl IntoIterator<Item = String>) -> Option<Url> {
    let prefix = format!("{}:", app.config().identifier);
    let page = arguments.into_iter().find_map(|argument| argument.strip_prefix(&prefix)?.parse::<Url>().ok());
    page.filter(|page| page.path().starts_with("/assistant/"))
}

/// False if the user closes the notification.
#[cfg(target_os = "linux")]
async fn show_until_clicked(app: &AppHandle, toast: &Toast) -> Result<bool, Box<dyn Error + Send + Sync>> {
    use std::collections::HashMap;

    use futures_util::StreamExt;
    use zbus::{Connection, Proxy, zvariant::Value};

    let name = "org.freedesktop.Notifications";
    let connection = Connection::session().await?;
    let service = Proxy::new(&connection, name, "/org/freedesktop/Notifications", name).await?;
    let mut signals = service.receive_all_signals().await?;
    let actions = ["default", &crate::i18n::STRINGS.show];
    // Where the desktop finds the icon.
    let hints = HashMap::from([("desktop-entry", Value::from(&app.config().identifier))]);
    let notification = (crate::shell::APP_NAME, 0_u32, "", &toast.title, toast.body, actions.as_slice(), hints, -1_i32);
    let id: u32 = service.call("Notify", &notification).await?;
    while let Some(signal) = signals.next().await {
        match signal.header().member().map(|member| member.as_str()) {
            Some("ActionInvoked") if signal.body().deserialize::<(u32, String)>()?.0 == id => return Ok(true),
            Some("NotificationClosed") if signal.body().deserialize::<(u32, u32)>()?.0 == id => return Ok(false),
            _ => {}
        }
    }
    Ok(false)
}

/// Clicks come as a link: a handler in the app would miss those in the notification center, see `linked_page`.
#[cfg(windows)]
async fn show_until_clicked(app: &AppHandle, toast: &Toast) -> Result<bool, Box<dyn Error + Send + Sync>> {
    use windows::{
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
        core::{HSTRING, h},
    };

    let id = &app.config().identifier;
    let xml = XmlDocument::new()?;
    xml.LoadXml(h!(
        r#"<toast activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>"#
    ))?;
    xml.DocumentElement()?.SetAttribute(h!("launch"), &HSTRING::from(format!("{id}:{}", toast.page)))?;
    let texts = xml.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.SetInnerText(&HSTRING::from(&toast.title))?;
    texts.Item(1)?.SetInnerText(&HSTRING::from(toast.body))?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id))?
        .Show(&ToastNotification::CreateToastNotification(&xml)?)?;
    Ok(false)
}

/// False if the user closes the notification.
#[cfg(target_os = "macos")]
async fn show_until_clicked(_: &AppHandle, toast: &Toast) -> Result<bool, Box<dyn Error + Send + Sync>> {
    use mac_usernotifications::{Notification, request_auth};

    // The system asks the user only once.
    request_auth().await?;
    let shown = Notification::new().title(&toast.title).message(toast.body).send().await?;
    Ok(shown.response().await?.is_default_action())
}
