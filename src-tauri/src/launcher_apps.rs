
use serde::Serialize;
use std::{
    path::PathBuf,
    process::Command,
    sync::{Mutex, OnceLock, RwLock},
};

#[cfg(windows)]
use base64::{engine::general_purpose::STANDARD, Engine as _};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use tauri::State;

use crate::launcher_usage::LauncherUsageState;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherApp {
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
}

static APP_CATALOG: OnceLock<RwLock<Vec<LauncherApp>>> = OnceLock::new();
static APP_SCAN_LOCK: Mutex<()> = Mutex::new(());

const APP_ID_PREFIX: &str = "appsfolder:";

fn catalog() -> &'static RwLock<Vec<LauncherApp>> {
    APP_CATALOG.get_or_init(|| RwLock::new(Vec::new()))
}

#[cfg(windows)]
fn is_excluded_app(name: &str) -> bool {
    let name = name.trim().to_lowercase();

    const EXACT_EXCLUSIONS: &[&str] = &[
        "computer management",
        "console rar manual",
        "control panel",
        "run",
    ];

    const KEYWORD_EXCLUSIONS: &[&str] = &[
        "uninstall",
        "manual",
        "documentation",
        "release notes",
        "what's new",
        "readme",
        "user guide",
        "online documentation",
        "install additional tools",
    ];

    EXACT_EXCLUSIONS.contains(&name.as_str())
        || KEYWORD_EXCLUSIONS
            .iter()
            .any(|keyword| name.contains(keyword))
}

#[cfg(windows)]
fn powershell_path() -> PathBuf {
    std::env::var_os("WINDIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe")
}

#[cfg(windows)]
fn scan_apps() -> Result<Vec<LauncherApp>, String> {
    const SCRIPT: &str = r#"
        Get-StartApps | ForEach-Object {
            $name = [Convert]::ToBase64String(
                [Text.Encoding]::UTF8.GetBytes($_.Name)
            )
            $id = [Convert]::ToBase64String(
                [Text.Encoding]::UTF8.GetBytes($_.AppID)
            )
            "$name|$id"
        }
    "#;

    let output = Command::new(powershell_path())
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .creation_flags(0x08000000)
        .output()
        .map_err(|error| {
            format!("Gagal mengambil daftar aplikasi Windows: {error}")
        })?;

    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);

        return Err(format!(
            "Windows gagal menyediakan daftar aplikasi: {}",
            reason.trim()
        ));
    }

    let output = String::from_utf8_lossy(&output.stdout);
    let mut apps = Vec::new();

    for line in output.lines() {
        let Some((encoded_name, encoded_id)) =
            line.trim().split_once('|')
        else {
            continue;
        };

        let Ok(name_bytes) = STANDARD.decode(encoded_name) else {
            continue;
        };

        let Ok(id_bytes) = STANDARD.decode(encoded_id) else {
            continue;
        };

        let Ok(name) = String::from_utf8(name_bytes) else {
            continue;
        };

        let Ok(app_id) = String::from_utf8(id_bytes) else {
            continue;
        };

        let name = name.trim();
        let app_id = app_id.trim();

        if name.is_empty()
            || app_id.is_empty()
            || is_excluded_app(name)
        {
            continue;
        }

        apps.push(LauncherApp {
            id: format!("{APP_ID_PREFIX}{app_id}"),
            name: name.to_string(),
            icon: None,
        });
    }

    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
    });

    apps.dedup_by(|a, b| {
        a.id.eq_ignore_ascii_case(&b.id)
    });

    Ok(apps)
}

#[cfg(not(windows))]
fn scan_apps() -> Result<Vec<LauncherApp>, String> {
    Ok(Vec::new())
}

