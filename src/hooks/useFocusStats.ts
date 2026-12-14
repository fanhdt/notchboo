import { useCallback, useEffect, useState } from "react";
import { focusIpc, type FocusSession, type FocusStats } from "./../lib/focus";

interface FocusStatsState {
  stats: FocusStats | null;
  history: FocusSession[];
  loading: boolean;
  error: string | null;
}

const initialState: FocusStatsState = {
  stats: null,
  history: [],
  loading: true,
  error: null,
};

export function useFocusStats(limit = 30) {
  const [state, setState] = useState<FocusStatsState>(initialState);

  const refresh = useCallback(async () => {
    setState((current) => ({
      ...current,
      loading: true,
      error: null,
    }));

    try {
      const [stats, history] = await Promise.all([
        focusIpc.stats(),
        focusIpc.history(limit),
      ]);

      setState({
        stats,
        history,
        loading: false,
        error: null,
      });
    } catch (error) {
      setState((current) => ({
        ...current,
        loading: false,
        error:
          error instanceof Error
            ? error.message
            : String(error),
      }));
    }
  }, [limit]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    ...state,
    refresh,
  };
}