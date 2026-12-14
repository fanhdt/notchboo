use serde::{Deserialize, Serialize};

pub const MAX_SESSION_ID_CHARS: usize = 128;
pub const MAX_TASK_TITLE_CHARS: usize = 200;
pub const MAX_DURATION_MIN: u16 = 1440;
pub const MAX_HISTORY_LIMIT: u16 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusTimerMode {
    Pomodoro,
    Flow,
}

impl FocusTimerMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pomodoro => "pomodoro",
            Self::Flow => "flow",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartFocusSession {
    pub id: String,
    pub task_id: Option<String>,
    pub task_title: Option<String>,
    pub mode: FocusTimerMode,
    pub duration_min: Option<u16>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSession {
    pub id: String,
    pub task_id: Option<String>,
    pub task_title: Option<String>,
    pub mode: String,
    pub status: String,
    pub duration_min: Option<u16>,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub elapsed_ms: i64,
    pub created_at: i64,

    #[serde(skip_serializing)]
    pub segment_started_at: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusStats {
    pub total_sessions: i64,
    pub completed_sessions: i64,
    pub cancelled_sessions: i64,
    pub total_focus_ms: i64,
    pub average_completed_ms: i64,
    pub pomodoro_sessions: i64,
    pub flow_sessions: i64,
}

pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};

    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn validate_start(input: &StartFocusSession) -> Result<(), String> {
    let id = input.id.trim();

    if id.is_empty() || id.chars().count() > MAX_SESSION_ID_CHARS {
        return Err("ID sesi fokus tidak valid.".into());
    }

    if let Some(task_id) = &input.task_id
        && (task_id.trim().is_empty() || task_id.chars().count() > MAX_SESSION_ID_CHARS)
    {
        return Err("ID tugas untuk sesi fokus tidak valid.".into());
    }

    if let Some(title) = &input.task_title
        && (title.trim().is_empty() || title.chars().count() > MAX_TASK_TITLE_CHARS)
    {
        return Err("Judul tugas untuk sesi fokus tidak valid.".into());
    }

    if input.task_id.is_some() != input.task_title.is_some() {
        return Err("ID dan judul tugas harus diberikan bersamaan.".into());
    }

    match input.mode {
        FocusTimerMode::Pomodoro => {
            let duration = input
                .duration_min
                .ok_or_else(|| "Durasi sesi Pomodoro wajib diisi.".to_string())?;

            if !(1..=MAX_DURATION_MIN).contains(&duration) {
                return Err("Durasi sesi harus antara 1 menit dan 24 jam.".into());
            }
        }
        FocusTimerMode::Flow => {
            if input.duration_min.is_some() {
                return Err("Sesi Flowmodoro tidak menggunakan durasi tetap.".into());
            }
        }
    }

    Ok(())
}
