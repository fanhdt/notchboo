use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, params};
use serde::Serialize;

const ALLOWED_COMMAND_IDS: &[&str] = &[
    "open-settings",
    "open-clipboard",
    "open-shelf",
    "open-tasks",
    "media-play",
    "media-pause",
    "media-toggle",
    "media-previous",
    "media-next",
    "monitor-on",
    "monitor-off",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherUsage {
    pub app_id: String,
    pub app_name: String,
    pub launch_count: u64,
    pub last_launched: i64,
    pub is_favorite: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherCommandUsage {
    pub command_id: String,
    pub use_count: u64,
    pub last_used: i64,
}

pub struct LauncherUsageState {
    connection: Mutex<Connection>,
}

impl LauncherUsageState {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref();

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat folder launcher: {e}"))?;
        }

        let connection =
            Connection::open(path).map_err(|e| format!("Gagal membuka database launcher: {e}"))?;

        connection
            .busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| format!("Gagal mengatur timeout database launcher: {e}"))?;

        connection
            .execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;

                CREATE TABLE IF NOT EXISTS launcher_usage (
                    app_id TEXT PRIMARY KEY NOT NULL,
                    app_name TEXT NOT NULL,
                    launch_count INTEGER NOT NULL DEFAULT 0,
                    last_launched INTEGER NOT NULL DEFAULT 0,
                    is_favorite INTEGER NOT NULL DEFAULT 0
                        CHECK (is_favorite IN (0, 1))
                );

                CREATE INDEX IF NOT EXISTS idx_launcher_recent
                    ON launcher_usage(launch_count DESC, last_launched DESC);

                CREATE INDEX IF NOT EXISTS idx_launcher_favorites
                    ON launcher_usage(is_favorite DESC, launch_count DESC);

                CREATE TABLE IF NOT EXISTS launcher_command_history (
                    command_id TEXT PRIMARY KEY NOT NULL,
                    use_count INTEGER NOT NULL DEFAULT 0,
                    last_used INTEGER NOT NULL DEFAULT 0
                );

                CREATE INDEX IF NOT EXISTS idx_launcher_command_recent
                    ON launcher_command_history(last_used DESC);
                ",
            )
            .map_err(|e| format!("Gagal menyiapkan database launcher: {e}"))?;

        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.connection
            .lock()
            .map_err(|_| "Database launcher sedang tidak tersedia.".to_string())
    }

    pub fn record_launch(&self, app_id: &str, app_name: &str) -> Result<(), String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| format!("Waktu sistem tidak valid: {e}"))?
            .as_secs() as i64;

        self.lock()?
            .execute(
                "
                INSERT INTO launcher_usage (
                    app_id,
                    app_name,
                    launch_count,
                    last_launched
                )
                VALUES (?1, ?2, 1, ?3)
                ON CONFLICT(app_id) DO UPDATE SET
                    app_name = excluded.app_name,
                    launch_count = launcher_usage.launch_count + 1,
                    last_launched = excluded.last_launched
                ",
                params![app_id, app_name, now],
            )
            .map_err(|e| format!("Gagal mencatat penggunaan aplikasi: {e}"))?;

        Ok(())
    }

    pub fn set_favorite(&self, app_id: &str, app_name: &str, favorite: bool) -> Result<(), String> {
        self.lock()?
            .execute(
                "
                INSERT INTO launcher_usage (
                    app_id,
                    app_name,
                    is_favorite
                )
                VALUES (?1, ?2, ?3)
                ON CONFLICT(app_id) DO UPDATE SET
                    app_name = excluded.app_name,
                    is_favorite = excluded.is_favorite
                ",
                params![app_id, app_name, favorite],
            )
            .map_err(|e| format!("Gagal mengubah favorite aplikasi: {e}"))?;

        Ok(())
    }

    pub fn list(&self) -> Result<Vec<LauncherUsage>, String> {
        let connection = self.lock()?;

        let mut statement = connection
            .prepare(
                "
                SELECT
                    app_id,
                    app_name,
                    launch_count,
                    last_launched,
                    is_favorite
                FROM launcher_usage
                ORDER BY
                    is_favorite DESC,
                    launch_count DESC,
                    last_launched DESC,
                    app_name COLLATE NOCASE ASC
                ",
            )
            .map_err(|e| format!("Gagal menyiapkan daftar launcher: {e}"))?;

        let rows = statement
            .query_map([], |row| {
                let launch_count: i64 = row.get(2)?;

                Ok(LauncherUsage {
                    app_id: row.get(0)?,
                    app_name: row.get(1)?,
                    launch_count: u64::try_from(launch_count).unwrap_or(0),
                    last_launched: row.get(3)?,
                    is_favorite: row.get(4)?,
                })
            })
            .map_err(|e| format!("Gagal mengambil daftar launcher: {e}"))?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Gagal membaca data launcher: {e}"))
    }

    pub fn record_command(&self, command_id: &str) -> Result<(), String> {
        if !ALLOWED_COMMAND_IDS.contains(&command_id) {
            return Err("Identitas command Launcher tidak dikenal.".into());
        }

        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| format!("Waktu sistem tidak valid: {e}"))?
            .as_secs() as i64;

        self.lock()?
            .execute(
                "
                INSERT INTO launcher_command_history (command_id, use_count, last_used)
                VALUES (?1, 1, ?2)
                ON CONFLICT(command_id) DO UPDATE SET
                    use_count = launcher_command_history.use_count + 1,
                    last_used = excluded.last_used
                ",
                params![command_id, now],
            )
            .map_err(|e| format!("Gagal menyimpan riwayat command: {e}"))?;

        Ok(())
    }

    pub fn list_commands(&self, limit: u32) -> Result<Vec<LauncherCommandUsage>, String> {
        let connection = self.lock()?;
        let limit = i64::from(limit.clamp(1, 20));

        let mut statement = connection
            .prepare(
                "
                SELECT command_id, use_count, last_used
                FROM launcher_command_history
                ORDER BY last_used DESC, use_count DESC
                LIMIT ?1
                ",
            )
            .map_err(|e| format!("Gagal menyiapkan riwayat command: {e}"))?;

        let rows = statement
            .query_map([limit], |row| {
                let use_count: i64 = row.get(1)?;

                Ok(LauncherCommandUsage {
                    command_id: row.get(0)?,
                    use_count: u64::try_from(use_count).unwrap_or(0),
                    last_used: row.get(2)?,
                })
            })
            .map_err(|e| format!("Gagal mengambil riwayat command: {e}"))?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Gagal membaca riwayat command: {e}"))
    }
}

