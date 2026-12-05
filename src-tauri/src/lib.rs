mod activity;
mod startup;
#[cfg(windows)]
mod companion_tray;

#[cfg(not(target_os = "ios"))]
use serde::Serialize;
use tauri::Manager;
#[cfg(not(target_os = "ios"))]
use tauri::State;

#[cfg(not(target_os = "ios"))]
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(not(target_os = "ios"))]
struct PendingUpdate(std::sync::Mutex<Option<Update>>);

#[cfg(not(target_os = "ios"))]
#[derive(Serialize, Clone)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

#[cfg(not(target_os = "ios"))]
fn show_update_state(app: &tauri::AppHandle, function: &str, arguments: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(&format!("window.{function}({arguments})"));
    }
}

// Windows WebView2 IPC carries the HTTP Origin, not the document path.
// Keep the capability exact-origin and verify the real WebView URL here.
fn require_minecord_main(main: &tauri::WebviewWindow) -> Result<(), String> {
    if main.label() != "main" {
        return Err("This command is available only in the main MineCord window.".into());
    }
    #[cfg(not(mobile))]
    if !main.url().is_ok_and(|url| {
        url.origin().ascii_serialization() == "https://minecord-8vg2.onrender.com"
            && url.path() == "/app" && url.username().is_empty() && url.password().is_none()
    }) {
        return Err("This command is available only on the MineCord app page.".into());
    }
    Ok(())
}

#[tauri::command]
fn updates_enabled(main: tauri::WebviewWindow) -> Result<bool, String> {
    require_minecord_main(&main)?;
    Ok(signed_updates_configured())
}

fn signed_updates_configured() -> bool {
    !cfg!(target_os = "ios") && !cfg!(debug_assertions) && option_env!("MINECORD_UPDATER_ENABLED") == Some("1")
}

#[cfg(not(mobile))]
fn size_companion_on_monitor(
    main: &tauri::WebviewWindow,
    overlay: &tauri::WebviewWindow,
    width: f64,
    height: f64,
) {
    use tauri::{LogicalSize, PhysicalPosition, PhysicalSize};

    if let Some(monitor) = main.current_monitor().ok().flatten()
        .or_else(|| main.primary_monitor().ok().flatten())
    {
        let work = monitor.work_area();
        let desired = LogicalSize::new(width, height).to_physical::<u32>(monitor.scale_factor());
        let padding = (16.0 * monitor.scale_factor()).round() as u32;
        let width = desired.width.min(work.size.width).max(1);
        let height = desired.height.min(work.size.height).max(1);
        let x = work.position.x.saturating_add(work.size.width.saturating_sub(width).saturating_sub(padding) as i32);
        let y = work.position.y.saturating_add(work.size.height.saturating_sub(height).saturating_sub(padding) as i32);
        // Absolute positioning is controlled by the compositor on some Linux desktops.
        let _ = overlay.set_position(PhysicalPosition::new(x, y));
        let _ = overlay.set_size(PhysicalSize::new(width, height));
    } else {
        let _ = overlay.set_size(LogicalSize::new(width, height));
    }
}

#[tauri::command]
async fn set_companion_overlay(
    app: tauri::AppHandle,
    main: tauri::WebviewWindow,
    visible: bool,
    size: Option<String>,
) -> Result<(), String> {
    require_minecord_main(&main)?;
    if !visible {
        #[cfg(windows)]
        companion_tray::disable(&app);
        if let Some(window) = app.get_webview_window("companion") {
            window.close().map_err(|_| "The desktop pet could not be closed.".to_string())?;
        }
        return Ok(());
    }

    #[cfg(mobile)]
    {
        let _ = size;
        return Err("A desktop pet overlay is not available on this device.".into());
    }

    #[cfg(not(mobile))]
    {
        use tauri::webview::WebviewWindowBuilder;
        use tauri::WebviewUrl;

        let (width, height) = match size.as_deref() {
            Some("small") => (128.0, 120.0),
            None | Some("medium") => (176.0, 164.0),
            Some("large") => (240.0, 220.0),
            Some(_) => return Err("Choose a supported desktop pet size.".into()),
        };
        if let Some(window) = app.get_webview_window("companion") {
            if size.is_some() {
                size_companion_on_monitor(&main, &window, width, height);
            }
            window.show().map_err(|_| "The desktop pet could not be shown.".to_string())?;
            #[cfg(windows)]
            if let Err(error) = companion_tray::enable(&app) {
                eprintln!("MineCord desktop pet tray is unavailable: {error}");
            }
            return Ok(());
        }

        const ADDRESS: &str = "https://minecord-8vg2.onrender.com/companion.html?companionOverlay=1";
        let url = ADDRESS.parse().map_err(|_| "The desktop pet address is invalid.".to_string())?;
        let window = WebviewWindowBuilder::new(&app, "companion", WebviewUrl::External(url))
            .title("MineCord Companion")
            .inner_size(width, height)
            .transparent(true)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .visible(false)
            .on_navigation(|url| url.as_str() == ADDRESS)
            .build()
            .map_err(|_| "The desktop pet overlay could not be opened.".to_string())?;
        size_companion_on_monitor(&main, &window, width, height);
        #[cfg(any(windows, target_os = "macos"))]
        if window.set_ignore_cursor_events(true).is_err() {
            let _ = window.close();
            return Err("The desktop pet could not be made click-through.".into());
        }
        if window.show().is_err() {
            let _ = window.close();
            return Err("The desktop pet could not be shown.".into());
        }
        #[cfg(windows)]
        if let Err(error) = companion_tray::enable(&app) {
            eprintln!("MineCord desktop pet tray is unavailable: {error}");
        }
        Ok(())
    }
}

