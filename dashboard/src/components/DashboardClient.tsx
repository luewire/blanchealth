"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  Clipboard,
  Download,
  Home,
  KeyRound,
  LogOut,
  MessageSquare,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Target,
  Trash2,
  Watch,
} from "lucide-react";
import { anyApi } from "convex/server";
import {
  DashboardState,
  getConvexClient,
  getRealtimeConvexClient,
} from "@/lib/convexClient";
import { maskSecret, sealSecretForVps } from "@/lib/crypto";
import { LoginScreen, OnboardingWizard } from "@/components/AuthOnboarding";
import {
  CalorieBarChart,
  DotMatrixTrend,
  ProgressRing,
  Sparkline,
  StripedProgressBar,
} from "@/components/DataViz";
import { BentoCard } from "@/components/ui/BentoCard";
import { MetricTile } from "@/components/ui/MetricTile";
import { SegmentedActions } from "@/components/ui/SegmentedTabs";

type TabKey = "beranda" | "perangkat" | "kanal" | "target" | "akun";

const STORAGE_KEY = "blanchealth_auth_id";
const THEME_KEY = "blanchealth_theme_v2";
const ONBOARDED_KEY = "blanchealth_onboarded";

const DEMO_MEALS = [
  { name: "Nasi goreng ayam", portion: "1 piring", kcal: 520, protein: 24, carbs: 62, fat: 18 },
  { name: "Soto ayam", portion: "1 mangkuk", kcal: 310, protein: 22, carbs: 28, fat: 11 },
  { name: "Es teh manis", portion: "1 gelas", kcal: 90, protein: 0, carbs: 22, fat: 0 },
];

const DEMO_STATE: DashboardState = {
  user: {
    _id: "demo-user",
    externalAuthId: "demo",
    displayName: "Budi Santoso",
    timezone: "Asia/Jakarta",
    primaryChannel: "telegram",
  },
  settings: {
    timezone: "Asia/Jakarta",
    dailyReportEnabled: true,
    dailyReportHour: 21,
    quietHoursStart: 22,
    quietHoursEnd: 6,
    targetCalories: 2000,
    targetProteinGrams: 90,
    targetWaterMl: 2000,
    sourcePriorities: [
      { metric: "sleep", provider: "whoop", rank: 1 },
      { metric: "sleep", provider: "google_health", rank: 2 },
      { metric: "steps", provider: "google_health", rank: 1 },
      { metric: "steps", provider: "garmin_agg", rank: 2 },
      { metric: "weight", provider: "google_health", rank: 1 },
      { metric: "weight", provider: "manual", rank: 2 },
    ],
  },
  identities: [
    { _id: "id-1", channel: "telegram", externalId: "@budisantoso", linkedAt: Date.now() },
  ],
  connections: [
    { _id: "c1", provider: "google_health", state: "connected", lastSyncAt: Date.now() - 12 * 60 * 1000 },
    { _id: "c2", provider: "whoop", state: "connected", lastSyncAt: Date.now() - 35 * 60 * 1000 },
    { _id: "c3", provider: "garmin_agg", state: "disconnected" },
  ],
  geminiSecret: {
    masked: "AIza••••x9f2",
    status: "valid",
    keyVersion: 1,
    updatedAt: Date.now(),
  },
  recentCommands: [],
  summaries: [
    { localDate: "2026-11-30", caloriesKcal: 1840, proteinGrams: 82, carbsGrams: 210, fatGrams: 58, waterMl: 1750, sleepMinutes: 420, steps: 6890, weightKg: 68.7 },
    { localDate: "2026-12-01", caloriesKcal: 2050, proteinGrams: 94, carbsGrams: 230, fatGrams: 64, waterMl: 2100, sleepMinutes: 445, steps: 8120, weightKg: 68.6 },
    { localDate: "2026-12-02", caloriesKcal: 1760, proteinGrams: 78, carbsGrams: 195, fatGrams: 55, waterMl: 1800, sleepMinutes: 390, steps: 5400, weightKg: 68.7 },
    { localDate: "2026-12-03", caloriesKcal: 1920, proteinGrams: 88, carbsGrams: 215, fatGrams: 60, waterMl: 2000, sleepMinutes: 430, steps: 7900, weightKg: 68.5 },
    { localDate: "2026-12-04", caloriesKcal: 2140, proteinGrams: 96, carbsGrams: 240, fatGrams: 68, waterMl: 1900, sleepMinutes: 410, steps: 9100, weightKg: 68.5 },
    { localDate: "2026-12-05", caloriesKcal: 1880, proteinGrams: 85, carbsGrams: 205, fatGrams: 59, waterMl: 2200, sleepMinutes: 450, steps: 8340, weightKg: 68.4 },
    { localDate: "2026-12-06", caloriesKcal: 920, proteinGrams: 46, carbsGrams: 112, fatGrams: 29, waterMl: 1250, sleepMinutes: 408, steps: 7420, weightKg: 68.4, lightMinutes: 42, moderateMinutes: 24, vigorousMinutes: 8, activeZoneMinutes: 40, activityCaloriesKcal: 260, exercisesSummary: JSON.stringify([{ title: "Jalan Cepat", duration_minutes: 32, calories_kcal: 165, intensity: "Moderate" }]) },
  ],
  workerHeartbeat: {
    workerId: "vps-1",
    version: "0.1.0",
    uptimeSec: 86400,
    memoryBytes: 64 * 1024 * 1024,
    lastSeenAt: Date.now() - 18000,
  },
};

function workerBadge(lastSeenAt?: number) {
  if (!lastSeenAt) return { label: "Offline", cls: "bh-chip bh-chip--danger" };
  const age = (Date.now() - lastSeenAt) / 1000;
  if (age < 90) return { label: "Online", cls: "bh-chip bh-chip--ok" };
  if (age < 300) return { label: "Terlambat", cls: "bh-chip bh-chip--warn" };
  return { label: "Offline", cls: "bh-chip bh-chip--danger" };
}

const TIMEZONES = [
  "Asia/Jakarta",
  "Asia/Makassar",
  "Asia/Jayapura",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "America/New_York",
];

