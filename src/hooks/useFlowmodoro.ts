
import { useCallback, useEffect, useRef, useState } from "react";

import { msUntilCountUpChange, msUntilCountdownChange } from "../lib/clock";

export type TimerMode = "pomodoro" | "flow";
export type FlowPhase = "focus" | "break";
export type FlowRatio = 3 | 4 | 5;

export const FLOW_RATIOS: FlowRatio[] = [3, 4, 5];

const MIN_BREAK_MS = 60_000;

export const LONG_SESSION_MS = 90 * 60_000;

export function breakMsFor(focusMs: number, ratio: FlowRatio) {
  return Math.max(
    MIN_BREAK_MS,
    Math.round(focusMs / ratio / 1000) * 1000,
  );
}

export function useFlowmodoro(onBreakEnd: () => void) {
  const [phase, setPhase] = useState<FlowPhase>("focus");
  const [running, setRunning] = useState(false);
  const [baseMs, setBaseMs] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [breakTotalMs, setBreakTotalMs] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const onBreakEndRef = useRef(onBreakEnd);

  useEffect(() => {
    onBreakEndRef.current = onBreakEnd;
  }, [onBreakEnd]);

  useEffect(() => {
    if (!running) return;

    let id = 0;

    const delayFor = (timestamp: number) => {
      const spent = baseMs + Math.max(0, timestamp - startedAt);

      return phase === "focus"
        ? msUntilCountUpChange(spent)
        : msUntilCountdownChange(breakTotalMs - spent);
    };

    const tick = () => {
      const timestamp = Date.now();

      setNow(timestamp);
      id = window.setTimeout(
        tick,
        delayFor(timestamp),
      );
    };

    id = window.setTimeout(
      tick,
      delayFor(Date.now()),
    );

    return () => window.clearTimeout(id);
  }, [running, phase, baseMs, startedAt, breakTotalMs]);

  const spentMs =
    baseMs + (running ? Math.max(0, now - startedAt) : 0);

  const breakDone =
    phase === "break" && running && spentMs >= breakTotalMs;

  useEffect(() => {
    if (!breakDone) return;

    setRunning(false);
    setPhase("focus");
    setBaseMs(0);
    setBreakTotalMs(0);
    setStartedAt(0);

    onBreakEndRef.current();
  }, [breakDone]);

  const start = useCallback(() => {
    if (running) return;

    const timestamp = Date.now();

    setNow(timestamp);
    setStartedAt(timestamp);
    setRunning(true);
  }, [running]);

  const pause = useCallback(() => {
    if (!running) return;

    const timestamp = Date.now();

    setBaseMs(
      baseMs + Math.max(0, timestamp - startedAt),
    );

    setNow(timestamp);
    setRunning(false);
    setStartedAt(0);
  }, [running, baseMs, startedAt]);

  const reset = useCallback(() => {
    setRunning(false);
    setPhase("focus");
    setBaseMs(0);
    setBreakTotalMs(0);
    setStartedAt(0);
    setNow(Date.now());
  }, []);

  const restoreFocus = useCallback(
    (elapsedMs: number, shouldRun: boolean) => {
      const safeElapsed = Math.max(0, elapsedMs);
      const timestamp = Date.now();

      setPhase("focus");
      setBaseMs(safeElapsed);
      setBreakTotalMs(0);
      setNow(timestamp);
      setStartedAt(shouldRun ? timestamp : 0);
      setRunning(shouldRun);
    },
    [],
  );

  const finishFocus = useCallback(
    (ratio: FlowRatio) => {
      if (phase !== "focus") return;

      const timestamp = Date.now();

      const focusMs =
        baseMs +
        (running
          ? Math.max(0, timestamp - startedAt)
          : 0);

      if (focusMs < 1000) return;

      setNow(timestamp);
      setStartedAt(timestamp);
      setBaseMs(0);
      setBreakTotalMs(breakMsFor(focusMs, ratio));
      setPhase("break");
      setRunning(true);
    },
    [phase, baseMs, running, startedAt],
  );

  const skipBreak = useCallback(() => {
    if (phase === "break") {
      reset();
    }
  }, [phase, reset]);

  return {
    phase,
    running,
    displayMs:
      phase === "focus"
        ? Math.floor(spentMs / 1000) * 1000
        : Math.max(0, breakTotalMs - spentMs),
    breakTotalMs,
    start,
    pause,
    reset,
    restoreFocus,
    finishFocus,
    skipBreak,
  };
}
