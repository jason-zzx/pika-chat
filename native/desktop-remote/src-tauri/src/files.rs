//! Files and links that leave the app.

use std::{
    error::Error,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

use percent_encoding::percent_decode_str;
use reqwest::{
    Client, Response,
    header::{CONTENT_DISPOSITION, COOKIE},
};
use tauri::{AppHandle, Manager, Url, Webview, async_runtime, webview::DownloadEvent};
use tauri_plugin_opener::{open_path, open_url, reveal_item_in_dir};
use uuid::Uuid;

use crate::{
    http,
    shell::{log_error, on_main},
    views,
};

/// Opened with the system's program for them. Anything else, such as scripts and programs, which Windows would run, is
/// shown in the file manager instead. As in native/desktop/src/main.ts.
const OPENABLE: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic", "mp3", "wav", "ogg", "oga", "m4a", "flac",
    "aac", "opus", "mp4", "webm", "mov", "mkv", "m4v", "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub", "txt",
    "md", "csv", "tsv", "log",
];

/// Downloads of the server pages that are under way: their address, and where they go until the user has chosen a place.
#[derive(Default)]
pub struct Downloads(Mutex<Vec<(Url, PathBuf)>>);

pub fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        // The error can contain the address: that of a storage server has a signature that grants access.
        log_error("link", open_url(url, None::<&str>).map_err(|_| "could not open the browser"));
    }
}

/// `/api/files/<id>`, which the web app opens in a new window.
pub fn is_attachment(url: &Url) -> bool {
    url.path().strip_prefix("/api/files/").is_some_and(|id| !id.is_empty() && !id.contains('/'))
}

pub fn open_attachment(view: Webview, url: Url) {
    async_runtime::spawn(async move { log_error("attachment", fetch_and_open(&view, url).await) });
}

async fn fetch_and_open(view: &Webview, url: Url) -> Result<(), Box<dyn Error + Send + Sync>> {
    let app = view.app_handle();
    let mut request = app.state::<Client>().get(url.clone());
    if let Some(cookie) = http::cookie_header(view, &url).await {
        request = request.header(COOKIE, cookie);
    }
    // The error must not carry the address: that of a storage server contains a signature that grants access.
    let response = request.send().await.and_then(Response::error_for_status);
    let mut response = response.map_err(reqwest::Error::without_url)?;
    let path = new_file(app, &file_name(&response))?;
    let mut file = File::create(&path)?;
    while let Some(chunk) = response.chunk().await? {
        file.write_all(&chunk)?;
    }
    drop(file);
    // What a browser does: programs then treat the file with the caution that things from the internet deserve.
    #[cfg(windows)]
    fs::write(format!("{}:Zone.Identifier", path.display()), "[ZoneTransfer]\r\nZoneId=3\r\n")?;
    let extension = path.extension().map(|extension| extension.to_string_lossy().to_lowercase()).unwrap_or_default();
    if OPENABLE.contains(&extension.as_str()) {
        open_path(path, None::<&str>)?;
    } else {
        reveal_item_in_dir(path)?;
    }
    Ok(())
}

/// The web app always sends the name in this form (src/app/api/_lib/file-response.ts).
fn file_name(response: &Response) -> String {
    let encoded = response
        .headers()
        .get(CONTENT_DISPOSITION)
        .and_then(|header| header.to_str().ok()?.split_once("filename*=UTF-8''"))
        .map_or("download", |(_, name)| name);
    percent_decode_str(encoded).decode_utf8_lossy().into_owned()
}

pub fn downloads_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("downloads"))
}

/// Removes attachments and unfinished downloads.
pub fn clean_up(app: &AppHandle) {
    let _ = downloads_dir(app).map(fs::remove_dir_all);
}

/// A path in a directory of its own, so that the file can keep its name.
fn new_file(app: &AppHandle, name: &str) -> tauri::Result<PathBuf> {
    let dir = downloads_dir(app)?.join(Uuid::new_v4().to_string());
    fs::create_dir_all(&dir)?;
    Ok(dir.join(safe_name(name)))
}

/// A name that every system takes for a file name, and for nothing else.
fn safe_name(name: &str) -> String {
    let name = name.replace(|char: char| char.is_control() || r#"/\:*?"<>|"#.contains(char), "_");
    let name = name.trim_end_matches(['.', ' ']);
    if name.is_empty() {
        return "download".into();
    }
    // Linux takes 255 bytes, which are 85 Chinese characters.
    let dot = name.rfind('.').filter(|dot| name.len() - dot <= 16).unwrap_or(name.len());
    let (stem, extension) = name.split_at(dot);
    format!("{}{extension}", &stem[..stem.floor_char_boundary(200)])
}

/// Downloads that a page starts go to a file of ours first. Once complete, the user chooses where to keep it.
pub fn on_download(view: Webview, event: DownloadEvent) -> bool {
    let app = view.app_handle();
    let downloads = app.state::<Downloads>();
    match event {
        DownloadEvent::Requested { url, destination } => {
            let name = destination.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let Ok(path) = new_file(app, &name) else { return false };
            destination.clone_from(&path);
            downloads.0.lock().expect("downloads").push((url, path));
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            let mut downloads = downloads.0.lock().expect("downloads");
            // The same address can be under way twice. Only macOS, and failures, leave out the path.
            let is_this = |(address, file): &(Url, PathBuf)| path.as_ref().map_or(*address == url, |path| path == file);
            if let Some(index) = downloads.iter().position(is_this) {
                let (_, path) = downloads.swap_remove(index);
                let app = app.clone();
                async_runtime::spawn(async move {
                    log_error("download", if success { keep(&app, &path).await } else { Err("failed".into()) });
                    let _ = path.parent().map(fs::remove_dir_all);
                });
            }
            true
        }
        _ => true,
    }
}

async fn keep(app: &AppHandle, path: &Path) -> Result<(), Box<dyn Error + Send + Sync>> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let folder = app.path().download_dir().or_else(|_| app.path().home_dir())?;
    let choice = on_main(app, move |app| views::ask_where_to_save(app, &folder, &name)).await?;
    let Ok(Some(target)) = choice.await else { return Ok(()) };
    // Renaming does not work across file systems.
    if fs::rename(path, &target).is_err() {
        fs::copy(path, target)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_single_files_are_attachments() {
        let is_attachment = |path: &str| is_attachment(&format!("https://h.com{path}").parse().unwrap());
        assert!(is_attachment("/api/files/abc?thumb=1"));
        assert!(!is_attachment("/api/files/"));
        assert!(!is_attachment("/api/files/abc/def"));
        assert!(!is_attachment("/share/abc"));
    }

    #[test]
    fn names_stay_inside_their_directory() {
        assert_eq!(safe_name("报告 v1.docx"), "报告 v1.docx");
        assert_eq!(safe_name("../../.bashrc"), ".._.._.bashrc");
        assert_eq!(safe_name("a:b\u{0}c.txt"), "a_b_c.txt");
        assert_eq!(safe_name("evil.exe. ."), "evil.exe");
        assert_eq!(safe_name(".."), "download");
        assert_eq!(safe_name(&format!("{}.docx", "报".repeat(90))), format!("{}.docx", "报".repeat(66)));
    }
}
