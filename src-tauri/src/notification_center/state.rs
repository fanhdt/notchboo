use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
};

use super::{
    db::NotificationDb,
    model::{NewNotification, NotificationFilter, NotificationItem},
};

pub struct NotificationCenterState {
    db: Mutex<NotificationDb>,
}

impl NotificationCenterState {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        Ok(Self {
            db: Mutex::new(NotificationDb::open(path)?),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, NotificationDb>, String> {
        self.db
            .lock()
            .map_err(|_| "Database Notification Center sedang tidak tersedia.".to_string())
    }

    pub fn add(
        &self,
        item: &NewNotification,
        retention_days: Option<u16>,
    ) -> Result<NotificationItem, String> {
        self.lock()?.add(item, retention_days)
    }

    pub fn list(
        &self,
        filter: &NotificationFilter,
    ) -> Result<Vec<NotificationItem>, String> {
        self.lock()?.list(filter)
    }

    pub fn mark_read(&self, id: i64, is_read: bool) -> Result<(), String> {
        self.lock()?.mark_read(id, is_read)
    }

    pub fn mark_all_read(&self) -> Result<usize, String> {
        self.lock()?.mark_all_read()
    }

    pub fn delete(&self, id: i64) -> Result<(), String> {
        self.lock()?.delete(id)
    }

    pub fn clear(&self) -> Result<(), String> {
        self.lock()?.clear()
    }

    pub fn unread_count(&self) -> Result<u64, String> {
        self.lock()?.unread_count()
    }
}