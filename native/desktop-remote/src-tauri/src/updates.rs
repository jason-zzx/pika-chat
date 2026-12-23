//! Updates from the app's releases on GitHub.

use std::{error::Error, fs, process::Command};

use tauri::{
    AppHandle, async_runtime,
    utils::{config::BundleType, platform::bundle_type},
};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::{join, sync::Mutex};

use crate::{
    files, http,
    i18n::STRINGS,
    shell::{CommandResult, log_error, on_main},
    views::ask,
    window,
};

type Result<T = ()> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

const RELEASES: &str = "https://github.com/jason-zzx/pika-chat/releases/latest";

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> CommandResult {
    check(&app).await;
    Ok(())
}

/// For menus, where nobody waits for the outcome.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    async_runtime::spawn(async move { check(&app).await });
}

/// Completes once the user has read the outcome. While an earlier check goes on, this only shows the window, and on
/// Linux the dialog that may have ended up behind it.
pub async fn check(app: &AppHandle) {
    log_error("window", on_main(app, window::present).await);
    static RUNNING: Mutex<()> = Mutex::const_new(());
    let Ok(_running) = RUNNING.try_lock() else { return };
    if let Err(error) = update(app).await {
        report(app, error).await;
    }
}

async fn update(app: &AppHandle) -> Result {
    let updater = app.updater_builder().configure_client(http::configure).build()?;
    let Some(update) = updater.check().await? else {
        ask(app, (STRINGS.up_to_date)(&app.package_info().version.to_string()), STRINGS.ok, None).await;
        return Ok(());
    };
    let notice = ask(app, (STRINGS.update_downloading)(&update.version), STRINGS.ok, None);
    // Stays in memory, and is only returned if its signature is right.
    let (_, package) = join!(notice, update.download(|_, _| (), || ()));
    let package = package?;
    if !ask(app, (STRINGS.update_ready)(&update.version), STRINGS.restart_install, Some(STRINGS.later)).await {
        return Ok(());
    }
    log::info!("installs v{}", update.version);
    // Starting the app again does nothing from here on. A new one would remove the package, or go on as the old version.
    on_main(app, window::shut_down).await?.await;
    let handle = app.clone();
    let installed = async_runtime::spawn_blocking(move || install(&handle, &update, &package)).await?;
    if let Err(error) = installed {
        report(app, error).await;
    }
    // Without the update, this brings back the version so far.
    app.request_restart();
    Ok(())
}

/// Asks for administrator rights on Linux. On Windows, the installer takes over and the app ends here.
fn install(app: &AppHandle, update: &Update, package: &[u8]) -> Result {
    // The plugin would leave out the option, without which Fedora's rpm wants a signature in the package itself.
    if bundle_type() == Some(BundleType::Rpm) {
        let path = files::new_file(app, "update.rpm")?;
        fs::write(&path, package)?;
        let status = Command::new("pkexec").args(["rpm", "-U", "--nosignature"]).arg(path).status()?;
        return if status.success() { Ok(()) } else { Err(format!("rpm: {status}").into()) };
    }
    Ok(update.install(package)?)
}

async fn report(app: &AppHandle, error: Box<dyn Error + Send + Sync>) {
    log::error!("update: {error:?}");
    if ask(app, STRINGS.update_error.into(), STRINGS.download, Some(STRINGS.later)).await {
        files::open_external(&RELEASES.parse().expect("url"));
    }
}