#[tauri::command]
pub fn launcher_usage_list(
    state: tauri::State<'_, LauncherUsageState>,
) -> Result<Vec<LauncherUsageWithIcon>, String> {
    let usage = state.list()?;

    Ok(usage
        .into_iter()
        .map(|item| LauncherUsageWithIcon {
            app_id: item.app_id,
            app_name: item.app_name,
            launch_count: item.launch_count,
            last_launched: item.last_launched,
            is_favorite: item.is_favorite,
            icon: None,
        })
        .collect())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherUsageWithIcon {
    pub app_id: String,
    pub app_name: String,
    pub launch_count: u64,
    pub last_launched: i64,
    pub is_favorite: bool,
    pub icon: Option<String>,
}

#[tauri::command]
pub fn launcher_set_favorite(
    app_id: String,
    app_name: String,
    favorite: bool,
    state: tauri::State<'_, LauncherUsageState>,
) -> Result<(), String> {
    if app_id.trim().is_empty() {
        return Err("Identitas aplikasi tidak valid.".into());
    }

    // Nama dari frontend tidak dipercaya.
    // Gunakan nama resmi dari katalog aplikasi.
    let _ = app_name;

    let app = crate::launcher_apps::resolve_app(&app_id)?;

    state.set_favorite(&app.id, &app.name, favorite)
}

#[tauri::command]
pub fn launcher_command_history_record(
    command_id: String,
    state: tauri::State<'_, LauncherUsageState>,
) -> Result<(), String> {
    state.record_command(&command_id)
}

#[tauri::command]
pub fn launcher_command_history_list(
    limit: Option<u32>,
    state: tauri::State<'_, LauncherUsageState>,
) -> Result<Vec<LauncherCommandUsage>, String> {
    state.list_commands(limit.unwrap_or(10))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state() -> LauncherUsageState {
        let id = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();

        let path = std::env::temp_dir().join(format!("mochi-launcher-{id}.sqlite3"));
        LauncherUsageState::open(path).unwrap()
    }

    #[test]
    fn records_and_lists_command_history() {
        let state = test_state();

        state.record_command("open-settings").unwrap();
        state.record_command("open-settings").unwrap();
        state.record_command("media-next").unwrap();

        let history = state.list_commands(10).unwrap();

        assert_eq!(history.len(), 2);
        let settings = history
            .iter()
            .find(|item| item.command_id == "open-settings")
            .unwrap();

        assert_eq!(settings.use_count, 2);
        assert!(settings.last_used > 0);
    }

    #[test]
    fn rejects_unknown_command_ids() {
        let state = test_state();

        assert!(state.record_command("powershell-free-command").is_err());
        assert!(state.list_commands(10).unwrap().is_empty());
    }

    #[test]
    fn clamps_command_history_limit() {
        let state = test_state();

        for command_id in [
            "open-settings",
            "open-clipboard",
            "open-shelf",
            "open-tasks",
            "media-play",
            "media-pause",
        ] {
            state.record_command(command_id).unwrap();
        }

        assert_eq!(state.list_commands(0).unwrap().len(), 1);
        assert_eq!(state.list_commands(100).unwrap().len(), 6);
    }
}
