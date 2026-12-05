// This command does not enumerate or expose installed software, file paths,
// launch arguments, window titles, player names, or world/server information.
use serde::Serialize;

#[derive(Serialize)]
pub(crate) struct MinecraftActivity {
    java: bool,
    bedrock: bool,
}

const HOSTED_ORIGIN: &str = "https://minecord-8vg2.onrender.com";
const FAILED: &str = "Game activity check failed.";

fn require_hosted_main(main: &tauri::WebviewWindow) -> Result<(), &'static str> {
    if main.label() != "main" || !main.url().is_ok_and(|url| {
        url.origin().ascii_serialization() == HOSTED_ORIGIN
            && url.path() == "/app"
            && url.username().is_empty()
            && url.password().is_none()
    }) {
        return Err("Game activity can only be checked from the MineCord app.");
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn detect_minecraft_activity(
    main: tauri::WebviewWindow,
) -> Result<MinecraftActivity, &'static str> {
    require_hosted_main(&main)?;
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

const REGISTERED_GAMES: &[&str] = &[
    "roblox", "fortnite", "rocket-league", "stardew-valley", "terraria", "valorant", "among-us",
];

fn validate_registered_games(games: &[String]) -> Result<(), &'static str> {
    if games.len() > REGISTERED_GAMES.len() || games.iter().enumerate().any(|(index, game)| {
        !REGISTERED_GAMES.contains(&game.as_str()) || games[..index].contains(game)
    }) {
        return Err("Choose unique games from the Registered Games catalog.");
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn detect_registered_games(
    main: tauri::WebviewWindow,
    games: Vec<String>,
) -> Result<Vec<String>, &'static str> {
    require_hosted_main(&main)?;
    validate_registered_games(&games)?;
    if games.is_empty() {
        return Ok(Vec::new());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || windows::probe_registered(&games))
            .await
            .map_err(|_| FAILED)?
    }
    #[cfg(not(windows))]
    {
        Err("Registered Games detection is only available on Windows.")
    }
}

#[cfg(any(windows, test))]
fn parse_registered(stdout: &[u8], requested: &[String]) -> Result<Vec<String>, &'static str> {
    // Only exact IDs requested for this probe can cross IPC, even if the
    // subprocess unexpectedly printed some other data.
    let output = std::str::from_utf8(stdout).map_err(|_| FAILED)?;
    let mut matched = Vec::with_capacity(requested.len());
    for id in output.lines() {
        if !requested.iter().any(|expected| expected == id) || matched.iter().any(|prior| prior == id) {
            return Err(FAILED);
        }
        matched.push(id.to_owned());
    }
    Ok(matched)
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
    use super::{parse_probe, parse_registered, MinecraftActivity, FAILED};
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
    static REGISTERED_ACTIVE: Mutex<()> = Mutex::new(());
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // Match the existing Electron detection rules. The query is fixed at
    // compile time and only two booleans leave the subprocess.
    const QUERY: &str = r#"
$java = Get-Process -Name 'javaw' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match '^Minecraft(\s|\*|$)' } | Select-Object -First 1
$bedrock = Get-Process -Name 'Minecraft.Windows' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
'{0}{1}' -f [int][bool]$java, [int][bool]$bedrock
"#;

    // Exact retail game process names. Generic launchers, anti-cheat
    // services, and unrelated processes do not trigger game activity.
    const REGISTERED_QUERY: &str = r#"
$catalog = @{
  'roblox' = 'RobloxPlayerBeta'
  'fortnite' = 'FortniteClient-Win64-Shipping'
  'rocket-league' = 'RocketLeague'
  'stardew-valley' = 'Stardew Valley'
  'terraria' = 'Terraria'
  'valorant' = 'VALORANT-Win64-Shipping'
  'among-us' = 'Among Us'
}
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
foreach ($id in ($env:MINECORD_REGISTERED_GAME_IDS -split ',')) {
  if (!$catalog.ContainsKey($id)) { exit 2 }
  if (Get-Process -Name ($catalog[$id]) -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } | Select-Object -First 1) {
    Write-Output $id
  }
}
"#;

    pub(super) fn probe() -> Result<MinecraftActivity, &'static str> {
        let _active = ACTIVE.try_lock().map_err(|_| FAILED)?;
        parse_probe(&run_query(QUERY, "")?)
    }

    pub(super) fn probe_registered(games: &[String]) -> Result<Vec<String>, &'static str> {
        let _active = REGISTERED_ACTIVE.try_lock().map_err(|_| FAILED)?;
        // Only validated canonical IDs go to the child as inert environment
        // data. The PowerShell source is always the static script above.
        parse_registered(&run_query(REGISTERED_QUERY, &games.join(","))?, games)
    }

    fn run_query(query: &'static str, registered_ids: &str) -> Result<Vec<u8>, &'static str> {
        let system_root = env::var_os("SystemRoot").map(PathBuf::from).ok_or(FAILED)?;
        if !system_root.is_absolute() {
            return Err(FAILED);
        }
        let executable = system_root.join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
        let mut child = Command::new(executable)
            .args(["-NoProfile", "-NoLogo", "-NonInteractive", "-Command", query])
            .env("MINECORD_REGISTERED_GAME_IDS", registered_ids)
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
                    return Ok(output.stdout);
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
    use super::{parse_probe, parse_registered, validate_registered_games, REGISTERED_GAMES};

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
    #[test]
    fn registered_input_only_accepts_unique_catalog_ids() {
        let all = REGISTERED_GAMES.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        assert!(validate_registered_games(&[]).is_ok());
        assert!(validate_registered_games(&all).is_ok());
        for games in [
            vec!["unknown".into()],
            vec!["roblox; Write-Output exploit".into()],
            vec!["ROBLOX".into()],
            vec!["roblox,fortnite".into()],
            vec!["roblox".into(), "roblox".into()],
        ] {
            assert!(validate_registered_games(&games).is_err());
        }
    }

    #[test]
    fn registered_output_only_returns_requested_game_ids() {
        let games = vec!["fortnite".to_string(), "roblox".to_string()];
        assert_eq!(parse_registered(b"", &games).unwrap(), Vec::<String>::new());
        assert_eq!(parse_registered(b"fortnite\r\nroblox\r\n", &games).unwrap(), games);
        for output in [&b"terraria\n"[..], &b"ROBLOX\n"[..], &b"RobloxPlayerBeta.exe\n"[..],
            &b"roblox\nroblox\n"[..], &b"roblox\n\n"[..], &[0xff][..]] {
            assert!(parse_registered(output, &games).is_err());
        }
    }

}
