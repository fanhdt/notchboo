
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { useCallback, useEffect, useRef, useState } from "react";

import { useSettings } from "./useSettings";

import { ISLAND_PAGES, type IslandView } from "../components/island/IslandNav";
import { PHASE_MS, type PomodoroPhase } from "../components/island/PomodoroView";
import type { PlaybackState } from "../components/island/ProgressBar";
import { useCountdown } from "./useCountdown";
import { useFlowmodoro, type FlowRatio, type TimerMode } from "./useFlowmodoro";

import { useForegroundBusy } from "./useForegroundBusy";
import { useIslandAlarms } from "./useIslandAlarms";
import { useLyrics } from "./useLyrics";
import { useMessageNotice } from "./useMessageNotice";
import { usePeekMode } from "./usePeekMode";
import { useFileDrop, useShelfImport } from "./useShelf";
import { useFocusSession } from "./useFocusSession";

export type IslandState = "compact" | "expanded";
export type LyricMode = "side" | "inline";
export type Layout = "plain" | "side" | "inline";
type Presence = "over" | "away";

export type MediaInfo = {
  title: string;
  artist: string;
  album: string;
  artwork: string | null;
};

type PlaybackInfo = {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
};

type MediaAction = "previous" | "playPause" | "next";

const HOVER_EXPAND_DELAY_MS = 100;
const AUTO_COLLAPSE_DELAY_MS = 100;

function stamp(info: PlaybackInfo | null): PlaybackState | null {
  return info ? { ...info, receivedAt: performance.now() } : null;
}

/**
 * "Otak" island: semua status dan perilakunya (buka/tutup, halaman, alarm, pesan masuk, peek, standby,
 * media, timer, Shelf). Tidak tahu apa pun soal bentuk atau ukuran, jadi tampilan mana pun
 * (notch, pill, ...) bisa memakainya. Bentuk dan ukuran diurus `useIslandGeometry`.
 */
