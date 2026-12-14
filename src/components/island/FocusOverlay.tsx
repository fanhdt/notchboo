
import type { IslandController } from "../../hooks/useIslandController";
import { PHASE_MS, formatClock } from "./PomodoroView";

export default function FocusOverlay({ c }: { c: IslandController }) {
  const session = c.focusSession.session;

  if (!session) return null;

  const isFlow = session.mode === "flow";
  const isPaused = session.status === "paused";
  const isBreak = c.timerPhase === "break";

  const progress = isFlow
    ? null
    : Math.min(
        100,
        Math.max(
          0,
          ((PHASE_MS.focus - c.timer.remainingMs) / PHASE_MS.focus) * 100,
        ),
      );

  return (
    <div
      className="flex h-full w-full min-w-0 flex-col justify-center gap-2.5 px-3 py-2"
      data-no-swipe
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#c8e63c] motion-safe:animate-pulse" />
          <span className="truncate text-[9px] font-semibold uppercase tracking-wider text-[#c8e63c]">
            {isPaused ? "Fokus dijeda" : isBreak ? "Istirahat" : "Focus Mode"}
          </span>
        </div>

        <span className="shrink-0 rounded-full bg-white/10 px-2 py-1 text-[9px] text-white/60">
          {isFlow ? "Flowmodoro" : "Pomodoro"}
        </span>
      </div>

      <div className="min-w-0">
        <p className="truncate text-[13px] font-semibold text-white">
          {session.taskTitle || "Fokus tanpa tugas"}
        </p>
        <p className="mt-0.5 text-[9px] text-white/40">
          {isPaused
            ? "Sesi sedang dijeda"
            : isBreak
              ? "Waktunya beristirahat"
              : "Sedang fokus"}
        </p>
      </div>

      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="shrink-0 text-[25px] font-semibold leading-none tabular-nums tracking-tight text-white">
          {formatClock(c.timer.remainingMs)}
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={c.focusSession.busy}
            onClick={() => void c.togglePomodoro()}
            className="rounded-md bg-white/10 px-2.5 py-2 text-[9px] font-medium text-white transition-colors hover:bg-white/20 disabled:opacity-40"
          >
            {isPaused ? "Lanjut" : "Jeda"}
          </button>

          <button
            type="button"
            disabled={c.focusSession.busy}
            onClick={() => void c.skipPhase()}
            className="rounded-md bg-[#c8e63c] px-2.5 py-2 text-[9px] font-semibold text-[#171914] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            Selesai
          </button>
        </div>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
        {progress !== null ? (
          <div
            className="h-full rounded-full bg-[#c8e63c] transition-[width] duration-500"
            style={{ width: `${progress}%` }}
          />
        ) : (
          <div className="h-full w-2/5 rounded-full bg-[#c8e63c] motion-safe:animate-pulse" />
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[9px] text-white/35">
          {isFlow
            ? "Waktu fokus berjalan"
            : `${Math.round(progress ?? 0)}% selesai`}
        </span>

        <button
          type="button"
          disabled={c.focusSession.busy}
          onClick={() => void c.resetPomodoro()}
          className="shrink-0 text-[9px] text-white/35 transition-colors hover:text-red-300 disabled:opacity-40"
        >
          Batalkan sesi
        </button>
      </div>
    </div>
  );
}
