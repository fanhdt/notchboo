use std::sync::{Mutex, MutexGuard};

use super::{
    db::FocusDb,
    model::{FocusSession, FocusStats, StartFocusSession},
};

pub struct FocusState {
    db: Mutex<FocusDb>,
}

impl FocusState {
    pub fn open(path: impl AsRef<std::path::Path>) -> Result<Self, String> {
        Ok(Self {
            db: Mutex::new(FocusDb::open(path)?),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, FocusDb>, String> {
        self.db
            .lock()
            .map_err(|_| "Database Focus Mode sedang tidak tersedia.".to_string())
    }

    pub fn start(&self, input: &StartFocusSession) -> Result<FocusSession, String> {
        self.lock()?.start(input)
    }

    pub fn active(&self) -> Result<Option<FocusSession>, String> {
        self.lock()?.active()
    }

    pub fn pause(&self, id: &str) -> Result<FocusSession, String> {
        self.lock()?.pause(id)
    }

    pub fn resume(&self, id: &str) -> Result<FocusSession, String> {
        self.lock()?.resume(id)
    }

    pub fn finish(&self, id: &str, completed: bool) -> Result<FocusSession, String> {
        self.lock()?.finish(id, completed)
    }

    pub fn history(&self, limit: u16) -> Result<Vec<FocusSession>, String> {
        self.lock()?.history(limit)
    }
    pub fn stats(&self) -> Result<FocusStats, String> {
    self.lock()?.stats()
}
}
