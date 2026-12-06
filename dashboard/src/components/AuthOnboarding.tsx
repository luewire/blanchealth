"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clipboard,
  ExternalLink,
  Moon,
  Send,
  ShieldCheck,
  Smartphone,
  Sun,
} from "lucide-react";
import { anyApi } from "convex/server";
import { getConvexClient, getRealtimeConvexClient } from "@/lib/convexClient";
import { maskSecret, sealSecretForVps } from "@/lib/crypto";

export function LoginScreen({
  theme,
  onToggleTheme,
  onAuthenticated,
  onEnterDemo,
}: {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onAuthenticated: (authId: string, needsOnboarding: boolean) => void;
  onEnterDemo: () => void;
}) {
  const [step, setStep] = useState<"idle" | "waiting" | "invite" | "expired">(
    "idle",
  );
  const [loginCode, setLoginCode] = useState("");
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [pendingAuthId, setPendingAuthId] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  const botUsername =
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ?? "blanchealthbot";

  // Restore active waiting code across page reloads
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem("bh_login_pending");
      if (!saved) return;
      const parsed = JSON.parse(saved) as { code?: string; expiresAt?: number };
      if (parsed.code && parsed.expiresAt && parsed.expiresAt > Date.now()) {
        setLoginCode(parsed.code);
        setExpiresAt(parsed.expiresAt);
        setSecondsLeft(Math.max(1, Math.ceil((parsed.expiresAt - Date.now()) / 1000)));
        setStep("waiting");
      } else {
        window.sessionStorage.removeItem("bh_login_pending");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const checkLoginStatus = useCallback(async (code: string) => {
    if (!code) return;
    try {
      const client = getConvexClient();
      const res = (await client.query(anyApi.dashboard.pollTelegramLogin, {
        code,
      })) as {
        status: "waiting" | "confirmed" | "expired";
        externalAuthId: string | null;
        displayName?: string | null;
        registered: boolean;
      } | null;
      if (!res) return;
      if (res.status === "expired") {
        window.sessionStorage.removeItem("bh_login_pending");
        setStep("expired");
      } else if (res.status === "confirmed" && res.externalAuthId) {
        window.sessionStorage.removeItem("bh_login_pending");
        if (res.registered) {
          onAuthRef.current(res.externalAuthId, false);
        } else {
          setPendingAuthId(res.externalAuthId);
          if (res.displayName) setDisplayName(res.displayName);
          setStep("invite");
        }
      }
    } catch {
      // ignore transient network errors during poll
    }
  }, []);

  useEffect(() => {
    if (step !== "waiting" || !loginCode) return;
    const countdown = setInterval(() => {
      if (expiresAt > 0) {
        const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        setSecondsLeft(left);
        if (left <= 0) {
          window.sessionStorage.removeItem("bh_login_pending");
          setStep("expired");
        }
      }
    }, 1000);

    // HTTP poll fallback every 2.5s in case WebSocket subscription stalls
    const fallbackPoll = setInterval(() => {
      void checkLoginStatus(loginCode);
    }, 2500);

    const rt = getRealtimeConvexClient();
    const unsubscribe = rt
      ? rt.onUpdate(
          anyApi.dashboard.pollTelegramLogin,
          { code: loginCode },
          (res: {
            status: "waiting" | "confirmed" | "expired";
            externalAuthId: string | null;
            displayName?: string | null;
            registered: boolean;
          } | null) => {
            if (!res) return;
            if (res.status === "expired") {
              window.sessionStorage.removeItem("bh_login_pending");
              setStep("expired");
            } else if (res.status === "confirmed" && res.externalAuthId) {
              window.sessionStorage.removeItem("bh_login_pending");
              if (res.registered) {
                onAuthRef.current(res.externalAuthId, false);
              } else {
                setPendingAuthId(res.externalAuthId);
                if (res.displayName) setDisplayName(res.displayName);
                setStep("invite");
              }
            }
          },
        )
      : undefined;

    return () => {
      clearInterval(countdown);
      clearInterval(fallbackPoll);
      unsubscribe?.();
    };
  }, [step, loginCode, expiresAt, checkLoginStatus]);

  async function handleStartTelegramLogin() {
    setError(null);
    setBusy(true);
    try {
      const client = getConvexClient();
      const res = (await client.mutation(
        anyApi.dashboard.startTelegramLogin,
        {},
      )) as { code: string; expiresAt?: number };
      const exp = res.expiresAt ?? Date.now() + 10 * 60 * 1000;
      setLoginCode(res.code);
      setExpiresAt(exp);
      setSecondsLeft(600);
      try {
        window.sessionStorage.setItem(
          "bh_login_pending",
          JSON.stringify({ code: res.code, expiresAt: exp }),
        );
      } catch {
        // ignore storage errors
      }
      setStep("waiting");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Server belum terhubung. Anda dapat mencoba Pratinjau Demo.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRedeemInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const client = getConvexClient();
      await client.mutation(anyApi.dashboard.redeemInvite, {
        externalAuthId: pendingAuthId,
        inviteCode: inviteCode.trim(),
        displayName: displayName.trim() || undefined,
      });
      onAuthenticated(pendingAuthId, true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Kode undangan tidak valid atau sudah dipakai.",
      );
    } finally {
      setBusy(false);
    }
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <main className="min-h-dvh bg-paper px-4 py-8 sm:px-8 flex flex-col justify-center">
      <div className="mx-auto w-full max-w-4xl">
        <div className="flex justify-end mb-6">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Ubah tema terang atau gelap"
            className="bh-btn"
          >
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
            <span>{theme === "light" ? "Mode gelap" : "Mode terang"}</span>
          </button>
        </div>

        <div className="grid gap-8 md:grid-cols-2 items-center">
          {/* Panel merek kiri (desktop) */}
          <section className="hidden md:block space-y-5 pr-4">
            <div className="flex items-center gap-2 text-ink font-semibold text-lg">
              <ShieldCheck size={22} color="var(--accent-main)" strokeWidth={1.75} />
              <span>BlancHealth</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">
              Asisten kesehatan pribadi yang menjaga data Anda tetap di server Anda.
            </h1>
            <ul className="space-y-3 text-sm text-ink-2">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={18} color="var(--accent-main)" className="shrink-0 mt-0.5" />
                <span>Catatan makanan, tidur, langkah, dan berat badan tersimpan di SQLite VPS pribadi.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={18} color="var(--accent-main)" className="shrink-0 mt-0.5" />
                <span>Kunci API Gemini dienkripsi di browser sebelum dikirim. Tidak pernah terlihat kembali.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={18} color="var(--accent-main)" className="shrink-0 mt-0.5" />
                <span>Satu dashboard untuk mengatur Telegram, WhatsApp, LINE, dan perangkat wearable.</span>
              </li>
            </ul>
          </section>

          {/* Kartu masuk */}
          <section className="bh-card space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold text-ink">
                Masuk ke BlancHealth
              </h2>
              <span className="bh-chip">Beta tertutup</span>
            </div>

            {error && (
              <div role="alert" className="bh-chip bh-chip--danger w-full justify-start">
                {error}
              </div>
            )}

            {step === "idle" && (
              <div className="space-y-4">
                <p className="text-sm text-ink-2">
                  Masuk tanpa mengetik ID secara manual. Konfirmasi kepemilikan
                  akun dilakukan langsung melalui bot Telegram Anda.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStartTelegramLogin}
                  className="bh-btn bh-btn--primary w-full"
                >
                  <Send size={16} strokeWidth={1.75} />
                  <span>{busy ? "Menyiapkan kode…" : "Masuk dengan Telegram"}</span>
                </button>
                <button
                  type="button"
                  onClick={onEnterDemo}
                  className="bh-btn w-full"
                >
                  Buka Demo
                </button>
              </div>
            )}

            {step === "waiting" && (
              <div className="space-y-4">
                <p className="text-sm text-ink-2">
                  Buka Telegram dan kirim{" "}
                  <code className="bh-mono font-semibold">/login {loginCode}</code>{" "}
                  atau tekan tombol di bawah:
                </p>
                <div className="bh-well text-center">
                  <div className="bh-mono text-3xl font-semibold text-ink tracking-wider">
                    {loginCode}
                  </div>
                  <div className="mt-2 text-xs text-muted bh-mono">
                    Berlaku {mm}:{ss}
                  </div>
                </div>
                <a
                  href={`https://t.me/${botUsername}?start=login_${loginCode}`}
                  target="_blank"
                  rel="noreferrer"
                  className="bh-btn bh-btn--primary w-full"
                >
                  <ExternalLink size={16} strokeWidth={1.75} />
                  <span>Buka Telegram</span>
                </a>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void checkLoginStatus(loginCode)}
                    className="bh-btn flex-1"
                  >
                    Cek Status
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      window.sessionStorage.removeItem("bh_login_pending");
                      setLoginCode("");
                      setStep("idle");
                    }}
                    className="bh-btn flex-1"
                  >
                    Batal
                  </button>
                </div>
                <p role="status" className="text-center text-xs text-muted">
                  Menunggu konfirmasi dari bot…
                </p>
              </div>
            )}

            {step === "expired" && (
              <div className="space-y-4">
                <p className="text-sm text-ink-2">
                  Kode masuk sudah kedaluwarsa (lebih dari 10 menit). Buat kode baru untuk masuk lewat Telegram.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStartTelegramLogin}
                  className="bh-btn bh-btn--primary w-full"
                >
                  {busy ? "Menyiapkan kode…" : "Buat kode baru"}
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep("idle");
                    }}
                    className="bh-btn flex-1"
                  >
                    Kembali
                  </button>
                  <button
                    type="button"
                    onClick={onEnterDemo}
                    className="bh-btn flex-1"
                  >
                    Buka Demo
                  </button>
                </div>
              </div>
            )}

            {step === "invite" && (
              <form onSubmit={handleRedeemInvite} className="space-y-4">
                <p className="text-sm text-ink-2">
                  Akun Telegram terkonfirmasi. Masukkan kode undangan beta untuk
                  mengaktifkan dashboard Anda.
                </p>
                <div>
                  <label htmlFor="invite-input" className="block text-sm font-medium text-ink-2">
                    Kode undangan beta
                  </label>
                  <input
                    id="invite-input"
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="Contoh: BETA-2026"
                    className="bh-input mt-1"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="name-input" className="block text-sm font-medium text-ink-2">
                    Nama tampilan
                  </label>
                  <input
                    id="name-input"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Nama panggilan Anda"
                    className="bh-input mt-1"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="bh-btn bh-btn--primary w-full"
                >
                  {busy ? "Memvalidasi..." : "Aktifkan Akun"}
                </button>
              </form>
            )}

            <div className="border-t border-rule pt-4 text-center text-xs text-muted">
              <Link href="/privacy" className="hover:underline">
                Kebijakan Privasi
              </Link>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

