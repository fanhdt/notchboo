use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Command,
    sync::{OnceLock, RwLock},
};

#[cfg(windows)]
use base64::{Engine as _, engine::general_purpose::STANDARD};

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

fn catalog() -> &'static RwLock<Vec<LauncherApp>> {
    APP_CATALOG.get_or_init(|| RwLock::new(Vec::new()))
}

#[cfg(windows)]
const APP_ID_PREFIX: &str = "appsfolder:";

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
fn scan_shortcut_icons() -> HashMap<String, String> {
    let mut icons = HashMap::new();
    let mut shortcuts = Vec::new();

    let roots = [
        std::env::var_os("APPDATA").map(|value| {
            PathBuf::from(value)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
        }),
        std::env::var_os("PROGRAMDATA").map(|value| {
            PathBuf::from(value)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
        }),
    ];

    for root in roots.into_iter().flatten() {
        collect_shortcuts(&root, 0, &mut shortcuts);
    }

    for app in shortcuts {
        if let Some(icon) = app.icon {
            let key = normalize_app_name(&app.name);

            if !key.is_empty() {
                icons.entry(key).or_insert(icon);
            }
        }
    }

    icons
}

#[cfg(windows)]
fn collect_shortcuts(directory: &Path, depth: usize, apps: &mut Vec<LauncherApp>) {
    const MAX_DEPTH: usize = 12;

    if depth > MAX_DEPTH {
        return;
    }

    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();

        let Ok(file_type) = entry.file_type() else {
            continue;
        };

        if file_type.is_symlink() {
            continue;
        }

        if file_type.is_dir() {
            collect_shortcuts(&path, depth + 1, apps);
            continue;
        }

        if !file_type.is_file()
            || !path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
        {
            continue;
        }

        let Some(name) = path
            .file_stem()
            .and_then(|value| value.to_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };

        if is_excluded_app(name) {
            continue;
        }

        let Ok(canonical_path) = path.canonicalize() else {
            continue;
        };

        apps.push(LauncherApp {
            id: canonical_path.to_string_lossy().into_owned(),
            name: name.to_string(),
            icon: crate::launcher_icons::extract_icon_data_url(&canonical_path),
        });
    }
}

#[cfg(windows)]
fn normalize_app_name(name: &str) -> String {
    name.chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

#[cfg(windows)]
fn find_shortcut_icon(icons: &HashMap<String, String>, app_name: &str) -> Option<String> {
    let normalized = normalize_app_name(app_name);

    if normalized.is_empty() {
        return None;
    }

    icons.get(&normalized).cloned()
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
        .map_err(|error| format!("Gagal mengambil daftar aplikasi Windows: {error}"))?;

    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);

        return Err(format!(
            "Windows gagal menyediakan daftar aplikasi: {}",
            reason.trim()
        ));
    }

    let output = String::from_utf8_lossy(&output.stdout);
    let icons = scan_shortcut_icons();

    let mut apps = Vec::new();

    for line in output.lines() {
        let Some((encoded_name, encoded_id)) = line.trim().split_once('|') else {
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

        if name.is_empty() || app_id.is_empty() || is_excluded_app(name) {
            continue;
        }

        apps.push(LauncherApp {
            id: format!("{APP_ID_PREFIX}{app_id}"),
            name: name.to_string(),
            icon: crate::launcher_icons::extract_appsfolder_icon_data_url(app_id)
                .or_else(|| find_shortcut_icon(&icons, name)),
        });
    }

    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    apps.dedup_by(|a, b| a.id.eq_ignore_ascii_case(&b.id));

    Ok(apps)
}

#[cfg(not(windows))]
fn scan_apps() -> Result<Vec<LauncherApp>, String> {
    Ok(Vec::new())
}

fn get_apps(refresh: bool) -> Result<Vec<LauncherApp>, String> {
    let mut cached = catalog()
        .write()
        .map_err(|_| "Application catalog sedang tidak tersedia.".to_string())?;

    if refresh || cached.is_empty() {
        *cached = scan_apps()?;
    }

    Ok(cached.clone())
}

pub(crate) fn launcher_all_apps() -> Result<Vec<LauncherApp>, String> {
    get_apps(false)
}

pub(crate) fn resolve_app(app_id: &str) -> Result<LauncherApp, String> {
    let apps = get_apps(false)?;

    apps.into_iter()
        .find(|app| app.id.eq_ignore_ascii_case(app_id))
        .ok_or_else(|| "Aplikasi tidak ditemukan di katalog launcher.".to_string())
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

fn filter_apps(apps: &[LauncherApp], query: &str, limit: usize) -> Vec<LauncherApp> {
    let mut matches: Vec<_> = apps
        .iter()
        .filter_map(|app| search_rank(&app.name, query).map(|rank| (rank, app)))
        .collect();

    matches.sort_by(|(rank_a, app_a), (rank_b, app_b)| {
        rank_a
            .cmp(rank_b)
            .then_with(|| app_a.name.to_lowercase().cmp(&app_b.name.to_lowercase()))
    });

    matches
        .into_iter()
        .take(limit.clamp(1, 100))
        .map(|(_, app)| app.clone())
        .collect()
}

#[tauri::command]
pub fn launcher_search_apps(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<LauncherApp>, String> {
    let apps = get_apps(false)?;

    Ok(filter_apps(&apps, &query, limit.unwrap_or(30)))
}

#[tauri::command]
pub fn launcher_refresh_apps() -> Result<usize, String> {
    Ok(get_apps(true)?.len())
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
            .ok_or_else(|| "Identitas aplikasi Windows tidak valid.".to_string())?;

        if raw_app_id.contains(['\r', '\n', '\0']) {
            return Err("Identitas aplikasi Windows tidak valid.".to_string());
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
            .map_err(|error| format!("Gagal menjalankan aplikasi: {error}"))?;

        if let Err(error) = usage.record_launch(&app.id, &app.name) {
            eprintln!("Gagal mencatat penggunaan launcher: {error}");
        }

        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = app_id;
        let _ = usage;

        Err("Launcher aplikasi saat ini hanya tersedia di Windows.".to_string())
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
        let apps = vec![app("Visual Studio Code"), app("Notepad")];

        let results = filter_apps(&apps, "visual", 30);

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Visual Studio Code");
    }

    #[test]
    fn exact_matches_are_ranked_first() {
        let apps = vec![app("Visual Studio Code"), app("Code")];

        let results = filter_apps(&apps, "code", 30);

        assert_eq!(results[0].name, "Code");
    }

    #[test]
    fn prefix_matches_are_ranked_first() {
        let apps = vec![app("Visual Studio Code"), app("Code Editor")];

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
        let apps = vec![app("Visual Studio Code"), app("Notepad")];

        let results = filter_apps(&apps, "  visual  ", 30);

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Visual Studio Code");
    }

    #[test]
    fn result_limit_is_respected() {
        let apps = vec![app("Alpha"), app("Beta"), app("Gamma")];

        let results = filter_apps(&apps, "", 2);

        assert_eq!(results.len(), 2);
    }

    #[test]
    fn zero_limit_is_clamped_to_one() {
        let apps = vec![app("Alpha"), app("Beta")];

        let results = filter_apps(&apps, "", 0);

        assert_eq!(results.len(), 1);
    }
}