/// Mengambil katalog aplikasi dari cache.
/// Proses scan hanya dijalankan satu kali saat cache masih kosong,
/// atau ketika pengguna meminta refresh.
fn get_apps(refresh: bool) -> Result<Vec<LauncherApp>, String> {
    if !refresh {
        let cached = catalog()
            .read()
            .map_err(|_| {
                "Application catalog sedang tidak tersedia.".to_string()
            })?;

        if !cached.is_empty() {
            return Ok(cached.clone());
        }
    }

    let _scan_guard = APP_SCAN_LOCK
        .lock()
        .map_err(|_| {
            "Proses pemindaian aplikasi sedang tidak tersedia.".to_string()
        })?;

    // Periksa ulang setelah memperoleh lock agar tidak melakukan
    // scan dua kali jika request lain sudah menyelesaikannya.
    if !refresh {
        let cached = catalog()
            .read()
            .map_err(|_| {
                "Application catalog sedang tidak tersedia.".to_string()
            })?;

        if !cached.is_empty() {
            return Ok(cached.clone());
        }
    }

    // Scan dilakukan tanpa menahan lock katalog.
    let scanned = scan_apps()?;

    let mut cached = catalog()
        .write()
        .map_err(|_| {
            "Application catalog sedang tidak tersedia.".to_string()
        })?;

    *cached = scanned.clone();

    Ok(scanned)
}

pub(crate) fn resolve_app(app_id: &str) -> Result<LauncherApp, String> {
    let apps = get_apps(false)?;

    apps.into_iter()
        .find(|app| app.id.eq_ignore_ascii_case(app_id))
        .ok_or_else(|| {
            "Aplikasi tidak ditemukan di katalog launcher.".to_string()
        })
}

fn search_rank(name: &str, query: &str) -> Option<usize> {
    let name = name.to_lowercase();
    let query = query.trim().to_lowercase();

    if query.is_empty() {
        return Some(0);
    }

    if name == query {
        return Some(0);
    }

    if name.starts_with(&query) {
        return Some(1);
    }

    let query_words: Vec<&str> = query.split_whitespace().collect();
    let name_words: Vec<&str> = name.split_whitespace().collect();

    if query_words.is_empty() {
        return None;
    }

    let all_words_match = query_words.iter().all(|query_word| {
        name_words
            .iter()
            .any(|name_word| name_word.starts_with(query_word))
    });

    if all_words_match {
        return Some(2);
    }

    if query_words.iter().all(|word| name.contains(word)) {
        return Some(3);
    }

    None
}

fn filter_apps(
    apps: &[LauncherApp],
    query: &str,
    limit: usize,
) -> Vec<LauncherApp> {
    let mut matches: Vec<_> = apps
        .iter()
        .filter_map(|app| {
            search_rank(&app.name, query).map(|rank| (rank, app))
        })
        .collect();

    matches.sort_by(|(rank_a, app_a), (rank_b, app_b)| {
        rank_a
            .cmp(rank_b)
            .then_with(|| {
                app_a
                    .name
                    .to_lowercase()
                    .cmp(&app_b.name.to_lowercase())
            })
    });

    matches
        .into_iter()
        .take(limit.clamp(1, 100))
        .map(|(_, app)| app.clone())
        .collect()
}

#[tauri::command]
pub async fn launcher_search_apps(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<LauncherApp>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let apps = get_apps(false)?;

        Ok(filter_apps(
            &apps,
            &query,
            limit.unwrap_or(30),
        ))
    })
    .await
    .map_err(|error| {
        format!("Launcher search task gagal: {error}")
    })?
}

#[tauri::command]
pub async fn launcher_refresh_apps() -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(get_apps(true)?.len())
    })
    .await
    .map_err(|error| {
        format!("Launcher refresh task gagal: {error}")
    })?
}

