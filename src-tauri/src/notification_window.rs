
use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const NOTIFICATION_WINDOW_LABEL: &str = "notifications";

const TITLE: &str = "Mochi Notification Center";
const DEFAULT_SIZE: (f64, f64) = (760.0, 680.0);
const MIN_SIZE: (f64, f64) = (560.0, 420.0);
const BACKGROUND: Color = Color(17, 17, 19, 255);

/// Membuka Notification Center.
/// Window dibuat sekali dan digunakan kembali.
pub fn open(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(NOTIFICATION_WINDOW_LABEL) {
        return reveal(&window);
    }

    match create(app) {
        Ok(window) => reveal(&window),
        Err(error) => match app.get_webview_window(NOTIFICATION_WINDOW_LABEL) {
            Some(window) => reveal(&window),
            None => Err(format!("Gagal membuat Notification Center: {error}")),
        },
    }
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(
        app,
        NOTIFICATION_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(TITLE)
    .inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1)
    .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
    .center()
    .decorations(false)
    .resizable(true)
    .background_color(BACKGROUND)
    .visible(false)
    .build()?;

    // Close dan Alt+F4 hanya menyembunyikan window.
    let handle = window.clone();

    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();

            if let Err(error) = handle.hide() {
                eprintln!("[Notification Center] Gagal menyembunyikan window: {error}");
            }
        }
    });

    Ok(window)
}

fn reveal(window: &WebviewWindow) -> Result<(), String> {
    if window.is_minimized().map_err(|error| error.to_string())? {
        window.unminimize().map_err(|error| error.to_string())?;
    }

    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

/// Command untuk membuka Notification Center.
#[tauri::command(async)]
pub fn notification_center_open_window(app: AppHandle) -> Result<(), String> {
    open(&app)
}