export default function DashboardClient() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [authReady, setAuthReady] = useState(false);
  const [authId, setAuthId] = useState<string>("");
  const [demoMode, setDemoMode] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [tab, setTab] = useState<TabKey>("beranda");

  const [state, setState] = useState<DashboardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Settings & Targets
  const [timezone, setTimezone] = useState("Asia/Jakarta");
  const [tzQuery, setTzQuery] = useState("");
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [dailyHour, setDailyHour] = useState(21);
  const [quietStart, setQuietStart] = useState(22);
  const [quietEnd, setQuietEnd] = useState(6);
  const [primaryChannel, setPrimaryChannel] = useState<"telegram" | "whatsapp" | "line">("telegram");
  const [targetCalories, setTargetCalories] = useState(2000);
  const [targetProtein, setTargetProtein] = useState(90);
  const [targetWater, setTargetWater] = useState(2000);

  // Source priorities per metric
  const [sleepOrder, setSleepOrder] = useState(["google_health", "whoop", "garmin_agg"]);
  const [stepsOrder, setStepsOrder] = useState(["google_health", "garmin_agg"]);
  const [weightOrder, setWeightOrder] = useState(["google_health", "whoop", "manual"]);

  // Secret store
  const [geminiInput, setGeminiInput] = useState("");
  const [editingSecret, setEditingSecret] = useState(false);
  const [secretBusy, setSecretBusy] = useState(false);

  // Pairing & delete confirmation
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [quickWeight, setQuickWeight] = useState("");

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_KEY) as "light" | "dark" | null;
    if (savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      document.documentElement.setAttribute("data-theme", "light");
    }
    const params = new URLSearchParams(window.location.search);
    const savedAuth = window.localStorage.getItem(STORAGE_KEY);
    if (params.get("demo") === "1") {
      window.sessionStorage.setItem("blanchealth_demo", "1");
      setDemoMode(true);
      setState(DEMO_STATE);
      setLoading(false);
    } else if (savedAuth) {
      setAuthId(savedAuth);
      try {
        const cached = window.localStorage.getItem(`blanchealth_cache_${savedAuth}`);
        if (cached) {
          const parsed = JSON.parse(cached) as DashboardState;
          if (parsed?.user) {
            setState(parsed);
            setLoading(false);
          }
        }
      } catch {
        // ignore cache parse errors
      }
    } else if (window.sessionStorage.getItem("blanchealth_demo") === "1") {
      setDemoMode(true);
      setState(DEMO_STATE);
      setLoading(false);
    } else {
      setLoading(false);
    }
    setAuthReady(true);
    const t = params.get("tab") as TabKey | null;
    if (t && ["beranda", "perangkat", "kanal", "target", "akun"].includes(t)) {
      setTab(t);
    }
    const oauthStatus = params.get("oauth");
    const oauthProvider = params.get("provider");
    if (oauthStatus === "verifying") {
      setTab("perangkat");
      setNotice(`Menyelesaikan otorisasi ${oauthProvider ?? "perangkat"} dengan server pribadi…`);
      window.history.replaceState({}, "", "/app?tab=perangkat");
    } else if (oauthStatus === "failed") {
      setTab("perangkat");
      const reason = params.get("reason") ?? "dibatalkan";
      setError(`Otorisasi ${oauthProvider ?? "perangkat"} gagal (${reason}).`);
      window.history.replaceState({}, "", "/app?tab=perangkat");
    }
  }, []);

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    window.localStorage.setItem(THEME_KEY, next);
    document.documentElement.setAttribute("data-theme", next);
  }

  function switchTab(next: TabKey) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url.toString());
  }

  const refreshState = useCallback(async (id: string, isDemo: boolean) => {
    if (isDemo) {
      setState(DEMO_STATE);
      return;
    }
    if (!id) return;
    setLoading(true);
    try {
      const client = getConvexClient();
      const data = (await client.query(anyApi.dashboard.getDashboardState, {
        externalAuthId: id,
      })) as DashboardState | null;
      setState(data);
      if (!data) {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(`blanchealth_cache_${id}`);
        setAuthId("");
        return;
      }
      try {
        window.localStorage.setItem(`blanchealth_cache_${id}`, JSON.stringify(data));
      } catch {
        // ignore quota errors
      }
      if (data?.settings) {
        setTimezone(data.settings.timezone);
        setDailyEnabled(data.settings.dailyReportEnabled);
        setDailyHour(data.settings.dailyReportHour);
        if (data.settings.quietHoursStart !== undefined) setQuietStart(data.settings.quietHoursStart);
        if (data.settings.quietHoursEnd !== undefined) setQuietEnd(data.settings.quietHoursEnd);
        if (data.settings.targetCalories) setTargetCalories(data.settings.targetCalories);
        if (data.settings.targetProteinGrams) setTargetProtein(data.settings.targetProteinGrams);
        if (data.settings.targetWaterMl) setTargetWater(data.settings.targetWaterMl);
      }
      if (data?.user.primaryChannel) setPrimaryChannel(data.user.primaryChannel);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authId && !demoMode) return;
    if (demoMode) {
      setState(DEMO_STATE);
      return;
    }
    refreshState(authId, false);
    const rt = getRealtimeConvexClient();
    if (!rt) return;
    const unsubscribe = rt.onUpdate(
      anyApi.dashboard.getDashboardState,
      { externalAuthId: authId },
      (data: DashboardState | null) => {
        setState(data);
        if (!data) {
          window.localStorage.removeItem(STORAGE_KEY);
          window.localStorage.removeItem(`blanchealth_cache_${authId}`);
          setAuthId("");
          return;
        }
        try {
          window.localStorage.setItem(`blanchealth_cache_${authId}`, JSON.stringify(data));
        } catch {
          // ignore quota errors
        }
        setLoading(false);
        if (data?.settings) {
          setTimezone(data.settings.timezone);
          setDailyEnabled(data.settings.dailyReportEnabled);
          setDailyHour(data.settings.dailyReportHour);
          if (data.settings.quietHoursStart !== undefined)
            setQuietStart(data.settings.quietHoursStart);
          if (data.settings.quietHoursEnd !== undefined)
            setQuietEnd(data.settings.quietHoursEnd);
          if (data.settings.targetCalories)
            setTargetCalories(data.settings.targetCalories);
          if (data.settings.targetProteinGrams)
            setTargetProtein(data.settings.targetProteinGrams);
          if (data.settings.targetWaterMl)
            setTargetWater(data.settings.targetWaterMl);
        }
        if (data?.user.primaryChannel) setPrimaryChannel(data.user.primaryChannel);
      },
    );
    return () => unsubscribe();
  }, [authId, demoMode, refreshState]);

  async function saveSettings(customNotice?: string) {
    setError(null);
    setNotice(null);
    const priorities = [
      ...sleepOrder.map((p, idx) => ({ metric: "sleep", provider: p, rank: idx + 1 })),
      ...stepsOrder.map((p, idx) => ({ metric: "steps", provider: p, rank: idx + 1 })),
      ...weightOrder.map((p, idx) => ({ metric: "weight", provider: p, rank: idx + 1 })),
    ];
    if (demoMode) {
      setNotice(customNotice ?? "Perubahan disimpan (pratinjau demo).");
      return;
    }
    try {
      const client = getConvexClient();
      await client.mutation(anyApi.dashboard.updateSettings, {
        externalAuthId: authId,
        timezone,
        dailyReportEnabled: dailyEnabled,
        dailyReportHour: Number(dailyHour),
        quietHoursStart: Number(quietStart),
        quietHoursEnd: Number(quietEnd),
        targetCalories: Number(targetCalories),
        targetProteinGrams: Number(targetProtein),
        targetWaterMl: Number(targetWater),
        sourcePriorities: priorities,
      });
      setNotice(
        customNotice ??
          "Pengaturan masuk antrean sinkronisasi. Server pribadi akan menerapkannya dalam beberapa detik.",
      );
      await refreshState(authId, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan pengaturan.");
    }
  }

  async function handleSaveGeminiKey(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const raw = geminiInput.trim();
    if (!raw) return;
    setSecretBusy(true);
    try {
      if (demoMode) {
        const masked = maskSecret(raw);
        setState((prev) =>
          prev
            ? {
                ...prev,
                geminiSecret: {
                  masked,
                  status: "valid",
                  keyVersion: 1,
                  updatedAt: Date.now(),
                },
              }
            : prev,
        );
        setGeminiInput("");
        setEditingSecret(false);
        setNotice("Kunci valid. Siap dipakai.");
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
      setGeminiInput("");
      setEditingSecret(false);
      const client = getConvexClient();
      await client.mutation(anyApi.dashboard.storeSecret, {
        externalAuthId: authId,
        ciphertextB64,
        keyVersion: Number(process.env.NEXT_PUBLIC_VPS_KEY_VERSION ?? "1"),
        masked,
      });
      setNotice("Menyimpan dan memvalidasi kunci di server pribadi…");
      await refreshState(authId, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan kunci.");
    } finally {
      setSecretBusy(false);
    }
  }

  async function handleConnectProvider(providerId: string) {
    setError(null);
    setNotice(null);
    if (demoMode) {
      setNotice(`Koneksi ${providerId} disimulasikan pada mode demo.`);
      return;
    }

    const clientIds: Record<string, string | undefined> = {
      google_health:
        process.env.NEXT_PUBLIC_GOOGLE_HEALTH_CLIENT_ID ??
        state?.workerHeartbeat?.googleHealthClientId,
      whoop: process.env.NEXT_PUBLIC_WHOOP_CLIENT_ID,
      garmin_agg: process.env.NEXT_PUBLIC_GARMIN_CLIENT_ID,
    };
    const clientId = clientIds[providerId];
    if (!clientId) {
      if (providerId === "google_health") {
        setError(
          "OAuth web Google Health belum dikonfigurasi (NEXT_PUBLIC_GOOGLE_HEALTH_CLIENT_ID belum diisi). Gunakan perintah /connect_health langsung di @blanchealthbot untuk menghubungkan.",
        );
      } else {
        setError(
          `Integrasi OAuth ${providerId} belum dikonfigurasi di environment dashboard.`,
        );
      }
      return;
    }

    try {
      const oauthState =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const redirectUri = `${window.location.origin}/api/oauth/${providerId}/callback`;
      const client = getConvexClient();
      const { codeChallenge } = (await client.mutation(
        anyApi.dashboard.startOAuthSession,
        {
          externalAuthId: authId,
          provider: providerId,
          state: oauthState,
          redirectUri,
        },
      )) as { codeChallenge: string };
      if (providerId === "google_health") {
        const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set(
          "scope",
          "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly https://www.googleapis.com/auth/googlehealth.sleep.readonly https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
        );
        authUrl.searchParams.set("access_type", "offline");
        authUrl.searchParams.set("prompt", "consent");
        authUrl.searchParams.set("state", oauthState);
        authUrl.searchParams.set("code_challenge", codeChallenge);
        authUrl.searchParams.set("code_challenge_method", "S256");
        window.location.href = authUrl.toString();
      } else if (providerId === "whoop") {
        const authUrl = new URL("https://api.prod.whoop.com/oauth/oauth2/auth");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("scope", "offline read:recovery read:sleep read:body_measurement");
        authUrl.searchParams.set("state", oauthState);
        window.location.href = authUrl.toString();
      } else {
        setError(`OAuth redirect untuk ${providerId} belum tersedia.`);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Gagal memulai sesi OAuth perangkat.",
      );
    }
  }

  async function handleEnqueueCommand(
    type:
      | "sync_now"
      | "disconnect_provider"
      | "delete_user_data"
      | "log_water"
      | "log_weight",
    payload: Record<string, unknown>,
  ) {
    setError(null);
    setNotice(null);
    if (demoMode) {
      setNotice(`Aksi ${type} disimulasikan pada mode demo.`);
      return;
    }
    try {
      const client = getConvexClient();
      await client.mutation(anyApi.dashboard.enqueueCommand, {
        externalAuthId: authId,
        type,
        payloadJson: JSON.stringify(payload),
        idempotencyKey: `${type}:${authId}:${Date.now()}`,
      });
      setNotice("Permintaan masuk antrean server pribadi.");
      await refreshState(authId, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengirim perintah.");
    }
  }

  function moveItem(
    list: string[],
    setter: (next: string[]) => void,
    idx: number,
    dir: -1 | 1,
  ) {
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const copy = [...list];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setter(copy);
  }

  const todaySummary = useMemo(() => {
    const list = state?.summaries ?? [];
    return list[list.length - 1] ?? null;
  }, [state]);

  const latestSleepSummary = useMemo(() => {
    if (todaySummary?.sleepMinutes && todaySummary.sleepMinutes > 0) {
      return todaySummary;
    }
    const list = state?.summaries ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      if ((list[i].sleepMinutes ?? 0) > 0) return list[i];
    }
    return null;
  }, [state, todaySummary]);

  const healthSuggestion = useMemo(() => {
    const list = state?.summaries ?? [];
    const latestWeight = [...list].reverse().find((s) => typeof s.weightKg === "number")?.weightKg;
    const stepRows = list.filter((s) => typeof s.steps === "number");
    const avgSteps =
      stepRows.length > 0
        ? Math.round(stepRows.reduce((acc, s) => acc + (s.steps ?? 0), 0) / stepRows.length)
        : 0;

    if (!latestWeight) return null;
    const water = Math.min(4000, Math.max(1000, Math.round((latestWeight * 30) / 50) * 50));
    const protein = Math.min(220, Math.max(40, Math.round((latestWeight * 1.3) / 5) * 5));
    const rawCal = latestWeight * 24 + (avgSteps / 1000) * 35;
    const calories = Math.min(3500, Math.max(1200, Math.round(rawCal / 50) * 50));
    return { latestWeight, avgSteps, calories, protein, water };
  }, [state]);

  const filteredTimezones = useMemo(() => {
    const q = tzQuery.trim().toLowerCase();
    return q ? TIMEZONES.filter((t) => t.toLowerCase().includes(q)) : TIMEZONES;
  }, [tzQuery]);

  const handleAuthenticated = useCallback((id: string, isNew: boolean) => {
    window.localStorage.setItem(STORAGE_KEY, id);
    setLoading(true);
    setAuthId(id);
    setNeedsOnboarding(isNew);
  }, []);

  if (!authReady) {
    return (
      <main className="bh-main space-y-4">
        <div className="bh-skeleton h-10 w-48" />
        <div className="grid gap-4 md:grid-cols-3">
          <div className="bh-skeleton h-32" />
          <div className="bh-skeleton h-32" />
          <div className="bh-skeleton h-32" />
        </div>
      </main>
    );
  }

  if (!authId && !demoMode) {
    return (
      <LoginScreen
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={handleAuthenticated}
        onEnterDemo={() => {
          window.sessionStorage.setItem("blanchealth_demo", "1");
          setDemoMode(true);
          setState(DEMO_STATE);
          if (!window.localStorage.getItem(ONBOARDED_KEY)) {
            setNeedsOnboarding(true);
          }
        }}
      />
    );
  }

  if (needsOnboarding) {
    return (
      <OnboardingWizard
        authId={authId}
        demoMode={demoMode}
        onComplete={() => {
          window.localStorage.setItem(ONBOARDED_KEY, "1");
          setNeedsOnboarding(false);
        }}
      />
    );
  }

  if (loading && !state) {
    return (
      <main className="bh-main space-y-4">
        <div className="bh-skeleton h-10 w-48" />
        <div className="grid gap-4 md:grid-cols-3">
          <div className="bh-skeleton h-32" />
          <div className="bh-skeleton h-32" />
          <div className="bh-skeleton h-32" />
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="bh-main">
        <div className="bh-card space-y-3">
          <h1 className="text-xl font-semibold">Tidak dapat memuat data</h1>
          <p className="text-sm text-ink-2">
            {error ?? "Sesi Anda tidak ditemukan."}
          </p>
          <button
            type="button"
            onClick={() => {
              window.localStorage.removeItem(STORAGE_KEY);
              window.sessionStorage.removeItem("blanchealth_demo");
              setAuthId("");
              setDemoMode(false);
            }}
            className="bh-btn bh-btn--primary"
          >
            Kembali ke halaman masuk
          </button>
        </div>
      </main>
    );
  }

  const badge = workerBadge(state.workerHeartbeat?.lastSeenAt);
  const weightSeries = state.summaries
    .map((s) => s.weightKg)
    .filter((v): v is number => typeof v === "number");

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: "beranda", label: "Beranda", icon: <Home size={18} strokeWidth={1.5} /> },
    { key: "perangkat", label: "Perangkat", icon: <Watch size={18} strokeWidth={1.5} /> },
    { key: "kanal", label: "Kanal", icon: <MessageSquare size={18} strokeWidth={1.5} /> },
    { key: "target", label: "Target", icon: <Target size={18} strokeWidth={1.5} /> },
    { key: "akun", label: "Akun", icon: <KeyRound size={18} strokeWidth={1.5} /> },
  ];

  return (
    <div className="bh-app">
      {/* Top horizontal pill navigation */}
      <header className="bh-topbar">
        <div className="bh-topbar-inner">
          <div className="flex items-center gap-2 font-semibold text-ink shrink-0">
            <ShieldCheck size={20} color="var(--accent-main)" strokeWidth={1.75} />
            <span>BlancHealth</span>
          </div>

          <nav aria-label="Menu utama" className="bh-pill-nav">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-current={tab === item.key ? "page" : undefined}
                onClick={() => switchTab(item.key)}
                className="bh-pill-item"
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span role="status" className={`${badge.cls} hidden sm:inline-flex`}>
              <Activity size={13} strokeWidth={1.75} />
              <span>{badge.label}</span>
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
              className="bh-btn !px-2.5 !py-2"
            >
              {theme === "light" ? <Moon size={16} strokeWidth={1.75} /> : <Sun size={16} strokeWidth={1.75} />}
            </button>
            {confirmLogout ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    window.localStorage.removeItem(STORAGE_KEY);
                    window.sessionStorage.removeItem("blanchealth_demo");
                    setConfirmLogout(false);
                    setAuthId("");
                    setDemoMode(false);
                    setState(null);
                  }}
                  className="bh-btn bh-btn--primary !py-1.5 !px-3 text-xs"
                >
                  Ya, Keluar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLogout(false)}
                  className="bh-btn !py-1.5 !px-2.5 text-xs"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                aria-label="Keluar"
                className="bh-btn !px-3 !py-2 text-xs"
              >
                <LogOut size={15} strokeWidth={1.75} />
                <span className="hidden sm:inline">Keluar</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="bh-main space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">
              {tab === "beranda" && "Ringkasan Hari Ini"}
              {tab === "perangkat" && "Perangkat dan Sinkronisasi"}
              {tab === "kanal" && "Kanal dan Notifikasi"}
              {tab === "target" && "Target Kesehatan"}
              {tab === "akun" && "Keamanan dan Privasi"}
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              {demoMode
                ? "Pratinjau data contoh"
                : tab === "beranda"
                  ? new Intl.DateTimeFormat("id-ID", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    }).format(new Date())
                  : `${state.user.displayName ?? "Akun"} (Server pribadi terhubung)`}
            </p>
          </div>
          <div className="flex items-center gap-2 sm:hidden">
            <span role="status" className={badge.cls}>
              <Activity size={13} strokeWidth={1.75} />
              <span>{badge.label}</span>
            </span>
          </div>
        </div>

        {notice && (
          <div role="status" className="bh-alert bh-alert--ok">
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="bh-alert bh-alert--danger">
            <span>{error}</span>
          </div>
        )}

        {/* SCREEN 3: BERANDA */}
        {tab === "beranda" && (() => {
          const kcalNow = Math.round(todaySummary?.caloriesKcal ?? 0);
          const proteinNow = Math.round(todaySummary?.proteinGrams ?? 0);
          const waterNow = Math.round(todaySummary?.waterMl ?? 0);
          const stepsNow = todaySummary?.steps ?? 0;
          const sleepMin = latestSleepSummary?.sleepMinutes;
          const light = todaySummary?.lightMinutes ?? 0;
          const moderate = todaySummary?.moderateMinutes ?? 0;
          const vigorous = todaySummary?.vigorousMinutes ?? 0;
          const azm =
            todaySummary?.activeZoneMinutes ?? moderate + vigorous * 2;
          const totalMins = Math.max(1, light + moderate + vigorous);
          const actKcal = Math.round(todaySummary?.activityCaloriesKcal ?? 0);
          const boostMl =
            stepsNow >= 10000 || vigorous >= 15
              ? 500
              : stepsNow >= 8000 || moderate >= 20
                ? 300
                : 0;
          const waterGoal = targetWater + boostMl;
          const remKcal = Math.max(0, targetCalories - kcalNow);
          const remProtein = Math.max(0, targetProtein - proteinNow);
          const remWater = Math.max(0, waterGoal - waterNow);
          const ghConn = state.connections.find((c) => c.provider === "google_health");
          const ghOk = ghConn?.state === "connected";
          const kcalPct = Math.round((kcalNow / Math.max(1, targetCalories)) * 100);

          let exercises: Array<{
            title: string;
            duration_minutes: number;
            calories_kcal?: number;
            intensity: string;
          }> = [];
          if (todaySummary?.exercisesSummary) {
            try {
              const parsed = JSON.parse(todaySummary.exercisesSummary);
              if (Array.isArray(parsed)) exercises = parsed;
            } catch {
              // ignore malformed json
            }
          }
          const hasActivity =
            light > 0 || moderate > 0 || vigorous > 0 || azm > 0 || exercises.length > 0;

          const latestWeight =
            todaySummary?.weightKg ??
            [...state.summaries]
              .reverse()
              .find((s) => typeof s.weightKg === "number")?.weightKg;

          const recent7 = state.summaries.slice(-7);
          const stepValues = recent7.map((s) => s.steps ?? 0);
          const stepLabels = recent7.map((s) => {
            const d = new Date(`${s.localDate}T00:00:00`);
            return Number.isNaN(d.getTime())
              ? s.localDate.slice(5)
              : new Intl.DateTimeFormat("id-ID", { weekday: "short" }).format(d);
          });
          let peakDay: string | undefined;
          if (stepValues.length > 0) {
            const maxVal = Math.max(...stepValues);
            if (maxVal > 0) {
              const idx = stepValues.indexOf(maxVal);
              peakDay = `Puncak: ${stepLabels[idx] ?? ""}`;
            }
          }

          const topFocus =
            azm === 0 && stepsNow < 3000
              ? "Jalan kaki ringan 15–20 menit atau mulai sesi Moderate untuk membuka zona aktif hari ini."
              : sleepMin && sleepMin < 360 && vigorous >= 15
                ? "Tidur singkat setelah latihan intens — utamakan protein dan istirahat lebih awal malam ini."
                : remProtein > 25
                  ? `Prioritaskan sumber protein (+${remProtein} g lagi) agar pemulihan aktivitas tetap optimal.`
                  : remWater > 500
                    ? `Kejar hidrasi ${remWater.toLocaleString("id-ID")} ml lagi agar keseimbangan cairan terjaga.`
                    : "Ritme nutrisi, aktivitas, dan hidrasi Anda hari ini sudah seimbang — pertahankan.";

          return (
            <div className="space-y-4">
              {/* Row 1: 7-col Main Chart & Quick Log + 5-col Target Harian */}
              <div className="grid gap-4 lg:grid-cols-12">
                <BentoCard
                  title="Asupan & Tren 7 Hari"
                  subtitle="Ringkasan kalori harian dan catatan cepat"
                  className="lg:col-span-7 flex flex-col justify-between"
                  action={
                    <span className="bh-chip">
                      Target {targetCalories.toLocaleString("id-ID")} kkal
                    </span>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 border-b border-rule pb-4 sm:grid-cols-4">
                    <div>
                      <div className="text-xs text-muted">Kalori</div>
                      <div className="mt-1 bh-mono text-lg font-semibold text-ink">
                        {kcalNow.toLocaleString("id-ID")}
                        <span className="ml-1 text-xs font-normal text-muted">kkal</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-muted">Protein</div>
                      <div className="mt-1 bh-mono text-lg font-semibold text-ink">
                        {proteinNow}
                        <span className="ml-1 text-xs font-normal text-muted">g</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-muted">Air</div>
                      <div className="mt-1 bh-mono text-lg font-semibold text-ink">
                        {waterNow.toLocaleString("id-ID")}
                        <span className="ml-1 text-xs font-normal text-muted">ml</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-muted">Langkah</div>
                      <div className="mt-1 bh-mono text-lg font-semibold text-ink">
                        {stepsNow.toLocaleString("id-ID")}
                      </div>
                    </div>
                  </div>

                  <CalorieBarChart
                    days={recent7.map((s) => ({
                      date: s.localDate,
                      calories: s.caloriesKcal,
                    }))}
                    target={targetCalories}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-2 p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-1.5 text-xs font-medium text-muted">
                        Catat cepat
                      </span>
                      <SegmentedActions
                        items={[
                          {
                            key: "w250",
                            label: "+250 ml Air",
                            onClick: () => handleEnqueueCommand("log_water", { ml: 250 }),
                          },
                          {
                            key: "w500",
                            label: "+500 ml Air",
                            onClick: () => handleEnqueueCommand("log_water", { ml: 500 }),
                          },
                        ]}
                      />
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const kg = Number(quickWeight.replace(",", "."));
                        if (!Number.isFinite(kg) || kg < 20 || kg > 350) {
                          setError("Masukkan berat badan valid (20–350 kg).");
                          return;
                        }
                        setQuickWeight("");
                        void handleEnqueueCommand("log_weight", { kg });
                      }}
                      className="flex items-center gap-2"
                    >
                      <label htmlFor="quick-weight-input" className="sr-only">
                        Berat badan (kg)
                      </label>
                      <input
                        id="quick-weight-input"
                        type="text"
                        inputMode="decimal"
                        value={quickWeight}
                        onChange={(e) => setQuickWeight(e.target.value)}
                        placeholder="Berat (kg)"
                        className="bh-input w-24 !py-1.5 text-xs"
                      />
                      <button type="submit" className="bh-btn bh-btn--primary !py-1.5 !px-3 text-xs">
                        Simpan
                      </button>
                    </form>
                  </div>
                </BentoCard>

                <BentoCard
                  title="Target Harian"
                  subtitle="Capaian nutrisi dan hidrasi hari ini"
                  className="lg:col-span-5 flex flex-col justify-between"
                  action={<span className="bh-chip">{kcalPct}% tercapai</span>}
                >
                  <div className="flex items-baseline gap-2 pb-2">
                    <span className="bh-metric-value text-ink">
                      {kcalNow.toLocaleString("id-ID")}
                    </span>
                    <span className="text-sm text-muted">
                      / {targetCalories.toLocaleString("id-ID")} kkal
                    </span>
                  </div>

                  <div className="space-y-4">
                    <StripedProgressBar
                      label="Kalori"
                      value={kcalNow}
                      target={targetCalories}
                      unit="kkal"
                    />
                    <StripedProgressBar
                      label="Protein"
                      value={proteinNow}
                      target={targetProtein}
                      unit="g"
                    />
                    <StripedProgressBar
                      label="Hidrasi"
                      value={waterNow}
                      target={waterGoal}
                      unit="ml"
                    />
                  </div>
                </BentoCard>
              </div>

              {/* Row 2: 4-col Tidur & Berat + 4-col Aktivitas Fitbit + 4-col Rekomendasi */}
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-12">
                <BentoCard
                  title="Tidur & Berat"
                  subtitle="Pemulihan dan tren 7 hari"
                  className="lg:col-span-4 flex flex-col justify-between"
                >
                  <MetricTile
                    label="Tidur semalam"
                    value={
                      sleepMin
                        ? `${Math.floor(sleepMin / 60)} j ${sleepMin % 60} m`
                        : "Belum ada"
                    }
                    meta={
                      latestSleepSummary &&
                      latestSleepSummary.localDate !== todaySummary?.localDate
                        ? `${latestSleepSummary.localDate} (${latestSleepSummary.sleepSource ?? sleepOrder[0]})`
                        : `Sumber: ${latestSleepSummary?.sleepSource ?? sleepOrder[0]}`
                    }
                    className="!border-0 !bg-paper-2"
                  />
                  <MetricTile
                    label="Berat badan"
                    value={
                      latestWeight
                        ? `${latestWeight.toFixed(1).replace(".", ",")} kg`
                        : "-"
                    }
                    meta={
                      weightSeries.length >= 2
                        ? (() => {
                            const delta =
                              weightSeries[weightSeries.length - 1] - weightSeries[0];
                            const sign = delta > 0 ? "+" : "";
                            return `${sign}${delta.toFixed(1).replace(".", ",")} kg dalam 7 hari`;
                          })()
                        : "Tren 7 hari belum tersedia"
                    }
                    trailing={
                      <Sparkline
                        values={weightSeries}
                        label="Tren berat badan 7 hari"
                      />
                    }
                    className="!border-0 !bg-paper-2"
                  />
                </BentoCard>

                <BentoCard
                  title="Aktivitas Fitbit"
                  subtitle={`Target 30 AZM (Sumber: ${stepsOrder[0]})`}
                  className="lg:col-span-4 flex flex-col justify-between"
                  action={
                    <div className="flex items-baseline gap-1.5">
                      <span className="bh-mono text-lg font-semibold text-ink">{azm}</span>
                      <span className="text-xs text-muted">AZM</span>
                      {actKcal > 0 && (
                        <span className="bh-chip">{actKcal} kkal</span>
                      )}
                    </div>
                  }
                >
                  <DotMatrixTrend
                    values={stepValues}
                    labels={stepLabels}
                    peakLabel={peakDay}
                  />

                  <div className="h-2 w-full overflow-hidden rounded-full bg-paper-2 flex">
                    {hasActivity ? (
                      <>
                        {light > 0 && (
                          <div
                            style={{
                              width: `${(light / totalMins) * 100}%`,
                              background: "var(--data-fat)",
                            }}
                            title={`Ringan ${light} mnt`}
                          />
                        )}
                        {moderate > 0 && (
                          <div
                            style={{
                              width: `${(moderate / totalMins) * 100}%`,
                              background: "var(--data-carbs)",
                            }}
                            title={`Moderate ${moderate} mnt`}
                          />
                        )}
                        {vigorous > 0 && (
                          <div
                            style={{
                              width: `${(vigorous / totalMins) * 100}%`,
                              background: "var(--data-protein)",
                            }}
                            title={`Vigorous ${vigorous} mnt`}
                          />
                        )}
                      </>
                    ) : (
                      <div className="h-full w-0" />
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="bh-well !p-2.5">
                      <div className="text-muted">Ringan</div>
                      <div className="mt-0.5 bh-mono text-sm font-semibold text-ink">
                        {light} mnt
                      </div>
                    </div>
                    <div className="bh-well !p-2.5">
                      <div className="text-muted">Moderate</div>
                      <div className="mt-0.5 bh-mono text-sm font-semibold text-ink">
                        {moderate} mnt
                      </div>
                    </div>
                    <div className="bh-well !p-2.5">
                      <div className="text-muted">Vigorous</div>
                      <div className="mt-0.5 bh-mono text-sm font-semibold text-ink">
                        {vigorous} mnt
                      </div>
                    </div>
                  </div>

                  {exercises.length > 0 && (
                    <ul className="divide-y divide-rule text-xs pt-1">
                      {exercises.map((ex, i) => (
                        <li
                          key={`${ex.title}-${i}`}
                          className="flex items-center justify-between py-1.5"
                        >
                          <div className="truncate pr-2">
                            <span className="font-medium text-ink">{ex.title}</span>
                            <span className="ml-1.5 bh-chip">{ex.intensity}</span>
                          </div>
                          <div className="bh-mono shrink-0 text-ink-2">
                            {ex.duration_minutes} mnt
                            {ex.calories_kcal ? `, ${ex.calories_kcal} kkal` : ""}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </BentoCard>

                <section className="bh-insight-card md:col-span-2 lg:col-span-4 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium">
                        Rekomendasi Hari Ini
                      </span>
                      <span className="bh-mono text-xs opacity-75">
                        {dailyHour.toString().padStart(2, "0")}:00 WIB
                      </span>
                    </div>

                    <p className="text-base font-medium leading-snug">
                      {topFocus}
                    </p>

                    <ul className="space-y-2 text-xs leading-relaxed opacity-90">
                      <li>
                        <span className="font-semibold">Aktivitas: </span>
                        {azm > 0
                          ? `${azm} AZM (${moderate} mnt Moderate, ${vigorous} mnt Vigorous). ${azm >= 30 ? "Target 30 AZM tercapai." : `Tambah ${30 - azm} mnt lagi.`}`
                          : stepsNow > 0
                            ? `${stepsNow.toLocaleString("id-ID")} langkah tercatat; tambah 20 mnt jalan cepat untuk masuk zona Moderate.`
                            : ghOk
                              ? "Google Health terhubung — klik Sinkron di tab Perangkat."
                              : "Hubungkan Google Health di tab Perangkat."}
                      </li>
                      <li>
                        <span className="font-semibold">Nutrisi: </span>
                        {kcalNow === 0
                          ? `Target ${targetCalories.toLocaleString("id-ID")} kkal & ${targetProtein} g protein. Kirim foto makanan ke Telegram.`
                          : remKcal > 0
                            ? `Tersisa ~${remKcal.toLocaleString("id-ID")} kkal dan ${remProtein} g protein menuju target.`
                            : `Target kalori terpenuhi (${kcalNow.toLocaleString("id-ID")} kkal).`}
                      </li>
                      <li>
                        <span className="font-semibold">Tidur &amp; Hidrasi: </span>
                        {sleepMin
                          ? `Tidur ${Math.floor(sleepMin / 60)} j ${sleepMin % 60} m`
                          : "Tidur belum tersinkron"}
                        {remWater > 0
                          ? ` — minum ${remWater.toLocaleString("id-ID")} ml lagi.`
                          : " — target hidrasi tercapai."}
                      </li>
                    </ul>
                  </div>

                  {state.summaries.length > 0 && (
                    <div className="border-t border-white/15 pt-3 text-xs opacity-80">
                      Konsistensi 7 hari:{" "}
                      {
                        recent7.filter(
                          (s) => (s.steps ?? 0) >= 5000 || s.waterMl >= targetWater * 0.8
                        ).length
                      }
                      /{Math.min(7, state.summaries.length)} hari aktif dan terhidrasi.
                    </div>
                  )}
                </section>
              </div>

              {/* Row 3: Makanan hari ini */}
              <BentoCard
                title="Makanan hari ini"
                subtitle={
                  demoMode
                    ? "Daftar contoh asupan harian"
                    : "Ringkasan nutrisi dari Telegram"
                }
              >
                {demoMode ? (
                  <ul className="divide-y divide-rule text-sm">
                    {DEMO_MEALS.map((m) => (
                      <li
                        key={m.name}
                        className="flex items-center justify-between py-2.5"
                      >
                        <div>
                          <div className="font-medium text-ink">{m.name}</div>
                          <div className="text-xs text-muted">{m.portion}</div>
                        </div>
                        <div className="text-right">
                          <div className="bh-mono font-semibold text-ink">
                            {m.kcal} kkal
                          </div>
                          <div className="text-xs text-muted">
                            P {m.protein}g / K {m.carbs}g / L {m.fat}g
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : todaySummary && todaySummary.caloriesKcal > 0 ? (
                  <p className="text-sm text-ink-2">
                    Total hari ini:{" "}
                    <span className="bh-mono font-semibold text-ink">
                      {Math.round(todaySummary.caloriesKcal)} kkal
                    </span>{" "}
                    (Protein {Math.round(todaySummary.proteinGrams)} g, Karbo{" "}
                    {Math.round(todaySummary.carbsGrams)} g, Lemak{" "}
                    {Math.round(todaySummary.fatGrams)} g). Rincian item ada di{" "}
                    <code className="bh-mono">/today</code> di Telegram.
                  </p>
                ) : (
                  <p className="text-sm text-muted">
                    Belum ada makanan tercatat hari ini. Kirim foto atau teks makanan ke @blanchealthbot lalu tekan Simpan.
                  </p>
                )}
              </BentoCard>
            </div>
          );
        })()}

        {/* SCREEN 4: PERANGKAT */}
        {tab === "perangkat" && (
          <div className="space-y-6">
            {state.recentCommands[0]?.status === "failed" &&
              state.recentCommands[0]?.lastError && (
                <div role="alert" className="bh-alert bh-alert--danger">
                  Sinkronisasi terakhir gagal: {state.recentCommands[0].lastError}
                </div>
              )}
            <div className="grid gap-4 md:grid-cols-3">
              {[
                { id: "google_health", name: "Google Health / Fitbit", metrics: "Tidur, langkah, berat" },
                { id: "whoop", name: "Whoop", metrics: "Tidur, pemulihan, berat" },
                { id: "garmin_agg", name: "Garmin (agregator)", metrics: "Langkah, tidur" },
              ].map((p) => {
                const conn = state.connections.find((c) => c.provider === p.id);
                const connected = conn?.state === "connected";
                return (
                  <div key={p.id} className="bh-card flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ink">{p.name}</span>
                        <span className={connected ? "bh-chip bh-chip--ok" : "bh-chip"}>
                          {connected ? "Terhubung" : "Belum terhubung"}
                        </span>
                      </div>
                      <p className="text-xs text-muted">{p.metrics}</p>
                      {conn?.lastSyncAt && (
                        <p className="text-xs text-ink-2">
                          Sinkron terakhir{" "}
                          {Math.max(1, Math.round((Date.now() - conn.lastSyncAt) / 60000))}{" "}
                          menit lalu
                        </p>
                      )}
                      {conn?.lastError && (
                        <p className="text-xs text-danger">
                          Gagal: {conn.lastError}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          connected
                            ? handleEnqueueCommand("sync_now", { provider: p.id })
                            : handleConnectProvider(p.id)
                        }
                        className="bh-btn bh-btn--primary flex-1"
                      >
                        <RefreshCw size={15} />
                        <span>{connected ? "Sinkron" : "Hubungkan"}</span>
                      </button>
                      {connected && (
                        <button
                          type="button"
                          onClick={() =>
                            handleEnqueueCommand("disconnect_provider", { provider: p.id })
                          }
                          className="bh-btn"
                        >
                          Putuskan
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <section className="bh-card space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">
                  Prioritas sumber data
                </h2>
                <p className="text-sm text-ink-2">
                  Jika dua perangkat mencatat hari yang sama, hanya sumber
                  teratas yang dipakai agar angka tidak ganda.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                {[
                  { label: "Tidur", items: sleepOrder, setter: setSleepOrder },
                  { label: "Langkah", items: stepsOrder, setter: setStepsOrder },
                  { label: "Berat badan", items: weightOrder, setter: setWeightOrder },
                ].map((group) => (
                  <div key={group.label} className="bh-well space-y-2">
                    <div className="text-sm font-semibold text-ink">{group.label}</div>
                    {group.items.map((item, idx) => (
                      <div
                        key={item}
                        className="flex items-center justify-between py-1.5 text-sm"
                      >
                        <span className="text-ink-2">
                          {idx + 1}. {item}
                        </span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            aria-label={`Naikkan ${item}`}
                            disabled={idx === 0}
                            onClick={() => moveItem(group.items, group.setter, idx, -1)}
                            className="bh-btn bh-btn--ghost px-2"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Turunkan ${item}`}
                            disabled={idx === group.items.length - 1}
                            onClick={() => moveItem(group.items, group.setter, idx, 1)}
                            className="bh-btn bh-btn--ghost px-2"
                          >
                            <ArrowDown size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => saveSettings("Prioritas sumber data diperbarui.")}
                className="bh-btn bh-btn--primary"
              >
                Simpan Prioritas
              </button>
            </section>
          </div>
        )}

        {/* SCREEN 5: KANAL & NOTIFIKASI */}
        {tab === "kanal" && (
          <div className="grid gap-6 md:grid-cols-2">
            <section className="bh-card space-y-4">
              <h2 className="text-lg font-semibold text-ink">Kanal chat</h2>
              <div className="space-y-3">
                {(["telegram", "whatsapp", "line"] as const).map((ch) => (
                  <label
                    key={ch}
                    className="bh-well flex items-center justify-between cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="primary-channel"
                        checked={primaryChannel === ch}
                        onChange={() => setPrimaryChannel(ch)}
                      />
                      <span className="text-sm font-medium text-ink">
                        {ch === "telegram"
                          ? "Telegram"
                          : ch === "whatsapp"
                            ? "WhatsApp"
                            : "LINE"}
                      </span>
                    </div>
                    <span className={ch === "telegram" ? "bh-chip bh-chip--ok" : "bh-chip"}>
                      {ch === "telegram" ? "Terhubung" : "Segera"}
                    </span>
                  </label>
                ))}
              </div>

              <div className="border-t border-rule pt-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setPairCode("BH-9M3K7P")}
                  className="bh-btn"
                >
                  Buat kode pairing /link
                </button>
                {pairCode && (
                  <div className="flex items-center justify-between bh-well">
                    <code className="bh-mono text-sm font-semibold">
                      /link {pairCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard?.writeText(`/link ${pairCode}`)}
                      className="bh-btn"
                    >
                      <Clipboard size={14} />
                      <span>Salin</span>
                    </button>
                  </div>
                )}
              </div>
            </section>

            <section className="bh-card space-y-4">
              <h2 className="text-lg font-semibold text-ink">
                Jadwal notifikasi dan zona waktu
              </h2>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={dailyEnabled}
                  onChange={(e) => setDailyEnabled(e.target.checked)}
                />
                <span>Kirim ringkasan harian dan Morning Coach</span>
              </label>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="hour-set" className="block text-xs text-muted">
                    Laporan harian
                  </label>
                  <input
                    id="hour-set"
                    type="number"
                    min={0}
                    max={23}
                    value={dailyHour}
                    onChange={(e) => setDailyHour(Number(e.target.value))}
                    className="bh-input mt-1"
                  />
                </div>
                <div>
                  <label htmlFor="quiet-s" className="block text-xs text-muted">
                    Tenang mulai
                  </label>
                  <input
                    id="quiet-s"
                    type="number"
                    min={0}
                    max={23}
                    value={quietStart}
                    onChange={(e) => setQuietStart(Number(e.target.value))}
                    className="bh-input mt-1"
                  />
                </div>
                <div>
                  <label htmlFor="quiet-e" className="block text-xs text-muted">
                    Tenang selesai
                  </label>
                  <input
                    id="quiet-e"
                    type="number"
                    min={0}
                    max={23}
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(Number(e.target.value))}
                    className="bh-input mt-1"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="tz-search" className="block text-xs text-muted">
                  Cari zona waktu
                </label>
                <input
                  id="tz-search"
                  type="text"
                  value={tzQuery}
                  onChange={(e) => setTzQuery(e.target.value)}
                  placeholder="Cari kota, mis. Jakarta"
                  className="bh-input mt-1"
                />
                <select
                  aria-label="Pilih zona waktu"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="bh-input mt-2"
                >
                  {filteredTimezones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <div className="bh-well space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <Bell size={13} />
                  <span>Pratinjau pesan {primaryChannel}</span>
                </div>
                <p className="text-sm text-ink">
                  {dailyEnabled
                    ? `Laporan harian dijadwalkan pukul ${String(dailyHour).padStart(2, "0")}:00 (${timezone}), hening pukul ${String(quietStart).padStart(2, "0")}:00–${String(quietEnd).padStart(2, "0")}:00.`
                    : "Notifikasi proaktif dinonaktifkan."}
                </p>
              </div>

              <button
                type="button"
                onClick={() => saveSettings("Pengaturan kanal disimpan.")}
                className="bh-btn bh-btn--primary"
              >
                Simpan Pengaturan
              </button>
            </section>
          </div>
        )}

        {/* SCREEN 6: TARGET KESEHATAN */}
        {tab === "target" && (
          <div className="grid gap-6 md:grid-cols-2">
            <section className="bh-card space-y-5">
              <h2 className="text-lg font-semibold text-ink">
                Sesuaikan target harian
              </h2>

              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <label htmlFor="range-cal" className="font-medium text-ink">
                    Kalori harian
                  </label>
                  <span className="bh-mono text-ink">{targetCalories} kkal</span>
                </div>
                <input
                  id="range-cal"
                  type="range"
                  min={1200}
                  max={3500}
                  step={50}
                  value={targetCalories}
                  onChange={(e) => setTargetCalories(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <label htmlFor="range-prot" className="font-medium text-ink">
                    Protein harian
                  </label>
                  <span className="bh-mono text-ink">{targetProtein} g</span>
                </div>
                <input
                  id="range-prot"
                  type="range"
                  min={40}
                  max={220}
                  step={5}
                  value={targetProtein}
                  onChange={(e) => setTargetProtein(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <label htmlFor="range-water" className="font-medium text-ink">
                    Hidrasi harian
                  </label>
                  <span className="bh-mono text-ink">{targetWater} ml</span>
                </div>
                <input
                  id="range-water"
                  type="range"
                  min={1000}
                  max={4000}
                  step={100}
                  value={targetWater}
                  onChange={(e) => setTargetWater(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="bh-well space-y-2">
                <div className="text-xs font-medium text-ink">
                  Saran dari data Google Health
                </div>
                {healthSuggestion ? (
                  <>
                    <p className="text-xs text-ink-2">
                      Dihitung dari berat{" "}
                      <span className="bh-mono">
                        {healthSuggestion.latestWeight.toFixed(1).replace(".", ",")} kg
                      </span>{" "}
                      dan rata-rata{" "}
                      <span className="bh-mono">
                        {healthSuggestion.avgSteps.toLocaleString("id-ID")}
                      </span>{" "}
                      langkah per hari:{" "}
                      <span className="bh-mono">
                        {healthSuggestion.calories} kkal
                      </span>
                      , protein{" "}
                      <span className="bh-mono">{healthSuggestion.protein} g</span>
                      , air{" "}
                      <span className="bh-mono">{healthSuggestion.water} ml</span>.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetCalories(healthSuggestion.calories);
                        setTargetProtein(healthSuggestion.protein);
                        setTargetWater(healthSuggestion.water);
                        setNotice("Saran target dari Google Health diterapkan ke slider.");
                      }}
                      className="bh-btn"
                    >
                      Terapkan Saran
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-muted">
                    Belum ada data berat badan dari Google Health. Hubungkan
                    perangkat atau catat berat badan lewat bot.
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => saveSettings("Target kesehatan disimpan.")}
                className="bh-btn bh-btn--primary"
              >
                Simpan Target
              </button>
            </section>

            <section className="space-y-4">
              <ProgressRing
                label="Pratinjau Kalori"
                value={todaySummary?.caloriesKcal ?? 920}
                target={targetCalories}
                unit="kkal"
                colorVar="var(--accent-main)"
              />
              <ProgressRing
                label="Pratinjau Protein"
                value={todaySummary?.proteinGrams ?? 46}
                target={targetProtein}
                unit="g"
                colorVar="var(--data-protein)"
              />
              <ProgressRing
                label="Pratinjau Air"
                value={todaySummary?.waterMl ?? 1250}
                target={targetWater}
                unit="ml"
                colorVar="var(--data-water)"
              />
            </section>
          </div>
        )}

        {/* SCREEN 7: KEAMANAN & PRIVASI */}
        {tab === "akun" && (
          <div className="space-y-6">
            <section className="bh-card space-y-4">
              <h2 className="text-lg font-semibold text-ink">
                Kunci Gemini (write-only)
              </h2>
              <p className="text-sm text-ink-2">
                Kunci dienkripsi di browser Anda sebelum dikirim. Kunci tidak
                pernah ditampilkan kembali.
              </p>

              {state.geminiSecret && !editingSecret ? (
                <div className="bh-well flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <code className="bh-mono text-sm font-semibold text-ink">
                      {state.geminiSecret.masked}
                    </code>
                    <p className="mt-1 text-xs text-muted">
                      {state.geminiSecret.status === "valid"
                        ? "Kunci valid. Siap dipakai."
                        : `Status: ${state.geminiSecret.status}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSecret(true)}
                      className="bh-btn"
                    >
                      Ganti
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setState((prev) =>
                          prev ? { ...prev, geminiSecret: null } : prev,
                        )
                      }
                      className="bh-btn bh-btn--danger"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveGeminiKey} className="space-y-3">
                  <input
                    type="password"
                    value={geminiInput}
                    onChange={(e) => setGeminiInput(e.target.value)}
                    placeholder="AIza..."
                    className="bh-input"
                    required
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={secretBusy}
                      className="bh-btn bh-btn--primary"
                    >
                      {secretBusy ? "Memvalidasi…" : "Enkripsi dan Simpan"}
                    </button>
                    {editingSecret && (
                      <button
                        type="button"
                        onClick={() => setEditingSecret(false)}
                        className="bh-btn"
                      >
                        Batal
                      </button>
                    )}
                  </div>
                </form>
              )}
            </section>

            <section className="bh-card space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-ink">
                  Di mana data Anda
                </h2>
                <Link href="/privacy" className="text-sm text-ink-2 hover:underline">
                  Baca Kebijakan Privasi
                </Link>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="bh-well space-y-1">
                  <div className="text-sm font-semibold text-ink">1. Chat</div>
                  <p className="text-xs text-ink-2">
                    Telegram langsung ke VPS. WhatsApp/LINE transit sementara
                    di cloud lalu dihapus setelah diproses.
                  </p>
                </div>
                <div className="bh-well space-y-1">
                  <div className="text-sm font-semibold text-ink">
                    2. Server pribadi
                  </div>
                  <p className="text-xs text-ink-2">
                    Data mentah makanan, tidur, berat, dan token terenkripsi
                    disimpan lokal di SQLite VPS Anda.
                  </p>
                </div>
                <div className="bh-well space-y-1">
                  <div className="text-sm font-semibold text-ink">
                    3. Ringkasan di dashboard
                  </div>
                  <p className="text-xs text-ink-2">
                    Hanya angka agregat harian yang dikirim ke cloud untuk
                    menampilkan grafik di browser.
                  </p>
                </div>
              </div>
            </section>

            <section className="bh-card space-y-4">
              <h2 className="text-lg font-semibold text-ink">
                Ekspor dan penghapusan data
              </h2>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setNotice("Permintaan ekspor data masuk antrean VPS.")
                  }
                  className="bh-btn"
                >
                  <Download size={16} />
                  <span>Ekspor data</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeleteDialog(true)}
                  className="bh-btn bh-btn--danger"
                >
                  <Trash2 size={16} />
                  <span>Hapus semua data</span>
                </button>
              </div>

              {showDeleteDialog && (
                <div className="bh-well space-y-3">
                  <p className="text-sm text-ink">
                    Semua catatan di server pribadi dan ringkasan di cloud akan
                    dihapus permanen. Salinan di backup terenkripsi terhapus
                    otomatis setelah masa retensi 30 hari. Ketik{" "}
                    <code className="bh-mono font-semibold">HAPUS</code> untuk
                    melanjutkan.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      aria-label="Konfirmasi penghapusan data"
                      type="text"
                      value={confirmDeleteText}
                      onChange={(e) => setConfirmDeleteText(e.target.value)}
                      placeholder="Ketik HAPUS"
                      className="bh-input max-w-xs"
                    />
                    <button
                      type="button"
                      disabled={confirmDeleteText !== "HAPUS"}
                      onClick={() => {
                        setShowDeleteDialog(false);
                        setConfirmDeleteText("");
                        handleEnqueueCommand("delete_user_data", { confirmed: true });
                      }}
                      className="bh-btn bh-btn--danger"
                    >
                      Konfirmasi Hapus
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDeleteDialog(false)}
                      className="bh-btn"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Mobile 5-tab bottom navigation */}
      <nav aria-label="Navigasi bawah" className="bh-bottom-nav">
        {navItems.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-current={tab === item.key ? "page" : undefined}
            onClick={() => switchTab(item.key)}
            className="bh-bottom-btn"
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
