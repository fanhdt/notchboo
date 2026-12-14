use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use super::model::{
    FocusSession, FocusStats, StartFocusSession, now_ms, validate_start,
};
pub struct FocusDb {
    connection: Connection,
}

impl FocusDb {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref();

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("Tidak bisa membuat folder Focus Mode: {error}"))?;
        }

        let connection = Connection::open(path)
            .map_err(|error| format!("Tidak bisa membuka database Focus Mode: {error}"))?;

        Self::initialize(connection)
    }

    #[cfg(test)]
    fn in_memory() -> Result<Self, String> {
        let connection = Connection::open_in_memory()
            .map_err(|error| format!("Tidak bisa membuat database pengujian: {error}"))?;

        Self::initialize(connection)
    }

    fn initialize(connection: Connection) -> Result<Self, String> {
        connection
            .busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|error| format!("Tidak bisa mengatur timeout Focus Mode: {error}"))?;

        connection
            .execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;

                CREATE TABLE IF NOT EXISTS focus_sessions (
                    id                  TEXT PRIMARY KEY,
                    task_id             TEXT,
                    task_title          TEXT,
                    mode                TEXT NOT NULL
                                        CHECK (mode IN ('pomodoro', 'flow')),
                    status              TEXT NOT NULL
                                        CHECK (status IN (
                                            'running',
                                            'paused',
                                            'completed',
                                            'cancelled'
                                        )),
                    duration_min        INTEGER,
                    started_at          INTEGER NOT NULL,
                    segment_started_at  INTEGER,
                    ended_at            INTEGER,
                    elapsed_ms          INTEGER NOT NULL DEFAULT 0
                                        CHECK (elapsed_ms >= 0),
                    created_at          INTEGER NOT NULL,
                    updated_at          INTEGER NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_focus_sessions_history
                    ON focus_sessions(created_at DESC);

                CREATE INDEX IF NOT EXISTS idx_focus_sessions_task
                    ON focus_sessions(task_id, created_at DESC);

                CREATE UNIQUE INDEX IF NOT EXISTS idx_focus_single_active
                    ON focus_sessions((1))
                    WHERE status IN ('running', 'paused');
                ",
            )
            .map_err(|error| format!("Tidak bisa menyiapkan database Focus Mode: {error}"))?;

        Ok(Self { connection })
    }

    pub fn start(&mut self, input: &StartFocusSession) -> Result<FocusSession, String> {
        validate_start(input)?;

        let now = now_ms();
        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Tidak bisa memulai transaksi Focus Mode: {error}"))?;

        let active: bool = transaction
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM focus_sessions
                    WHERE status IN ('running', 'paused')
                )",
                [],
                |row| row.get(0),
            )
            .map_err(|error| format!("Tidak bisa memeriksa sesi aktif: {error}"))?;

        if active {
            return Err("Masih ada sesi fokus yang aktif atau dijeda.".into());
        }

        transaction
            .execute(
                "
                INSERT INTO focus_sessions (
                    id, task_id, task_title, mode, status,
                    duration_min, started_at, segment_started_at,
                    ended_at, elapsed_ms, created_at, updated_at
                )
                VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?6, ?6, NULL, 0, ?6, ?6)
                ",
                params![
                    input.id.trim(),
                    input.task_id,
                    input.task_title,
                    input.mode.as_str(),
                    input.duration_min,
                    now
                ],
            )
            .map_err(|error| format!("Tidak bisa menyimpan sesi fokus: {error}"))?;

        let session = Self::find_by_id(&transaction, &input.id)?;

        transaction
            .commit()
            .map_err(|error| format!("Tidak bisa menyelesaikan transaksi Focus Mode: {error}"))?;

        Ok(session)
    }

    pub fn active(&self) -> Result<Option<FocusSession>, String> {
        let mut session = self
            .connection
            .query_row(
                "
                SELECT id, task_id, task_title, mode, status,
                       duration_min, started_at, segment_started_at,
                       ended_at, elapsed_ms, created_at
                FROM focus_sessions
                WHERE status IN ('running', 'paused')
                LIMIT 1
                ",
                [],
                Self::map_session,
            )
            .optional()
            .map_err(|error| format!("Tidak bisa membaca sesi fokus aktif: {error}"))?;

        if let Some(item) = &mut session
            && item.status == "running"
            && let Some(segment_start) = item.segment_started_at
        {
            item.elapsed_ms = item
                .elapsed_ms
                .saturating_add(now_ms().saturating_sub(segment_start).max(0));
        }

        Ok(session)
    }

    pub fn pause(&mut self, id: &str) -> Result<FocusSession, String> {
        let now = now_ms();
        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Tidak bisa memulai transaksi Focus Mode: {error}"))?;

        let session = Self::find_by_id(&transaction, id)?;

        if session.status != "running" {
            return Err("Sesi fokus tidak sedang berjalan.".into());
        }

        let segment_start = session
            .segment_started_at
            .ok_or_else(|| "Waktu mulai segmen sesi tidak tersedia.".to_string())?;

        let elapsed = session
            .elapsed_ms
            .saturating_add(now.saturating_sub(segment_start).max(0));

        transaction
            .execute(
                "
                UPDATE focus_sessions
                SET status = 'paused',
                    elapsed_ms = ?1,
                    segment_started_at = NULL,
                    updated_at = ?2
                WHERE id = ?3 AND status = 'running'
                ",
                params![elapsed, now, id],
            )
            .map_err(|error| format!("Tidak bisa menjeda sesi fokus: {error}"))?;

        let updated = Self::find_by_id(&transaction, id)?;

        transaction
            .commit()
            .map_err(|error| format!("Tidak bisa menyelesaikan transaksi Focus Mode: {error}"))?;

        Ok(updated)
    }

    pub fn resume(&mut self, id: &str) -> Result<FocusSession, String> {
        let now = now_ms();
        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Tidak bisa memulai transaksi Focus Mode: {error}"))?;

        let session = Self::find_by_id(&transaction, id)?;

        if session.status != "paused" {
            return Err("Sesi fokus tidak sedang dijeda.".into());
        }

        transaction
            .execute(
                "
                UPDATE focus_sessions
                SET status = 'running',
                    segment_started_at = ?1,
                    updated_at = ?1
                WHERE id = ?2 AND status = 'paused'
                ",
                params![now, id],
            )
            .map_err(|error| format!("Tidak bisa melanjutkan sesi fokus: {error}"))?;

        let updated = Self::find_by_id(&transaction, id)?;

        transaction
            .commit()
            .map_err(|error| format!("Tidak bisa menyelesaikan transaksi Focus Mode: {error}"))?;

        Ok(updated)
    }

    pub fn finish(&mut self, id: &str, completed: bool) -> Result<FocusSession, String> {
        let now = now_ms();
        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Tidak bisa memulai transaksi Focus Mode: {error}"))?;

        let session = Self::find_by_id(&transaction, id)?;

        if !matches!(session.status.as_str(), "running" | "paused") {
            return Err("Sesi fokus sudah berakhir.".into());
        }

        let elapsed = if session.status == "running" {
            let segment_start = session
                .segment_started_at
                .ok_or_else(|| "Waktu mulai segmen sesi tidak tersedia.".to_string())?;

            session
                .elapsed_ms
                .saturating_add(now.saturating_sub(segment_start).max(0))
        } else {
            session.elapsed_ms
        };

        let status = if completed { "completed" } else { "cancelled" };

        transaction
            .execute(
                "
                UPDATE focus_sessions
                SET status = ?1,
                    elapsed_ms = ?2,
                    segment_started_at = NULL,
                    ended_at = ?3,
                    updated_at = ?3
                WHERE id = ?4
                ",
                params![status, elapsed, now, id],
            )
            .map_err(|error| format!("Tidak bisa mengakhiri sesi fokus: {error}"))?;

        let updated = Self::find_by_id(&transaction, id)?;

        transaction
            .commit()
            .map_err(|error| format!("Tidak bisa menyelesaikan transaksi Focus Mode: {error}"))?;

        Ok(updated)
    }

    pub fn history(&self, limit: u16) -> Result<Vec<FocusSession>, String> {
        let limit = i64::from(limit.clamp(1, 100));

        let mut statement = self
            .connection
            .prepare(
                "
                SELECT id, task_id, task_title, mode, status,
                       duration_min, started_at, segment_started_at,
                       ended_at, elapsed_ms, created_at
                FROM focus_sessions
                WHERE status IN ('completed', 'cancelled')
                ORDER BY created_at DESC
                LIMIT ?1
                ",
            )
            .map_err(|error| format!("Tidak bisa menyiapkan riwayat fokus: {error}"))?;

        let rows = statement
            .query_map(params![limit], Self::map_session)
            .map_err(|error| format!("Tidak bisa mengambil riwayat fokus: {error}"))?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Tidak bisa membaca riwayat fokus: {error}"))
    }

    pub fn stats(&self) -> Result<FocusStats, String> {
    self.connection
        .query_row(
            "
            SELECT
                COUNT(*) AS total_sessions,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(elapsed_ms), 0),
                COALESCE(
                    CAST(AVG(CASE WHEN status = 'completed' THEN elapsed_ms END) AS INTEGER),
                    0
                ),
                COALESCE(SUM(CASE WHEN mode = 'pomodoro' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN mode = 'flow' THEN 1 ELSE 0 END), 0)
            FROM focus_sessions
            WHERE status IN ('completed', 'cancelled')
            ",
            [],
            |row| {
                Ok(FocusStats {
                    total_sessions: row.get(0)?,
                    completed_sessions: row.get(1)?,
                    cancelled_sessions: row.get(2)?,
                    total_focus_ms: row.get(3)?,
                    average_completed_ms: row.get(4)?,
                    pomodoro_sessions: row.get(5)?,
                    flow_sessions: row.get(6)?,
                })
            },
        )
        .map_err(|error| format!("Tidak bisa membaca statistik Focus Mode: {error}"))
}

    fn find_by_id(transaction: &Transaction<'_>, id: &str) -> Result<FocusSession, String> {
        transaction
            .query_row(
                "
                SELECT id, task_id, task_title, mode, status,
                       duration_min, started_at, segment_started_at,
                       ended_at, elapsed_ms, created_at
                FROM focus_sessions
                WHERE id = ?1
                ",
                params![id],
                Self::map_session,
            )
            .optional()
            .map_err(|error| format!("Tidak bisa membaca sesi fokus: {error}"))?
            .ok_or_else(|| "Sesi fokus tidak ditemukan.".into())
    }

    fn map_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<FocusSession> {
        Ok(FocusSession {
            id: row.get(0)?,
            task_id: row.get(1)?,
            task_title: row.get(2)?,
            mode: row.get(3)?,
            status: row.get(4)?,
            duration_min: row.get(5)?,
            started_at: row.get(6)?,
            segment_started_at: row.get(7)?,
            ended_at: row.get(8)?,
            elapsed_ms: row.get(9)?,
            created_at: row.get(10)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::focus::model::FocusTimerMode;

    fn database() -> FocusDb {
        FocusDb::in_memory().unwrap()
    }

    fn input(id: &str) -> StartFocusSession {
        StartFocusSession {
            id: id.into(),
            task_id: Some("task-1".into()),
            task_title: Some("Menyelesaikan project".into()),
            mode: FocusTimerMode::Pomodoro,
            duration_min: Some(25),
        }
    }

    #[test]
    fn starts_and_restores_active_session() {
        let mut db = database();

        let session = db.start(&input("session-1")).unwrap();

        assert_eq!(session.status, "running");
        assert_eq!(session.mode, "pomodoro");
        assert_eq!(session.duration_min, Some(25));
        assert_eq!(session.task_id.as_deref(), Some("task-1"));

        let active = db.active().unwrap().unwrap();
        assert_eq!(active.id, "session-1");
        assert_eq!(active.status, "running");
    }

    #[test]
    fn prevents_multiple_active_sessions() {
        let mut db = database();

        db.start(&input("session-1")).unwrap();

        assert!(db.start(&input("session-2")).is_err());
    }

    #[test]
    fn pauses_and_resumes_session() {
        let mut db = database();

        db.start(&input("session-1")).unwrap();

        let paused = db.pause("session-1").unwrap();
        assert_eq!(paused.status, "paused");
        assert!(paused.segment_started_at.is_none());

        let resumed = db.resume("session-1").unwrap();
        assert_eq!(resumed.status, "running");
        assert!(resumed.segment_started_at.is_some());
    }

    #[test]
    fn completes_and_cancels_sessions() {
        let mut db = database();

        db.start(&input("completed")).unwrap();
        let completed = db.finish("completed", true).unwrap();

        assert_eq!(completed.status, "completed");
        assert!(completed.ended_at.is_some());

        db.start(&input("cancelled")).unwrap();
        let cancelled = db.finish("cancelled", false).unwrap();

        assert_eq!(cancelled.status, "cancelled");
        assert!(cancelled.ended_at.is_some());

        assert_eq!(db.history(10).unwrap().len(), 2);
        assert!(db.active().unwrap().is_none());
    }

    #[test]
    fn flow_session_does_not_require_fixed_duration() {
        let mut db = database();

        let flow = StartFocusSession {
            id: "flow-1".into(),
            task_id: None,
            task_title: None,
            mode: FocusTimerMode::Flow,
            duration_min: None,
        };

        let session = db.start(&flow).unwrap();

        assert_eq!(session.mode, "flow");
        assert_eq!(session.duration_min, None);
    }

    #[test]
    fn rejects_invalid_task_association() {
        let mut db = database();

        let invalid = StartFocusSession {
            id: "session-1".into(),
            task_id: Some("task-1".into()),
            task_title: None,
            mode: FocusTimerMode::Pomodoro,
            duration_min: Some(25),
        };

        assert!(db.start(&invalid).is_err());
    }

    #[test]
fn calculates_focus_statistics_from_finished_sessions() {
    let mut db = database();

    db.start(&input("completed-1")).unwrap();
    db.finish("completed-1", true).unwrap();

    db.start(&input("cancelled-1")).unwrap();
    db.finish("cancelled-1", false).unwrap();

    let flow = StartFocusSession {
        id: "flow-1".into(),
        task_id: None,
        task_title: None,
        mode: FocusTimerMode::Flow,
        duration_min: None,
    };

    db.start(&flow).unwrap();
    db.finish("flow-1", true).unwrap();

    let stats = db.stats().unwrap();

    assert_eq!(stats.total_sessions, 3);
    assert_eq!(stats.completed_sessions, 2);
    assert_eq!(stats.cancelled_sessions, 1);
    assert_eq!(stats.pomodoro_sessions, 2);
    assert_eq!(stats.flow_sessions, 1);
    assert!(stats.average_completed_ms >= 0);
    assert!(stats.total_focus_ms >= 0);
}
}
