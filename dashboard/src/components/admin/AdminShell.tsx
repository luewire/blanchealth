"use client";

import {
  Cpu,
  Home,
  LayoutDashboard,
  LayoutGrid,
  ListOrdered,
  LogOut,
  Ticket,
  Users,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { BrandMark } from "@/components/BrandMark";
import { ThemeToggle } from "@/components/kiln/ThemeToggle";
import { Sidebar, SidebarBody, useSidebar } from "@/components/ui/sidebar";
import { useAdmin, type DemoStatePreview } from "./AdminProvider";
import { TableSkeleton } from "./StateViews";

const NAV_ITEMS = [
  { href: "/admin", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/admin/pengguna", label: "Pengguna", icon: Users },
  { href: "/admin/undangan", label: "Undangan", icon: Ticket },
  { href: "/admin/antrean", label: "Antrean", icon: ListOrdered },
  { href: "/admin/integrasi", label: "Integrasi", icon: Cpu },
];

function AdminGate() {
  const { loginWithCode, enterDemo } = useAdmin();
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = code.trim();
    if (!cleaned) {
      setError("Masukkan kode 6 karakter dari bot Telegram.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await loginWithCode(cleaned);
      if (!res.ok) {
        setError(res.reason);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memverifikasi kode admin.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main" className="gate-wrap">
      <section className="gate-card" aria-labelledby="admin-gate-title">
        <div className="gate-card__head">
          <div>
            <h1 id="admin-gate-title" className="page-head__title">
              Masuk Admin BlancHealth
            </h1>
            <p className="page-head__sub">
              Hanya akun dengan peran admin yang dapat membuka konsol operasional.
            </p>
          </div>
          <ThemeToggle compact />
        </div>

        <form className="gate-form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="admin-login-code">Kode dari /login Telegram</label>
            <input
              id="admin-login-code"
              name="code"
              type="text"
              inputMode="text"
              autoComplete="one-time-code"
              placeholder="Contoh: 7K9M2P"
              className="app-input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={error ? "true" : undefined}
              aria-describedby="admin-login-help"
              maxLength={12}
            />
            <p
              id="admin-login-help"
              className={`help-line ${error ? "help-line--error" : ""}`}
              aria-live="polite"
            >
              {error ?? "Kirim /login di @blanchealthbot untuk menerima kode 6 karakter."}
            </p>
          </div>

          <div className="gate-actions">
            <button
              type="submit"
              className="app-btn app-btn--primary"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? "Memeriksa…" : "Masuk Admin"}
            </button>
            <button
              type="button"
              className="app-btn app-btn--secondary"
              onClick={enterDemo}
            >
              Buka Pratinjau Demo
            </button>
            <Link href="/" className="app-btn app-btn--ghost">
              Ke Beranda
            </Link>
          </div>
        </form>
      </section>
    </main>
  );
}

function AdminSidebarContent({
  pathname,
  adminName,
  confirmLogout,
  setConfirmLogout,
  onLogout,
}: {
  pathname: string;
  adminName: string;
  confirmLogout: boolean;
  setConfirmLogout: (v: boolean) => void;
  onLogout: () => Promise<void>;
}) {
  const { open, animate, setOpen } = useSidebar();
  const showLabel = !animate || open;

  return (
    <div className="flex flex-1 flex-col justify-between gap-6 overflow-y-auto overflow-x-hidden">
      <div className="flex flex-col gap-6">
        <Link
          href="/admin"
          className="flex items-center gap-2.5 px-2 py-1 font-semibold text-ink no-underline tracking-tight whitespace-nowrap"
        >
          <BrandMark size={20} />
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
            className="text-[15px] font-semibold"
          >
            BlancHealth Admin
          </motion.span>
        </Link>

        <nav aria-label="Menu admin" className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.href === "/admin"
                ? pathname === "/admin"
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={`flex min-h-10 w-full items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium no-underline whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-accent-soft text-ink"
                    : "text-ink-2 hover:bg-paper-3 hover:text-ink"
                }`}
              >
                <Icon
                  className={`size-4 shrink-0 ${isActive ? "text-accent" : "text-muted"}`}
                  strokeWidth={1.7}
                />
                <motion.span
                  animate={{
                    display: showLabel ? "inline-block" : "none",
                    opacity: showLabel ? 1 : 0,
                  }}
                  transition={{ duration: 0.15 }}
                >
                  {item.label}
                </motion.span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-2 border-t border-rule pt-4 pb-12">
        {showLabel && (
          <div className="px-2.5 pb-1 text-xs text-muted truncate">
            Masuk sebagai <strong className="font-medium text-ink">{adminName}</strong>
          </div>
        )}

        <Link
          href="/app"
          onClick={() => setOpen(false)}
          className="flex min-h-10 w-full items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium text-ink-2 no-underline whitespace-nowrap transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <LayoutGrid className="size-4 shrink-0 text-muted" strokeWidth={1.6} />
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
          >
            Dashboard Pengguna
          </motion.span>
        </Link>

        <Link
          href="/?landing=1"
          onClick={() => setOpen(false)}
          className="flex min-h-10 w-full items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium text-ink-2 no-underline whitespace-nowrap transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <Home className="size-4 shrink-0 text-muted" strokeWidth={1.6} />
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
          >
            Beranda Situs
          </motion.span>
        </Link>

        {showLabel && (
          <div className="px-1 py-0.5">
            <ThemeToggle />
          </div>
        )}

        {confirmLogout && showLabel ? (
          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              className="app-btn app-btn--danger flex-1"
              onClick={async () => {
                setConfirmLogout(false);
                await onLogout();
              }}
            >
              Ya, keluar
            </button>
            <button
              type="button"
              className="app-btn app-btn--ghost"
              onClick={() => setConfirmLogout(false)}
            >
              Batal
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setConfirmLogout(true);
            }}
            aria-label="Keluar"
            className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium text-ink-2 whitespace-nowrap transition-colors hover:bg-error-soft/60 hover:text-error"
          >
            <LogOut className="size-4 shrink-0" strokeWidth={1.6} />
            <motion.span
              animate={{
                display: showLabel ? "inline-block" : "none",
                opacity: showLabel ? 1 : 0,
              }}
              transition={{ duration: 0.15 }}
            >
              Keluar
            </motion.span>
          </button>
        )}
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    ready,
    token,
    demoMode,
    adminInfo,
    demoStatePreview,
    setDemoStatePreview,
    logout,
  } = useAdmin();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (!ready) {
    return (
      <main id="main" className="container admin-main">
        <TableSkeleton rows={4} />
      </main>
    );
  }

  if (!token && !demoMode) {
    return <AdminGate />;
  }

  return (
    <div className="flex min-h-dvh w-full flex-col md:flex-row bg-paper text-ink">
      <Sidebar open={sidebarOpen} setOpen={setSidebarOpen}>
        <SidebarBody>
          <AdminSidebarContent
            pathname={pathname}
            adminName={adminInfo?.displayName ?? "Admin"}
            confirmLogout={confirmLogout}
            setConfirmLogout={setConfirmLogout}
            onLogout={logout}
          />
        </SidebarBody>
      </Sidebar>

      <div className="flex-1 min-w-0">
        <main id="main" className="container admin-main">
        {demoMode && (
          <div className="demo-strip" role="status">
            <span>
              Mode pratinjau demo aktif dengan data contoh operasional.
            </span>
            <div className="demo-strip__controls">
              <span className="help-line">Keadaan layar:</span>
              {(["live", "loading", "empty", "error"] as DemoStatePreview[]).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    className={`app-btn ${demoStatePreview === st ? "app-btn--primary" : "app-btn--ghost"}`}
                    onClick={() => setDemoStatePreview(st)}
                  >
                    {st === "live"
                      ? "Penuh"
                      : st === "loading"
                        ? "Memuat"
                        : st === "empty"
                          ? "Kosong"
                          : "Galat"}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {children}
        </main>
      </div>
    </div>
  );
}
