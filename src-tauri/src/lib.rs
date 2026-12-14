mod activity;
mod autostart;
mod clipboard;
mod clipboard_window;
mod cursor_geometry;
mod focus;
mod island;
mod launcher_apps;
mod launcher_files;
mod launcher_icons;
mod launcher_usage;
mod launcher_window;
mod lyrics;
mod monitor;
mod notification_center;
mod notification_window;
mod notifications;
mod settings;
mod settings_commands;
mod settings_store;
mod settings_window;
mod shortcuts;

#[cfg(windows)]
mod foreground;
#[cfg(target_os = "macos")]
#[path = "foreground_macos.rs"]
mod foreground;

#[cfg(windows)]
mod media;
#[cfg(target_os = "macos")]
#[path = "media_macos.rs"]
mod media;

#[cfg(windows)]
mod power;
#[cfg(target_os = "macos")]
#[path = "power_macos.rs"]
mod power;

#[cfg(target_os = "macos")]
mod mac;

mod shelf;
mod tasks;
mod tray;
mod window;

use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| {}))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(island::IslandShared::default())
        .manage(foreground::ForegroundShared::default())
        .manage(monitor::MonitorControl::default())
        .setup(|app| {
            // ============================================================
            // Centralized settings
            // ============================================================

            let settings_path = app
                .path()
                .app_config_dir()
                .map_err(std::io::Error::other)?
                .join("settings.json");

            // Periksa sebelum load_or_default membuat file baru.
            let settings_file_exists = settings_path.try_exists().map_err(std::io::Error::other)?;

            let settings_store = settings_store::SettingsStore::new(settings_path);

            let mut settings = settings_store
                .load_or_default()
                .map_err(std::io::Error::other)?;

            let migration_completed = autostart::has_settings_migration_marker(app.handle())
                .map_err(std::io::Error::other)?;

            if !migration_completed {
                let has_legacy_marker =
                    autostart::has_legacy_marker(app.handle()).map_err(std::io::Error::other)?;

                if has_legacy_marker {
                    // Instalasi lama: pertahankan preferensi autostart OS pengguna.
                    let legacy_status =
                        autostart::is_enabled(app.handle()).map_err(std::io::Error::other)?;

                    settings.general.launch_at_startup = legacy_status;

                    settings_store
                        .save(&settings)
                        .map_err(std::io::Error::other)?;
                } else {
                    // Instalasi baru: sinkronkan preferensi centralized settings.
                    let desired = settings.general.launch_at_startup;
                    let current =
                        autostart::is_enabled(app.handle()).map_err(std::io::Error::other)?;

                    if current != desired {
                        autostart::set_enabled(app.handle(), desired)
                            .map_err(std::io::Error::other)?;
                    }

                    if !settings_file_exists {
                        settings_store
                            .save(&settings)
                            .map_err(std::io::Error::other)?;
                    }
                }

                // Tandai hanya setelah proses migrasi berhasil.
                autostart::mark_settings_migrated(app.handle()).map_err(std::io::Error::other)?;
            } else {
                // Migrasi selesai: centralized settings menjadi sumber kebenaran.
                let desired = settings.general.launch_at_startup;
                let current = autostart::is_enabled(app.handle()).map_err(std::io::Error::other)?;

                if current != desired {
                    autostart::set_enabled(app.handle(), desired).map_err(std::io::Error::other)?;
                }
            }

            app.manage(settings_store);

            // ============================================================
            // Clipboard Manager
            // ============================================================

            let clipboard_path = app
                .path()
                .app_data_dir()?
                .join("clipboard")
                .join("history.sqlite3");

            let clipboard_state =
                clipboard::ClipboardState::open(clipboard_path).map_err(std::io::Error::other)?;

            app.manage(clipboard_state);

            #[cfg(windows)]
            if let Err(error) = clipboard::start_monitor(app.handle()) {
                eprintln!("[Mochi] Gagal menjalankan clipboard listener: {error}");
            }

            // ============================================================
            // Global shortcuts
            // ============================================================

            if let Err(error) = shortcuts::register_shortcuts(app.handle(), &settings.shortcuts) {
                eprintln!("[Shortcuts] Gagal mendaftarkan shortcut saat startup: {error}");
            }

            // ============================================================
            // Launcher Usage
            // ============================================================

            let launcher_usage_path = app
                .path()
                .app_data_dir()?
                .join("launcher")
                .join("usage.sqlite3");

            let launcher_usage = launcher_usage::LauncherUsageState::open(launcher_usage_path)
                .map_err(std::io::Error::other)?;

            app.manage(launcher_usage);

            // ============================================================
            // Notification Center
            // ============================================================

            let notification_center_path = app
                .path()
                .app_data_dir()?
                .join("notifications")
                .join("inbox.sqlite3");

            let notification_center =
                notification_center::NotificationCenterState::open(notification_center_path)
                    .map_err(std::io::Error::other)?;

            app.manage(notification_center);

            // ============================================================
            // Focus Mode
            // ============================================================

            // ============================================================
            // Focus Mode
            // ============================================================

            let focus_path = app
                .path()
                .app_data_dir()?
                .join("focus")
                .join("sessions.sqlite3");

            let focus_state = focus::FocusState::open(focus_path).map_err(std::io::Error::other)?;

            app.manage(focus_state);

            // ============================================================
            // Platform setup
            // ============================================================

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // ============================================================
            // Main window
            // ============================================================

            if let Some(main_window) = app.get_webview_window("main") {
                window::position_top_center(&main_window)?;

                #[cfg(target_os = "macos")]
                mac::float_above_menu_bar(&main_window)?;

                main_window.set_ignore_cursor_events(true)?;
                main_window.show()?;

                island::start_cursor_watcher(app.handle(), main_window);
            }

            // ============================================================
            // Background watchers
            // ============================================================

            foreground::start_foreground_watcher(app.handle());

            if let Err(error) = tray::init(app.handle()) {
                eprintln!("Gagal membuat ikon tray: {error}");
            }

            media::start_media_watcher(app.handle());
            monitor::start_monitor(app.handle());

            if let Err(error) = focus::sync_notification_dnd(
                app.state::<focus::FocusState>().inner(),
                app.state::<settings_store::SettingsStore>().inner(),
            ) {
                eprintln!("[Focus] Gagal memulihkan status DND: {error}");
            }

            if settings.privacy.notification_access_enabled
                && settings.features.notifications.enabled
            {
                notifications::start_notification_watcher(app.handle());
            }

            // ============================================================
            // Quick Shelf
            // ============================================================

            app.manage(shelf::init(app.handle()));
            shelf::start_maintenance(app.handle());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Centralized settings
            settings_commands::settings_load,
            settings_commands::settings_save,
            settings_commands::settings_export,
            settings_commands::settings_preview_import,
            settings_commands::settings_confirm_import,
            settings_window::settings_open_window,
            // Existing commands
            foreground::get_foreground_busy,
            island::set_island_hitbox,
            lyrics::get_lyrics,
            media::get_media_info,
            media::get_playback_info,
            media::media_control,
            media::media_seek,
            monitor::set_monitoring,
            // Quick Shelf
            shelf::commands::shelf_list,
            shelf::commands::shelf_get,
            shelf::commands::shelf_add_text,
            shelf::commands::shelf_update_text,
            shelf::commands::shelf_set_pinned,
            shelf::commands::shelf_set_expiry,
            shelf::commands::shelf_delete,
            shelf::commands::shelf_import_paths,
            shelf::commands::shelf_pick_and_import,
            shelf::commands::shelf_open,
            shelf::commands::shelf_reveal,
            shelf::commands::shelf_get_settings,
            shelf::commands::shelf_set_default_expiry,
            shelf::window::shelf_open_window,
            // Tasks
            tasks::tasks_load,
            tasks::tasks_save,
            tasks::tasks_open_window,
            // Clipboard Manager
            clipboard::commands::clipboard_list,
            clipboard::commands::clipboard_get,
            clipboard::commands::clipboard_set_pinned,
            clipboard::commands::clipboard_delete,
            clipboard::commands::clipboard_clear,
            clipboard::commands::clipboard_get_count,
            clipboard::commands::clipboard_set_capture_paused,
            clipboard::commands::clipboard_get_capture_paused,
            clipboard_window::clipboard_open_window,
            launcher_window::launcher_open_window,
            launcher_apps::launcher_search_apps,
            launcher_apps::launcher_refresh_apps,
            launcher_apps::launcher_load_app_icons,
            launcher_apps::launcher_launch_app,
            launcher_usage::launcher_usage_list,
            launcher_usage::launcher_set_favorite,
            launcher_files::launcher_search_files,
            launcher_files::launcher_refresh_files,
            launcher_files::launcher_open_file,
            launcher_usage::launcher_command_history_record,
            launcher_usage::launcher_command_history_list,
            // Notification Center
            notification_center::commands::notification_center_list,
            notification_center::commands::notification_center_mark_read,
            notification_center::commands::notification_center_mark_all_read,
            notification_center::commands::notification_center_delete,
            notification_center::commands::notification_center_clear,
            notification_center::commands::notification_center_unread_count,
            notification_window::notification_center_open_window,
            // Focus Mode
            focus::commands::focus_session_start,
            focus::commands::focus_session_active,
            focus::commands::focus_session_pause,
            focus::commands::focus_session_resume,
            focus::commands::focus_session_finish,
            focus::commands::focus_session_history,
            focus::commands::focus_session_stats,
        ]);

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            // Hentikan seluruh worker yang memiliki mekanisme shutdown eksplisit.
            #[cfg(windows)]
            {
                foreground::stop_foreground_watcher();
                media::stop_media_watcher();
                clipboard::stop_monitor(app_handle);
            }

            island::stop_cursor_watcher();
            shelf::stop_maintenance();
            monitor::stop_monitor(app_handle);
            notifications::stop_notification_watcher();
        }
    });
}
