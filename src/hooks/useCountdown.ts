
import { useCallback, useEffect, useRef, useState } from "react";

import { msUntilCountdownChange } from "../lib/clock";

export function useCountdown(durationMs: number, onFinish: () => void) {
  const [remainingMs, setRemainingMs] = useState(durationMs);
  const [running, setRunning] = useState(false);
  const endAt = useRef(0);

  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    setRunning(false);
    setRemainingMs(durationMs);
    endAt.current = 0;
  }, [durationMs]);

  useEffect(() => {
    if (!running) return;

    let id = 0;

    const tick = () => {
      const left = endAt.current - Date.now();

      if (left <= 0) {
        setRunning(false);
        setRemainingMs(0);
        endAt.current = 0;
        onFinishRef.current();
        return;
      }

      setRemainingMs(left);
      id = window.setTimeout(tick, msUntilCountdownChange(left));
    };

    id = window.setTimeout(
      tick,
      msUntilCountdownChange(endAt.current - Date.now()),
    );

    return () => window.clearTimeout(id);
  }, [running]);

  const start = useCallback(() => {
    if (remainingMs <= 0) return;

    endAt.current = Date.now() + remainingMs;
    setRunning(true);
  }, [remainingMs]);

  const pause = useCallback(() => {
    const left = endAt.current - Date.now();

    setRunning(false);

    if (left <= 0) {
      setRemainingMs(0);
      endAt.current = 0;
      onFinishRef.current();
      return;
    }

    setRemainingMs(left);
    endAt.current = 0;
  }, []);

  const reset = useCallback(() => {
    setRunning(false);
    setRemainingMs(durationMs);
    endAt.current = 0;
  }, [durationMs]);

  const restore = useCallback((remaining: number, shouldRun: boolean) => {
    const safeRemaining = Math.max(0, remaining);

    setRunning(false);
    setRemainingMs(safeRemaining);
    endAt.current = 0;

    if (shouldRun && safeRemaining > 0) {
      endAt.current = Date.now() + safeRemaining;
      setRunning(true);
    }
  }, []);

  return {
    remainingMs,
    running,
    start,
    pause,
    reset,
    restore,
  };
}
