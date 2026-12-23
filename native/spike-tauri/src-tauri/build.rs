fn main() {
    let commands = &["has_local", "list_servers", "save_server", "connect", "connect_local", "open_servers", "track_generation"];
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri build script failed");
}
