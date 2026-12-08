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

// Downloads one file into Downloads (Android: the app's cache, where the installer can read it). Returns its path.
#[tauri::command]
async fn download(app: tauri::AppHandle, id: String, url: String, name: String) -> Result<String, String> {
    if !url.starts_with("https://") { return Err("Only https downloads.".into()); }
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._- ".contains(*c)).collect();
    if safe.is_empty() || safe.starts_with('.') { return Err("Bad file name.".into()); }
    let dir = if cfg!(target_os = "android") { app.path().app_cache_dir() } else { app.path().download_dir() }.map_err(|e| e.to_string())?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let path = dir.join(&safe);
    let part = dir.join(format!("{safe}.part"));
    let res = reqwest::Client::builder().user_agent("ZenithHub").build().map_err(|e| e.to_string())?
        .get(&url).send().await.map_err(|e| format!("Couldn't start the download ({e})."))?;
    if !res.status().is_success() { return Err(format!("The download failed (HTTP {}).", res.status().as_u16())); }
    let total = res.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    let mut stream = res.bytes_stream();
    let (mut got, mut last) = (0u64, 0u64);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("The download stopped ({e})."))?;
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        got += chunk.len() as u64;
        if got - last > 256 * 1024 || got == total { last = got; let _ = app.emit("dl", Progress { id: id.clone(), got, total }); }
    }
    file.flush().await.map_err(|e| e.to_string())?;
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
        .invoke_handler(tauri::generate_handler![device, download])
        .run(tauri::generate_context!())
        .expect("error while running Zenith Hub");
}