/// Mengambil icon hanya untuk aplikasi yang sedang dibutuhkan UI.
/// Maksimal 40 icon per request untuk menghindari pekerjaan berlebihan.
#[tauri::command]
pub async fn launcher_load_app_icons(
    app_ids: Vec<String>,
) -> Result<Vec<LauncherApp>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let apps = get_apps(false)?;
        let mut results = Vec::new();

        for app_id in app_ids.into_iter().take(40) {
            let Some(app) = apps
                .iter()
                .find(|app| {
                    app.id.eq_ignore_ascii_case(&app_id)
                })
            else {
                continue;
            };

            let mut app = app.clone();

            if let Some(raw_id) = app.id.strip_prefix(APP_ID_PREFIX) {
                app.icon =
                    crate::launcher_icons::extract_appsfolder_icon_data_url(
                        raw_id,
                    );
            }

            results.push(app);
        }

        // Simpan icon yang sudah berhasil diambil ke cache katalog.
        if let Ok(mut cached) = catalog().write() {
            for result in &results {
                if let Some(existing) = cached
                    .iter_mut()
                    .find(|item| {
                        item.id.eq_ignore_ascii_case(&result.id)
                    })
                {
                    existing.icon = result.icon.clone();
                }
            }
        }

        Ok(results)
    })
    .await
    .map_err(|error| {
        format!("Launcher icon task gagal: {error}")
    })?
}

#[tauri::command]
pub fn launcher_launch_app(
    app_id: String,
    usage: State<'_, LauncherUsageState>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let app = resolve_app(&app_id)?;

        let raw_app_id = app
            .id
            .strip_prefix(APP_ID_PREFIX)
            .ok_or_else(|| {
                "Identitas aplikasi Windows tidak valid.".to_string()
            })?;

        if raw_app_id.contains(['\r', '\n', '\0']) {
            return Err(
                "Identitas aplikasi Windows tidak valid.".to_string()
            );
        }

        let explorer = std::env::var_os("WINDIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
            .join("explorer.exe");

        let target = format!(r"shell:AppsFolder\{raw_app_id}");

        Command::new(explorer)
            .arg(target)
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|error| {
                format!("Gagal menjalankan aplikasi: {error}")
            })?;

        if let Err(error) =
            usage.record_launch(&app.id, &app.name)
        {
            eprintln!(
                "Gagal mencatat penggunaan launcher: {error}"
            );
        }

        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = app_id;
        let _ = usage;

        Err(
            "Launcher aplikasi saat ini hanya tersedia di Windows."
                .to_string(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str) -> LauncherApp {
        LauncherApp {
            id: format!("appsfolder:{name}"),
            name: name.to_string(),
            icon: None,
        }
    }

    #[test]
    fn search_is_case_insensitive() {
        let apps = vec![
            app("Visual Studio Code"),
            app("Notepad"),
        ];

        let results = filter_apps(&apps, "visual", 30);

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Visual Studio Code");
    }

    #[test]
    fn exact_matches_are_ranked_first() {
        let apps = vec![
            app("Visual Studio Code"),
            app("Code"),
        ];

        let results = filter_apps(&apps, "code", 30);

        assert_eq!(results[0].name, "Code");
    }

    #[test]
    fn prefix_matches_are_ranked_first() {
        let apps = vec![
            app("Visual Studio Code"),
            app("Code Editor"),
        ];

        let results = filter_apps(&apps, "code", 30);

        assert_eq!(results[0].name, "Code Editor");
    }

    #[test]
    fn multiple_words_are_matched() {
        let apps = vec![
            app("Visual Studio Code"),
            app("Visual Studio"),
            app("Notepad"),
        ];

        let results = filter_apps(&apps, "visual code", 30);

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Visual Studio Code");
    }

    #[test]
    fn search_trims_whitespace() {
        let apps = vec![
            app("Visual Studio Code"),
            app("Notepad"),
        ];

        let results = filter_apps(&apps, "  visual  ", 30);

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Visual Studio Code");
    }

    #[test]
    fn result_limit_is_respected() {
        let apps = vec![
            app("Alpha"),
            app("Beta"),
            app("Gamma"),
        ];

        let results = filter_apps(&apps, "", 2);

        assert_eq!(results.len(), 2);
    }

    #[test]
    fn zero_limit_is_clamped_to_one() {
        let apps = vec![
            app("Alpha"),
            app("Beta"),
        ];

        let results = filter_apps(&apps, "", 0);

        assert_eq!(results.len(), 1);
    }
}
