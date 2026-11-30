import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type LauncherApp = {
  id: string;
  name: string;
  icon: string | null;
};

type LauncherFile = {
  path: string;
  name: string;
  isDirectory: boolean;
};

type LauncherUsage = {
  appId: string;
  appName: string;
  launchCount: number;
  lastLaunched: number;
  isFavorite: boolean;
  icon: string | null;
};

type LauncherAction = {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  command: string;
  glyph: string;
};

type LauncherCommand = {
  id: string;
  name: string;
  description: string;
  usage: string;
  keywords: string[];
  glyph: string;
};

type PlaybackInfo = {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
};

type LauncherCommandUsage = {
  commandId: string;
  useCount: number;
  lastUsed: number;
};

type LauncherItem = { type: "app"; data: LauncherApp } | { type: "action"; data: LauncherAction } | { type: "file"; data: LauncherFile } | { type: "command"; data: LauncherCommand };

const QUICK_ACTIONS: LauncherAction[] = [
  {
    id: "action:clipboard",
    name: "Clipboard Manager",
    description: "Buka riwayat clipboard",
    keywords: ["clipboard", "copy", "paste", "history", "riwayat"],
    command: "clipboard_open_window",
    glyph: "▤",
  },
  {
    id: "action:shelf",
    name: "Quick Shelf",
    description: "Buka koleksi snippet dan catatan",
    keywords: ["shelf", "quick shelf", "snippet", "notes", "catatan"],
    command: "shelf_open_window",
    glyph: "▣",
  },
  {
    id: "action:tasks",
    name: "Tasks",
    description: "Buka pengelola tugas",
    keywords: ["tasks", "task", "todo", "tugas", "to do"],
    command: "tasks_open_window",
    glyph: "✓",
  },
  {
    id: "action:settings",
    name: "Settings",
    description: "Buka pengaturan Mochi",
    keywords: ["settings", "setting", "preferences", "pengaturan", "config"],
    command: "settings_open_window",
    glyph: "⚙",
  },
];

const COMMANDS: LauncherCommand[] = [
  {
    id: "open-settings",
    name: "Open Settings",
    description: "Buka pengaturan Mochi",
    usage: ":settings",
    keywords: ["settings", "setting", "pengaturan", "preferences", "open settings"],
    glyph: "⚙",
  },
  {
    id: "open-clipboard",
    name: "Open Clipboard Manager",
    description: "Buka riwayat clipboard",
    usage: ":clipboard",
    keywords: ["clipboard", "copy", "paste", "history", "open clipboard"],
    glyph: "▤",
  },
  {
    id: "open-shelf",
    name: "Open Quick Shelf",
    description: "Buka snippet dan catatan",
    usage: ":shelf",
    keywords: ["shelf", "snippet", "notes", "catatan", "open shelf"],
    glyph: "▣",
  },
  {
    id: "open-tasks",
    name: "Open Tasks",
    description: "Buka pengelola tugas",
    usage: ":tasks",
    keywords: ["tasks", "task", "todo", "tugas", "open tasks"],
    glyph: "✓",
  },
  {
    id: "media-play",
    name: "Play media",
    description: "Lanjutkan pemutaran media aktif",
    usage: ":media play",
    keywords: ["media", "play", "music", "resume"],
    glyph: "▶",
  },
  {
    id: "media-pause",
    name: "Pause media",
    description: "Jeda pemutaran media aktif",
    usage: ":media pause",
    keywords: ["media", "pause", "music"],
    glyph: "Ⅱ",
  },
  {
    id: "media-toggle",
    name: "Toggle media",
    description: "Putar atau jeda media aktif",
    usage: ":media toggle",
    keywords: ["media", "toggle", "play pause", "music"],
    glyph: "⏯",
  },
  {
    id: "media-previous",
    name: "Previous track",
    description: "Putar media sebelumnya",
    usage: ":media previous",
    keywords: ["media", "previous", "back", "track"],
    glyph: "⏮",
  },
  {
    id: "media-next",
    name: "Next track",
    description: "Putar media berikutnya",
    usage: ":media next",
    keywords: ["media", "next", "skip", "track"],
    glyph: "⏭",
  },
  {
    id: "monitor-on",
    name: "Enable System Monitor",
    description: "Aktifkan pemantauan resource sistem",
    usage: ":monitor on",
    keywords: ["monitor", "system", "on", "enable", "aktif"],
    glyph: "◫",
  },
  {
    id: "monitor-off",
    name: "Disable System Monitor",
    description: "Matikan pemantauan resource sistem",
    usage: ":monitor off",
    keywords: ["monitor", "system", "off", "disable", "mati"],
    glyph: "◧",
  },
];

