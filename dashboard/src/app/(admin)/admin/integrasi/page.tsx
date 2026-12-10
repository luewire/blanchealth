"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/AdminProvider";
import {
  EmptyState,
  ErrorState,
  StatusTag,
  TableSkeleton,
  formatRelativeTime,
} from "@/components/admin/StateViews";
import {
  fetchAdminIntegrations,
  type AdminIntegrationsData,
} from "@/lib/adminClient";
import { DEMO_INTEGRATIONS } from "@/lib/demoAdmin";

const STATE_OPTIONS = ["all", "connected", "error", "timeout", "waiting", "disconnected"];

function IntegrationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { token, demoMode, demoStatePreview } = useAdmin();

  const rawState = searchParams.get("state") ?? "all";
  const stateFilter = STATE_OPTIONS.includes(rawState) ? rawState : "all";

  const [data, setData] = useState<AdminIntegrationsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function setFilter(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("state", next);
    router.replace(`/admin/integrasi?${params.toString()}`);
  }

  const load = useCallback(async () => {
    setError(null);
    if (demoMode) {
      if (demoStatePreview === "loading") {
        setLoading(true);
        return;
      }
      if (demoStatePreview === "error") {
        setLoading(false);
        setError("Gagal membaca status koneksi provider dari Convex.");
        return;
      }
      if (demoStatePreview === "empty") {
        setLoading(false);
        setData({
          connections: [],
          secretCounts: { valid: 0, invalid: 0, pending: 0 },
          recentOAuthIssues: [],
        });
        return;
      }
      setData({
        connections: DEMO_INTEGRATIONS.connections.filter(
          (c) => stateFilter === "all" || c.state === stateFilter,
        ),
        secretCounts: DEMO_INTEGRATIONS.secretCounts,
        recentOAuthIssues: DEMO_INTEGRATIONS.recentOAuthIssues,
      });
      setLoading(false);
      return;
    }

    if (!token) return;
    setLoading(true);
    try {
      const res = await fetchAdminIntegrations(token, stateFilter);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat data integrasi.",
      );
    } finally {
      setLoading(false);
    }
  }, [demoMode, demoStatePreview, stateFilter, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-head__title">Integrasi dan Kunci API</h1>
          <p className="page-head__sub">
            Koneksi Google Health atau wearable, ringkasan status kunci Gemini, dan galat OAuth.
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
      ) : !data ? null : (
        <>
          <section className="figures-strip" aria-label="Status kunci Gemini pengguna">
            <div className="figure-cell">
              <span className="figure-cell__label">Kunci Gemini valid</span>
              <span className="figure-cell__value num">
                {data.secretCounts.valid}
              </span>
              <span className="figure-cell__meta">Siap estimasi nutrisi</span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Kunci tidak valid</span>
              <span className="figure-cell__value num">
                {data.secretCounts.invalid}
              </span>
              <span className="figure-cell__meta">Perlu pembaruan di /app</span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Menunggu verifikasi</span>
              <span className="figure-cell__value num">
                {data.secretCounts.pending}
              </span>
              <span className="figure-cell__meta">Dalam antrean worker</span>
            </div>
            <div className="figure-cell">
              <span className="figure-cell__label">Masalah OAuth terbaru</span>
              <span className="figure-cell__value num">
                {data.recentOAuthIssues.length}
              </span>
              <span className="figure-cell__meta">Sesi failed atau timeout</span>
            </div>
          </section>

          <section className="admin-well" aria-labelledby="connections-heading">
            <div className="toolbar">
              <h2 id="connections-heading">Koneksi wearable</h2>
              <div className="toolbar__group">
                <label htmlFor="conn-state-filter" className="help-line">
                  Status
                </label>
                <select
                  id="conn-state-filter"
                  className="app-select"
                  value={stateFilter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  {STATE_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st === "all" ? "Semua status" : st}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {data.connections.length === 0 ? (
              <EmptyState
                headingLevel="h3"
                title="Belum ada koneksi wearable"
                description="Pengguna menghubungkan Google Health lewat Telegram /connect_health atau dashboard /app."
                actionLabel={
                  stateFilter !== "all" ? "Tampilkan semua status" : undefined
                }
                onAction={
                  stateFilter !== "all" ? () => setFilter("all") : undefined
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Pengguna</th>
                      <th>Provider</th>
                      <th>Status</th>
                      <th>Sinkron terakhir</th>
                      <th>Catatan galat</th>
                      <th>Diperbarui</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.connections.map((c) => (
                      <tr key={c._id}>
                        <td data-label="Pengguna">
                          <span>{c.userName}</span>
                          <span className="cell-sub">{c.primaryChannel}</span>
                        </td>
                        <td data-label="Provider" className="mono-cell">{c.provider}</td>
                        <td data-label="Status">
                          <StatusTag status={c.state} />
                        </td>
                        <td data-label="Sinkron terakhir" className="num">
                          {c.lastSyncAt
                            ? formatRelativeTime(c.lastSyncAt)
                            : "Belum pernah"}
                        </td>
                        <td data-label="Catatan galat">{c.lastError ?? "Tidak ada"}</td>
                        <td data-label="Diperbarui" className="num">{formatRelativeTime(c.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-well" aria-labelledby="oauth-issues-heading">
            <h2 id="oauth-issues-heading">Sesi OAuth bermasalah</h2>
            {data.recentOAuthIssues.length === 0 ? (
              <EmptyState
                headingLevel="h3"
                title="Tidak ada galat OAuth terbaru"
                description="Seluruh sesi OAuth yang tercatat berjalan tanpa kegagalan atau timeout."
              />
            ) : (
              <div className="table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Pengguna</th>
                      <th>Provider</th>
                      <th>Status</th>
                      <th>Alasan</th>
                      <th>Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentOAuthIssues.map((o) => (
                      <tr key={o._id}>
                        <td data-label="Pengguna">{o.userName}</td>
                        <td data-label="Provider" className="mono-cell">{o.provider}</td>
                        <td data-label="Status">
                          <StatusTag status={o.status} />
                        </td>
                        <td data-label="Alasan">{o.error ?? "Tidak ada keterangan"}</td>
                        <td data-label="Waktu" className="num">{formatRelativeTime(o.createdAt)}</td>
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

export default function AdminIntegrationsPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={5} />}>
      <IntegrationsContent />
    </Suspense>
  );
}
