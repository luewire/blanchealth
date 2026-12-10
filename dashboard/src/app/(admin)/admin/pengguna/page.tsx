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
import { fetchAdminUsers, type AdminUserRow } from "@/lib/adminClient";
import { DEMO_USERS } from "@/lib/demoAdmin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type HealthFilter = "all" | "connected" | "error" | "invalid_key";

function UsersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { token, demoMode, demoStatePreview } = useAdmin();

  const initialQ = searchParams.get("q") ?? "";
  const rawRole = searchParams.get("role");
  const role: "all" | "user" | "admin" =
    rawRole === "user" || rawRole === "admin" ? rawRole : "all";

  const [searchInput, setSearchInput] = useState(initialQ);
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const [selectedUser, setSelectedUser] = useState<AdminUserRow | null>(null);
  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSearchInput(initialQ);
  }, [initialQ]);

  function updateFilters(nextQ: string, nextRole: "all" | "user" | "admin") {
    const params = new URLSearchParams(searchParams.toString());
    if (nextQ.trim()) params.set("q", nextQ.trim());
    else params.delete("q");
    params.set("role", nextRole);
    router.replace(`/admin/pengguna?${params.toString()}`);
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
        setError("Gagal mengambil daftar pengguna dari Convex.");
        return;
      }
      if (demoStatePreview === "empty") {
        setLoading(false);
        setItems([]);
        return;
      }
      const q = initialQ.trim().toLowerCase();
      const filtered = DEMO_USERS.filter((u) => {
        if (role !== "all" && u.role !== role) return false;
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.externalAuthId.toLowerCase().includes(q) ||
          u.primaryChannel.toLowerCase().includes(q)
        );
      });
      setItems(filtered);
      setLoading(false);
      return;
    }

    if (!token) return;
    setLoading(true);
    try {
      const res = await fetchAdminUsers(token, { search: initialQ, role });
      setItems(res.items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat daftar pengguna.",
      );
    } finally {
      setLoading(false);
    }
  }, [demoMode, demoStatePreview, initialQ, role, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-head__title">Daftar Pengguna</h1>
          <p className="page-head__sub">
            Akun terdaftar, kanal chat aktif, status koneksi wearable, dan validasi kunci Gemini.
          </p>
        </div>
      </header>

      <p className="privacy-note">
        Privasi terjaga: data makanan, berat badan, tidur, dan hidrasi per pengguna tidak pernah ditampilkan di konsol admin.
      </p>

      <div className="admin-well">
        <div className="toolbar">
          <form
            className="toolbar__group"
            onSubmit={(e) => {
              e.preventDefault();
              updateFilters(searchInput, role);
            }}
          >
            <label htmlFor="user-search" className="visually-hidden">
              Cari pengguna
            </label>
            <input
              id="user-search"
              type="search"
              className="app-input"
              placeholder="Cari nama atau ID eksternal…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <button type="submit" className="app-btn app-btn--secondary">
              Cari
            </button>
          </form>

          <div className="toolbar__group">
            <label htmlFor="user-role-filter" className="help-line">
              Peran
            </label>
            <select
              id="user-role-filter"
              className="app-select"
              value={role}
              onChange={(e) =>
                updateFilters(
                  searchInput,
                  e.target.value as "all" | "user" | "admin",
                )
              }
            >
              <option value="all">Semua peran</option>
              <option value="user">user</option>
              <option value="admin">admin</option>
            </select>

            <label htmlFor="user-health-filter" className="help-line">
              Status
            </label>
            <select
              id="user-health-filter"
              className="app-select"
              value={healthFilter}
              onChange={(e) => setHealthFilter(e.target.value as HealthFilter)}
            >
              <option value="all">Semua status</option>
              <option value="connected">Wearable terhubung</option>
              <option value="error">Wearable error</option>
              <option value="invalid_key">Kunci Gemini bermasalah</option>
            </select>
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={5} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (() => {
            const visibleItems = items.filter((u) => {
              if (healthFilter === "connected") return u.connectedProviders.length > 0;
              if (healthFilter === "error") return u.errorProviders.length > 0;
              if (healthFilter === "invalid_key") return u.geminiKeyStatus !== "valid";
              return true;
            });
            if (visibleItems.length === 0) {
              return (
                <EmptyState
                  title="Tidak ada pengguna yang cocok"
                  description="Ubah kata kunci pencarian, peran, atau filter status."
                  actionLabel={
                    initialQ || role !== "all" || healthFilter !== "all"
                      ? "Reset filter"
                      : undefined
                  }
                  onAction={
                    initialQ || role !== "all" || healthFilter !== "all"
                      ? () => {
                          setSearchInput("");
                          setHealthFilter("all");
                          updateFilters("", "all");
                        }
                      : undefined
                  }
                />
              );
            }
            return (
              <div className="table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Nama</th>
                      <th>ID eksternal</th>
                      <th>Kanal</th>
                      <th>Peran</th>
                      <th>Wearable</th>
                      <th>Kunci Gemini</th>
                      <th>Bergabung</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleItems.map((u) => (
                      <tr key={u._id}>
                        <td data-label="Nama">
                          <span>{u.displayName}</span>
                          <span className="cell-sub">{u.timezone}</span>
                        </td>
                        <td data-label="ID eksternal" className="mono-cell">{u.externalAuthId}</td>
                        <td data-label="Kanal">{u.channels.join(", ")}</td>
                        <td data-label="Peran">
                          <StatusTag status={u.role} />
                        </td>
                        <td data-label="Wearable">
                          {u.errorProviders.length > 0 ? (
                            <StatusTag status={`error (${u.errorProviders[0]})`} />
                          ) : u.connectedProviders.length > 0 ? (
                            <StatusTag status="connected" />
                          ) : (
                            <span className="help-line">Belum taut</span>
                          )}
                        </td>
                        <td data-label="Kunci Gemini">
                          <StatusTag status={u.geminiKeyStatus} />
                        </td>
                        <td data-label="Bergabung" className="num">{formatRelativeTime(u.createdAt)}</td>
                        <td data-label="Aksi">
                          <button
                            type="button"
                            className="app-btn app-btn--secondary"
                            onClick={() => setSelectedUser(u)}
                          >
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}

        <Dialog open={Boolean(selectedUser)} onOpenChange={(open) => !open && setSelectedUser(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Detail Operasional Pengguna</DialogTitle>
              <DialogDescription>
                Informasi status akun dan integrasi tanpa data nutrisi pribadi.
              </DialogDescription>
            </DialogHeader>
            {selectedUser && (
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between border-b border-rule pb-2">
                  <span className="text-muted">Nama</span>
                  <span className="font-medium text-ink">{selectedUser.displayName}</span>
                </div>
                <div className="flex items-center justify-between border-b border-rule pb-2">
                  <span className="text-muted">ID Eksternal</span>
                  <code className="font-mono text-xs text-ink">{selectedUser.externalAuthId}</code>
                </div>
                <div className="flex items-center justify-between border-b border-rule pb-2">
                  <span className="text-muted">Zona Waktu</span>
                  <span className="text-ink">{selectedUser.timezone}</span>
                </div>
                <div className="flex items-center justify-between border-b border-rule pb-2">
                  <span className="text-muted">Kanal Terhubung</span>
                  <span className="text-ink">{selectedUser.channels.join(", ") || "—"}</span>
                </div>
                <div className="flex items-center justify-between border-b border-rule pb-2">
                  <span className="text-muted">Wearable Terhubung</span>
                  <span className="text-ink">
                    {selectedUser.connectedProviders.join(", ") || "Belum ada"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Status Kunci Gemini</span>
                  <StatusTag status={selectedUser.geminiKeyStatus} />
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}

export default function AdminUsersPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={5} />}>
      <UsersContent />
    </Suspense>
  );
}
