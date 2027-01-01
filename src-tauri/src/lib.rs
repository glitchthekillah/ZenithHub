// Zenith Hub: the native side is small on purpose. It tells the page what device this is, downloads a file
// to Downloads (with progress), and the page opens it with the opener plugin.

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{Emitter, Manager};
use tokio::io::AsyncWriteExt;

#[derive(Serialize)]
struct Device {
    os: &'static str,            // windows, macos, linux, android
    arch: &'static str,          // x86_64, aarch64, ...
    os_name: String,             // "Windows 11 Pro", "Ubuntu 24.04", ...
    os_version: String,
    distro: String,              // Linux: ID from /etc/os-release
    distro_like: String,         // Linux: ID_LIKE (e.g. "debian", "rhel fedora")
    has_dpkg: bool,
    has_rpm: bool,
    cpu: String,
    cores: usize,
    ram_gb: f64,
}

fn os_release() -> (String, String, String) {
    let text = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    let get = |k: &str| text.lines().find_map(|l| l.strip_prefix(&format!("{k}="))).unwrap_or("").trim_matches('"').to_string();
    (get("ID"), get("ID_LIKE"), get("PRETTY_NAME"))
}

fn exists(p: &str) -> bool { std::path::Path::new(p).exists() }
// Starts a program. Apps that run as administrator (ZenithOverdrive) refuse a plain start (Windows error 740),
// so those go through the shell, which shows the usual admin prompt.
fn start_exe(path: &str) -> Result<(), String> {
    match std::process::Command::new(path).spawn() {
        Ok(_) => Ok(()),
        #[cfg(windows)]
        Err(e) if e.raw_os_error() == Some(740) => {
            use std::os::windows::process::CommandExt;
            std::process::Command::new("cmd").raw_arg(format!("/C start \"\" \"{path}\"")).creation_flags(0x0800_0000).spawn().map(|_| ()).map_err(|e| e.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}
fn hub_copy(app: &tauri::AppHandle, h: &Hint) -> Option<String> {
    let id_safe: String = h.id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let d = app.path().app_local_data_dir().ok()?.join("apps").join(id_safe);
    let mut found: Vec<std::path::PathBuf> = std::fs::read_dir(&d).ok()?.flatten().map(|e| e.path())
        .filter(|p| p.extension().map(|x| x.eq_ignore_ascii_case("exe") || x.eq_ignore_ascii_case("appimage")).unwrap_or(false)).collect();
    // Prefer the file named after the app
    found.sort_by_key(|p| { let n = p.file_stem().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default(); if h.names.iter().any(|w| w.to_lowercase() == n) { 0 } else { 1 } });
    found.first().map(|p| p.to_string_lossy().into_owned())
}

// Which Zenith apps are already on this computer: installed programs (Windows uninstall list, Linux packages,
// Mac Applications), their data folders and running processes. Returns app id -> version ("" when unknown).
#[derive(serde::Deserialize, Clone)]
struct Hint { id: String, #[serde(default)] path: String, #[serde(default)] names: Vec<String>, #[serde(default)] dirs: Vec<String>, #[serde(default)] procs: Vec<String> }

fn expand(p: &str) -> String {
    let mut out = p.to_string();
    for k in ["LOCALAPPDATA", "APPDATA", "HOME", "USERPROFILE"] {
        if let Ok(v) = std::env::var(k) { out = out.replace(&format!("%{k}%"), &v).replace(&format!("${k}"), &v); }
    }
    if let Some(rest) = out.strip_prefix("~/") { if let Ok(h) = std::env::var("HOME") { out = format!("{h}/{rest}"); } }
    out
}

// A Start menu shortcut named after the app (installers and some portable apps make one)
fn shortcut(names: &[String]) -> Option<String> {
    let mut roots = vec![];
    if let Ok(a) = std::env::var("APPDATA") { roots.push(format!(r"{a}\Microsoft\Windows\Start Menu\Programs")); }
    if let Ok(p) = std::env::var("ProgramData") { roots.push(format!(r"{p}\Microsoft\Windows\Start Menu\Programs")); }
    for r in roots { for n in names { let l = format!(r"{r}\{n}.lnk"); if exists(&l) { return Some(l); } } }
    None
}

// The version written into a program (or the program a shortcut points to), e.g. "1.0.21"
#[cfg(windows)]
fn exe_version(path: &str) -> String {
    use std::os::windows::process::CommandExt;
    let p = path.replace('\'', "''");
    let script = format!("$p='{p}'; if ($p -like '*.lnk') {{ $p = (New-Object -ComObject WScript.Shell).CreateShortcut($p).TargetPath }}; if ($p -and (Test-Path $p)) {{ $v = (Get-Item $p).VersionInfo; if ($v.ProductVersion) {{ $v.ProductVersion }} else {{ $v.FileVersion }} }}");
    std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).creation_flags(0x0800_0000).output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().split(['+', ' ']).next().unwrap_or("").to_string()).unwrap_or_default()
}

#[cfg(windows)]
fn programs() -> Vec<(String, String)> {
    use winreg::{enums::*, RegKey};
    let mut out = vec![];
    for (root, path) in [(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")] {
        let Ok(key) = RegKey::predef(root).open_subkey(path) else { continue };
        for sub in key.enum_keys().flatten() {
            let Ok(k) = key.open_subkey(&sub) else { continue };
            let name: String = k.get_value("DisplayName").unwrap_or_default();
            if !name.is_empty() { out.push((name, k.get_value("DisplayVersion").unwrap_or_default())); }
        }
    }
    out
}
#[cfg(not(windows))]
fn programs() -> Vec<(String, String)> {
    let mut out = vec![];
    // Debian family: installed packages and versions
    if let Ok(o) = std::process::Command::new("dpkg-query").args(["-W", "-f", "${Package}\t${Version}\n"]).output() {
        for l in String::from_utf8_lossy(&o.stdout).lines() { if let Some((n, v)) = l.split_once('\t') { out.push((n.to_string(), v.to_string())); } }
    }
    // Mac: apps in /Applications by name
    if let Ok(rd) = std::fs::read_dir("/Applications") {
        for e in rd.flatten() { if let Some(n) = e.file_name().to_str().and_then(|n| n.strip_suffix(".app")) { out.push((n.to_string(), String::new())); } }
    }
    out
}

// Uninstall a Zenith app: runs its own uninstaller (Windows), removes the package (Linux) or moves it to the Trash (Mac).
// Portable apps have no uninstaller: returns "portable:<path of the running exe>" so Hub can show the folder.
#[tauri::command]
fn uninstall(hint: Hint) -> Result<String, String> {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        for (root, path) in [(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")] {
            let Ok(key) = RegKey::predef(root).open_subkey(path) else { continue };
            for sub in key.enum_keys().flatten() {
                let Ok(k) = key.open_subkey(&sub) else { continue };
                let name: String = k.get_value("DisplayName").unwrap_or_default();
                if !hint.names.iter().any(|w| name.eq_ignore_ascii_case(w)) { continue; }
                let cmd: String = k.get_value("UninstallString").map_err(|_| "This app has no uninstaller.".to_string())?;
                use std::os::windows::process::CommandExt;
                std::process::Command::new("cmd").raw_arg(format!("/C \"{cmd}\"")).creation_flags(0x0800_0000).spawn().map_err(|e| e.to_string())?;
                return Ok("started".into());
            }
        }
    }
    #[cfg(target_os = "linux")]
    for n in &hint.names {
        if std::process::Command::new("dpkg-query").args(["-W", n]).output().map(|o| o.status.success()).unwrap_or(false) {
            let ok = std::process::Command::new("pkexec").args(["apt-get", "remove", "-y", n]).status().map(|s| s.success()).unwrap_or(false);
            return if ok { Ok("done".into()) } else { Err("Removing it was cancelled or failed.".into()) };
        }
    }
    #[cfg(target_os = "macos")]
    for n in &hint.names {
        let app = format!("/Applications/{n}.app");
        if exists(&app) {
            let ok = std::process::Command::new("osascript").args(["-e", &format!("tell application \"Finder\" to delete POSIX file \"{app}\"")]).status().map(|s| s.success()).unwrap_or(false);
            return if ok { Ok("done".into()) } else { Err("Couldn't move it to the Trash.".into()) };
        }
    }
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for p in sys.processes().values() {
        let n = p.name().to_string_lossy().to_lowercase();
        if hint.procs.iter().any(|w| n.trim_end_matches(".exe") == w.to_lowercase()) {
            if let Some(exe) = p.exe() { return Ok(format!("portable:{}", exe.display())); }
        }
    }
    Ok("portable:".into())
}

// Open an installed Zenith app: the exe its installer registered (Windows), a running copy, the package (Linux) or the app (Mac)
#[tauri::command]
fn launch(app: tauri::AppHandle, hint: Hint) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        for (root, path) in [(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"), (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")] {
            let Ok(key) = RegKey::predef(root).open_subkey(path) else { continue };
            for sub in key.enum_keys().flatten() {
                let Ok(k) = key.open_subkey(&sub) else { continue };
                let name: String = k.get_value("DisplayName").unwrap_or_default();
                if !hint.names.iter().any(|w| name.eq_ignore_ascii_case(w)) { continue; }
                let icon: String = k.get_value("DisplayIcon").unwrap_or_default();
                let exe = icon.split(',').next().unwrap_or("").trim().trim_matches('"').to_string();
                if exe.to_lowercase().ends_with(".exe") && exists(&exe) {
                    start_exe(&exe)?;
                    return Ok(());
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    for n in &hint.names { if exists(&format!("/Applications/{n}.app")) { std::process::Command::new("open").args(["-a", n]).spawn().map_err(|e| e.to_string())?; return Ok(()); } }
    #[cfg(target_os = "linux")]
    for n in &hint.names { if std::process::Command::new(n).spawn().is_ok() { return Ok(()); } }
    #[cfg(windows)]
    if let Some(l) = shortcut(&hint.names) {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd").raw_arg(format!("/C start \"\" \"{l}\"")).creation_flags(0x0800_0000).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    if !hint.path.is_empty() && exists(&hint.path) { start_exe(&hint.path)?; return Ok(()); }
    if let Some(p) = hub_copy(&app, &hint) { start_exe(&p)?; return Ok(()); }
    // Portable apps: bring up a running copy's exe again
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for p in sys.processes().values() {
        let n = p.name().to_string_lossy().to_lowercase();
        if hint.procs.iter().any(|w| n.trim_end_matches(".exe") == w.to_lowercase()) {
            if let Some(exe) = p.exe() { std::process::Command::new(exe).spawn().map_err(|e| e.to_string())?; return Ok(()); }
        }
    }
    Err("notfound".into())
}

// Is the app open right now? Background updates wait for it to close instead of closing it on you.
#[tauri::command]
fn running(hint: Hint) -> bool {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.processes().values().any(|p| {
        let n = p.name().to_string_lossy().to_lowercase();
        hint.procs.iter().chain(hint.names.iter()).any(|w| n.trim_end_matches(".exe") == w.to_lowercase())
    })
}

// Install what Hub downloaded without any setup windows: closes the app if it's running (updates), then runs the
// installer silently (Inno Setup, NSIS or MSI) and waits for it. "portable" means there's nothing to install.
#[tauri::command]
async fn install(path: String, hint: Hint) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let low = path.to_lowercase();
        let mut sys = sysinfo::System::new();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let mut cmd = if low.ends_with(".msi") {
            let mut c = std::process::Command::new("msiexec"); c.args(["/i", &path, "/qn", "/norestart"]); c
        } else if low.ends_with(".exe") {
            let head = std::fs::read(&path).map(|b| b[..b.len().min(4 << 20)].to_vec()).unwrap_or_default();
            let has = |s: &str| head.windows(s.len()).any(|w| w == s.as_bytes());
            let mut c = std::process::Command::new(&path);
            if has("Inno Setup") { c.args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS", "/SP-"]); }
            else if has("Nullsoft") { c.arg("/S"); }
            else { return Ok("portable".to_string()); }
            c
        } else if low.ends_with(".deb") {
            let mut c = std::process::Command::new("pkexec"); c.args(["apt-get", "install", "-y", &path]); c
        } else { return Ok("portable".to_string()); };
        // Updates can't replace a running app: close it first
        for p in sys.processes().values() {
            let n = p.name().to_string_lossy().to_lowercase();
            if hint.procs.iter().chain(hint.names.iter()).any(|w| n.trim_end_matches(".exe") == w.to_lowercase()) { p.kill(); }
        }
        std::thread::sleep(std::time::Duration::from_millis(800));
        let st = cmd.status().map_err(|e| e.to_string())?;
        if st.success() { let _ = std::fs::remove_file(&path); Ok("installed".to_string()) } else { Err(format!("The installer stopped (code {}).", st.code().unwrap_or(-1))) }
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn installed(app: tauri::AppHandle, hints: Vec<Hint>) -> std::collections::HashMap<String, String> {
    let progs = programs();
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let running: Vec<String> = sys.processes().values().map(|p| p.name().to_string_lossy().to_lowercase().trim_end_matches(".exe").to_string()).collect();
    let mut found = std::collections::HashMap::new();
    for h in hints {
        if let Some((_, v)) = progs.iter().find(|(n, _)| h.names.iter().any(|w| n.eq_ignore_ascii_case(w))) { found.insert(h.id, v.clone()); continue; }
        #[cfg(windows)]
        if let Some(l) = shortcut(&h.names) { found.insert(h.id, exe_version(&l)); continue; }
        #[cfg(windows)]
        if !h.path.is_empty() && exists(&h.path) { found.insert(h.id, exe_version(&h.path)); continue; }
        #[cfg(windows)]
        if let Some(p) = hub_copy(&app, &h) { found.insert(h.id, exe_version(&p)); continue; }
        if (!h.path.is_empty() && exists(&h.path)) || h.dirs.iter().any(|d| exists(&expand(d))) || h.procs.iter().any(|p| running.contains(&p.to_lowercase())) { found.insert(h.id, String::new()); }
    }
    found
}

#[tauri::command]
fn device() -> Device {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    sys.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    let cpu = sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
    let os = if cfg!(target_os = "windows") { "windows" } else if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "android") { "android" } else { "linux" };
    let (distro, distro_like, pretty) = if os == "linux" { os_release() } else { Default::default() };
    Device {
        os,
        arch: std::env::consts::ARCH,
        os_name: if !pretty.is_empty() { pretty } else { sysinfo::System::long_os_version().unwrap_or_default() },
        os_version: sysinfo::System::os_version().unwrap_or_default(),
        distro,
        distro_like,
        has_dpkg: exists("/usr/bin/dpkg"),
        has_rpm: exists("/usr/bin/rpm"),
        cpu,
        cores: sys.cpus().len(),
        ram_gb: (sys.total_memory() as f64 / 1_073_741_824.0 * 10.0).round() / 10.0,
    }
}

#[derive(Clone, Serialize)]
struct Progress { id: String, got: u64, total: u64 }

// Only Zenith's own downloads: what Hub fetches gets installed, so a tampered app list can't send it anywhere else
fn ours(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    let host = u.host_str().unwrap_or("");
    let site = |d: &str| host == d || host.strip_suffix(d).map(|x| x.ends_with('.')).unwrap_or(false);
    u.scheme() == "https" && u.port().is_none() && ((host == "github.com" && u.path().starts_with("/glitchthekillah/")) || site("zenithapp.dev") || site("glitchthekillah.com"))
}

// What went wrong with a file, in words. 28 and 112 are "no space left" on Linux, Mac and Android, and on Windows
fn disk(e: std::io::Error) -> String {
    match e.raw_os_error() { Some(28) | Some(112) => "There's no room left on this device. Free some space and try again.".into(), _ => format!("Hub couldn't save the download ({e}).") }
}

// Downloads one file into Downloads (Android: the app's cache, where the installer can read it). Returns its path.
#[tauri::command]
async fn download(app: tauri::AppHandle, id: String, url: String, name: String) -> Result<String, String> {
    if !ours(&url) { return Err("That download isn't from Zenith, so Hub won't fetch it.".into()); }
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._- ".contains(*c)).collect();
    if safe.is_empty() || safe.starts_with('.') { return Err("Bad file name.".into()); }
    // Nothing lands in Downloads: installers go to Hub's own cache (deleted once installed), portable apps and
    // AppImages to Hub's apps folder, one folder per app, replacing the older copy on update
    let low = safe.to_lowercase();
    let keep = !cfg!(target_os = "android") && !(low.contains("setup") || low.ends_with(".msi") || low.ends_with(".deb") || low.ends_with(".dmg") || low.ends_with(".apk") || low.ends_with(".rpm"));
    let dir = if keep {
        let id_safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
        let d = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("apps").join(&id_safe);
        if let Ok(mut rd) = tokio::fs::read_dir(&d).await { while let Ok(Some(e)) = rd.next_entry().await { let _ = tokio::fs::remove_file(e.path()).await; } }
        d
    } else { app.path().app_cache_dir().map_err(|e| e.to_string())?.join("downloads") };
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let path = dir.join(&safe);
    let part = dir.join(format!("{safe}.part"));
    let res = reqwest::Client::builder().user_agent("ZenithHub").https_only(true).build().map_err(|e| e.to_string())?
        .get(&url).send().await.map_err(|_| "Couldn't start the download. Check your connection and try again.".to_string())?;
    if !res.status().is_success() { return Err(format!("The download page answered with an error ({}). Try again later.", res.status().as_u16())); }
    let total = res.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part).await.map_err(disk)?;
    let mut stream = res.bytes_stream();
    let (mut got, mut last) = (0u64, 0u64);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "The download stopped partway. Check your connection and try again.".to_string())?;
        file.write_all(&chunk).await.map_err(disk)?;
        got += chunk.len() as u64;
        if got - last > 256 * 1024 || got == total { last = got; let _ = app.emit("dl", Progress { id: id.clone(), got, total }); }
    }
    file.flush().await.map_err(disk)?;
    drop(file);
    let _ = tokio::fs::remove_file(&path).await;
    tokio::fs::rename(&part, &path).await.map_err(|e| e.to_string())?;
    // Linux: an AppImage has to be executable to run
    #[cfg(target_os = "linux")]
    if safe.ends_with(".AppImage") {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Clear installers left behind by an install that didn't finish
        .setup(|app| {
            if let Ok(d) = app.path().app_cache_dir() {
                if let Ok(rd) = std::fs::read_dir(d.join("downloads")) { for e in rd.flatten() { let _ = std::fs::remove_file(e.path()); } }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![device, download, installed, uninstall, launch, install, running])
        .run(tauri::generate_context!())
        .expect("error while running Zenith Hub");
}

#[cfg(test)]
mod tests {
    use super::ours;
    #[test] fn zenith_downloads_go_through() {
        for u in ["https://github.com/glitchthekillah/ZenithClipper/releases/download/v1.0.25/ZenithClipper_1.0.25_x64-setup.exe", "https://libra.zenithapp.dev/download/ZenithTracker.exe", "https://accounts.glitchthekillah.com/x"] { assert!(ours(u), "{u}"); }
    }
    #[test] fn nothing_else_does() {
        for u in ["http://libra.zenithapp.dev/a.exe", "https://github.com/someone/x/a.exe", "https://github.com/glitchthekillah/../someone/a.exe", "https://github.com/glitchthekillah/%2e%2e/someone/a.exe", "https://github.com@evil.example/glitchthekillah/a.exe", "https://evilzenithapp.dev/a.exe", "https://zenithapp.dev.evil.example/a.exe", "https://libra.zenithapp.dev:8443/a.exe", "file:///c:/a.exe", ""] { assert!(!ours(u), "{u}"); }
    }
}
