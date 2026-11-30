#[cfg(windows)]
use std::{
    collections::HashMap,
    mem::zeroed,
    path::Path,
    ptr::null_mut,
    sync::{Mutex, OnceLock},
};

#[cfg(windows)]
use base64::{Engine, engine::general_purpose::STANDARD};

#[cfg(windows)]
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};

#[cfg(windows)]
use windows_sys::Win32::{
    Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS,
        DeleteDC, DeleteObject, SelectObject,
    },
    System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize},
    UI::{
        Shell::{
            SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_PIDL, SHGetFileInfoW,
            SHParseDisplayName,
        },
        WindowsAndMessaging::{DI_NORMAL, DestroyIcon, DrawIconEx},
    },
};

#[cfg(windows)]
const ICON_SIZE: i32 = 32;

#[cfg(windows)]
const ICON_BYTE_COUNT: usize = (ICON_SIZE * ICON_SIZE * 4) as usize;

#[cfg(windows)]
static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

#[cfg(windows)]
fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(windows)]
fn cached_icon(key: &str, extract: impl FnOnce() -> Option<String>) -> Option<String> {
    if let Ok(cache) = icon_cache().lock() {
        if let Some(icon) = cache.get(key) {
            return icon.clone();
        }
    }

    let icon = extract();

    if let Ok(mut cache) = icon_cache().lock() {
        cache.insert(key.to_string(), icon.clone());
    }

    icon
}

#[cfg(windows)]
struct ComGuard {
    initialized: bool,
}

#[cfg(windows)]
impl ComGuard {
    fn initialize() -> Option<Self> {
        // COINIT_APARTMENTTHREADED = 0x2
        let result = unsafe { CoInitializeEx(null_mut(), 0x2) };

        // RPC_E_CHANGED_MODE: thread sudah diinisialisasi dengan
        // apartment berbeda. COM tetap tersedia pada thread tersebut.
        if result < 0 && result != 0x80010106u32 as i32 {
            return None;
        }

        Some(Self {
            initialized: result >= 0,
        })
    }
}

#[cfg(windows)]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.initialized {
            unsafe {
                CoUninitialize();
            }
        }
    }
}

#[cfg(windows)]
fn icon_handle_to_data_url(
    icon: windows_sys::Win32::UI::WindowsAndMessaging::HICON,
) -> Option<String> {
    if icon.is_null() {
        return None;
    }

    unsafe {
        let dc = CreateCompatibleDC(null_mut());

        if dc.is_null() {
            DestroyIcon(icon);
            return None;
        }

        let mut bitmap_info: BITMAPINFO = zeroed();

        bitmap_info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: ICON_SIZE,
            biHeight: -ICON_SIZE,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: ICON_BYTE_COUNT as u32,
            ..zeroed()
        };

        let mut bits = null_mut();

        let bitmap = CreateDIBSection(dc, &bitmap_info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);

        if bitmap.is_null() || bits.is_null() {
            if !bitmap.is_null() {
                DeleteObject(bitmap);
            }

            DeleteDC(dc);
            DestroyIcon(icon);
            return None;
        }

        let previous_object = SelectObject(dc, bitmap);

        if previous_object.is_null() {
            DeleteObject(bitmap);
            DeleteDC(dc);
            DestroyIcon(icon);
            return None;
        }

        std::ptr::write_bytes(bits.cast::<u8>(), 0, ICON_BYTE_COUNT);

        let drawn = DrawIconEx(
            dc,
            0,
            0,
            icon,
            ICON_SIZE,
            ICON_SIZE,
            0,
            null_mut(),
            DI_NORMAL,
        );

        SelectObject(dc, previous_object);

        let mut pixels = vec![0u8; ICON_BYTE_COUNT];

        if drawn != 0 {
            std::ptr::copy_nonoverlapping(bits.cast::<u8>(), pixels.as_mut_ptr(), ICON_BYTE_COUNT);
        }

        DeleteObject(bitmap);
        DeleteDC(dc);
        DestroyIcon(icon);

        if drawn == 0 {
            return None;
        }

        // DIB memakai BGRA, sedangkan PNG membutuhkan RGBA.
        for pixel in pixels.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }

        // Fallback untuk ikon lama tanpa informasi alpha.
        if pixels.chunks_exact(4).all(|pixel| pixel[3] == 0) {
            for pixel in pixels.chunks_exact_mut(4) {
                pixel[3] = 255;
            }
        }

        let mut png = Vec::new();

        PngEncoder::new(&mut png)
            .write_image(
                &pixels,
                ICON_SIZE as u32,
                ICON_SIZE as u32,
                ExtendedColorType::Rgba8,
            )
            .ok()?;

        Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
    }
}

