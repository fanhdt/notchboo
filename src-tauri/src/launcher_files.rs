use serde::Serialize;
use std::{
    collections::VecDeque,
    path::PathBuf,
    process::Command,
    sync::{Mutex, OnceLock, RwLock},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const MAX_ENTRIES: usize = 5_000;
const MAX_DEPTH: usize = 4;
const MAX_RESULTS: usize = 40;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherFile {
    pub path: String,
    pub name: String,
    pub is_directory: bool,
}

static FILE_CATALOG: OnceLock<RwLock<Vec<LauncherFile>>> = OnceLock::new();
static FILE_SCAN_LOCK: Mutex<()> = Mutex::new(());

fn catalog() -> &'static RwLock<Vec<LauncherFile>> {
    FILE_CATALOG.get_or_init(|| RwLock::new(Vec::new()))
}

fn search_roots() -> Vec<PathBuf> {
    let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) else {
        return Vec::new();
    };

    ["Desktop", "Documents", "Downloads"]
        .into_iter()
        .map(|name| profile.join(name))
        .filter(|path| path.is_dir())
        .collect()
}

fn scan_files() -> Result<Vec<LauncherFile>, String> {
    let roots = search_roots();
    let mut results = Vec::new();
    let mut queue = VecDeque::new();

    for root in &roots {
        queue.push_back((root.clone(), 0usize));
    }

    while let Some((directory, depth)) = queue.pop_front() {
        if results.len() >= MAX_ENTRIES {
            break;
        }

        let entries = match std::fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in entries.flatten() {
            if results.len() >= MAX_ENTRIES {
                break;
            }

            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();

            // Hindari folder tersembunyi dan folder sistem yang tidak relevan.
            if name.starts_with('.') {
                continue;
            }

            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => continue,
            };

            // Symlink tidak diikuti untuk mencegah keluar dari cakupan folder.
            if file_type.is_symlink() {
                continue;
            }

            let is_directory = file_type.is_dir();

            results.push(LauncherFile {
                path: path.to_string_lossy().into_owned(),
                name,
                is_directory,
            });

            if is_directory && depth < MAX_DEPTH {
                queue.push_back((path, depth + 1));
            }
        }
    }

    results.sort_by_key(|a| a.name.to_lowercase());

    Ok(results)
}

fn get_files(refresh: bool) -> Result<Vec<LauncherFile>, String> {
    if !refresh {
        let cached = catalog()
            .read()
            .map_err(|_| "File catalog sedang tidak tersedia.".to_string())?;

        if !cached.is_empty() {
            return Ok(cached.clone());
        }
    }

    let _scan_guard = FILE_SCAN_LOCK
        .lock()
        .map_err(|_| "Pemindaian file sedang tidak tersedia.".to_string())?;

    if !refresh {
        let cached = catalog()
            .read()
            .map_err(|_| "File catalog sedang tidak tersedia.".to_string())?;

        if !cached.is_empty() {
            return Ok(cached.clone());
        }
    }

    let scanned = scan_files()?;

    let mut cached = catalog()
        .write()
        .map_err(|_| "File catalog sedang tidak tersedia.".to_string())?;

    *cached = scanned.clone();

    Ok(scanned)
}

fn search_rank(name: &str, query: &str) -> Option<usize> {
    let name = name.to_lowercase();
    let query = query.trim().to_lowercase();

    if query.is_empty() {
        return None;
    }

    if name == query {
        return Some(0);
    }

    if name.starts_with(&query) {
        return Some(1);
    }

    let query_words: Vec<&str> = query.split_whitespace().collect();
    let name_words: Vec<&str> = name.split_whitespace().collect();

    if query_words.iter().all(|word| {
        name_words
            .iter()
            .any(|name_word| name_word.starts_with(word))
    }) {
        return Some(2);
    }

    if query_words.iter().all(|word| name.contains(word)) {
        return Some(3);
    }

    None
}

fn filter_files(files: &[LauncherFile], query: &str) -> Vec<LauncherFile> {
    if query.trim().chars().count() < 2 {
        return Vec::new();
    }
    let mut matches: Vec<_> = files
        .iter()
        .filter_map(|file| search_rank(&file.name, query).map(|rank| (rank, file)))
        .collect();

    matches.sort_by(|(rank_a, file_a), (rank_b, file_b)| {
        rank_a
            .cmp(rank_b)
            .then_with(|| file_a.name.to_lowercase().cmp(&file_b.name.to_lowercase()))
    });

    matches
        .into_iter()
        .take(MAX_RESULTS)
        .map(|(_, file)| file.clone())
        .collect()
}

#[tauri::command]
pub async fn launcher_search_files(query: String) -> Result<Vec<LauncherFile>, String> {
    let query = query.trim().to_string();

    if query.chars().count() < 2 {
        return Ok(Vec::new());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let files = get_files(false)?;
        Ok(filter_files(&files, &query))
    })
    .await
    .map_err(|error| format!("Launcher file search gagal: {error}"))?
}

#[tauri::command]
pub async fn launcher_refresh_files() -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(get_files(true)?.len()))
        .await
        .map_err(|error| format!("Launcher file refresh gagal: {error}"))?
}

#[tauri::command]
pub fn launcher_open_file(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let requested = PathBuf::from(&path);

        if !requested.exists() {
            return Err("File atau folder sudah tidak ditemukan.".to_string());
        }

        let canonical = requested
            .canonicalize()
            .map_err(|error| format!("Gagal memvalidasi lokasi: {error}"))?;

        let roots = search_roots();
        let allowed = roots.iter().any(|root| {
            root.canonicalize()
                .map(|root| canonical.starts_with(root))
                .unwrap_or(false)
        });

        if !allowed {
            return Err("Lokasi berada di luar folder pencarian Launcher.".to_string());
        }

        let explorer = std::env::var_os("WINDIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
            .join("explorer.exe");

        Command::new(explorer)
            .arg(canonical)
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|error| format!("Gagal membuka file atau folder: {error}"))?;

        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Pencarian file Launcher saat ini hanya tersedia di Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str) -> LauncherFile {
        LauncherFile {
            path: format!(r"C:\Users\Test\Documents\{name}"),
            name: name.to_string(),
            is_directory: false,
        }
    }

    #[test]
    fn search_is_case_insensitive() {
        let files = vec![file("Project Notes.pdf"), file("Photo.png")];
        let results = filter_files(&files, "PROJECT");

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Project Notes.pdf");
    }

    #[test]
    fn exact_matches_are_ranked_first() {
        let files = vec![file("Project Notes.pdf"), file("Notes")];
        let results = filter_files(&files, "notes");

        assert_eq!(results[0].name, "Notes");
    }

    #[test]
    fn short_query_returns_no_results() {
        assert!(filter_files(&[file("Notes.pdf")], "n").is_empty());
    }

    #[test]
    fn result_count_is_limited() {
        let files: Vec<_> = (0..100)
            .map(|index| file(&format!("Document {index}.pdf")))
            .collect();

        assert_eq!(filter_files(&files, "document").len(), MAX_RESULTS);
    }
}
