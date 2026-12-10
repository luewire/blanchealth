"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminQueue,
  retryAdminQueueItem,
  type QueueItemRow,
  type QueueSource,
} from "@/lib/adminClient";
import { useAdmin } from "./AdminProvider";
import {
  ConfirmAction,
  EmptyState,
  ErrorState,
  StatusTag,
  TableSkeleton,
  formatRelativeTime,
} from "./StateViews";

const SOURCE_TABS: Array<{ key: QueueSource; label: string }> = [
  { key: "commands", label: "Perintah" },
  { key: "providerEvents", label: "Event Provider" },
  { key: "channelEvents", label: "Event Kanal" },
];

const STATUS_OPTIONS: Record<QueueSource, string[]> = {
  commands: ["all", "pending", "claimed", "succeeded", "failed", "expired"],
  providerEvents: ["all", "pending", "processing", "done", "dead_letter"],
  channelEvents: ["all", "pending", "processing", "done", "dead_letter"],
};

function isRetryable(status: string) {
  return status === "failed" || status === "expired" || status === "dead_letter";
}

export function QueueLedger() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { token, demoMode, demoStatePreview, demoQueue, setDemoQueue } =
    useAdmin();

  const rawSource = searchParams.get("source") as QueueSource | null;
  const source: QueueSource =
    rawSource && ["commands", "providerEvents", "channelEvents"].includes(rawSource)
      ? rawSource
      : "commands";

  const rawStatus = searchParams.get("status") ?? "all";
  const status = STATUS_OPTIONS[source].includes(rawStatus) ? rawStatus : "all";

  const [rows, setRows] = useState<QueueItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function updateQuery(nextSource: QueueSource, nextStatus: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("source", nextSource);
    params.set("status", nextStatus);
    router.replace(`/admin/antrean?${params.toString()}`);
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
        setError("Koneksi worker atau Convex gagal saat menarik daftar antrean.");
        return;
      }
      if (demoStatePreview === "empty") {
        setLoading(false);
        setRows([]);
        return;
      }
      const list = demoQueue[source].filter(
        (item) => status === "all" || item.status === status,
      );
      setRows(list);
      setLoading(false);
      return;
    }

    if (!token) return;
    setLoading(true);
    try {
      const list = await fetchAdminQueue(token, source, status);
      setRows(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat antrean worker.",
      );
    } finally {
      setLoading(false);
    }
  }, [demoMode, demoQueue, demoStatePreview, source, status, token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRetry(item: QueueItemRow) {
    setFeedback(null);
    setActionError(null);
    if (demoMode) {
      setDemoQueue((prev) => ({
        ...prev,
        [item.source]: prev[item.source].map((row) =>
          row._id === item._id
            ? {
                ...row,
                status: "pending",
                attempts: 0,
                error: null,
                updatedAt: Date.now(),
              }
            : row,
        ),
      }));
      setFeedback(`Item ${item.kind} dikembalikan ke status pending (demo).`);
      return;
    }
    if (!token) return;
    try {
      await retryAdminQueueItem(token, item.source, item._id);
      setFeedback(`Item ${item.kind} dikembalikan ke status pending.`);
      await load();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Gagal mengulang item antrean.",
      );
    }
  }

  return (
    <div className="admin-well" style={{ gap: "var(--space-lg)" }}>
      <div className="toolbar">
        <div className="seg-tabs" role="tablist" aria-label="Sumber antrean">
          {SOURCE_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={source === t.key}
              className="seg-tab"
              onClick={() => updateQuery(t.key, "all")}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="toolbar__group">
          <label htmlFor="queue-status-filter" className="help-line">
            Status
          </label>
          <select
            id="queue-status-filter"
            className="app-select"
            value={status}
            onChange={(e) => updateQuery(source, e.target.value)}
          >
            {STATUS_OPTIONS[source].map((st) => (
              <option key={st} value={st}>
                {st === "all" ? "Semua status" : st}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="app-btn app-btn--ghost"
            onClick={() => void load()}
          >
            Muat ulang
          </button>
        </div>
      </div>

      {(feedback || actionError) && (
        <p
          className={`help-line ${actionError ? "help-line--error" : "help-line--success"}`}
          role={actionError ? "alert" : "status"}
        >
          {actionError ?? feedback}
        </p>
      )}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Tidak ada item antrean"
          description="Belum ada perintah atau event untuk filter yang dipilih."
          actionLabel={status !== "all" ? "Tampilkan semua status" : undefined}
          onAction={
            status !== "all" ? () => updateQuery(source, "all") : undefined
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Jenis</th>
                <th>Subjek</th>
                <th>Status</th>
                <th>Percobaan</th>
                <th>Catatan galat</th>
                <th>Umur</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row._id}>
                  <td data-label="Jenis" className="mono-cell">{row.kind}</td>
                  <td data-label="Subjek">{row.subject}</td>
                  <td data-label="Status">
                    <StatusTag status={row.status} />
                  </td>
                  <td data-label="Percobaan" className="num">
                    {row.attempts}/{row.maxAttempts}
                  </td>
                  <td data-label="Catatan galat">{row.error ?? "Tidak ada"}</td>
                  <td data-label="Umur" className="num">{formatRelativeTime(row.updatedAt)}</td>
                  <td data-label="Aksi">
                    {isRetryable(row.status) ? (
                      <ConfirmAction
                        label="Coba lagi"
                        confirmLabel="Konfirmasi ulang"
                        onConfirm={() => handleRetry(row)}
                      />
                    ) : (
                      <span className="help-line">Selesai</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
