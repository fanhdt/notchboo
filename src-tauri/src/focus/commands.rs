use tauri::State;

use crate::{notifications, settings_store::SettingsStore};

use super::{
    FocusState,
    model::{FocusSession, FocusStats, StartFocusSession},
};

fn should_enable_focus_dnd(store: &SettingsStore) -> Result<bool, String> {
    let settings = store.load_or_default()?;

    Ok(settings.features.focus.enabled && settings.features.focus.enable_do_not_disturb)
}

#[tauri::command]
pub fn focus_session_start(
    input: StartFocusSession,
    state: State<'_, FocusState>,
    settings: State<'_, SettingsStore>,
) -> Result<FocusSession, String> {
    let enable_dnd = should_enable_focus_dnd(&settings)?;

    let session = state.start(&input)?;

    if enable_dnd {
        notifications::set_focus_dnd_active(true);
    }

    Ok(session)
}

#[tauri::command]
pub fn focus_session_active(state: State<'_, FocusState>) -> Result<Option<FocusSession>, String> {
    state.active()
}

#[tauri::command]
pub fn focus_session_pause(
    id: String,
    state: State<'_, FocusState>,
) -> Result<FocusSession, String> {
    // DND tetap aktif selama sesi dijeda.
    state.pause(&id)
}

#[tauri::command]
pub fn focus_session_resume(
    id: String,
    state: State<'_, FocusState>,
) -> Result<FocusSession, String> {
    state.resume(&id)
}

#[tauri::command]
pub fn focus_session_finish(
    id: String,
    completed: bool,
    state: State<'_, FocusState>,
) -> Result<FocusSession, String> {
    let session = state.finish(&id, completed)?;

    // Hanya dinonaktifkan setelah sesi berhasil diakhiri.
    notifications::set_focus_dnd_active(false);

    Ok(session)
}

#[tauri::command]
pub fn focus_session_history(
    limit: Option<u16>,
    state: State<'_, FocusState>,
) -> Result<Vec<FocusSession>, String> {
    state.history(limit.unwrap_or(30))
}

#[tauri::command]
pub fn focus_session_stats(
    state: State<'_, FocusState>,
) -> Result<FocusStats, String> {
    state.stats()
}
