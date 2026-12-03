use std::{
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    thread,
    time::{Duration, Instant},
};

use reqwest::{redirect::Policy, Client, Url};
use serde::Deserialize;

pub const HOSTED_APP: &str = "https://minecord-8vg2.onrender.com/app";

#[derive(Deserialize)]
struct Health {
    ok: bool,
    service: String,
}

async fn ready(client: &Client, health: &Url) -> bool {
    let Ok(response) = client.get(health.clone()).header("Cache-Control", "no-cache").send().await else {
        return false;
    };
    if !response.status().is_success()
        || !response.headers().get("content-type").and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.starts_with("application/json"))
    {
        return false;
    }
    let Ok(bytes) = response.bytes().await else { return false; };
    serde_json::from_slice::<Health>(&bytes).is_ok_and(|status| status.ok && status.service == "minecord")
}

pub fn wait_for_service(window: tauri::WebviewWindow) {
    // Only probe while this app is starting. Do not keep the host awake after
    // navigation, and never navigate to a proxy error or untrusted redirect.
    let closed = Arc::new(AtomicBool::new(false));
    let on_close = closed.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            on_close.store(true, Ordering::Relaxed);
        }
    });
    thread::spawn(move || {
        let app_url = Url::parse(HOSTED_APP).expect("valid static MineCord URL");
        let health = app_url.join("/health").expect("valid static health path");
        let Ok(client) = Client::builder().timeout(Duration::from_secs(7)).redirect(Policy::none()).build() else {
            let _ = window.eval("window.showMinecordStartupStatus?.('Could not start the connection. Close and reopen MineCord to retry.')");
            return;
        };
        let started = Instant::now();
        loop {
            if closed.load(Ordering::Relaxed) { return; }
            if tauri::async_runtime::block_on(ready(&client, &health)) {
                if window.navigate(app_url.clone()).is_ok() { return; }
            }
            let elapsed = started.elapsed();
            if elapsed >= Duration::from_secs(12) {
                let message = if elapsed >= Duration::from_secs(75) {
                    "Still waiting for the server. Check your internet connection. MineCord will keep trying while this window is open."
                } else {
                    "The MineCord server may be waking up. We’ll open your chats when it’s ready."
                };
                let _ = window.eval(&format!("window.showMinecordStartupStatus?.({})", serde_json::json!(message)));
            }
            thread::sleep(if elapsed >= Duration::from_secs(75) { Duration::from_secs(12) } else { Duration::from_secs(3) });
        }
    });
}