#[cfg(windows)]
fn extract_icon_uncached(path: &Path) -> Option<String> {
    let raw_path = path.as_os_str().to_string_lossy();

    // SHGetFileInfo lebih kompatibel dengan path biasa daripada
    // extended-length path hasil canonicalize().
    let normalized_path = if let Some(unc_path) = raw_path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", unc_path)
    } else if let Some(normal_path) = raw_path.strip_prefix(r"\\?\") {
        normal_path.to_string()
    } else {
        raw_path.into_owned()
    };

    let wide_path: Vec<u16> = normalized_path
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let mut file_info: SHFILEINFOW = zeroed();

        let result = SHGetFileInfoW(
            wide_path.as_ptr(),
            0,
            &mut file_info,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );

        if result == 0 || file_info.hIcon.is_null() {
            return None;
        }

        icon_handle_to_data_url(file_info.hIcon)
    }
}

/// Mengambil ikon dari file shortcut atau executable.
#[cfg(windows)]
pub fn extract_icon_data_url(path: &Path) -> Option<String> {
    let key = format!("file:{}", path.to_string_lossy().to_lowercase());

    cached_icon(&key, || extract_icon_uncached(path))
}

/// Mengambil ikon aplikasi langsung dari Windows AppsFolder.
///
/// Cocok untuk aplikasi UWP/Packaged App seperti Calculator dan Calendar,
/// serta aplikasi desktop yang terdaftar di Windows Start Apps.
#[cfg(windows)]

/// Mengambil ikon aplikasi langsung dari Windows AppsFolder.
#[cfg(windows)]
pub fn extract_appsfolder_icon_data_url(app_id: &str) -> Option<String> {
    if app_id.trim().is_empty() || app_id.contains(['\0', '\r', '\n']) {
        return None;
    }

    let key = format!("appsfolder:{app_id}");

    cached_icon(&key, || {
        let _com = ComGuard::initialize()?;

        // Windows mendukung parsing name shell:AppsFolder.
        // CLSID dipertahankan sebagai fallback kompatibilitas.
        let parsing_names = [
            format!(r"shell:AppsFolder\{app_id}"),
            format!(r"::{{4234d49b-0245-4df3-b780-3893943456e1}}\{app_id}"),
        ];

        unsafe {
            for parsing_name in parsing_names {
                let wide_name: Vec<u16> = parsing_name
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();

                let mut pidl: *mut std::ffi::c_void = null_mut();

                let parse_result = SHParseDisplayName(
                    wide_name.as_ptr(),
                    null_mut(),
                    (&mut pidl as *mut *mut std::ffi::c_void).cast(),
                    0,
                    null_mut(),
                );

                if parse_result < 0 || pidl.is_null() {
                    continue;
                }

                let mut file_info: SHFILEINFOW = zeroed();

                let result = SHGetFileInfoW(
                    pidl.cast(),
                    0,
                    &mut file_info,
                    std::mem::size_of::<SHFILEINFOW>() as u32,
                    SHGFI_PIDL | SHGFI_ICON | SHGFI_LARGEICON,
                );

                CoTaskMemFree(pidl.cast());

                if result != 0 && !file_info.hIcon.is_null() {
                    if let Some(icon) = icon_handle_to_data_url(file_info.hIcon) {
                        return Some(icon);
                    }
                }
            }
        }

        None
    })
}


#[cfg(not(windows))]
pub fn extract_icon_data_url(_path: &std::path::Path) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn extract_appsfolder_icon_data_url(_app_id: &str) -> Option<String> {
    None
}