#[cfg(not(target_os = "ios"))]
#[tauri::command]
async fn check_update(
    app: tauri::AppHandle,
    main: tauri::WebviewWindow,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<UpdateInfo>, String> {
    require_minecord_main(&main)?;
    if !signed_updates_configured() {
        return Ok(None);
    }

    if let Some(update) = pending.0.lock().map_err(|_| "The updater state is unavailable.")?.as_ref() {
        return Ok(Some(UpdateInfo { version: update.version.clone(), notes: update.body.clone() }));
    }

    let update = app.updater().map_err(|_| "The signed updater is not configured.")?
        .check().await.map_err(|_| "MINECORD could not check the signed update service.")?;
    let Some(update) = update else { return Ok(None) };
    let info = UpdateInfo { version: update.version.clone(), notes: update.body.clone() };
    *pending.0.lock().map_err(|_| "The updater state is unavailable.")? = Some(update);
    Ok(Some(info))
}

#[cfg(not(target_os = "ios"))]
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    main: tauri::WebviewWindow,
    pending: State<'_, PendingUpdate>,
    expected_version: Option<String>,
) -> Result<(), String> {
    require_minecord_main(&main)?;
    if !signed_updates_configured() {
        return Err("Automatic updates are not configured for this build.".into());
    }

    let update = {
        let Some(version) = expected_version.as_deref().filter(|version| !version.is_empty()) else {
            return Err("Reopen MineCord to reload the update screen before installing.".into());
        };
        let mut state = pending.0.lock().map_err(|_| "The updater state is unavailable.")?;
        let current = state.as_ref().ok_or("There is no verified update ready to install.")?;
        if current.version != version {
            return Err("The available update changed. Check the new version before installing.".into());
        }
        state.take().ok_or("There is no verified update ready to install.")?
    };
    let progress_app = app.clone();
    let mut received = 0_u64;
    update.download_and_install(
        move |chunk, total| {
            received = received.saturating_add(chunk as u64);
            let total = total.map_or("null".to_string(), |value| value.to_string());
            show_update_state(&progress_app, "minecordUpdateProgress", &format!("{received}, {total}"));
        },
        || {},
    ).await.map_err(|_| "The update could not be downloaded or verified. Your installed version was not replaced.".to_string())?;
    app.restart()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().setup(|app| {
        if let Some(window) = app.get_webview_window("main") {
            startup::wait_for_service(window);
        }
        Ok(())
    }).on_window_event(|window, event| {
        if window.label() != "main" {
            return;
        }
        #[cfg(windows)]
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            let app = window.app_handle();
            if companion_tray::background_ready()
                && app.get_webview_window("companion").is_some()
                && window.hide().is_ok()
            {
                api.prevent_close();
                return;
            }
        }
        if matches!(event, tauri::WindowEvent::Destroyed) {
            #[cfg(windows)]
            companion_tray::disable(window.app_handle());
            if let Some(overlay) = window.app_handle().get_webview_window("companion") {
                let _ = overlay.close();
            }
        }
    });

    #[cfg(windows)]
    let builder = builder.on_page_load(|webview, payload| {
        if webview.label() == "main" && (payload.url().origin().ascii_serialization() != "https://minecord-8vg2.onrender.com"
            || payload.url().path() != "/app" || !payload.url().username().is_empty() || payload.url().password().is_some())
        {
            let app = webview.app_handle().clone();
            tauri::async_runtime::spawn(async move { companion_tray::close_overlay(&app); });
        }
    });

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));

    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![updates_enabled, set_companion_overlay, activity::detect_minecraft_activity, activity::detect_registered_games]);

    #[cfg(not(target_os = "ios"))]
    let builder = builder.manage(PendingUpdate(std::sync::Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            updates_enabled,
            check_update,
            install_update,
            set_companion_overlay,
            activity::detect_minecraft_activity,
            activity::detect_registered_games
        ])
        .plugin(tauri_plugin_updater::Builder::new().build());

    let app = builder
        .build(tauri::generate_context!())
        .expect("MINECORD initialization failed");

    #[cfg(any(windows, target_os = "linux"))]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        if let Err(error) = app.deep_link().register_all() {
            eprintln!("MINECORD could not register its sign-in return link: {error}");
        }
    }

    app.run(|_, _| {});
}
