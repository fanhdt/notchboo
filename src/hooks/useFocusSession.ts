import { useCallback, useEffect, useRef, useState } from "react";

import { focusIpc, type FocusSession, type StartFocusSessionInput } from "../lib/focus";

export function useFocusSession() {
  const [session, setSession] = useState<FocusSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mencegah dua aksi sesi berjalan bersamaan.
  const operationLock = useRef(false);
  const mounted = useRef(true);

  const run = useCallback(async <T>(operation: () => Promise<T>): Promise<T> => {
    if (operationLock.current) {
      throw new Error("Operasi Focus Session sedang berlangsung.");
    }

    operationLock.current = true;
    setBusy(true);
    setError(null);

    try {
      return await operation();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);

      if (mounted.current) {
        setError(message);
      }

      throw reason;
    } finally {
      operationLock.current = false;

      if (mounted.current) {
        setBusy(false);
      }
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const active = await focusIpc.active();

      if (mounted.current) {
        setSession(active);
        setError(null);
      }

      return active;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);

      if (mounted.current) {
        setError(message);
      }

      throw reason;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;

    void refresh()
      .catch((reason) => {
        console.error("[Focus] Gagal memuat sesi aktif:", reason);
      })
      .finally(() => {
        if (mounted.current) {
          setLoaded(true);
        }
      });

    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  const start = useCallback(
    async (input: StartFocusSessionInput) => {
      return run(async () => {
        if (session) {
          throw new Error("Masih ada Focus Session yang aktif.");
        }

        const next = await focusIpc.start(input);

        if (mounted.current) {
          setSession(next);
        }

        return next;
      });
    },
    [run, session],
  );

  const pause = useCallback(async () => {
    if (!session) {
      throw new Error("Tidak ada Focus Session yang aktif.");
    }

    return run(async () => {
      const next = await focusIpc.pause(session.id);

      if (mounted.current) {
        setSession(next);
      }

      return next;
    });
  }, [run, session]);

  const resume = useCallback(async () => {
    if (!session) {
      throw new Error("Tidak ada Focus Session yang aktif.");
    }

    return run(async () => {
      const next = await focusIpc.resume(session.id);

      if (mounted.current) {
        setSession(next);
      }

      return next;
    });
  }, [run, session]);

  const finish = useCallback(
    async (completed: boolean) => {
      if (!session) return null;

      return run(async () => {
        const finished = await focusIpc.finish(session.id, completed);

        if (mounted.current) {
          setSession(null);
        }

        return finished;
      });
    },
    [run, session],
  );

  return {
    session,
    loaded,
    busy,
    error,
    refresh,
    start,
    pause,
    resume,
    finish,
  };
}
