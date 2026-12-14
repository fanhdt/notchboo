import { invoke } from "@tauri-apps/api/core";

export type FocusTimerMode = "pomodoro" | "flow";
export type FocusSessionStatus = "running" | "paused" | "completed" | "cancelled";

export interface StartFocusSessionInput {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  mode: FocusTimerMode;
  durationMin: number | null;
}

export interface FocusSession {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  mode: FocusTimerMode;
  status: FocusSessionStatus;
  durationMin: number | null;
  startedAt: number;
  endedAt: number | null;
  elapsedMs: number;
  createdAt: number;
}

export interface FocusStats {
  totalSessions: number;
  completedSessions: number;
  cancelledSessions: number;
  totalFocusMs: number;
  averageCompletedMs: number;
  pomodoroSessions: number;
  flowSessions: number;
}
export const focusIpc = {
  start: (input: StartFocusSessionInput) => invoke<FocusSession>("focus_session_start", { input }),

  active: () => invoke<FocusSession | null>("focus_session_active"),

  pause: (id: string) => invoke<FocusSession>("focus_session_pause", { id }),

  resume: (id: string) => invoke<FocusSession>("focus_session_resume", { id }),

  finish: (id: string, completed: boolean) => invoke<FocusSession>("focus_session_finish", { id, completed }),

  history: (limit = 30) => invoke<FocusSession[]>("focus_session_history", { limit }),
  stats: () => invoke<FocusStats>("focus_session_stats"),
};
