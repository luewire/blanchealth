"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useAdmin } from "@/components/admin/AdminProvider";
import {
  ConfirmAction,
  EmptyState,
  ErrorState,
  StatusTag,
  TableSkeleton,
  formatRelativeTime,
} from "@/components/admin/StateViews";
import {
  createAdminInvite,
  fetchAdminInvites,
  revokeAdminInvite,
  type AdminInviteRow,
} from "@/lib/adminClient";

type InviteStatusFilter = "all" | "pending" | "accepted" | "revoked";

function InvitesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { token, demoMode, demoStatePreview, demoInvites, setDemoInvites } =
    useAdmin();

  const rawStatus = searchParams.get("status");
  const statusFilter: InviteStatusFilter =
    rawStatus === "pending" ||
    rawStatus === "accepted" ||
    rawStatus === "revoked"
      ? rawStatus
      : "all";

  const [items, setItems] = useState<AdminInviteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState<"telegram" | "whatsapp" | "line">(
    "telegram",
  );
  const [externalId, setExternalId] = useState("");
  const [email, setEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [createMsg, setCreateMsg] = useState<string | null>(null);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  function setStatusFilter(next: InviteStatusFilter) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("status", next);
    router.replace(`/admin/undangan?${params.toString()}`);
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
        setError("Gagal membaca daftar undangan dari Convex.");
        return;
      }
      if (demoStatePreview === "empty") {
        setLoading(false);
        setItems([]);
        return;
      }
      setItems(
        demoInvites.filter(
          (i) => statusFilter === "all" || i.status === statusFilter,
        ),
      );
      setLoading(false);
      return;
    }

    if (!token) return;
    setLoading(true);
    try {
      const list = await fetchAdminInvites(token, statusFilter);
      setItems(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat daftar undangan.",
      );
    } finally {
      setLoading(false);
    }
  }, [demoInvites, demoMode, demoStatePreview, statusFilter, token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setCreateMsg(null);
    setCreateErr(null);
    setCreating(true);
    try {
      if (demoMode) {
        const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
        const code = `BH-${suffix}`;
        const nextRow: AdminInviteRow = {
          _id: `inv_${Date.now()}`,
          code,
          channel,
          externalId: externalId.trim() || null,
          email: email.trim() || null,
          status: "pending",
          acceptedBy: null,
          createdAt: Date.now(),
        };
        setDemoInvites((prev) => [nextRow, ...prev]);
        setExternalId("");
        setEmail("");
        setCreateMsg(`Kode undangan dibuat (demo): ${code}`);
        return;
      }

      if (!token) return;
      const res = await createAdminInvite(token, {
        channel,
        externalId: externalId.trim() || undefined,
        email: email.trim() || undefined,
      });
      setExternalId("");
      setEmail("");
      setCreateMsg(`Kode undangan dibuat: ${res.code}`);
      await load();
    } catch (err) {
      setCreateErr(
        err instanceof Error ? err.message : "Gagal membuat undangan baru.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(inviteId: string) {
    setActionErr(null);
    if (demoMode) {
      setDemoInvites((prev) =>
        prev.map((inv) =>
          inv._id === inviteId ? { ...inv, status: "revoked" } : inv,
        ),
      );
      return;
    }
    if (!token) return;
    try {
      await revokeAdminInvite(token, inviteId);
      await load();
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : "Gagal mencabut undangan.",
      );
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-head__title">Undangan Beta</h1>
          <p className="page-head__sub">
            Buat kode undangan baru dan cabut kode tertunda yang tidak lagi berlaku.
          </p>
        </div>
      </header>

      <section className="admin-well" aria-labelledby="create-invite-heading">
        <h2 id="create-invite-heading">Buat undangan baru</h2>
        <form className="form-grid" onSubmit={handleCreate}>
          <div className="field">
            <label htmlFor="invite-channel">Kanal utama</label>
            <select
              id="invite-channel"
              className="app-select"
              value={channel}
              onChange={(e) =>
                setChannel(
                  e.target.value as "telegram" | "whatsapp" | "line",
                )
              }
            >
              <option value="telegram">Telegram</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="line">LINE</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="invite-ext-id">ID pengguna (opsional)</label>
            <input
              id="invite-ext-id"
              type="text"
              className="app-input"
              placeholder="Contoh: 100200305"
              value={externalId}
              onChange={(e) => setExternalId(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="invite-email">Catatan atau email (opsional)</label>
            <input
              id="invite-email"
              type="text"
              className="app-input"
              placeholder="nama@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="app-btn app-btn--primary"
            disabled={creating}
            aria-busy={creating}
          >
            {creating ? "Membuat…" : "Buat Kode Undangan"}
          </button>
        </form>

        {(createMsg || createErr) && (
          <p
            className={`help-line ${createErr ? "help-line--error" : "help-line--success"}`}
            role="status"
          >
            {createErr ?? createMsg}
          </p>
        )}
      </section>

      <section className="admin-well" aria-label="Daftar kode undangan">
        <div className="toolbar">
          <div className="seg-tabs" role="tablist" aria-label="Filter status undangan">
            {(["all", "pending", "accepted", "revoked"] as InviteStatusFilter[]).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  className="seg-tab"
                  onClick={() => setStatusFilter(st)}
                >
                  {st === "all" ? "Semua" : st}
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            className="app-btn app-btn--ghost"
            onClick={() => void load()}
          >
            Muat ulang
          </button>
        </div>

        {actionErr && (
          <p className="help-line help-line--error" role="alert">
            {actionErr}
          </p>
        )}

        {loading ? (
          <TableSkeleton rows={4} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="Belum ada undangan"
            description="Buat kode undangan baru di formulir atas untuk mengundang pengguna beta."
            actionLabel={
              statusFilter !== "all" ? "Tampilkan semua status" : undefined
            }
            onAction={
              statusFilter !== "all" ? () => setStatusFilter("all") : undefined
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Kanal</th>
                  <th>Catatan</th>
                  <th>Status</th>
                  <th>Dipakai oleh</th>
                  <th>Dibuat</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((inv) => (
                  <tr key={inv._id}>
                    <td data-label="Kode" className="mono-cell">{inv.code}</td>
                    <td data-label="Kanal">{inv.channel ?? "Bebas"}</td>
                    <td data-label="Catatan">{inv.email ?? inv.externalId ?? "Umum"}</td>
                    <td data-label="Status">
                      <StatusTag status={inv.status} />
                    </td>
                    <td data-label="Dipakai oleh">{inv.acceptedBy ?? "Belum dipakai"}</td>
                    <td data-label="Dibuat" className="num">{formatRelativeTime(inv.createdAt)}</td>
                    <td data-label="Aksi">
                      {inv.status === "pending" ? (
                        <ConfirmAction
                          label="Cabut"
                          confirmLabel="Ya, cabut"
                          variant="danger"
                          onConfirm={() => handleRevoke(inv._id)}
                        />
                      ) : (
                        <span className="help-line">Terkunci</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

export default function AdminInvitesPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={5} />}>
      <InvitesContent />
    </Suspense>
  );
}
