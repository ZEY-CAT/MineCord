fn main() {
    // Hosted webviews must be granted named app commands explicitly.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "updates_enabled",
                "check_update",
                "install_update",
                "set_companion_overlay",
                "detect_minecraft_activity",
                "detect_registered_games",
            ]),
        ),
    )
    .expect("could not build MineCord Tauri capabilities");
}
