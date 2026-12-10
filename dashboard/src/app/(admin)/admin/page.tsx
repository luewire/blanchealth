"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/AdminProvider";
import {
  EmptyState,
  ErrorState,
  StatusTag,
  TableSkeleton,
  formatDuration,
  formatRelativeTime,
} from "@/components/admin/StateViews";
import { fetchAdminOverview, type AdminOverview } from "@/lib/adminClient";
import { buildDemoOverview } from "@/lib/demoAdmin";

export default function AdminOverviewPage() {
  const router = useRouter();
  const { token, demoMode, demoStatePreview, demoInvites, demoQueue } =
    useAdmin();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    if (demoMode) {
      if (demoStatePreview === "loading") {
        setLoading(true);
        return;
      }
      if (demoStatePreview === "error") {
        setLoading(false);
        setError("Tidak dapat terhubung ke endpoint Convex untuk ringkasan operasional.");
        return;
      }
      if (demoStatePreview === "empty") {
        setLoading(false);
        setData({
          admin: { displayName: "Operator Contoh", externalAuthId: "demo_admin_01" },
          todayLocalDate: "2026-12-07",
          counts: {
            totalUsers: 0,
            adminUsers: 0,
            activeTodayUsers: 0,
            pendingQueue: 0,
            deadLetterAndFailed: 0,
            invites: { pending: 0, accepted: 0, revoked: 0 },
            commands: { pending: 0, claimed: 0, succeeded: 0, failed: 0, expired: 0 },
            connections: { connected: 0, error: 0, waiting: 0, disconnected: 0 },
          },
          workers: [],
          recentFailures: [],
        });
        return;
      }
      setData(buildDemoOverview(demoInvites, demoQueue));
      setLoading(false);
      return;
    }

    if (!token) return;
    setLoading(true);
    try {
      const res = await fetchAdminOverview(token);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat ringkasan operasional.",
      );
    } finally {
      setLoading(false);
    }
  }, [demoInvites, demoMode, demoQueue, demoStatePreview, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-head__title">Ringkasan Operasional</h1>
          <p className="page-head__sub">
            Kesehatan worker VPS, antrean perintah, dan status pengguna tanpa data nutrisi pribadi.
          </p>
        </div>
        <button
          type="button"
          className="app-btn app-btn--secondary"
          onClick={() => void load()}
        >
          Muat ulang
        </button>
      </header>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ||
        (data.counts.totalUsers === 0 &&
          data.workers.length === 0 &&
          data.recentFailures.length === 0) ? (
        <EmptyState
          title="Belum ada aktivitas operasional"
          description="Worker belum melapor dan belum ada pengguna terdaftar di Convex."
          actionLabel="Buat undangan beta"
          onAction={() => router.push("/admin/undangan")}
        />
      ) : (
        <>
          <section className="figures-strip" aria-label="Metrik operasional">
            <div className="figure-cell">
              <span className="figure-cell__label">Total pengguna</span>
              <span className="figure-cell__value num">
                {data.counts.totalUsers}
              </span>
              <span className="figure-cell__meta num">
                {data.counts.adminUsers} admin terdaftar
              </span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Aktif hari ini</span>
              <span className="figure-cell__value num">
                {data.counts.activeTodayUsers}
              </span>
              <span className="figure-cell__meta num">
                Tanggal {data.todayLocalDate}
              </span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Antrean tertunda</span>
              <span className="figure-cell__value num">
                {data.counts.pendingQueue}
              </span>
              <span className="figure-cell__meta num">
                {data.counts.invites.pending} undangan pending
              </span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Gagal atau dead letter</span>
              <span className="figure-cell__value num">
                {data.counts.deadLetterAndFailed}
              </span>
              <span className="figure-cell__meta num">
                {data.counts.connections.error} koneksi perlu dicek
              </span>
            </div>
          </section>

          <section className="admin-well" aria-labelledby="worker-heading">
            <div className="toolbar">
              <div>
                <h2 id="worker-heading">Heartbeat worker VPS</h2>
                <p className="page-head__sub">
                  Batas memori layanan systemd 256 MB.
                </p>
              </div>
              <Link href="/admin/integrasi" className="app-btn app-btn--ghost">
                Lihat integrasi
              </Link>
            </div>

            {data.workers.length === 0 ? (
              <EmptyState
                headingLevel="h3"
                title="Worker belum mengirim heartbeat"
                description="Pastikan proses Rust blanchealth berjalan dan memiliki BLANCHEALTH_WORKER_TOKEN."
              />
            ) : (
              <div className="table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Worker</th>
                      <th>Versi</th>
                      <th>Uptime</th>
                      <th>Antrean</th>
                      <th>Memori vs batas</th>
                      <th>OAuth Google</th>
                      <th>Terakhir terlihat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workers.map((w) => {
                      const mb = Math.round(w.memoryBytes / (1024 * 1024));
                      const limitMb = Math.round(
                        w.memoryLimitBytes / (1024 * 1024),
                      );
                      const pct = Math.min(
                        100,
                        Math.round((w.memoryBytes / w.memoryLimitBytes) * 100),
                      );
                      return (
                        <tr key={w.workerId}>
                          <td data-label="Worker" className="mono-cell">{w.workerId}</td>
                          <td data-label="Versi" className="mono-cell">{w.version}</td>
                          <td data-label="Uptime" className="num">{formatDuration(w.uptimeSec)}</td>
                          <td data-label="Antrean" className="num">{w.queueDepth}</td>
                          <td data-label="Memori vs batas">
                            <span className="mem-meter num">
                              <span className="mem-meter__track" aria-hidden="true">
                                <span
                                  className="mem-meter__fill"
                                  style={{ width: `${pct}%` }}
                                />
                              </span>
                              <span>
                                {mb} / {limitMb} MB
                              </span>
                            </span>
                          </td>
                          <td data-label="OAuth Google">
                            <StatusTag
                              status={
                                w.hasGoogleHealthClientId
                                  ? "Tersedia"
                                  : "Belum diisi"
                              }
                            />
                          </td>
                          <td data-label="Terakhir terlihat" className="num">
                            {formatRelativeTime(w.lastSeenAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-well" aria-labelledby="failures-heading">
            <div className="toolbar">
              <div>
                <h2 id="failures-heading">Kegagalan dan dead letter terbaru</h2>
                <p className="page-head__sub">
                  Item yang gagal dapat dijalankan ulang dari ledger antrean.
                </p>
              </div>
              <Link href="/admin/antrean" className="app-btn app-btn--secondary">
                Buka Antrean
              </Link>
            </div>

            {data.recentFailures.length === 0 ? (
              <EmptyState
                headingLevel="h3"
                title="Tidak ada kegagalan antrean"
                description="Semua perintah dan event provider selesai tanpa status failed atau dead letter."
              />
            ) : (
              <div className="table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Sumber</th>
                      <th>Jenis</th>
                      <th>Subjek</th>
                      <th>Status</th>
                      <th>Percobaan</th>
                      <th>Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentFailures.map((f) => (
                      <tr key={`${f.source}-${f.id}`}>
                        <td data-label="Sumber" className="mono-cell">{f.source}</td>
                        <td data-label="Jenis" className="mono-cell">{f.kind}</td>
                        <td data-label="Subjek">{f.subject}</td>
                        <td data-label="Status">
                          <StatusTag status={f.status} />
                        </td>
                        <td data-label="Percobaan" className="num">{f.attempts}</td>
                        <td data-label="Waktu" className="num">{formatRelativeTime(f.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
