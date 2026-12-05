// The desktop pet is opt-in. A visible tray gives the user a reliable way to
// recover the hidden app or quit; otherwise the main window closes normally.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, AppHandle, Manager};

const TRAY_ID: &str = "minecord-companion-tray";
static BACKGROUND_READY: AtomicBool = AtomicBool::new(false);

pub(crate) fn background_ready() -> bool {
    BACKGROUND_READY.load(Ordering::Acquire)
}

pub(crate) fn enable(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    BACKGROUND_READY.store(false, Ordering::Release);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_visible(true)?;
    } else {
        let open = MenuItem::with_id(app, "companion-show-main", "Show MineCord", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "companion-quit", "Quit MineCord", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &quit])?;
        let icon = app.default_window_icon().ok_or("No MineCord tray icon was bundled.")?;
        TrayIconBuilder::with_id(TRAY_ID)
            .icon(icon.clone())
            .tooltip("MineCord · Desktop pet")
            .menu(&menu)
            .show_menu_on_left_click(true)
            .on_menu_event(|app, event| match event.id.as_ref() {
                "companion-show-main" => {
                    if let Some(main) = app.get_webview_window("main") {
                        let _ = main.show();
                        let _ = main.unminimize();
                        let _ = main.set_focus();
                    }
                }
                "companion-quit" => {
                    close_overlay(app);
                    app.exit(0);
                }
                _ => {}
            })
            .build(app)?;
    }
    BACKGROUND_READY.store(true, Ordering::Release);
    Ok(())
}

pub(crate) fn disable(app: &AppHandle) {
    BACKGROUND_READY.store(false, Ordering::Release);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(false);
    }
}

pub(crate) fn close_overlay(app: &AppHandle) {
    disable(app);
    if let Some(overlay) = app.get_webview_window("companion") {
        let _ = overlay.close();
    }
}
