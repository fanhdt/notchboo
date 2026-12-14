
import { useFocusStats } from "../../hooks/useFocusStats";
import {
  formatFocusDate,
  formatFocusDuration,
} from "../../lib/focus-format";

function StatCard({
  label,
  value,
  description,
}: {
  label: string;
  value: string | number;
  description: string;
}) {
  return (
    <div className="rounded-xl border border-white/5 bg-white/[0.025] p-4">
      <p className="text-xs text-white/40">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-white">
        {value}
      </p>
      <p className="mt-1 text-micro text-white/30">{description}</p>
    </div>
  );
}

export default function FocusStatisticsSection() {
  const { stats, history, loading, error, refresh } = useFocusStats();

  return (
    <section>
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Ringkasan Focus Mode
          </h3>
          <p className="mt-1 text-xs text-white/40">
            Statistik berdasarkan sesi fokus yang sudah berakhir.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/70 transition-colors hover:bg-white/10 disabled:opacity-40"
        >
          {loading ? "Memuat..." : "Segarkan"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-hot/20 bg-hot/5 p-3"
        >
          <p className="text-xs text-hot">{error}</p>
        </div>
      )}

      {loading && !stats ? (
        <p className="py-8 text-center text-xs text-white/40">
          Memuat statistik fokus...
        </p>
      ) : stats ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <StatCard
              label="Total waktu fokus"
              value={formatFocusDuration(stats.totalFocusMs)}
              description="Akumulasi waktu seluruh sesi"
            />

            <StatCard
              label="Total sesi"
              value={stats.totalSessions}
              description="Sesi yang sudah berakhir"
            />

            <StatCard
              label="Sesi selesai"
              value={stats.completedSessions}
              description="Sesi yang berhasil diselesaikan"
            />

            <StatCard
              label="Sesi dibatalkan"
              value={stats.cancelledSessions}
              description="Sesi yang dihentikan"
            />

            <StatCard
              label="Rata-rata fokus"
              value={formatFocusDuration(stats.averageCompletedMs)}
              description="Rata-rata sesi selesai"
            />

            <StatCard
              label="Mode digunakan"
              value={`${stats.pomodoroSessions} / ${stats.flowSessions}`}
              description="Pomodoro / Flowmodoro"
            />
          </div>

          <div className="mt-8">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-white">
                Riwayat sesi
              </h3>
              <p className="mt-1 text-xs text-white/40">
                Maksimal 30 sesi terakhir.
              </p>
            </div>

            {history.length === 0 ? (
              <div className="rounded-xl border border-white/5 bg-white/[0.025] px-4 py-10 text-center">
                <p className="text-sm text-white/60">
                  Belum ada riwayat fokus.
                </p>
                <p className="mt-1 text-xs text-white/30">
                  Mulai sesi Pomodoro atau Flowmodoro untuk mengumpulkan
                  statistik.
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-white/5">
                {history.map((session) => (
                  <div
                    key={session.id}
                    className="flex items-center justify-between gap-4 border-b border-white/5 px-4 py-3 last:border-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white/80">
                        {session.taskTitle ?? "Fokus tanpa tugas"}
                      </p>

                      <p className="mt-1 text-micro text-white/35">
                        {formatFocusDate(
                          session.endedAt ?? session.createdAt,
                        )}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="text-xs font-medium text-white/70">
                        {formatFocusDuration(session.elapsedMs)}
                      </p>

                      <p className="mt-1 text-micro capitalize text-white/35">
                        {session.mode === "flow"
                          ? "Flowmodoro"
                          : "Pomodoro"}
                        {" · "}
                        {session.status === "completed"
                          ? "Selesai"
                          : "Dibatalkan"}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
