import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type LauncherApp = {
  id: string;
  name: string;
  icon: string | null;
};

type LauncherUsage = {
  appId: string;
  appName: string;
  launchCount: number;
  lastLaunched: number;
  isFavorite: boolean;
  icon: string | null;
};

export default function LauncherPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const appWindow = getCurrentWindow();

  const [query, setQuery] = useState("");
  const [apps, setApps] = useState<LauncherApp[]>([]);
  const [usage, setUsage] = useState<LauncherUsage[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSearching = query.trim().length > 0;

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

  /**
   * Memuat icon hanya untuk aplikasi yang sedang ditampilkan.
   * Hasil icon digabungkan ke data usage tanpa mengubah data lainnya.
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
   * Pencarian aplikasi.
   * Saat query kosong, katalog tidak perlu dikirim ke frontend.
   * Icon hanya dimuat untuk hasil pencarian yang terlihat.
   */
  useEffect(() => {
    let cancelled = false;

    const trimmedQuery = query.trim();

    if (!trimmedQuery) {
      setApps([]);
      setSelectedIndex(0);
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
        setSelectedIndex(0);
        setLoading(false);

        // Icon diambil setelah hasil pencarian tampil.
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

  /**
   * Memuat riwayat penggunaan terlebih dahulu.
   * UI bisa langsung menampilkan daftar tanpa menunggu icon.
   */
  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      try {
        const result = await invoke<LauncherUsage[]>("launcher_usage_list");

        if (cancelled) return;

        setUsage(result);

        const enriched = await loadUsageIcons(result);

        if (!cancelled) {
          setUsage(enriched);
        }
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : String(reason || "Gagal memuat riwayat aplikasi."));
        }
      }
    }

    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshUsage() {
    const result = await invoke<LauncherUsage[]>("launcher_usage_list");

    // Tampilkan data lebih dahulu, icon menyusul.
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

  async function refreshApps() {
    if (busy || loading) return;

    setLoading(true);
    setError(null);

    try {
      await invoke<number>("launcher_refresh_apps");

      if (isSearching) {
        const results = await invoke<LauncherApp[]>("launcher_search_apps", {
          query: query.trim(),
          limit: 30,
        });

        setApps(results);

        const iconResults = await invoke<LauncherApp[]>("launcher_load_app_icons", {
          appIds: results.filter((app) => !app.icon).map((app) => app.id),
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

      setSelectedIndex((current) => (visibleApps.length === 0 ? 0 : (current + 1) % visibleApps.length));

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      setSelectedIndex((current) => (visibleApps.length === 0 ? 0 : (current - 1 + visibleApps.length) % visibleApps.length));

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();

      const selected = visibleApps[selectedIndex];

      if (selected) {
        void launchApp(selected);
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
            placeholder="Cari aplikasi..."
            aria-label="Cari aplikasi"
            aria-controls="launcher-results"
            aria-activedescendant={visibleApps[selectedIndex] ? `launcher-${selectedIndex}` : undefined}
            className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/30"
          />

          <kbd className="shrink-0 rounded-md border border-white/10 px-2 py-1 text-[10px] text-white/35">ESC</kbd>
        </div>

        <div className="mb-3 mt-5 flex shrink-0 items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-white/35">{isSearching ? "All applications" : "Your applications"}</p>

          <button type="button" onClick={() => void refreshApps()} disabled={loading || busy} className="rounded-md px-2 py-1 text-[10px] text-white/40 transition-colors hover:bg-white/5 hover:text-[#c8e63c] disabled:opacity-30">
            ↻ Refresh
          </button>
        </div>

        <div id="launcher-results" role="listbox" aria-label="Aplikasi" className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-3">
          {loading && <div className="flex h-32 items-center justify-center text-xs text-white/35">Memuat aplikasi...</div>}

          {!loading && error && <div className="flex min-h-24 items-center justify-center px-5 text-center text-xs text-red-300/80">{error}</div>}

          {!loading && !error && isSearching && <div className="space-y-1">{apps.length > 0 ? apps.map((app, index) => renderApp(app, index)) : <EmptyState message="Aplikasi tidak ditemukan." />}</div>}

          {!loading && !error && !isSearching && (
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
            </>
          )}
        </div>

        <footer className="flex h-10 shrink-0 items-center justify-between border-t border-white/5 text-[10px] text-white/25">
          <span>{isSearching ? `${apps.length} RESULTS` : `${favorites.length + recentApps.length} APPS`}</span>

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
