"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  Clipboard,
  ExternalLink,
  Moon,
  Send,
  Smartphone,
  Sun,
} from "lucide-react";
import { anyApi } from "convex/server";
import { getConvexClient, getRealtimeConvexClient } from "@/lib/convexClient";
import { maskSecret, sealSecretForVps } from "@/lib/crypto";
import { Alert, Surface, Well } from "@/components/ui/surface";
import { BrandMark } from "@/components/BrandMark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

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
  const [step, setStep] = useState<"idle" | "waiting" | "expired">("idle");
  const [manualCode, setManualCode] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  const botUsername =
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ?? "blanchealthbot";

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
        onAuthRef.current(res.externalAuthId, !res.registered);
      }
    } catch {
      // ignore transient network errors during poll
    }
  }, []);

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
        void checkLoginStatus(parsed.code);
      } else {
        window.sessionStorage.removeItem("bh_login_pending");
      }
    } catch {
      // ignore storage errors
    }
  }, [checkLoginStatus]);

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
              onAuthRef.current(res.externalAuthId, !res.registered);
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

  async function handleVerifyTelegramCode(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = manualCode.trim().toUpperCase();
    if (!trimmed) {
      setError("Masukkan kode 6 karakter dari bot Telegram.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const client = getConvexClient();
      const res = (await client.mutation(
        anyApi.dashboard.verifyTelegramLoginCode,
        { code: trimmed },
      )) as
        | { ok: true; externalAuthId: string; displayName?: string | null }
        | { ok: false; reason: string };
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      onAuthRef.current(res.externalAuthId, false);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Kode tidak valid atau sudah kedaluwarsa.",
      );
    } finally {
      setBusy(false);
    }
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <main className="flex min-h-dvh flex-col justify-center bg-paper px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/?landing=1"
            className="flex items-center gap-2.5 font-semibold text-ink no-underline tracking-tight"
          >
            <BrandMark size={20} />
            <span>BlancHealth</span>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            onClick={onToggleTheme}
            aria-label="Ubah tema terang atau gelap"
          >
            {theme === "light" ? <Moon strokeWidth={1.6} /> : <Sun strokeWidth={1.6} />}
            <span>{theme === "light" ? "Mode gelap" : "Mode terang"}</span>
          </Button>
        </div>

        <div className="grid items-center gap-10 md:grid-cols-12">
          {/* Left editorial summary */}
          <section className="hidden md:block md:col-span-6 space-y-5 pr-4">
            <h1 className="text-2xl lg:text-3xl font-semibold tracking-tight text-ink">
              Asisten kesehatan pribadi yang menjaga data Anda tetap di server Anda.
            </h1>
            <ul className="space-y-3 text-sm text-ink-2">
              <li className="flex items-start gap-2.5">
                <CheckCircle2
                  size={17}
                  strokeWidth={1.75}
                  className="mt-0.5 shrink-0 text-accent"
                />
                <span>
                  Catatan makanan, tidur, langkah, dan berat badan tersimpan di SQLite VPS pribadi.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2
                  size={17}
                  strokeWidth={1.75}
                  className="mt-0.5 shrink-0 text-accent"
                />
                <span>
                  Kunci API Gemini dienkripsi di browser sebelum dikirim. Tidak pernah terlihat kembali.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2
                  size={17}
                  strokeWidth={1.75}
                  className="mt-0.5 shrink-0 text-accent"
                />
                <span>
                  Satu dashboard untuk mengatur Telegram, WhatsApp, LINE, dan perangkat wearable.
                </span>
              </li>
            </ul>
          </section>

          {/* Login card */}
          <Surface className="md:col-span-6 space-y-5">
            <h2 className="text-xl font-semibold tracking-tight text-ink">
              Masuk ke BlancHealth
            </h2>

            {error && (
              <Alert variant="danger" role="alert">
                {error}
              </Alert>
            )}

            {step === "idle" && (
              <div className="space-y-4">
                <form onSubmit={handleVerifyTelegramCode} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="telegram-code-input">
                      Kode masuk dari Telegram
                    </Label>
                    <p className="text-xs text-muted">
                      Kirim <code>/login</code> ke{" "}
                      <a
                        href={`https://t.me/${botUsername}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-rule-strong underline-offset-4 hover:text-ink"
                      >
                        @{botUsername}
                      </a>{" "}
                      lalu masukkan kodenya di sini:
                    </p>
                    <Input
                      id="telegram-code-input"
                      type="text"
                      inputMode="text"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={manualCode}
                      onChange={(e) =>
                        setManualCode(e.target.value.toUpperCase())
                      }
                      placeholder="Contoh: A7K9M2"
                      className="font-mono tracking-wider"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="default"
                    disabled={busy || manualCode.trim().length < 4}
                    className="w-full"
                  >
                    {busy ? "Memverifikasi…" : "Masuk dengan Kode"}
                  </Button>
                </form>

                <div className="flex items-center gap-3 text-xs text-muted">
                  <span className="h-px flex-1 bg-rule" />
                  <span>atau</span>
                  <span className="h-px flex-1 bg-rule" />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={handleStartTelegramLogin}
                  >
                    <Send />
                    <span>Tautan Telegram</span>
                  </Button>
                  <Button variant="secondary" onClick={onEnterDemo}>
                    Buka Demo
                  </Button>
                </div>
              </div>
            )}

            {step === "waiting" && (
              <div className="space-y-4">
                <p className="text-sm text-ink-2">
                  Buka Telegram dan kirim{" "}
                  <code className="font-semibold text-ink">/login {loginCode}</code>{" "}
                  atau tekan tombol di bawah:
                </p>
                <Well className="text-center py-5">
                  <div className="font-mono text-3xl font-semibold text-ink tracking-widest bh-num">
                    {loginCode}
                  </div>
                  <div className="mt-1.5 font-mono text-xs text-muted bh-num">
                    Berlaku {mm}:{ss}
                  </div>
                </Well>
                <Button variant="default" asChild className="w-full">
                  <a
                    href={`https://t.me/${botUsername}?start=login_${loginCode}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink />
                    <span>Buka Telegram</span>
                  </a>
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => void checkLoginStatus(loginCode)}
                  >
                    Cek Status
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      window.sessionStorage.removeItem("bh_login_pending");
                      setLoginCode("");
                      setStep("idle");
                    }}
                  >
                    Batal
                  </Button>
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
                <Button
                  variant="default"
                  disabled={busy}
                  onClick={handleStartTelegramLogin}
                  className="w-full"
                >
                  {busy ? "Menyiapkan kode…" : "Buat kode baru"}
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setError(null);
                      setStep("idle");
                    }}
                  >
                    Kembali
                  </Button>
                  <Button variant="secondary" onClick={onEnterDemo}>
                    Buka Demo
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-center gap-5 border-t border-rule pt-4 text-xs text-muted">
              <Link
                href="/?landing=1"
                className="no-underline hover:text-ink hover:underline underline-offset-4"
              >
                Beranda Situs
              </Link>
              <Link
                href="/privacy"
                className="no-underline hover:text-ink hover:underline underline-offset-4"
              >
                Kebijakan Privasi
              </Link>
              <Link
                href="/admin"
                className="no-underline hover:text-ink hover:underline underline-offset-4"
              >
                Admin
              </Link>
            </div>
          </Surface>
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
  const [copiedPair, setCopiedPair] = useState(false);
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
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4 py-10">
      <Surface className="w-full max-w-xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-ink">
            Siapkan BlancHealth Anda
          </h1>
          <span className="font-mono text-xs text-muted bh-num">
            Langkah {step} / 4
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-1.5 rounded-full transition-colors"
              style={{
                background:
                  n <= step ? "var(--color-accent)" : "var(--data-track)",
              }}
            />
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-ink">
              1. Persetujuan privasi
            </h2>
            <p className="text-sm text-ink-2 leading-relaxed">
              Data makanan, tidur, dan berat badan disimpan di SQLite server pribadi. Pesan WhatsApp dan LINE transit sementara di cloud lalu dihapus setelah diproses. Foto makanan dikirim ke Gemini untuk estimasi nutrisi.
            </p>
            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={agreeLocal}
                onChange={(e) => setAgreeLocal(e.target.checked)}
                className="mt-1"
              />
              <span>
                Saya memahami penyimpanan data lokal di server pribadi dan transit sementara pada kanal webhook.
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={agreeGemini}
                onChange={(e) => setAgreeGemini(e.target.checked)}
                className="mt-1"
              />
              <span>
                Saya setuju analisis makanan dan pertanyaan wellness diproses menggunakan Gemini API key saya.
              </span>
            </label>
            <Button
              variant="default"
              disabled={!agreeLocal || !agreeGemini}
              onClick={() => setStep(2)}
              className="w-full"
            >
              Setuju dan lanjut
            </Button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-ink">
              2. Hubungkan kanal chat
            </h2>
            <Well className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink">Telegram</span>
                <Badge variant="ok">Aktif</Badge>
              </div>
              <p className="text-xs text-ink-2">
                Kirim perintah ini ke bot Telegram Anda:
              </p>
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-sm font-semibold text-ink">
                  /link {pairCode}
                </code>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(`/link ${pairCode}`);
                    setCopiedPair(true);
                    setTimeout(() => setCopiedPair(false), 1800);
                  }}
                >
                  {copiedPair ? <Check /> : <Clipboard />}
                  <span>{copiedPair ? "Tersalin" : "Salin"}</span>
                </Button>
              </div>
            </Well>
            <div className="grid grid-cols-2 gap-3">
              <Well className="flex items-center justify-between">
                <span className="text-sm text-ink-2">WhatsApp</span>
                <Badge variant="neutral">Segera</Badge>
              </Well>
              <Well className="flex items-center justify-between">
                <span className="text-sm text-ink-2">LINE</span>
                <Badge variant="neutral">Segera</Badge>
              </Well>
            </div>
            <div className="flex justify-between gap-3 pt-1">
              <Button variant="secondary" onClick={() => setStep(1)}>
                Kembali
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  setPairCode("BH-8K4M2P");
                  setStep(3);
                }}
              >
                Lanjut
              </Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <form onSubmit={handleSaveGemini} className="space-y-4">
            <h2 className="text-base font-semibold text-ink">
              3. Kunci API Gemini (BYOK)
            </h2>
            <p className="text-sm text-ink-2">
              Kunci dienkripsi di browser Anda. Kunci tidak pernah ditampilkan kembali setelah disimpan.
            </p>
            {error && (
              <Alert variant="danger" role="alert">
                {error}
              </Alert>
            )}
            {secretState === "valid" ? (
              <Well className="flex items-center justify-between">
                <code className="font-mono text-sm text-ink">{maskedKey}</code>
                <Badge variant="ok">Kunci valid. Siap dipakai.</Badge>
              </Well>
            ) : (
              <Input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIza..."
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="secondary" onClick={() => setStep(2)}>
                Kembali
              </Button>
              <div className="flex gap-2">
                {secretState !== "valid" && (
                  <Button
                    type="submit"
                    variant="default"
                    disabled={secretState === "saving" || secretState === "validating"}
                  >
                    {secretState === "saving"
                      ? "Menyimpan…"
                      : secretState === "validating"
                        ? "Memvalidasi…"
                        : "Simpan dan Validasi"}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setStep(4)}>
                  {secretState === "valid" ? "Lanjut" : "Lewati"}
                </Button>
              </div>
            </div>
          </form>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-ink">
              4. Hubungkan perangkat wearable
            </h2>
            <p className="text-sm text-ink-2">
              Pilih perangkat untuk menyinkronkan tidur, langkah, dan berat badan. Anda juga dapat mengaturnya nanti di tab Perangkat.
            </p>
            <div className="divide-y divide-rule rounded-well border border-rule bg-paper">
              {["Google Health / Fitbit", "Whoop", "Garmin (agregator)"].map(
                (name) => (
                  <div
                    key={name}
                    className="flex items-center justify-between px-3.5 py-3"
                  >
                    <div className="flex items-center gap-2.5 text-sm font-medium text-ink">
                      <Smartphone size={16} className="text-accent" />
                      <span>{name}</span>
                    </div>
                    <Button variant="secondary" size="sm" onClick={onComplete}>
                      Hubungkan
                    </Button>
                  </div>
                ),
              )}
            </div>
            <div className="flex justify-between pt-2">
              <Button variant="secondary" onClick={() => setStep(3)}>
                Kembali
              </Button>
              <Button variant="default" onClick={onComplete}>
                Selesai dan Buka Beranda
              </Button>
            </div>
          </div>
        )}
      </Surface>
    </main>
  );
}
