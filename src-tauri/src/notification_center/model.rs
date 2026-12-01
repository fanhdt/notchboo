use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_LIST_LIMIT: u16 = 500;
pub const MAX_TEXT_CHARS: usize = 4_000;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: i64,
    pub source_key: String,
    pub source: String,
    pub app_id: String,
    pub app_name: String,
    pub title: String,
    pub body: String,
    pub received_at: i64,
    pub is_read: bool,
}

#[derive(Clone, Debug)]
pub struct NewNotification {
    pub source_key: String,
    pub source: String,
    pub app_id: String,
    pub app_name: String,
    pub title: String,
    pub body: String,
    pub received_at: i64,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NotificationFilter {
    pub query: Option<String>,
    pub app_id: Option<String>,
    pub unread_only: bool,
    pub limit: Option<u16>,
}

impl NotificationFilter {
    pub fn normalized_limit(&self) -> u16 {
        self.limit.unwrap_or(100).clamp(1, MAX_LIST_LIMIT)
    }
}

pub fn validate_notification(item: &NewNotification) -> Result<(), String> {
    if item.source_key.trim().is_empty() {
        return Err("Identitas notifikasi tidak boleh kosong.".into());
    }

    if item.source.trim().is_empty() || item.app_id.trim().is_empty() {
        return Err("Sumber notifikasi tidak valid.".into());
    }

    if item.app_name.trim().is_empty() {
        return Err("Nama aplikasi tidak boleh kosong.".into());
    }

    if item.source_key.len() > 512
        || item.source.len() > 100
        || item.app_id.len() > 256
        || item.app_name.chars().count() > MAX_TEXT_CHARS
        || item.title.chars().count() > MAX_TEXT_CHARS
        || item.body.chars().count() > MAX_TEXT_CHARS
    {
        return Err("Data notifikasi melebihi batas ukuran.".into());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_limit_is_bounded() {
        assert_eq!(NotificationFilter::default().normalized_limit(), 100);

        assert_eq!(
            NotificationFilter {
                limit: Some(900),
                ..Default::default()
            }
            .normalized_limit(),
            MAX_LIST_LIMIT
        );

        assert_eq!(
            NotificationFilter {
                limit: Some(0),
                ..Default::default()
            }
            .normalized_limit(),
            1
        );
    }

    #[test]
    fn rejects_empty_source_key() {
        let item = NewNotification {
            source_key: " ".into(),
            source: "windows".into(),
            app_id: "whatsapp".into(),
            app_name: "WhatsApp".into(),
            title: "Pesan".into(),
            body: "Halo".into(),
            received_at: now_ms(),
        };

        assert!(validate_notification(&item).is_err());
    }
}
