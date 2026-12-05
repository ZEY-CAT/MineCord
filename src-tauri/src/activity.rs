// This command does not enumerate or expose installed software, file paths,
// launch arguments, window titles, player names, or world/server information.
use serde::Serialize;

#[derive(Serialize)]
pub(crate) struct MinecraftActivity {
    java: bool,
    bedrock: bool,
}

const HOSTED_ORIGIN: &str = "https://minecord-8vg2.onrender.com";
const FAILED: &str = "Minecraft activity check failed.";

#[tauri::command]
pub(crate) async fn detect_minecraft_activity(
    main: tauri::WebviewWindow,
) -> Result<MinecraftActivity, &'static str> {
    if main.label() != "main" || !main.url().is_ok_and(|url| {
        url.origin().ascii_serialization() == HOSTED_ORIGIN
            && url.path() == "/app"
            && url.username().is_empty()
            && url.password().is_none()
    }) {
        return Err("Minecraft activity can only be checked from the MineCord app.");
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(windows::probe)
            .await
            .map_err(|_| FAILED)?
    }
    #[cfg(not(windows))]
    {
        Err("Native Minecraft activity is only available on Windows.")
    }
}

#[cfg(any(windows, test))]
fn parse_probe(stdout: &[u8]) -> Result<MinecraftActivity, &'static str> {
    let output = std::str::from_utf8(stdout).map_err(|_| FAILED)?;
    match output.trim_matches(['\r', '\n']) {
        "00" => Ok(MinecraftActivity { java: false, bedrock: false }),
        "10" => Ok(MinecraftActivity { java: true, bedrock: false }),
        "01" => Ok(MinecraftActivity { java: false, bedrock: true }),
        "11" => Ok(MinecraftActivity { java: true, bedrock: true }),
        _ => Err(FAILED),
    }
}

#[cfg(windows)]
mod windows {
    use super::{parse_probe, MinecraftActivity, FAILED};
    use std::{
        env,
        os::windows::process::CommandExt,
        path::PathBuf,
        process::{Command, Stdio},
        sync::Mutex,
        thread,
        time::{Duration, Instant},
    };

    static ACTIVE: Mutex<()> = Mutex::new(());
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // Match the existing Electron detection rules. The query is fixed at
    // compile time and only two booleans leave the subprocess.
    const QUERY: &str = r#"
$java = Get-Process -Name 'javaw' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match '^Minecraft(\s|\*|$)' } | Select-Object -First 1
$bedrock = Get-Process -Name 'Minecraft.Windows' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
'{0}{1}' -f [int][bool]$java, [int][bool]$bedrock
"#;

    pub(super) fn probe() -> Result<MinecraftActivity, &'static str> {
        let _active = ACTIVE.try_lock().map_err(|_| FAILED)?;
        let system_root = env::var_os("SystemRoot").map(PathBuf::from).ok_or(FAILED)?;
        if !system_root.is_absolute() {
            return Err(FAILED);
        }
        let executable = system_root.join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
        let mut child = Command::new(executable)
            .args(["-NoProfile", "-NoLogo", "-NonInteractive", "-Command", QUERY])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|_| FAILED)?;
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => {
                    let output = child.wait_with_output().map_err(|_| FAILED)?;
                    return parse_probe(&output.stdout);
                }
                Ok(Some(_)) => return Err(FAILED),
                Ok(None) if start.elapsed() < Duration::from_millis(3_500) => {
                    thread::sleep(Duration::from_millis(50));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(FAILED);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_probe;

    #[test]
    fn accepts_only_the_two_fixed_flags() {
        for (bytes, expected) in [
            (&b"00\r\n"[..], (false, false)),
            (&b"01\r\n"[..], (false, true)),
            (&b"10"[..], (true, false)),
            (&b"11\n"[..], (true, true)),
        ] {
            let activity = parse_probe(bytes).expect("valid output");
            assert_eq!((activity.java, activity.bedrock), expected);
        }
        for bytes in [&b""[..], &b"1"[..], &b"111"[..], &b" 11 "[..], &b"11\nMinecraft"[..], &[0xff][..]] {
            assert!(parse_probe(bytes).is_err());
        }
    }
}