export function OnboardingWizard({
  authId,
  demoMode,
  onComplete,
}: {
  authId: string;
  demoMode: boolean;
  onComplete: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [agreeLocal, setAgreeLocal] = useState(false);
  const [agreeGemini, setAgreeGemini] = useState(false);
  const [pairCode, setPairCode] = useState("BH-8K4M2P");
  const [geminiKey, setGeminiKey] = useState("");
  const [secretState, setSecretState] = useState<
    "idle" | "saving" | "validating" | "valid" | "invalid"
  >("idle");
  const [maskedKey, setMaskedKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSaveGemini(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const raw = geminiKey.trim();
    if (!raw) return;
    setSecretState("saving");
    try {
      if (demoMode) {
        await new Promise((r) => setTimeout(r, 350));
        setSecretState("validating");
        await new Promise((r) => setTimeout(r, 450));
        setMaskedKey(maskSecret(raw));
        setGeminiKey("");
        setSecretState("valid");
        return;
      }
      const pubPem = process.env.NEXT_PUBLIC_VPS_PUBLIC_KEY_PEM;
      if (!pubPem) throw new Error("Public key VPS belum dikonfigurasi.");
      const ciphertextB64 = await sealSecretForVps(
        raw,
        pubPem,
        process.env.NEXT_PUBLIC_VPS_KEY_FINGERPRINT,
      );
      const masked = maskSecret(raw);
      setMaskedKey(masked);
      setGeminiKey("");
      setSecretState("validating");
      const client = getConvexClient();
      await client.mutation(anyApi.dashboard.storeSecret, {
        externalAuthId: authId,
        ciphertextB64,
        keyVersion: Number(process.env.NEXT_PUBLIC_VPS_KEY_VERSION ?? "1"),
        masked,
      });
      setSecretState("valid");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memvalidasi kunci.");
      setSecretState("invalid");
    }
  }

  return (
    <main className="min-h-dvh bg-paper px-4 py-10">
      <div className="mx-auto max-w-xl bh-card space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-ink">
            Siapkan BlancHealth Anda
          </h1>
          <span className="bh-mono text-xs text-muted">Langkah {step} / 4</span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-1.5 rounded-full"
              style={{
                background:
                  n <= step ? "var(--accent-main)" : "var(--bg-subtle)",
              }}
            />
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">
              1. Persetujuan privasi
            </h2>
            <p className="text-sm text-ink-2">
              Data makanan, tidur, dan berat badan disimpan di SQLite server
              pribadi. Pesan WhatsApp dan LINE transit sementara di cloud lalu
              dihapus setelah diproses. Foto makanan dikirim ke Gemini untuk
              estimasi nutrisi.
            </p>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={agreeLocal}
                onChange={(e) => setAgreeLocal(e.target.checked)}
                className="mt-1"
              />
              <span>
                Saya memahami penyimpanan data lokal di server pribadi dan
                transit sementara pada kanal webhook.
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={agreeGemini}
                onChange={(e) => setAgreeGemini(e.target.checked)}
                className="mt-1"
              />
              <span>
                Saya setuju analisis makanan dan pertanyaan wellness diproses
                menggunakan Gemini API key saya.
              </span>
            </label>
            <button
              type="button"
              disabled={!agreeLocal || !agreeGemini}
              onClick={() => setStep(2)}
              className="bh-btn bh-btn--primary w-full"
            >
              Setuju dan lanjut
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">
              2. Hubungkan kanal chat
            </h2>
            <div className="bh-well space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink">Telegram</span>
                <span className="bh-chip bh-chip--ok">Aktif</span>
              </div>
              <p className="text-xs text-ink-2">
                Kirim perintah ini ke bot Telegram Anda:
              </p>
              <div className="flex items-center justify-between gap-2">
                <code className="bh-mono text-sm font-semibold text-ink">
                  /link {pairCode}
                </code>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(`/link ${pairCode}`)}
                  className="bh-btn"
                >
                  <Clipboard size={15} />
                  <span>Salin</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bh-well flex items-center justify-between">
                <span className="text-sm text-ink-2">WhatsApp</span>
                <span className="bh-chip">Segera</span>
              </div>
              <div className="bh-well flex items-center justify-between">
                <span className="text-sm text-ink-2">LINE</span>
                <span className="bh-chip">Segera</span>
              </div>
            </div>
            <div className="flex justify-between gap-3">
              <button type="button" onClick={() => setStep(1)} className="bh-btn">
                Kembali
              </button>
              <button
                type="button"
                onClick={() => {
                  setPairCode("BH-8K4M2P");
                  setStep(3);
                }}
                className="bh-btn bh-btn--primary"
              >
                Lanjut
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <form onSubmit={handleSaveGemini} className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">
              3. Kunci API Gemini (BYOK)
            </h2>
            <p className="text-sm text-ink-2">
              Kunci dienkripsi di browser Anda. Kunci tidak pernah ditampilkan
              kembali setelah disimpan.
            </p>
            {error && (
              <div role="alert" className="bh-chip bh-chip--danger">
                {error}
              </div>
            )}
            {secretState === "valid" ? (
              <div className="bh-well flex items-center justify-between">
                <code className="bh-mono text-sm text-ink">{maskedKey}</code>
                <span className="bh-chip bh-chip--ok">Kunci valid. Siap dipakai.</span>
              </div>
            ) : (
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIza..."
                className="bh-input"
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setStep(2)} className="bh-btn">
                Kembali
              </button>
              <div className="flex gap-2">
                {secretState !== "valid" && (
                  <button
                    type="submit"
                    disabled={secretState === "saving" || secretState === "validating"}
                    className="bh-btn bh-btn--primary"
                  >
                    {secretState === "saving"
                      ? "Menyimpan…"
                      : secretState === "validating"
                        ? "Memvalidasi…"
                        : "Simpan dan Validasi"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="bh-btn"
                >
                  {secretState === "valid" ? "Lanjut" : "Lewati"}
                </button>
              </div>
            </div>
          </form>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">
              4. Hubungkan perangkat wearable
            </h2>
            <p className="text-sm text-ink-2">
              Pilih perangkat untuk menyinkronkan tidur, langkah, dan berat
              badan. Anda juga dapat mengaturnya nanti di tab Perangkat.
            </p>
            <div className="space-y-2.5">
              {["Google Health / Fitbit", "Whoop", "Garmin (agregator)"].map(
                (name) => (
                  <div
                    key={name}
                    className="bh-well flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5 text-sm font-medium text-ink">
                      <Smartphone size={16} color="var(--accent-main)" />
                      <span>{name}</span>
                    </div>
                    <button type="button" onClick={onComplete} className="bh-btn">
                      Hubungkan
                    </button>
                  </div>
                ),
              )}
            </div>
            <div className="flex justify-between pt-2">
              <button type="button" onClick={() => setStep(3)} className="bh-btn">
                Kembali
              </button>
              <button
                type="button"
                onClick={onComplete}
                className="bh-btn bh-btn--primary"
              >
                Selesai dan Buka Beranda
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
