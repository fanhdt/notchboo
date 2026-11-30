use tauri::State;

use super::{
    model::{NotificationFilter, NotificationItem},
    state::NotificationCenterState,
};

#[tauri::command(async)]
pub fn notification_center_list(
    state: State<'_, NotificationCenterState>,
    filter: Option<NotificationFilter>,
) -> Result<Vec<NotificationItem>, String> {
    state.list(&filter.unwrap_or_default())
}

#[tauri::command(async)]
pub fn notification_center_mark_read(
    state: State<'_, NotificationCenterState>,
    id: i64,
    is_read: bool,
) -> Result<(), String> {
    state.mark_read(id, is_read)
}

#[tauri::command(async)]
pub fn notification_center_mark_all_read(
    state: State<'_, NotificationCenterState>,
) -> Result<usize, String> {
    state.mark_all_read()
}

#[tauri::command(async)]
pub fn notification_center_delete(
    state: State<'_, NotificationCenterState>,
    id: i64,
) -> Result<(), String> {
    state.delete(id)
}

#[tauri::command(async)]
pub fn notification_center_clear(
    state: State<'_, NotificationCenterState>,
) -> Result<(), String> {
    state.clear()
}

#[tauri::command(async)]
pub fn notification_center_unread_count(
    state: State<'_, NotificationCenterState>,
) -> Result<u64, String> {
    state.unread_count()
}