export default function LauncherPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const appWindow = getCurrentWindow();

  const [query, setQuery] = useState("");
  const [apps, setApps] = useState<LauncherApp[]>([]);
  const [usage, setUsage] = useState<LauncherUsage[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [usageLoading, setUsageLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<LauncherFile[]>([]);
  const [commandHistory, setCommandHistory] = useState<LauncherCommandUsage[]>([]);

  const isSearching = query.trim().length > 0;
  const isActionSearch = query.trimStart().startsWith(">");
  const isFileSearch = query.trimStart().startsWith("/");
  const isCommandSearch = query.trimStart().startsWith(":");

  const actionQuery = isActionSearch ? query.trimStart().slice(1).trim().toLowerCase() : "";
  const fileQuery = isFileSearch ? query.trimStart().slice(1).trim() : "";
  const commandQuery = isCommandSearch ? query.trimStart().slice(1).trim().toLowerCase() : "";
  const matchingActions = useMemo(() => {
    if (!isActionSearch) return [];

    if (!actionQuery) return QUICK_ACTIONS;

    return QUICK_ACTIONS.filter((action) => {
      const searchableText = [action.name, action.description, ...action.keywords].join(" ").toLowerCase();

      return searchableText.includes(actionQuery);
    });
  }, [isActionSearch, actionQuery]);

  const matchingCommands = useMemo(() => {
    if (!isCommandSearch) return [];

    const filtered = COMMANDS.filter((command) => {
      if (!commandQuery) return true;

      const searchableText = [command.name, command.description, command.usage, ...command.keywords].join(" ").toLowerCase();

      return searchableText.includes(commandQuery);
    });

    const lastUsedById = new Map(commandHistory.map((item) => [item.commandId, item.lastUsed]));

    return filtered.sort((a, b) => (lastUsedById.get(b.id) ?? 0) - (lastUsedById.get(a.id) ?? 0));
  }, [isCommandSearch, commandQuery, commandHistory]);

  const recentCommands = useMemo(() => {
    return commandHistory
      .map((item) => COMMANDS.find((command) => command.id === item.commandId))
      .filter((command): command is LauncherCommand => Boolean(command))
      .slice(0, 5);
  }, [commandHistory]);

  const favorites = useMemo(() => {
    return usage
      .filter((item) => item.isFavorite)
      .sort((a, b) => a.appName.localeCompare(b.appName))
      .map((item) => ({
        id: item.appId,
        name: item.appName,
        icon: item.icon,
      }));
  }, [usage]);

  const recentApps = useMemo(() => {
    return usage
      .filter((item) => !item.isFavorite && item.launchCount > 0)
      .sort((a, b) => b.launchCount - a.launchCount || b.lastLaunched - a.lastLaunched)
      .slice(0, 8)
      .map((item) => ({
        id: item.appId,
        name: item.appName,
        icon: item.icon,
      }));
  }, [usage]);

  const visibleApps = isSearching ? apps : [...favorites, ...recentApps];

  const visibleItems: LauncherItem[] = isActionSearch
    ? matchingActions.map((action) => ({
        type: "action",
        data: action,
      }))
    : isCommandSearch
      ? matchingCommands.map((command) => ({
          type: "command",
          data: command,
        }))
      : isFileSearch
        ? files.map((file) => ({
            type: "file",
            data: file,
          }))
        : [
            ...visibleApps.map((app) => ({
              type: "app" as const,
              data: app,
            })),
            ...(!isSearching
              ? [
                  ...recentCommands.map((command) => ({
                    type: "command" as const,
                    data: command,
                  })),
                  ...QUICK_ACTIONS.map((action) => ({
                    type: "action" as const,
                    data: action,
                  })),
                ]
              : []),
          ];
  useEffect(() => {
    inputRef.current?.focus();

    let unlisten: (() => void) | undefined;

    void appWindow
      .onFocusChanged(({ payload }) => {
        if (payload) {
          inputRef.current?.focus();
        }
      })
      .then((handler) => {
        unlisten = handler;
      });

    return () => unlisten?.();
  }, [appWindow]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    setSelectedIndex((current) => (visibleItems.length === 0 ? 0 : Math.min(current, visibleItems.length - 1)));
  }, [visibleItems.length]);

  useEffect(() => {
    let cancelled = false;

    if (!isFileSearch) {
      setFiles([]);
      return;
    }

    if (fileQuery.length < 2) {
      setFiles([]);
      setLoading(false);
      setError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);

      try {
        const results = await invoke<LauncherFile[]>("launcher_search_files", { query: fileQuery });

        if (cancelled) return;

        setFiles(results);
      } catch (reason) {
        if (!cancelled) {
          setFiles([]);
          setError(reason instanceof Error ? reason.message : String(reason || "Gagal mencari file."));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isFileSearch, fileQuery]);

  /**
   * Memuat icon hanya untuk aplikasi yang sedang ditampilkan.
   */
  async function loadUsageIcons(items: LauncherUsage[]): Promise<LauncherUsage[]> {
    const appIds = items
      .slice(0, 40)
      .filter((item) => !item.icon)
      .map((item) => item.appId);

    if (appIds.length === 0) {
      return items;
    }

    const iconResults = await invoke<LauncherApp[]>("launcher_load_app_icons", { appIds });

    const iconMap = new Map(iconResults.map((app) => [app.id.toLowerCase(), app.icon]));

    return items.map((item) => ({
      ...item,
      icon: item.icon ?? iconMap.get(item.appId.toLowerCase()) ?? null,
    }));
  }

  /**
   * Pencarian aplikasi Windows.
   * Pencarian dengan prefix > tidak memicu scan aplikasi.
   */
  useEffect(() => {
    let cancelled = false;

    const trimmedQuery = query.trim();
    if (!trimmedQuery || trimmedQuery.startsWith(">") || trimmedQuery.startsWith("/") || trimmedQuery.startsWith(":")) {
      setApps([]);
      setLoading(false);
      setError(null);

      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);

      try {
        const results = await invoke<LauncherApp[]>("launcher_search_apps", {
          query: trimmedQuery,
          limit: 30,
        });

        if (cancelled) return;

        setApps(results);
        setLoading(false);

        const appsWithoutIcons = results.filter((app) => !app.icon).slice(0, 30);

        if (appsWithoutIcons.length === 0) return;

        const iconResults = await invoke<LauncherApp[]>("launcher_load_app_icons", {
          appIds: appsWithoutIcons.map((app) => app.id),
        });

        if (cancelled) return;

        const iconMap = new Map(iconResults.map((app) => [app.id.toLowerCase(), app.icon]));

        setApps((current) =>
          current.map((app) => ({
            ...app,
            icon: app.icon ?? iconMap.get(app.id.toLowerCase()) ?? null,
          })),
        );
      } catch (reason) {
        if (!cancelled) {
          setApps([]);
          setError(reason instanceof Error ? reason.message : String(reason || "Gagal mencari aplikasi."));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function refreshCommandHistory() {
    const result = await invoke<LauncherCommandUsage[]>("launcher_command_history_list", { limit: 10 });

    setCommandHistory(result);
  }

  /**
   * Memuat riwayat penggunaan terlebih dahulu.
   * Icon dimuat setelah daftar tampil.
   */
  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      try {
        const result = await invoke<LauncherUsage[]>("launcher_usage_list");

        if (cancelled) return;

        setUsage(result);
        setUsageLoading(false);

        // Icon dimuat setelah data utama tersedia.
        // Jangan menahan tampilan halaman utama hanya karena icon.
        try {
          const enriched = await loadUsageIcons(result);

          if (!cancelled) {
            setUsage(enriched);
          }
        } catch (reason) {
          console.error("Gagal memuat icon aplikasi:", reason);
        }
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : String(reason || "Gagal memuat riwayat aplikasi."));
        }
      } finally {
        if (!cancelled) {
          setUsageLoading(false);
        }
      }
    }

    void loadUsage();

    void invoke<LauncherCommandUsage[]>("launcher_command_history_list", {
      limit: 10,
    })
      .then((result) => {
        if (!cancelled) setCommandHistory(result);
      })
      .catch((reason) => {
        console.error("Gagal memuat riwayat command:", reason);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshUsage() {
    const result = await invoke<LauncherUsage[]>("launcher_usage_list");

    setUsage(result);

    try {
      const enriched = await loadUsageIcons(result);
      setUsage(enriched);
    } catch (reason) {
      console.error("Gagal memuat icon aplikasi:", reason);
    }
  }

  async function toggleFavorite(app: LauncherApp) {
    if (busy) return;

    const current = usage.find((item) => item.appId.toLowerCase() === app.id.toLowerCase());

    const favorite = !current?.isFavorite;

    try {
      setError(null);

      await invoke("launcher_set_favorite", {
        appId: app.id,
        appName: app.name,
        favorite,
      });

      await refreshUsage();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || "Gagal memperbarui Favorite."));
    }
  }

  async function launchApp(app: LauncherApp) {
    if (busy) return;

    setBusy(true);
    setError(null);

    try {
      await invoke("launcher_launch_app", {
        appId: app.id,
      });

      await refreshUsage();
      await appWindow.hide();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || "Gagal membuka aplikasi."));
    } finally {
      setBusy(false);
    }
  }

  async function openFile(file: LauncherFile) {
    if (busy) return;

    setBusy(true);
    setError(null);

    try {
      await invoke("launcher_open_file", {
        path: file.path,
      });

      await appWindow.hide();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || "Gagal membuka file."));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Menjalankan aksi internal Mochi.
   * Command berasal dari daftar statis, bukan input shell pengguna.
   */
  async function runAction(action: LauncherAction) {
    if (busy) return;

    setBusy(true);
    setError(null);

    try {
      await invoke(action.command);
      await appWindow.hide();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || `Gagal menjalankan ${action.name}.`));
    } finally {
      setBusy(false);
    }
  }

  async function runCommand(command: LauncherCommand) {
    if (busy) return;

    setBusy(true);
    setError(null);

    try {
      switch (command.id) {
        case "open-settings":
          await invoke("settings_open_window");
          break;
        case "open-clipboard":
          await invoke("clipboard_open_window");
          break;
        case "open-shelf":
          await invoke("shelf_open_window");
          break;
        case "open-tasks":
          await invoke("tasks_open_window");
          break;
        case "media-play":
        case "media-pause": {
          const playback = await invoke<PlaybackInfo | null>("get_playback_info");

          if (!playback) {
            throw new Error("Tidak ada pemutar media aktif.");
          }

          const shouldPlay = command.id === "media-play";

          if (playback.isPlaying !== shouldPlay) {
            const accepted = await invoke<boolean>("media_control", {
              action: "playPause",
            });

            if (!accepted) {
              throw new Error("Pemutar media tidak menerima perintah.");
            }
          }
          break;
        }
        case "media-toggle":
        case "media-previous":
        case "media-next": {
          const action = command.id === "media-toggle" ? "playPause" : command.id === "media-previous" ? "previous" : "next";

          const accepted = await invoke<boolean>("media_control", { action });

          if (!accepted) {
            throw new Error("Tidak ada pemutar media aktif atau perintah ditolak.");
          }
          break;
        }
        case "monitor-on":
          await invoke("set_monitoring", { enabled: true });
          break;
        case "monitor-off":
          await invoke("set_monitoring", { enabled: false });
          break;
        default:
          throw new Error("Perintah tidak dikenali.");
      }

      try {
        await invoke("launcher_command_history_record", {
          commandId: command.id,
        });
        await refreshCommandHistory();
      } catch (historyError) {
        console.error("Gagal menyimpan riwayat command:", historyError);
      }

      await appWindow.hide();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || `Gagal menjalankan ${command.name}.`));
    } finally {
      setBusy(false);
    }
  }

  async function refreshApps() {
    if (busy || loading || isActionSearch || isCommandSearch) return;

    setLoading(true);
    setError(null);

    if (isFileSearch) {
      try {
        await invoke<number>("launcher_refresh_files");

        const results = await invoke<LauncherFile[]>("launcher_search_files", { query: fileQuery });

        setFiles(results);
        setSelectedIndex(0);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason || "Gagal memperbarui daftar file."));
      } finally {
        setLoading(false);
      }

      return;
    }

    try {
      await invoke<number>("launcher_refresh_apps");

      if (isSearching) {
        const results = await invoke<LauncherApp[]>("launcher_search_apps", {
          query: query.trim(),
          limit: 30,
        });

        setApps(results);

        const iconResults = await invoke<LauncherApp[]>("launcher_load_app_icons", {
          appIds: results
            .filter((app) => !app.icon)
            .map((app) => app.id)
            .slice(0, 40),
        });

        const iconMap = new Map(iconResults.map((app) => [app.id.toLowerCase(), app.icon]));

        setApps(
          results.map((app) => ({
            ...app,
            icon: app.icon ?? iconMap.get(app.id.toLowerCase()) ?? null,
          })),
        );
      }

      await refreshUsage();

      try {
        await refreshCommandHistory();
      } catch (reason) {
        console.error("Gagal memperbarui riwayat command:", reason);
      }

      setSelectedIndex(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason || "Gagal memperbarui daftar aplikasi."));
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      void appWindow.hide();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();

      setSelectedIndex((current) => (visibleItems.length === 0 ? 0 : (current + 1) % visibleItems.length));

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      setSelectedIndex((current) => (visibleItems.length === 0 ? 0 : (current - 1 + visibleItems.length) % visibleItems.length));

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();

      const selected = visibleItems[selectedIndex];

      if (!selected) return;

      if (selected.type === "app") {
        void launchApp(selected.data);
      } else if (selected.type === "action") {
        void runAction(selected.data);
      } else if (selected.type === "file") {
        void openFile(selected.data);
      } else {
        void runCommand(selected.data);
      }
    }
  }

  function renderApp(app: LauncherApp, index: number) {
    const selected = index === selectedIndex;

    const isFavorite = usage.some((item) => item.appId.toLowerCase() === app.id.toLowerCase() && item.isFavorite);

    const launchCount = usage.find((item) => item.appId.toLowerCase() === app.id.toLowerCase())?.launchCount ?? 0;

    return (
      <div key={app.id} className={`group flex items-center gap-2 rounded-lg px-2 transition-colors ${selected ? "bg-[#c8e63c]/10" : "hover:bg-white/[0.04]"}`}>
        <button
          id={`launcher-${index}`}
          type="button"
          role="option"
          aria-selected={selected}
          disabled={busy}
          onMouseEnter={() => setSelectedIndex(index)}
          onClick={() => void launchApp(app)}
          className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
        >
          <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border ${selected ? "border-[#c8e63c]/20 bg-[#c8e63c]/10" : "border-white/5 bg-white/[0.04]"}`}>
            {app.icon ? <img src={app.icon} alt="" aria-hidden="true" className="h-6 w-6 object-contain" /> : <span className="text-sm text-white/45">◈</span>}
          </div>

          <span className="min-w-0 flex-1 truncate text-sm font-medium text-white/80">{app.name}</span>

          {isSearching && launchCount > 0 && <span className="text-[10px] text-white/25">{launchCount}×</span>}

          {selected && <kbd className="rounded border border-white/10 px-2 py-1 text-[9px] text-white/35">ENTER</kbd>}
        </button>

        <button
          type="button"
          title={isFavorite ? "Unpin aplikasi" : "Pin aplikasi"}
          aria-label={isFavorite ? `Unpin ${app.name}` : `Pin ${app.name}`}
          disabled={busy}
          onClick={() => void toggleFavorite(app)}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base transition-colors disabled:opacity-30 ${isFavorite ? "text-[#c8e63c]" : "text-white/20 hover:bg-white/5 hover:text-[#c8e63c]"}`}
        >
          {isFavorite ? "★" : "☆"}
        </button>
      </div>
    );
  }

  function renderCommand(command: LauncherCommand, index: number) {
    const selected = index === selectedIndex;

    return (
      <button
        key={command.id}
        id={`launcher-${index}`}
        type="button"
        role="option"
        aria-selected={selected}
        disabled={busy}
        onMouseEnter={() => setSelectedIndex(index)}
        onClick={() => void runCommand(command)}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors ${selected ? "bg-[#c8e63c]/10" : "hover:bg-white/[0.04]"}`}
      >
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-lg ${selected ? "border-[#c8e63c]/20 bg-[#c8e63c]/10 text-[#c8e63c]" : "border-white/5 bg-white/[0.04] text-white/55"}`}>{command.glyph}</div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white/85">{command.name}</p>
          <p className="mt-0.5 truncate text-[10px] text-white/35">{command.description}</p>
        </div>

        <kbd className="shrink-0 rounded border border-white/10 px-2 py-1 text-[10px] text-white/40">{command.usage}</kbd>
      </button>
    );
  }

  function renderFile(file: LauncherFile, index: number) {
    const selected = index === selectedIndex;

    return (
      <button
        key={file.path}
        id={`launcher-${index}`}
        type="button"
        role="option"
        aria-selected={selected}
        disabled={busy}
        onMouseEnter={() => setSelectedIndex(index)}
        onClick={() => void openFile(file)}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors ${selected ? "bg-[#c8e63c]/10" : "hover:bg-white/[0.04]"}`}
      >
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-lg ${selected ? "border-[#c8e63c]/20 bg-[#c8e63c]/10 text-[#c8e63c]" : "border-white/5 bg-white/[0.04] text-white/55"}`}>
          {file.isDirectory ? "📁" : "▤"}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white/85">{file.name}</p>
          <p className="truncate text-[10px] text-white/30">{file.path}</p>
        </div>

        {selected && <kbd className="rounded border border-white/10 px-2 py-1 text-[9px] text-white/35">ENTER</kbd>}
      </button>
    );
  }

  function renderAction(action: LauncherAction, index: number) {
    const selected = index === selectedIndex;

    return (
      <button
        key={action.id}
        id={`launcher-${index}`}
        type="button"
        role="option"
        aria-selected={selected}
        disabled={busy}
        onMouseEnter={() => setSelectedIndex(index)}
        onClick={() => void runAction(action)}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors ${selected ? "bg-[#c8e63c]/10" : "hover:bg-white/[0.04]"}`}
      >
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-lg ${selected ? "border-[#c8e63c]/20 bg-[#c8e63c]/10 text-[#c8e63c]" : "border-white/5 bg-white/[0.04] text-white/55"}`}>{action.glyph}</div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white/85">{action.name}</p>
          <p className="mt-0.5 truncate text-[10px] text-white/35">{action.description}</p>
        </div>

        {selected && <kbd className="rounded border border-white/10 px-2 py-1 text-[9px] text-white/35">ENTER</kbd>}
      </button>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#111113] text-white shadow-2xl">
      <header data-tauri-drag-region className="flex h-12 shrink-0 items-center justify-between border-b border-white/5 px-5">
        <div className="flex items-center gap-2">
          <span className="text-lg text-[#c8e63c]">✳</span>
          <span className="text-sm font-semibold">Mochi Launcher</span>
        </div>

        <span className="text-[10px] tracking-wider text-white/30">QUICK ACCESS</span>
      </header>

      <section className="flex min-h-0 flex-1 flex-col px-5 pt-5">
        <div className="flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 transition-colors focus-within:border-[#c8e63c]/50">
          <span className="text-xl text-[#c8e63c]">⌕</span>

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Cari aplikasi, > aksi, / file, atau : command..."
            aria-label="Cari aplikasi atau aksi Mochi"
            aria-controls="launcher-results"
            aria-activedescendant={visibleItems[selectedIndex] ? `launcher-${selectedIndex}` : undefined}
            className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/30"
          />

          <kbd className="shrink-0 rounded-md border border-white/10 px-2 py-1 text-[10px] text-white/35">ESC</kbd>
        </div>

        <div className="mb-3 mt-5 flex shrink-0 items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-white/35">
            {isActionSearch ? "Mochi Actions" : isCommandSearch ? "Commands" : isFileSearch ? "Files & Folders" : isSearching ? "All applications" : "Your applications"}
          </p>

          <button
            type="button"
            onClick={() => void refreshApps()}
            disabled={loading || busy || isActionSearch || isCommandSearch || (isFileSearch && fileQuery.length < 2)}
            className="rounded-md px-2 py-1 text-[10px] text-white/40 transition-colors hover:bg-white/5 hover:text-[#c8e63c] disabled:opacity-30"
          >
            ↻ {isFileSearch ? "Refresh files" : "Refresh"}
          </button>
        </div>

        <div id="launcher-results" role="listbox" aria-label="Hasil pencarian Launcher Mochi" className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-3">
          {loading && (
            <div className="flex h-32 items-center justify-center text-xs text-white/35">{isFileSearch ? "Mencari file dan folder..." : isCommandSearch ? "Memuat commands..." : isActionSearch ? "Memuat aksi..." : "Memuat aplikasi..."}</div>
          )}

          {!loading && error && <div className="flex min-h-24 items-center justify-center px-5 text-center text-xs text-red-300/80">{error}</div>}

          {!loading && !error && isActionSearch && <div className="space-y-1">{matchingActions.length > 0 ? matchingActions.map((action, index) => renderAction(action, index)) : <EmptyState message="Aksi Mochi tidak ditemukan." />}</div>}

          {!loading && !error && isCommandSearch && (
            <div className="space-y-1">{matchingCommands.length > 0 ? matchingCommands.map((command, index) => renderCommand(command, index)) : <EmptyState message="Command tidak ditemukan. Ketik : untuk melihat semua command." />}</div>
          )}

          {!loading && !error && isFileSearch && (
            <div className="space-y-1">
              {fileQuery.length < 2 ? (
                <EmptyState message="Ketik minimal 2 karakter setelah / untuk mencari file." />
              ) : files.length > 0 ? (
                files.map((file, index) => renderFile(file, index))
              ) : (
                <EmptyState message="File atau folder tidak ditemukan." />
              )}
            </div>
          )}

          {!loading && !error && isSearching && !isActionSearch && !isFileSearch && !isCommandSearch && (
            <div className="space-y-1">{apps.length > 0 ? apps.map((app, index) => renderApp(app, index)) : <EmptyState message="Aplikasi tidak ditemukan." />}</div>
          )}

          {!isSearching && usageLoading && !loading && <div className="flex h-32 items-center justify-center text-xs text-white/35">Memuat aplikasi favorit...</div>}

          {!loading && !usageLoading && !error && !isSearching && (
            <>
              {favorites.length > 0 && (
                <section>
                  <SectionTitle>PINNED</SectionTitle>

                  <div className="space-y-1">{favorites.map((app, index) => renderApp(app, index))}</div>
                </section>
              )}

              {recentApps.length > 0 && (
                <section>
                  <SectionTitle>FREQUENTLY USED</SectionTitle>

                  <div className="space-y-1">{recentApps.map((app, index) => renderApp(app, favorites.length + index))}</div>
                </section>
              )}

              {favorites.length === 0 && recentApps.length === 0 && (
                <div className="flex h-48 flex-col items-center justify-center text-center">
                  <span className="mb-3 text-3xl text-white/15">✳</span>

                  <p className="text-xs font-medium text-white/60">Belum ada aplikasi favorit</p>

                  <p className="mt-1 max-w-60 text-[10px] leading-relaxed text-white/30">Cari aplikasi, lalu tekan ikon bintang untuk menyimpannya di sini.</p>
                </div>
              )}

              {recentCommands.length > 0 && (
                <section className="pt-1">
                  <SectionTitle>RECENT COMMANDS</SectionTitle>

                  <div className="space-y-1">{recentCommands.map((command, index) => renderCommand(command, favorites.length + recentApps.length + index))}</div>
                </section>
              )}

              <section className="pt-1">
                <SectionTitle>QUICK ACTIONS</SectionTitle>

                <div className="space-y-1">{QUICK_ACTIONS.map((action, index) => renderAction(action, favorites.length + recentApps.length + recentCommands.length + index))}</div>

                <p className="mt-3 px-2 text-[10px] leading-relaxed text-white/30">
                  Ketik <span className="text-[#c8e63c]">&gt;</span> untuk mencari aksi,
                  <span className="mx-1 text-[#c8e63c]">/</span> untuk mencari file, atau <span className="mx-1 text-[#c8e63c]">:</span> untuk menjalankan command.
                </p>
              </section>
            </>
          )}
        </div>

        <footer className="flex h-10 shrink-0 items-center justify-between border-t border-white/5 text-[10px] text-white/25">
          <span>
            {isActionSearch
              ? `${matchingActions.length} ACTIONS`
              : isCommandSearch
                ? `${matchingCommands.length} COMMANDS`
                : isFileSearch
                  ? `${files.length} FILES`
                  : isSearching
                    ? `${apps.length} RESULTS`
                    : `${favorites.length + recentApps.length} APPS`}
          </span>

          <span className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>★ Pin</span>
            <span>ESC Close</span>
          </span>
        </footer>
      </section>
    </main>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.15em] text-white/30">{children}</p>;
}

function EmptyState({ message }: { message: string }) {
  return <div className="flex h-32 items-center justify-center text-xs text-white/35">{message}</div>;
}
