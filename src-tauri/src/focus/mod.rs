pub mod commands;
mod db;
pub mod model;
mod state;

pub use state::FocusState;


pub fn sync_notification_dnd(
    state: &FocusState,
    settings_store: &crate::settings_store::SettingsStore,
) -> Result<(), String> {
    let has_active_session = state.active()?.is_some();
    let settings = settings_store.load_or_default()?;

    let should_enable = has_active_session
        && settings.features.focus.enabled
        && settings.features.focus.enable_do_not_disturb;

    crate::notifications::set_focus_dnd_active(should_enable);

    Ok(())
}
