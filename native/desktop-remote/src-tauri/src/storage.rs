//! What the app has on the disk and can do without: what the engine caches of the pages, the log, and temporary files.

use std::{
    fs::{self, Metadata},
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use uuid::Uuid;

use crate::{
    files, logger,
    shell::{CommandResult, on_main, state},
    views,
};

/// The folders of the engine's disk cache in the profile of a server. The cookies lie next to them.
const CACHES: &[&str] = if cfg!(windows) {
    &["Cache", "Code Cache", "DawnGraphiteCache", "DawnWebGPUCache", "GPUCache"]
} else if cfg!(target_os = "macos") {
    &["NetworkCache"]
} else {
    &["WebKitCache"]
};

/// For the web app (`DesktopStorageUsage` in src/global.d.ts).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    web_cache_bytes: u64,
    logs_and_temp_bytes: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    WebCache,
    LogsAndTemp,
}

/// Goes through many files, which would hold up the event loop.
pub fn measure(app: &AppHandle) -> tauri::Result<Usage> {
    let mut web_cache_bytes = 0;
    for server in servers(app) {
        web_cache_bytes += size(cached_files(&views::profile_dir(app, server)?));
    }
    let logs_and_temp_bytes = size(files_in(&logger::dir(app)?)) + size(files_in(&files::downloads_dir(app)?));
    Ok(Usage { web_cache_bytes, logs_and_temp_bytes })
}

pub async fn clear(app: &AppHandle, category: Category) -> CommandResult {
    if let Category::LogsAndTemp = category {
        files::clean_up(app);
        return logger::clear(app).map_err(|error| error.to_string());
    }
    for server in servers(app) {
        if let Some(cleared) = on_main(app, move |app| views::clear_cache(app, server)).await? {
            cleared.await.map_err(|error| error.to_string())?;
            continue;
        }
        remove_cache(&views::profile_dir(app, server).map_err(|error| error.to_string())?);
    }
    Ok(())
}

fn servers(app: &AppHandle) -> Vec<Uuid> {
    state(app).config.servers.iter().map(|server| server.id).collect()
}

/// Skips files that are in use, which Windows does not let go.
fn remove_cache(profile: &Path) {
    for (path, _) in cached_files(profile) {
        let _ = fs::remove_file(path);
    }
}

fn cached_files(profile: &Path) -> Vec<(PathBuf, Metadata)> {
    CACHES.iter().flat_map(|cache| files_in(&profile.join(cache))).collect()
}

/// All files below a folder, which the engine may be changing at this moment.
fn files_in(folder: &Path) -> Vec<(PathBuf, Metadata)> {
    let Ok(entries) = fs::read_dir(folder) else { return Vec::new() };
    let entries = entries.flatten().filter_map(|entry| Some((entry.path(), entry.metadata().ok()?)));
    entries.flat_map(|(path, file)| if file.is_dir() { files_in(&path) } else { vec![(path, file)] }).collect()
}

fn size(files: Vec<(PathBuf, Metadata)>) -> u64 {
    files.iter().map(|(_, file)| file.len() / links(file)).sum()
}

/// WebKit has most files of its cache in two places.
#[cfg(unix)]
fn links(file: &Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::nlink(file)
}

#[cfg(windows)]
fn links(_: &Metadata) -> u64 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A profile with one file of 100 bytes in each of these folders.
    fn profile(folders: &[&str]) -> PathBuf {
        let profile = std::env::temp_dir().join(Uuid::new_v4().to_string());
        for folder in folders {
            fs::create_dir_all(profile.join(folder)).unwrap();
            fs::write(profile.join(folder).join("file"), [0; 100]).unwrap();
        }
        profile
    }

    #[test]
    fn only_the_cache_is_removed() {
        // As WebKitGTK, WebKit on macOS and WebView2 lay them out.
        let kept = ["", "CacheStorage/a", "Cookies", "Local Storage/leveldb", "Network", "Origins/a", "localstorage"];
        let cached = CACHES.iter().map(|cache| format!("{cache}/Version 17/Records")).collect::<Vec<_>>();
        let all = kept.into_iter().chain(cached.iter().map(String::as_str)).collect::<Vec<_>>();
        let profile = profile(&all);
        assert_eq!(size(cached_files(&profile)), 100 * CACHES.len() as u64);
        remove_cache(&profile);
        assert_eq!(size(cached_files(&profile)), 0);
        for folder in kept {
            assert!(profile.join(folder).join("file").exists(), "{folder}");
        }
        fs::remove_dir_all(profile).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn files_with_two_names_count_once() {
        let profile = profile(&["Records", "Blobs"]);
        fs::hard_link(profile.join("Records/file"), profile.join("Blobs/same")).unwrap();
        assert_eq!(size(files_in(&profile)), 200);
        fs::remove_dir_all(profile).unwrap();
    }
}
