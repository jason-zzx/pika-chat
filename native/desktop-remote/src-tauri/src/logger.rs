//! `desktop.log`, for problems that only show on the user's computer. No cookies, tokens or messages belong in it.

use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    panic,
    path::PathBuf,
    sync::Mutex,
};

use log::{LevelFilter, Log, Metadata, Record};
use tauri::{
    AppHandle, Manager,
    webview::cookie::time::{OffsetDateTime, format_description::well_known::Rfc3339},
};

/// A larger file makes room for a new one at the next start.
const MAX_BYTES: u64 = 1024 * 1024;

struct Logger(Mutex<File>);

impl Log for Logger {
    /// The libraries log addresses and more.
    fn enabled(&self, metadata: &Metadata) -> bool {
        metadata.target().starts_with(env!("CARGO_CRATE_NAME"))
    }

    fn log(&self, record: &Record) {
        if self.enabled(record.metadata()) {
            let time = OffsetDateTime::now_utc().format(&Rfc3339).unwrap_or_default();
            let _ = writeln!(self.0.lock().expect("log"), "{time} [{}] {}", record.level(), record.args());
        }
    }

    fn flush(&self) {}
}

pub fn path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_log_dir()?.join("desktop.log"))
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    fs::create_dir_all(app.path().app_log_dir()?)?;
    let path = path(app)?;
    if fs::metadata(&path).is_ok_and(|file| file.len() > MAX_BYTES) {
        fs::rename(&path, path.with_extension("log.1"))?;
    }
    let file = OpenOptions::new().create(true).append(true).open(path)?;
    if log::set_boxed_logger(Box::new(Logger(Mutex::new(file)))).is_ok() {
        log::set_max_level(LevelFilter::Info);
        panic::set_hook(Box::new(|info| log::error!("{info}")));
    }
    log::info!("started v{} on {}", app.package_info().version, std::env::consts::OS);
    Ok(())
}