export function useIslandController() {
  const [state, setState] = useState<IslandState>("compact");
  const [pageIndex, setPageIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [lyricMode, setLyricMode] = useState<LyricMode>("side");
  const [presence, setPresence] = useState<Presence>("away");
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [phase, setPhase] = useState<PomodoroPhase>("focus");
  const [alerting, setAlerting] = useState(false);

  const { settings, loaded: settingsLoaded, updateSettings } = useSettings();

  const pomodoroSettings = settings?.features.pomodoro;

  const mode: TimerMode = pomodoroSettings?.mode ?? "pomodoro";
  const flowRatio = (pomodoroSettings?.flowRatio ?? 4) as FlowRatio;

  const setModeState = useCallback(
    (next: TimerMode) => {
      if (!settingsLoaded) return;

      updateSettings((current) => ({
        ...current,
        features: {
          ...current.features,
          pomodoro: {
            ...current.features.pomodoro,
            mode: next,
          },
        },
      }));
    },
    [settingsLoaded, updateSettings],
  );

  const setFlowRatio = useCallback(
    (next: FlowRatio) => {
      if (!settingsLoaded) return;

      updateSettings((current) => ({
        ...current,
        features: {
          ...current.features,
          pomodoro: {
            ...current.features.pomodoro,
            flowRatio: next,
          },
        },
      }));
    },
    [settingsLoaded, updateSettings],
  );

  const { notice, dismiss: dismissNotice } = useMessageNotice();
  const noticeOn = notice !== null;

  const view: IslandView = ISLAND_PAGES[pageIndex];

  const alarms = useIslandAlarms((page) => {
    setState("expanded");
    setDirection(1);
    setPageIndex(ISLAND_PAGES.indexOf(page));
  }, alerting);

  const focusSession = useFocusSession();

  const [selectedFocusTaskId, setSelectedFocusTaskId] = useState<string | null>(null);

  const selectedFocusTask =
    alarms.tasks.today.find(
      (occurrence) =>
        occurrence.task.id === selectedFocusTaskId && !occurrence.done,
    )?.task ?? null;

  const noticeKey = notice?.key ?? null;
  const playSound = alarms.sound.play;

  useEffect(() => {
    if (noticeKey !== null) playSound("message");
  }, [noticeKey, playSound]);

  const [shelfVersion, setShelfVersion] = useState(0);
  const importer = useShelfImport(() =>
    setShelfVersion((version) => version + 1),
  );
  const { importPaths } = importer;
  const draggingFile = useFileDrop((paths) => void importPaths(paths));

  const foregroundBusy = useForegroundBusy();
  const peekMode = usePeekMode();

  const peeking =
    peekMode !== "standby" &&
    (peekMode === "always" || foregroundBusy) &&
    state === "compact" &&
    presence === "away" &&
    !alerting &&
    !draggingFile &&
    !noticeOn;

  const hoverExpandArmed = useRef(true);

  const lyrics = useLyrics(
    media,
    playback?.durationMs ?? 0,
    state === "expanded" && view === "media" && playback !== null,
  );

  const hasLyrics = lyrics !== null && lyrics.length > 0;
  const layout: Layout =
    view === "media" && hasLyrics ? lyricMode : "plain";

  const pomodoro = useCountdown(PHASE_MS[phase], () => {
    if (phase === "focus") {
      void focusSession.finish(true).catch((error) => {
        console.error(
          "[Focus] Gagal menyelesaikan sesi Pomodoro:",
          error,
        );
      });
    }

    setAlerting(true);
    setPhase((current) =>
      current === "focus" ? "break" : "focus",
    );
  });

  const flow = useFlowmodoro(() => setAlerting(true));

  const timer =
    mode === "flow"
      ? {
          running: flow.running,
          remainingMs: flow.displayMs,
          start: flow.start,
          pause: flow.pause,
          reset: flow.reset,
        }
      : pomodoro;

  const timerPhase: PomodoroPhase =
    mode === "flow" ? flow.phase : phase;

  const recoveredFocusSessionId = useRef<string | null>(null);

  useEffect(() => {
    if (!focusSession.loaded || !settingsLoaded) return;

    const session = focusSession.session;

    if (!session) {
      recoveredFocusSessionId.current = null;
      return;
    }

    if (recoveredFocusSessionId.current === session.id) return;

    recoveredFocusSessionId.current = session.id;

    if (mode !== session.mode) {
      setModeState(session.mode);
    }

    const shouldRun = session.status === "running";

    if (session.mode === "flow") {
      flow.restoreFocus(session.elapsedMs, shouldRun);
      return;
    }

    setPhase("focus");

    const durationMs =
      (session.durationMin ?? 25) * 60_000;

    const remainingMs = Math.max(
      0,
      durationMs - session.elapsedMs,
    );

    if (remainingMs <= 0) {
      void focusSession.finish(true).catch((error) => {
        console.error(
          "[Focus] Gagal menyelesaikan sesi saat recovery:",
          error,
        );
      });

      setPhase("break");
      setAlerting(true);
      return;
    }

    pomodoro.restore(remainingMs, shouldRun);
  }, [
    focusSession.loaded,
    focusSession.session,
    focusSession.finish,
    settingsLoaded,
    mode,
    setModeState,
    flow.restoreFocus,
    pomodoro.restore,
  ]);

  // Posisi kursor dari Rust.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    const initialize = async () => {
      try {
        const stopListening = await listen<Presence>(
          "cursor-presence",
          (event) => {
            if (active) {
              setPresence(event.payload);
            }
          },
        );

        if (!active) {
          stopListening();
          return;
        }

        unlisten = stopListening;
      } catch (error) {
        if (active) {
          console.error(
            "Gagal memasang listener posisi kursor:",
            error,
          );
        }
      }
    };

    void initialize();

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Hover-expand dan auto-collapse.
  useEffect(() => {
    if (peekMode === "standby") return;

    if (presence === "away") {
      hoverExpandArmed.current = true;
    }

    let next: IslandState | null = null;
    let delay = 0;

    if (
      presence === "over" &&
      state === "compact" &&
      hoverExpandArmed.current
    ) {
      next = "expanded";
      delay = HOVER_EXPAND_DELAY_MS;
    } else if (
      presence === "away" &&
      state === "expanded" &&
      !alerting &&
      !alarms.anyDue &&
      !draggingFile &&
      !importer.importing
    ) {
      next = "compact";
      delay = AUTO_COLLAPSE_DELAY_MS;
    }

    if (next === null) return;

    const nextState = next;
    const timeout = setTimeout(
      () => setState(nextState),
      delay,
    );

    return () => clearTimeout(timeout);
  }, [
    presence,
    state,
    alerting,
    alarms.anyDue,
    draggingFile,
    importer.importing,
    peekMode,
  ]);

  // Info lagu dan status putar.
  useEffect(() => {
    let active = true;
    let mediaEventReceived = false;
    let playbackEventReceived = false;

    let unlistenMedia: (() => void) | undefined;
    let unlistenPlayback: (() => void) | undefined;

    const initialize = async () => {
      try {
        const stopListeningMedia = await listen<MediaInfo | null>(
          "media-changed",
          (event) => {
            mediaEventReceived = true;

            if (active) {
              setMedia(event.payload);
            }
          },
        );

        if (!active) {
          stopListeningMedia();
          return;
        }

        unlistenMedia = stopListeningMedia;
      } catch (error) {
        if (active) {
          console.error(
            "Gagal memasang listener media:",
            error,
          );
        }
      }

      if (!active) return;

      try {
        const stopListeningPlayback = await listen<PlaybackInfo | null>(
          "playback-changed",
          (event) => {
            playbackEventReceived = true;

            if (active) {
              setPlayback(stamp(event.payload));
            }
          },
        );

        if (!active) {
          stopListeningPlayback();
          return;
        }

        unlistenPlayback = stopListeningPlayback;
      } catch (error) {
        if (active) {
          console.error(
            "Gagal memasang listener playback:",
            error,
          );
        }
      }

      if (!active) return;

      const [mediaResult, playbackResult] = await Promise.allSettled([
        invoke<MediaInfo | null>("get_media_info"),
        invoke<PlaybackInfo | null>("get_playback_info"),
      ]);

      if (!active) return;

      if (!mediaEventReceived) {
        if (mediaResult.status === "fulfilled") {
          setMedia(mediaResult.value);
        } else {
          console.error(
            "Gagal mengambil informasi media awal:",
            mediaResult.reason,
          );
        }
      }

      if (!playbackEventReceived) {
        if (playbackResult.status === "fulfilled") {
          setPlayback(stamp(playbackResult.value));
        } else {
          console.error(
            "Gagal mengambil informasi playback awal:",
            playbackResult.reason,
          );
        }
      }
    };

    void initialize();

    return () => {
      active = false;
      unlistenMedia?.();
      unlistenPlayback?.();
    };
  }, []);

  // Sampel sistem dan saklar monitoring diurus useSystemStats.

  // Island yang menutup selalu kembali ke halaman pertama.
  useEffect(() => {
    if (state === "compact") {
      setPageIndex(0);
      setDirection(1);
    }
  }, [state]);

  // Timer selesai: expand dan tampilkan halaman Pomodoro.
  useEffect(() => {
    if (!alerting) return;

    setState("expanded");
    setDirection(1);
    setPageIndex(ISLAND_PAGES.indexOf("pomodoro"));
  }, [alerting]);

  // Mode standby: island selalu terbuka.
  useEffect(() => {
    if (peekMode === "standby" && state !== "expanded") {
      setState("expanded");
    }
  }, [peekMode, state]);

  // File diseret ke island: buka halaman Shelf.
  useEffect(() => {
    if (!draggingFile) return;

    setState("expanded");
    setDirection(1);
    setPageIndex(ISLAND_PAGES.indexOf("shelf"));
  }, [draggingFile]);

  function handleClick() {
    if (alarms.anyDue) return;

    if (noticeOn) {
      dismissNotice();
      return;
    }

    if (alerting) {
      setAlerting(false);
      return;
    }

    if (peekMode === "standby") return;

    if (state === "compact") {
      setState("expanded");
    } else {
      hoverExpandArmed.current = false;
      setState("compact");
    }
  }

  async function togglePomodoro() {
    if (!focusSession.loaded || focusSession.busy) return;

    setAlerting(false);

    if (timer.running) {
      if (focusSession.session?.status === "running") {
        try {
          await focusSession.pause();
        } catch (error) {
          console.error(
            "[Focus] Gagal menjeda sesi:",
            error,
          );
          return;
        }
      }

      timer.pause();
      return;
    }

    const isFocusPhase =
      mode === "pomodoro"
        ? phase === "focus"
        : flow.phase === "focus";

    if (isFocusPhase) {
      try {
        if (focusSession.session?.status === "paused") {
          await focusSession.resume();
        } else if (!focusSession.session) {
          await focusSession.start({
            id: crypto.randomUUID(),
            taskId: selectedFocusTask?.id ?? null,
            taskTitle: selectedFocusTask?.title ?? null,
            mode,
            durationMin:
              mode === "pomodoro"
                ? Math.round(PHASE_MS.focus / 60_000)
                : null,
          });
        }
      } catch (error) {
        console.error(
          "[Focus] Gagal memulai sesi:",
          error,
        );
        return;
      }
    }

    timer.start();
  }

  async function resetPomodoro() {
    if (focusSession.busy) return;

    if (focusSession.session) {
      try {
        await focusSession.finish(false);
      } catch (error) {
        console.error(
          "[Focus] Gagal membatalkan sesi:",
          error,
        );
        return;
      }
    }

    setAlerting(false);
    timer.reset();
  }

  /**
   * Pomodoro: lewati fase.
   * Flow: selesai fokus (mulai istirahat) atau lewati istirahat.
   */
  async function skipPhase() {
    if (focusSession.busy) return;

    setAlerting(false);

    if (mode === "flow") {
      if (flow.phase === "focus") {
        if (flow.displayMs < 1000) return;

        if (focusSession.session) {
          try {
            await focusSession.finish(true);
          } catch (error) {
            console.error(
              "[Focus] Gagal menyelesaikan sesi Flow:",
              error,
            );
            return;
          }
        }

        flow.finishFocus(flowRatio);
      } else {
        flow.skipBreak();
      }

      return;
    }

    if (phase === "focus" && focusSession.session) {
      try {
        await focusSession.finish(true);
      } catch (error) {
        console.error(
          "[Focus] Gagal menyelesaikan sesi Pomodoro:",
          error,
        );
        return;
      }
    }

    setPhase((current) =>
      current === "focus" ? "break" : "focus",
    );
  }

  /**
   * Mode hanya bisa diganti saat timer berhenti,
   * supaya sesi yang sedang berjalan tidak hilang.
   */
  async function setMode(next: TimerMode) {
    if (next === mode || timer.running || focusSession.busy) {
      return;
    }

    if (focusSession.session) {
      try {
        await focusSession.finish(false);
      } catch (error) {
        console.error(
          "[Focus] Gagal mengakhiri sesi sebelum ganti mode:",
          error,
        );
        return;
      }
    }

    setAlerting(false);
    setModeState(next);
  }

  function selectPage(target: IslandView) {
    const next = ISLAND_PAGES.indexOf(target);

    if (next === pageIndex) return;

    setDirection(next > pageIndex ? 1 : -1);
    setPageIndex(next);
  }

  function sendMediaAction(action: MediaAction) {
    invoke("media_control", { action }).catch(console.error);
  }

  function seekTo(positionMs: number) {
    setPlayback((previous) =>
      previous
        ? {
            ...previous,
            positionMs,
            receivedAt: performance.now(),
          }
        : previous,
    );

    invoke("media_seek", {
      positionMs: Math.round(positionMs),
    }).catch(console.error);
  }

  return {
    state,
    view,
    direction,
    layout,
    notice,
    noticeOn,
    peeking,
    media,
    playback,
    lyrics,
    hasLyrics,
    lyricMode,
    setLyricMode,
    sendMediaAction,
    seekTo,
    phase,
    timer,
    timerPhase,
    mode,
    setMode,
    flowRatio,
    setFlowRatio,
    flow,
    alerting,
    alarms,
    shelf: {
      version: shelfVersion,
      importer,
      draggingFile,
    },
    handleClick,
    togglePomodoro,
    resetPomodoro,
    skipPhase,
    selectPage,
    focusSession,
    selectedFocusTaskId,
    setSelectedFocusTaskId,
  };
}

export type IslandController = ReturnType<typeof useIslandController>;
