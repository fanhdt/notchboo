import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

type NotificationItem = {
  id: number;
  sourceKey: string;
  source: string;
  appId: string;
  appName: string;
  title: string;
  body: string;
  receivedAt: number;
  isRead: boolean;
};

type NotificationFilter = {
  query?: string;
  unreadOnly?: boolean;
  limit?: number;
};

type FilterTab = "all" | "unread";

function formatDate(timestamp: number) {
  const date = new Date(timestamp);
  const now = new Date();

  if (Number.isNaN(date.getTime())) return "";

  const isToday = date.toDateString() === now.toDateString();

  if (isToday) {
    return date.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return date.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getAppLabel(notification: NotificationItem) {
  const name = notification.appName.trim();

  if (name) return name;

  if (notification.source === "whatsapp") return "WhatsApp";
  if (notification.source === "instagram") return "Instagram";

  return notification.source || "Unknown application";
}

function getAppInitial(notification: NotificationItem) {
  const name = getAppLabel(notification);
  return name.charAt(0).toUpperCase() || "?";
}

function NotificationCenterPage() {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);

  const handleDragWindow = async (event: React.MouseEvent<HTMLElement>) => {
    if (event.buttons !== 1) return;

    try {
      await getCurrentWindow().startDragging();
    } catch (error) {
      console.error("Failed to drag Notification Center:", error);
    }
  };

  const loadNotifications = useCallback(async () => {
    try {
      setError(null);

      const filter: NotificationFilter = {
        query: search.trim() || undefined,
        unreadOnly: activeTab === "unread",
        limit: 500,
      };

      const [items, unread] = await Promise.all([invoke<NotificationItem[]>("notification_center_list", { filter }), invoke<number>("notification_center_unread_count")]);

      setNotifications(items);
      setUnreadCount(unread);
    } catch (err) {
      console.error("[NotificationCenter] Failed to load:", err);
      setError(err instanceof Error ? err.message : "Failed to load notifications.");
    } finally {
      setLoading(false);
    }
  }, [search, activeTab]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const subscribe = async () => {
      try {
        const stopListening = await listen("message-notification", () => {
          void loadNotifications();
        });

        if (cancelled) {
          stopListening();
        } else {
          unlisten = stopListening;
        }
      } catch (err) {
        console.error("[NotificationCenter] Failed to listen for notifications:", err);
      }
    };

    void subscribe();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadNotifications]);

  const handleCloseWindow = async () => {
    try {
      await getCurrentWindow().close();
    } catch (error) {
      console.error("Failed to close Notification Center:", error);
    }
  };

  const markAsRead = async (notification: NotificationItem) => {
    if (processingId !== null) return;

    setProcessingId(notification.id);

    try {
      await invoke("notification_center_mark_read", {
        id: notification.id,
        isRead: !notification.isRead,
      });

      await loadNotifications();
    } catch (err) {
      console.error("[NotificationCenter] Failed to update:", err);
      setError("Could not update notification status.");
    } finally {
      setProcessingId(null);
    }
  };

  const markAllAsRead = async () => {
    if (unreadCount === 0) return;

    try {
      await invoke("notification_center_mark_all_read");
      await loadNotifications();
    } catch (err) {
      console.error("[NotificationCenter] Failed to mark all:", err);
      setError("Could not mark all notifications as read.");
    }
  };

  const deleteNotification = async (id: number) => {
    if (processingId !== null) return;

    setProcessingId(id);

    try {
      await invoke("notification_center_delete", { id });
      await loadNotifications();
    } catch (err) {
      console.error("[NotificationCenter] Failed to delete:", err);
      setError("Could not delete notification.");
    } finally {
      setProcessingId(null);
    }
  };

  const clearNotifications = async () => {
    if (notifications.length === 0 || clearing) return;

    const confirmed = window.confirm("Delete all notifications? This action cannot be undone.");

    if (!confirmed) return;

    setClearing(true);

    try {
      await invoke("notification_center_clear");
      await loadNotifications();
    } catch (err) {
      console.error("[NotificationCenter] Failed to clear:", err);
      setError("Could not clear notifications.");
    } finally {
      setClearing(false);
    }
  };

  const groupedNotifications = useMemo(() => {
    const groups = new Map<string, NotificationItem[]>();

    for (const notification of notifications) {
      const date = new Date(notification.receivedAt);
      const key = Number.isNaN(date.getTime())
        ? "Other"
        : date.toDateString() === new Date().toDateString()
          ? "Today"
          : date.toLocaleDateString("id-ID", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            });

      const existing = groups.get(key) ?? [];
      existing.push(notification);
      groups.set(key, existing);
    }

    return Array.from(groups.entries());
  }, [notifications]);

  return (
    <main className="flex h-full flex-col overflow-hidden bg-[#111113] text-[#f6e7cb]">
      <header className="flex items-center justify-between border-b border-white/10 px-6 py-5">
        <div onMouseDown={handleDragWindow} className="flex-1 cursor-grab">
          <p className="text-[10px] font-semibold tracking-[0.2em] text-[#c8e63c]">MOCHI</p>

          <div className="mt-1 flex items-center gap-2">
            <h1 className="text-xl font-semibold">Notifications</h1>

            {unreadCount > 0 && <span className="rounded-full bg-[#c8e63c]/15 px-2 py-0.5 text-[10px] font-semibold text-[#c8e63c]">{unreadCount} new</span>}
          </div>

          <p className="mt-1 text-xs text-white/45">Your notifications, all in one place.</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void markAllAsRead()}
            disabled={unreadCount === 0}
            className="rounded-lg px-3 py-2 text-xs text-white/55 transition hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
          >
            Mark all read
          </button>

          <button
            type="button"
            onClick={() => void clearNotifications()}
            disabled={notifications.length === 0 || clearing}
            className="rounded-lg border border-white/10 px-3 py-2 text-xs text-white/55 transition hover:border-red-400/30 hover:bg-red-400/5 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-30"
          >
            {clearing ? "Clearing..." : "Clear all"}
          </button>

          <button
            type="button"
            onClick={() => void handleCloseWindow()}
            title="Close Notification Center"
            className="ml-2 flex h-8 w-8 items-center justify-center rounded-lg text-lg text-white/40 transition hover:bg-red-400/10 hover:text-red-300"
          >
            ×
          </button>
        </div>
      </header>

      <section className="flex items-center gap-4 border-b border-white/10 px-6 py-4">
        <div className="flex items-center rounded-lg bg-white/[0.04] p-1">
          <button type="button" onClick={() => setActiveTab("all")} className={`rounded-md px-4 py-2 text-xs font-medium transition ${activeTab === "all" ? "bg-white/10 text-[#f6e7cb]" : "text-white/40 hover:text-white/70"}`}>
            All
          </button>

          <button type="button" onClick={() => setActiveTab("unread")} className={`rounded-md px-4 py-2 text-xs font-medium transition ${activeTab === "unread" ? "bg-white/10 text-[#f6e7cb]" : "text-white/40 hover:text-white/70"}`}>
            Unread
            {unreadCount > 0 && <span className="ml-2 text-[#c8e63c]">{unreadCount}</span>}
          </button>
        </div>

        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-white/30">⌕</span>

          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search notifications..."
            className="h-10 w-full rounded-lg border border-white/[0.08] bg-white/[0.03] pl-9 pr-3 text-xs text-white outline-none transition placeholder:text-white/25 focus:border-[#c8e63c]/40"
          />
        </div>

        <button
          type="button"
          onClick={() => void loadNotifications()}
          disabled={loading}
          title="Refresh notifications"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-sm text-white/45 transition hover:bg-white/5 hover:text-white disabled:opacity-30"
        >
          ↻
        </button>
      </section>

      <section className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {error && (
          <div className="mb-4 flex items-center justify-between rounded-lg border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-xs text-red-300">
            <span>{error}</span>
            <button type="button" onClick={() => void loadNotifications()} className="ml-3 underline underline-offset-2">
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex h-48 items-center justify-center text-xs text-white/35">Loading notifications...</div>
        ) : notifications.length === 0 ? (
          <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-2xl text-white/30">♧</div>

            <p className="text-sm font-medium text-white/70">{search.trim() ? "No matching notifications" : activeTab === "unread" ? "You're all caught up" : "No notifications yet"}</p>

            <p className="mt-2 max-w-xs text-xs leading-relaxed text-white/35">
              {search.trim() ? "Try searching with a different keyword." : activeTab === "unread" ? "There are no unread notifications right now." : "New WhatsApp and Instagram notifications will appear here."}
            </p>
          </div>
        ) : (
          <div className="space-y-7">
            {groupedNotifications.map(([group, items]) => (
              <div key={group}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/35">{group}</h2>

                  <span className="text-[10px] text-white/25">{items.length} notifications</span>
                </div>

                <div className="space-y-2">
                  {items.map((notification) => {
                    const appName = getAppLabel(notification);
                    const isProcessing = processingId === notification.id;

                    return (
                      <article key={notification.id} className={`group flex gap-3 rounded-xl border px-4 py-4 transition ${notification.isRead ? "border-white/[0.06] bg-white/[0.015]" : "border-[#c8e63c]/15 bg-[#c8e63c]/[0.035]"}`}>
                        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-sm font-semibold text-[#f6e7cb]/75">
                          {getAppInitial(notification)}

                          {!notification.isRead && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-[#111113] bg-[#c8e63c]" />}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="truncate text-xs font-semibold text-[#f6e7cb]">{notification.title || appName}</p>

                                <span className="text-[10px] text-white/30">{appName}</span>
                              </div>

                              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-white/55">{notification.body || "No message content."}</p>

                              <p className="mt-2 text-[10px] text-white/25">{formatDate(notification.receivedAt)}</p>
                            </div>

                            <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => void markAsRead(notification)}
                                title={notification.isRead ? "Mark as unread" : "Mark as read"}
                                className="rounded-md px-2 py-1.5 text-[10px] text-white/45 transition hover:bg-white/10 hover:text-white disabled:opacity-30"
                              >
                                {notification.isRead ? "Unread" : "Read"}
                              </button>

                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => void deleteNotification(notification.id)}
                                title="Delete notification"
                                className="rounded-md px-2 py-1.5 text-[10px] text-white/45 transition hover:bg-red-400/10 hover:text-red-300 disabled:opacity-30"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <footer className="flex items-center justify-between border-t border-white/[0.06] px-6 py-3">
        <p className="text-[10px] text-white/25">Local notification inbox</p>

        <p className="text-[10px] text-white/25">{notifications.length} displayed</p>
      </footer>
    </main>
  );
}

export default NotificationCenterPage;
