use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;

use super::model::{
    NewNotification, NotificationFilter, NotificationItem, now_ms, validate_notification,
};

pub struct NotificationDb {
    connection: Connection,
}

impl NotificationDb {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref();

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| {
                format!("Tidak bisa membuat folder database notifikasi: {error}")
            })?;
        }

        let connection = Connection::open(path)
            .map_err(|error| format!("Tidak bisa membuka database notifikasi: {error}"))?;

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
            .map_err(|error| format!("Tidak bisa mengatur timeout database: {error}"))?;

        connection
            .execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;

                CREATE TABLE IF NOT EXISTS notifications (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    source_key  TEXT NOT NULL UNIQUE,
                    source      TEXT NOT NULL,
                    app_id      TEXT NOT NULL,
                    app_name    TEXT NOT NULL,
                    title       TEXT NOT NULL DEFAULT '',
                    body        TEXT NOT NULL DEFAULT '',
                    received_at INTEGER NOT NULL,
                    is_read     INTEGER NOT NULL DEFAULT 0
                                CHECK (is_read IN (0, 1))
                );

                CREATE INDEX IF NOT EXISTS idx_notifications_received
                    ON notifications(received_at DESC, id DESC);

                CREATE INDEX IF NOT EXISTS idx_notifications_unread
                    ON notifications(is_read, received_at DESC);

                CREATE INDEX IF NOT EXISTS idx_notifications_app
                    ON notifications(app_id, received_at DESC);
                ",
            )
            .map_err(|error| format!("Tidak bisa menyiapkan database notifikasi: {error}"))?;

        Ok(Self { connection })
    }

    pub fn add(
        &mut self,
        item: &NewNotification,
        retention_days: Option<u16>,
    ) -> Result<NotificationItem, String> {
        validate_notification(item)?;

        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Tidak bisa memulai transaksi notifikasi: {error}"))?;

        transaction
            .execute(
                "
                INSERT OR IGNORE INTO notifications (
                    source_key, source, app_id, app_name,
                    title, body, received_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                ",
                params![
                    item.source_key,
                    item.source,
                    item.app_id,
                    item.app_name,
                    item.title,
                    item.body,
                    item.received_at
                ],
            )
            .map_err(|error| format!("Tidak bisa menyimpan notifikasi: {error}"))?;

        if let Some(days) = retention_days {
            let cutoff = now_ms().saturating_sub(
                i64::from(days) * 24 * 60 * 60 * 1000,
            );

            transaction
                .execute(
                    "DELETE FROM notifications WHERE received_at < ?1",
                    params![cutoff],
                )
                .map_err(|error| format!("Tidak bisa membersihkan notifikasi lama: {error}"))?;
        }

        let saved = transaction
            .query_row(
                "
                SELECT id, source_key, source, app_id, app_name,
                       title, body, received_at, is_read
                FROM notifications
                WHERE source_key = ?1
                ",
                params![item.source_key],
                Self::map_item,
            )
            .optional()
            .map_err(|error| format!("Tidak bisa membaca notifikasi tersimpan: {error}"))?;

        transaction
            .commit()
            .map_err(|error| format!("Tidak bisa menyelesaikan transaksi notifikasi: {error}"))?;

        saved.ok_or_else(|| "Notifikasi tidak ditemukan setelah disimpan.".into())
    }

    pub fn list(
        &self,
        filter: &NotificationFilter,
    ) -> Result<Vec<NotificationItem>, String> {
        let query = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());

        let app_id = filter
            .app_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());

        let mut statement = self
            .connection
            .prepare(
                "
                SELECT id, source_key, source, app_id, app_name,
                       title, body, received_at, is_read
                FROM notifications
                WHERE (?1 IS NULL OR
                    instr(lower(app_name), lower(?1)) > 0 OR
                    instr(lower(title), lower(?1)) > 0 OR
                    instr(lower(body), lower(?1)) > 0)
                  AND (?2 IS NULL OR app_id = ?2)
                  AND (?3 = 0 OR is_read = 0)
                ORDER BY received_at DESC, id DESC
                LIMIT ?4
                ",
            )
            .map_err(|error| format!("Tidak bisa menyiapkan daftar notifikasi: {error}"))?;

        let rows = statement
            .query_map(
                params![
                    query,
                    app_id,
                    filter.unread_only,
                    filter.normalized_limit()
                ],
                Self::map_item,
            )
            .map_err(|error| format!("Tidak bisa mengambil notifikasi: {error}"))?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Tidak bisa membaca hasil notifikasi: {error}"))
    }

    pub fn mark_read(&self, id: i64, is_read: bool) -> Result<(), String> {
        let changed = self
            .connection
            .execute(
                "UPDATE notifications SET is_read = ?1 WHERE id = ?2",
                params![is_read, id],
            )
            .map_err(|error| format!("Tidak bisa mengubah status notifikasi: {error}"))?;

        if changed == 0 {
            return Err("Notifikasi tidak ditemukan.".into());
        }

        Ok(())
    }

    pub fn mark_all_read(&self) -> Result<usize, String> {
        self.connection
            .execute(
                "UPDATE notifications SET is_read = 1 WHERE is_read = 0",
                [],
            )
            .map_err(|error| format!("Tidak bisa menandai semua notifikasi: {error}"))
    }

    pub fn delete(&self, id: i64) -> Result<(), String> {
        let changed = self
            .connection
            .execute("DELETE FROM notifications WHERE id = ?1", params![id])
            .map_err(|error| format!("Tidak bisa menghapus notifikasi: {error}"))?;

        if changed == 0 {
            return Err("Notifikasi tidak ditemukan.".into());
        }

        Ok(())
    }

    pub fn clear(&self) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM notifications", [])
            .map_err(|error| format!("Tidak bisa menghapus inbox notifikasi: {error}"))?;

        Ok(())
    }

    pub fn unread_count(&self) -> Result<u64, String> {
        let count: i64 = self
            .connection
            .query_row(
                "SELECT COUNT(*) FROM notifications WHERE is_read = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| format!("Tidak bisa menghitung notifikasi belum dibaca: {error}"))?;

        u64::try_from(count)
            .map_err(|error| format!("Jumlah notifikasi tidak valid: {error}"))
    }

    fn map_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<NotificationItem> {
        Ok(NotificationItem {
            id: row.get(0)?,
            source_key: row.get(1)?,
            source: row.get(2)?,
            app_id: row.get(3)?,
            app_name: row.get(4)?,
            title: row.get(5)?,
            body: row.get(6)?,
            received_at: row.get(7)?,
            is_read: row.get(8)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn database() -> NotificationDb {
        NotificationDb::in_memory().unwrap()
    }

    fn notification(key: &str) -> NewNotification {
        NewNotification {
            source_key: key.into(),
            source: "windows_database".into(),
            app_id: "whatsapp".into(),
            app_name: "WhatsApp".into(),
            title: "Budi".into(),
            body: "Halo Mochi".into(),
            received_at: now_ms(),
        }
    }

    #[test]
    fn inserts_and_lists_notification() {
        let mut db = database();
        db.add(&notification("wa-1"), None).unwrap();

        let items = db.list(&NotificationFilter::default()).unwrap();

        assert_eq!(items.len(), 1);
        assert_eq!(items[0].app_name, "WhatsApp");
        assert!(!items[0].is_read);
    }

    #[test]
    fn duplicate_source_key_does_not_create_duplicate() {
        let mut db = database();

        db.add(&notification("wa-1"), None).unwrap();
        db.add(&notification("wa-1"), None).unwrap();

        assert_eq!(db.list(&NotificationFilter::default()).unwrap().len(), 1);
    }

    #[test]
    fn supports_search_and_unread_filter() {
        let mut db = database();

        db.add(&notification("wa-1"), None).unwrap();

        let items = db
            .list(&NotificationFilter {
                query: Some("mochi".into()),
                unread_only: true,
                ..Default::default()
            })
            .unwrap();

        assert_eq!(items.len(), 1);
    }

    #[test]
    fn marks_single_and_all_notifications_as_read() {
        let mut db = database();

        let first = db.add(&notification("wa-1"), None).unwrap();
        db.add(&notification("wa-2"), None).unwrap();

        db.mark_read(first.id, true).unwrap();
        assert_eq!(db.unread_count().unwrap(), 1);

        assert_eq!(db.mark_all_read().unwrap(), 1);
        assert_eq!(db.unread_count().unwrap(), 0);
    }

    #[test]
    fn deletes_and_clears_notifications() {
        let mut db = database();

        let first = db.add(&notification("wa-1"), None).unwrap();
        db.add(&notification("wa-2"), None).unwrap();

        db.delete(first.id).unwrap();
        assert_eq!(db.list(&NotificationFilter::default()).unwrap().len(), 1);

        db.clear().unwrap();
        assert_eq!(db.unread_count().unwrap(), 0);
    }

   #[test]
fn retention_removes_expired_notifications() {
    let mut db = database();

    db.connection
        .execute(
            "
            INSERT INTO notifications (
                source_key, source, app_id, app_name,
                title, body, received_at
            )
            VALUES (
                'old', 'windows_database', 'whatsapp', 'WhatsApp',
                'Old message', 'Expired', 1000000
            )
            ",
            [],
        )
        .unwrap();

    db.add(&notification("recent"), Some(30)).unwrap();

    let items = db.list(&NotificationFilter::default()).unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].source_key, "recent");
}
}