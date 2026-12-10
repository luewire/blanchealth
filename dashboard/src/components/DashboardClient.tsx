"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import NumberFlow from "@number-flow/react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Download,
  Home,
  KeyRound,
  LogOut,
  MessageSquare,
  Moon,
  RefreshCw,
  Sun,
  Target,
  Trash2,
  Upload,
  Watch,
} from "lucide-react";
import { anyApi } from "convex/server";
import {
  DashboardState,
  getConvexClient,
  getRealtimeConvexClient,
} from "@/lib/convexClient";
import { maskSecret, sealSecretForVps } from "@/lib/crypto";
import { parseWearableExportFile } from "@/lib/wearableImport";
import { fmtDuration, fmtID } from "@/lib/utils";
import { THEME_STORAGE_KEY } from "@/app/fonts";
import { LoginScreen, OnboardingWizard } from "@/components/AuthOnboarding";
import {
  CalorieBarChart,
  DotMatrixTrend,
  MeterBar,
  ProgressRing,
  Sparkline,
} from "@/components/DataViz";
import { Alert, Surface, Well } from "@/components/ui/surface";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Slider, Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sidebar, SidebarBody, useSidebar } from "@/components/ui/sidebar";
import { AnimatePresence, motion } from "motion/react";

type TabKey = "beranda" | "perangkat" | "kanal" | "target" | "akun";

const STORAGE_KEY = "blanchealth_auth_id";
const ONBOARDED_KEY = "blanchealth_onboarded";

const DEMO_MEALS = [
  { time: "07:30", name: "Nasi goreng ayam", portion: "1 piring", kcal: 520, protein: 24, carbs: 62, fat: 18 },
  { time: "12:40", name: "Soto ayam", portion: "1 mangkuk", kcal: 310, protein: 22, carbs: 28, fat: 11 },
  { time: "16:15", name: "Es teh manis", portion: "1 gelas", kcal: 90, protein: 0, carbs: 22, fat: 0 },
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
    {
      localDate: "2026-12-06",
      caloriesKcal: 920,
      proteinGrams: 46,
      carbsGrams: 112,
      fatGrams: 29,
      waterMl: 1250,
      sleepMinutes: 408,
      steps: 7420,
      weightKg: 68.4,
      lightMinutes: 42,
      moderateMinutes: 24,
      vigorousMinutes: 8,
      activeZoneMinutes: 40,
      activityCaloriesKcal: 260,
      exercisesSummary: JSON.stringify([
        { title: "Jalan Cepat", duration_minutes: 32, calories_kcal: 165, intensity: "Moderate" },
      ]),
    },
  ],
  workerHeartbeat: {
    workerId: "vps-1",
    version: "0.1.0",
    uptimeSec: 86400,
    memoryBytes: 64 * 1024 * 1024,
    lastSeenAt: Date.now() - 18000,
  },
};

function workerBadge(lastSeenAt?: number): {
  label: string;
  variant: "ok" | "warn" | "danger";
} {
  if (!lastSeenAt) return { label: "Offline", variant: "danger" };
  const age = (Date.now() - lastSeenAt) / 1000;
  if (age < 90) return { label: "Online", variant: "ok" };
  if (age < 300) return { label: "Terlambat", variant: "warn" };
  return { label: "Offline", variant: "danger" };
}

function sleepQualityBadge(minutes?: number): {
  label: string;
  variant: "ok" | "warn" | "danger" | "neutral";
  note: string;
} {
  if (!minutes || minutes <= 0) {
    return {
      label: "Belum ada",
      variant: "neutral",
      note: "Belum ada data tidur tersinkron.",
    };
  }
  if (minutes < 360) {
    return {
      label: "Perlu istirahat",
      variant: "warn",
      note: "Tidur singkat (< 6 jam) — utamakan protein, kurangi gula, dan istirahat lebih awal malam ini.",
    };
  }
  if (minutes < 420) {
    return {
      label: "Cukup",
      variant: "warn",
      note: "Durasi cukup (6–7 jam) — jaga hidrasi dan tambah 30–60 menit tidur malam ini.",
    };
  }
  if (minutes <= 540) {
    return {
      label: "Baik",
      variant: "ok",
      note: "Pemulihan optimal (7–9 jam) — kesiapan energi baik untuk latihan Moderate/Vigorous.",
    };
  }
  return {
    label: "Berlebih",
    variant: "warn",
    note: "Durasi panjang (> 9 jam) — jaga ritme aktivitas ringan di siang hari.",
  };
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

function BrandMark() {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className="text-accent shrink-0"
    >
      <path d="M2.5 21.5V12a9.5 9.5 0 0 1 19 0v9.5h-6V12a3.5 3.5 0 0 0-7 0v9.5z" />
    </svg>
  );
}

function DashboardSidebarContent({
  navItems,
  tab,
  switchTab,
  badge,
  theme,
  toggleTheme,
  confirmLogout,
  setConfirmLogout,
  onLogout,
}: {
  navItems: { key: TabKey; label: string; icon: React.ReactNode }[];
  tab: TabKey;
  switchTab: (next: TabKey) => void;
  badge: { variant: "ok" | "warn" | "danger" | "neutral"; label: string };
  theme: "light" | "dark";
  toggleTheme: () => void;
  confirmLogout: boolean;
  setConfirmLogout: (v: boolean) => void;
  onLogout: () => void;
}) {
  const { open, animate, setOpen } = useSidebar();
  const showLabel = !animate || open;

  return (
    <div className="flex flex-1 flex-col justify-between gap-6 overflow-y-auto overflow-x-hidden">
      <div className="flex flex-col gap-6">
        <Link
          href="/?landing=1"
          className="flex items-center gap-2.5 px-2 py-1 font-semibold text-ink no-underline tracking-tight whitespace-nowrap"
        >
          <BrandMark />
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
            className="text-[15px] font-semibold"
          >
            BlancHealth
          </motion.span>
        </Link>

        <nav aria-label="Menu utama" className="flex flex-col gap-1">
          {navItems.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  switchTab(item.key);
                  setOpen(false);
                }}
                className={`flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-accent-soft text-ink"
                    : "text-ink-2 hover:bg-paper-3 hover:text-ink"
                }`}
              >
                <span className={`shrink-0 ${active ? "text-accent" : "text-muted"}`}>
                  {item.icon}
                </span>
                <motion.span
                  animate={{
                    display: showLabel ? "inline-block" : "none",
                    opacity: showLabel ? 1 : 0,
                  }}
                  transition={{ duration: 0.15 }}
                >
                  {item.label}
                </motion.span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-1 border-t border-rule pt-3 pb-14">
        <div
          className="flex min-h-9 items-center gap-3 px-2.5 text-xs font-medium text-muted whitespace-nowrap"
          title={`Worker: ${badge.label}`}
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center">
            <span
              className={`size-2 rounded-full ${
                badge.variant === "ok"
                  ? "bg-success"
                  : badge.variant === "warn"
                    ? "bg-accent"
                    : "bg-error"
              }`}
              aria-hidden="true"
            />
          </span>
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
          >
            Worker: {badge.label}
          </motion.span>
        </div>

        <Link
          href="/?landing=1"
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

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === "light" ? "Aktifkan mode gelap" : "Aktifkan mode terang"}
          className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-[var(--r-sm)] px-2.5 text-sm font-medium text-ink-2 whitespace-nowrap transition-colors hover:bg-paper-3 hover:text-ink"
        >
          {theme === "light" ? (
            <Moon className="size-4 shrink-0 text-muted" strokeWidth={1.6} />
          ) : (
            <Sun className="size-4 shrink-0 text-muted" strokeWidth={1.6} />
          )}
          <motion.span
            animate={{
              display: showLabel ? "inline-block" : "none",
              opacity: showLabel ? 1 : 0,
            }}
            transition={{ duration: 0.15 }}
          >
            {theme === "light" ? "Mode Gelap" : "Mode Terang"}
          </motion.span>
        </button>

        {confirmLogout && showLabel ? (
          <div className="flex items-center gap-1.5 pt-1">
            <Button
              variant="destructive-solid"
              size="sm"
              className="flex-1"
              onClick={onLogout}
            >
              Ya, Keluar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmLogout(false)}
            >
              Batal
            </Button>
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

export default function DashboardClient() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [authReady, setAuthReady] = useState(false);
  const [authId, setAuthId] = useState<string>("");
  const [demoMode, setDemoMode] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [tab, setTab] = useState<TabKey>("beranda");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [coachSlide, setCoachSlide] = useState(0);
  const [coachPaused, setCoachPaused] = useState(false);
  const [ribbonIdx, setRibbonIdx] = useState<number | null>(null);

  useEffect(() => {
    if (tab !== "beranda" || coachPaused) return;
    const timer = window.setInterval(() => {
      setCoachSlide((prev) => (prev + 1) % 3);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [tab, coachPaused]);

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

  // Pairing, copy feedback & delete confirmation
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [copiedPair, setCopiedPair] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [quickWeight, setQuickWeight] = useState("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [importingProvider, setImportingProvider] = useState<string | null>(null);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY) as "light" | "dark" | null;
    if (savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      const attr = document.documentElement.getAttribute("data-theme");
      if (attr === "light" || attr === "dark") {
        setTheme(attr);
      } else {
        document.documentElement.setAttribute("data-theme", "light");
      }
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
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    document.documentElement.setAttribute("data-theme", next);
  }

  function switchTab(next: TabKey) {
    setTab(next);
    setConfirmLogout(false);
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

  async function handleImportWearableFile(
    providerId: "garmin_agg" | "whoop",
    file: File,
  ) {
    setError(null);
    setNotice(null);
    setImportingProvider(providerId);
    try {
      const rows = await parseWearableExportFile(file, providerId);
      if (rows.length === 0) {
        setError(
          `Tidak ada baris tanggal/metrik yang terbaca dari file ${file.name}. Pastikan memakai file export CSV atau ZIP dari ${providerId === "whoop" ? "Whoop" : "Garmin Connect"}.`,
        );
        return;
      }

      if (demoMode) {
        setState((prev) => {
          if (!prev) return prev;
          const byDate = new Map(prev.summaries.map((s) => [s.localDate, { ...s }]));
          for (const r of rows.slice(-14)) {
            const cur = byDate.get(r.localDate) ?? {
              localDate: r.localDate,
              caloriesKcal: 0,
              proteinGrams: 0,
              carbsGrams: 0,
              fatGrams: 0,
              waterMl: 0,
            };
            byDate.set(r.localDate, {
              ...cur,
              steps: r.steps ?? cur.steps,
              sleepMinutes: r.sleepMinutes ?? cur.sleepMinutes,
              weightKg: r.weightKg ?? cur.weightKg,
              activeZoneMinutes: r.activeZoneMinutes ?? cur.activeZoneMinutes,
              activityCaloriesKcal: r.activityCaloriesKcal ?? cur.activityCaloriesKcal,
              stepsSource: r.steps !== undefined ? providerId : cur.stepsSource,
              sleepSource: r.sleepMinutes !== undefined ? providerId : cur.sleepSource,
              weightSource: r.weightKg !== undefined ? providerId : cur.weightSource,
            });
          }
          const nextSummaries = Array.from(byDate.values())
            .sort((a, b) => a.localDate.localeCompare(b.localDate))
            .slice(-14);
          const nextConnections = prev.connections.some((c) => c.provider === providerId)
            ? prev.connections.map((c) =>
                c.provider === providerId
                  ? { ...c, state: "connected" as const, lastSyncAt: Date.now(), lastError: undefined }
                  : c,
              )
            : [
                ...prev.connections,
                { _id: `demo-${providerId}`, provider: providerId, state: "connected" as const, lastSyncAt: Date.now() },
              ];
          return { ...prev, summaries: nextSummaries, connections: nextConnections };
        });
        setNotice(
          `Berhasil mengimpor ${rows.length} hari data ${providerId === "whoop" ? "Whoop" : "Garmin"} (pratinjau demo).`,
        );
        return;
      }

      const client = getConvexClient();
      const res = (await client.mutation(anyApi.dashboard.importWearableSummaries, {
        externalAuthId: authId,
        provider: providerId,
        rows,
      })) as { ok: boolean; importedCount: number };
      setNotice(
        `Berhasil menggabungkan ${res.importedCount} hari data ${providerId === "whoop" ? "Whoop" : "Garmin"} ke ringkasan harian.`,
      );
      await refreshState(authId, false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal mengimpor file export wearable.",
      );
    } finally {
      setImportingProvider(null);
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
      if (type === "log_water" && typeof payload.ml === "number") {
        const addMl = payload.ml;
        setState((prev) => {
          if (!prev || prev.summaries.length === 0) return prev;
          const nextSummaries = [...prev.summaries];
          const last = nextSummaries[nextSummaries.length - 1];
          nextSummaries[nextSummaries.length - 1] = {
            ...last,
            waterMl: last.waterMl + addMl,
          };
          return { ...prev, summaries: nextSummaries };
        });
        setNotice(`+${addMl} ml air dicatat (pratinjau demo).`);
        return;
      }
      if (type === "log_weight" && typeof payload.kg === "number") {
        const kg = payload.kg;
        setState((prev) => {
          if (!prev || prev.summaries.length === 0) return prev;
          const nextSummaries = [...prev.summaries];
          const last = nextSummaries[nextSummaries.length - 1];
          nextSummaries[nextSummaries.length - 1] = { ...last, weightKg: kg };
          return { ...prev, summaries: nextSummaries };
        });
        setNotice(`Berat ${kg.toFixed(1).replace(".", ",")} kg dicatat (pratinjau demo).`);
        return;
      }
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

  const activeIndex = useMemo(() => {
    const list = state?.summaries ?? [];
    if (list.length === 0) return -1;
    if (!selectedDate) return list.length - 1;
    const idx = list.findIndex((s) => s.localDate === selectedDate);
    return idx >= 0 ? idx : list.length - 1;
  }, [state, selectedDate]);

  const activeSummary = useMemo(() => {
    const list = state?.summaries ?? [];
    if (activeIndex < 0) return null;
    return list[activeIndex] ?? null;
  }, [state, activeIndex]);

  const isViewingLatest =
    !activeSummary || activeSummary.localDate === todaySummary?.localDate;

  const latestSleepSummary = useMemo(() => {
    if (activeSummary?.sleepMinutes && activeSummary.sleepMinutes > 0) {
      return activeSummary;
    }
    const list = state?.summaries ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      if ((list[i].sleepMinutes ?? 0) > 0) return list[i];
    }
    return null;
  }, [state, activeSummary]);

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
      <main className="bh-main space-y-6">
        <div className="bh-skeleton h-9 w-56" />
        <div className="grid gap-5 md:grid-cols-3">
          <div className="bh-skeleton h-40" />
          <div className="bh-skeleton h-40" />
          <div className="bh-skeleton h-40" />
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
      <main className="bh-main space-y-6">
        <div className="bh-skeleton h-9 w-56" />
        <div className="grid gap-5 md:grid-cols-3">
          <div className="bh-skeleton h-40" />
          <div className="bh-skeleton h-40" />
          <div className="bh-skeleton h-40" />
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="bh-main flex min-h-dvh items-center justify-center">
        <Surface className="max-w-md space-y-4">
          <h1 className="text-xl font-semibold text-ink">Tidak dapat memuat data</h1>
          <p className="text-sm text-ink-2">
            {error ?? "Sesi Anda tidak ditemukan."}
          </p>
          <Button
            variant="default"
            onClick={() => {
              window.localStorage.removeItem(STORAGE_KEY);
              window.sessionStorage.removeItem("blanchealth_demo");
              setAuthId("");
              setDemoMode(false);
            }}
          >
            Kembali ke halaman masuk
          </Button>
        </Surface>
      </main>
    );
  }

  const badge = workerBadge(state.workerHeartbeat?.lastSeenAt);
  const weightSeries = state.summaries
    .map((s) => s.weightKg)
    .filter((v): v is number => typeof v === "number");

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: "beranda", label: "Beranda", icon: <Home size={16} strokeWidth={1.6} /> },
    { key: "perangkat", label: "Perangkat", icon: <Watch size={16} strokeWidth={1.6} /> },
    { key: "kanal", label: "Kanal", icon: <MessageSquare size={16} strokeWidth={1.6} /> },
    { key: "target", label: "Target", icon: <Target size={16} strokeWidth={1.6} /> },
    { key: "akun", label: "Akun", icon: <KeyRound size={16} strokeWidth={1.6} /> },
  ];

  return (
    <div className="flex min-h-dvh w-full flex-col md:flex-row bg-paper text-ink">
      <Sidebar open={sidebarOpen} setOpen={setSidebarOpen}>
        <SidebarBody>
          <DashboardSidebarContent
            navItems={navItems}
            tab={tab}
            switchTab={switchTab}
            badge={badge}
            theme={theme}
            toggleTheme={toggleTheme}
            confirmLogout={confirmLogout}
            setConfirmLogout={setConfirmLogout}
            onLogout={() => {
              window.localStorage.removeItem(STORAGE_KEY);
              window.sessionStorage.removeItem("blanchealth_demo");
              setConfirmLogout(false);
              setAuthId("");
              setDemoMode(false);
              setState(null);
            }}
          />
        </SidebarBody>
      </Sidebar>

      {/* Main content */}
      <div className="flex-1 min-w-0">
      <main className="bh-main space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-2">
          <div className="space-y-0.5">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
              {tab === "beranda" &&
                `Halo, ${(state.user.displayName ?? "Pengguna").split(" ")[0]}!`}
              {tab === "perangkat" && "Perangkat & Sinkronisasi"}
              {tab === "kanal" && "Kanal & Notifikasi"}
              {tab === "target" && "Target Kesehatan"}
              {tab === "akun" && "Keamanan & Privasi"}
            </h1>
            <p className="text-sm text-muted">
              {demoMode
                ? "Pratinjau data contoh — semua perubahan disimulasikan di browser."
                : tab === "beranda"
                  ? "Ringkasan aktivitas, kalori, dan pemulihan harianmu."
                  : `${state.user.displayName ?? "Akun"} — server pribadi terhubung`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tab === "beranda" && state.summaries.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-full border border-rule bg-paper-2 px-2 py-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={activeIndex <= 0}
                  aria-label="Hari sebelumnya"
                  onClick={() => {
                    if (activeIndex > 0) {
                      setSelectedDate(state.summaries[activeIndex - 1].localDate);
                    }
                  }}
                >
                  <ChevronLeft size={15} />
                </Button>
                <NativeSelect
                  aria-label="Pilih tanggal riwayat"
                  value={activeSummary?.localDate ?? ""}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="h-7 w-auto min-w-[140px] border-0 bg-transparent text-xs font-mono bh-num shadow-none"
                >
                  {[...state.summaries].reverse().map((s) => (
                    <option key={s.localDate} value={s.localDate}>
                      {s.localDate} ({Math.round(s.caloriesKcal)} kkal)
                    </option>
                  ))}
                </NativeSelect>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={activeIndex >= state.summaries.length - 1}
                  aria-label="Hari berikutnya"
                  onClick={() => {
                    if (activeIndex < state.summaries.length - 1) {
                      setSelectedDate(state.summaries[activeIndex + 1].localDate);
                    }
                  }}
                >
                  <ChevronRight size={15} />
                </Button>
                {!isViewingLatest && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSelectedDate("")}
                  >
                    Terbaru
                  </Button>
                )}
              </div>
            )}
            <Badge variant={badge.variant} role="status" className="sm:hidden">
              <Activity />
              <span>{badge.label}</span>
            </Badge>
          </div>
        </div>

        {notice && (
          <Alert variant="ok" role="status">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-accent" />
            <span>{notice}</span>
          </Alert>
        )}
        {error && (
          <Alert variant="danger" role="alert">
            <span>{error}</span>
          </Alert>
        )}

        {/* SCREEN 3: BERANDA */}
        {tab === "beranda" && (() => {
          const kcalNow = Math.round(activeSummary?.caloriesKcal ?? 0);
          const proteinNow = Math.round(activeSummary?.proteinGrams ?? 0);
          const carbsNow = Math.round(activeSummary?.carbsGrams ?? 0);
          const fatNow = Math.round(activeSummary?.fatGrams ?? 0);
          const waterNow = Math.round(activeSummary?.waterMl ?? 0);
          const stepsNow = activeSummary?.steps ?? 0;
          const sleepMin = latestSleepSummary?.sleepMinutes;
          const light = activeSummary?.lightMinutes ?? 0;
          const moderate = activeSummary?.moderateMinutes ?? 0;
          const vigorous = activeSummary?.vigorousMinutes ?? 0;
          const azm =
            activeSummary?.activeZoneMinutes ?? moderate + vigorous * 2;
          const totalMins = Math.max(1, light + moderate + vigorous);
          const actKcal = Math.round(activeSummary?.activityCaloriesKcal ?? 0);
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
          if (activeSummary?.exercisesSummary) {
            try {
              const parsed = JSON.parse(activeSummary.exercisesSummary);
              if (Array.isArray(parsed)) exercises = parsed;
            } catch {
              // ignore malformed json
            }
          }
          const hasActivity =
            light > 0 || moderate > 0 || vigorous > 0 || azm > 0 || exercises.length > 0;

          const latestWeight =
            activeSummary?.weightKg ??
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
            sleepMin && sleepMin < 360
              ? "Tidur semalam kurang (< 6 jam) — utamakan pemulihan, protein cukup, dan hindari latihan terlalu berat."
              : azm === 0 && stepsNow < 3000
                ? "Jalan kaki ringan 15–20 menit atau mulai sesi Moderate untuk membuka zona aktif hari ini."
                : remProtein > 25
                  ? `Prioritaskan sumber protein (+${remProtein} g lagi) agar pemulihan aktivitas tetap optimal.`
                  : remWater > 500
                    ? `Kejar hidrasi ${fmtID(remWater)} ml lagi agar keseimbangan cairan terjaga.`
                    : sleepMin && sleepMin >= 420 && sleepMin <= 540
                      ? "Tidur baik (7–9 jam) dan ritme nutrisi serta hidrasi seimbang — pertahankan."
                      : "Ritme nutrisi, aktivitas, dan hidrasi Anda hari ini sudah seimbang — pertahankan.";
          const sleepStatus = sleepQualityBadge(sleepMin);

          const coachSlides = [
            {
              tag: "Fokus Hari Ini",
              read: `${dailyHour.toString().padStart(2, "0")}:00 WIB`,
              title: topFocus,
              body:
                recent7.length > 0
                  ? `Konsistensi 7 hari: ${
                      recent7.filter(
                        (s) => (s.steps ?? 0) >= 5000 || s.waterMl >= targetWater * 0.8,
                      ).length
                    }/${Math.min(7, state.summaries.length)} hari aktif dan terhidrasi.`
                  : "Kirim foto makanan ke Telegram untuk mulai membangun tren.",
            },
            {
              tag: "Aktivitas & Zona",
              read: `${azm} AZM`,
              title:
                azm >= 30
                  ? "Target 30 Active Zone Minutes hari ini tercapai."
                  : `Tambah ${Math.max(1, 30 - azm)} mnt aktivitas sedang untuk capai 30 AZM.`,
              body: `Ringan ${light} mnt · Moderate ${moderate} mnt · Vigorous ${vigorous} mnt (${fmtID(actKcal)} kkal).`,
            },
            {
              tag: "Tidur & Hidrasi",
              read: sleepMin ? fmtDuration(sleepMin) : "Belum ada",
              title: sleepMin
                ? `Kualitas tidur semalam: ${sleepStatus.label}.`
                : ghOk
                  ? "Wearable terhubung — klik Sinkron di tab Perangkat."
                  : "Hubungkan Google Health, Whoop, atau Garmin di tab Perangkat.",
              body:
                remWater > 0
                  ? `Kejar sisa ${fmtID(remWater)} ml air lagi menuju target ${fmtID(waterGoal)} ml.`
                  : `Target hidrasi ${fmtID(waterGoal)} ml hari ini sudah terpenuhi.`,
            },
          ];
          const activeSlide = coachSlides[coachSlide % coachSlides.length];

          const ribbonDays = recent7.length > 0 ? recent7 : [{ localDate: "Hari ini", caloriesKcal: kcalNow, proteinGrams: proteinNow }];
          const ribbonMax = Math.max(targetCalories * 1.2, ...ribbonDays.map((d) => d.caloriesKcal), 1);
          const ribbonW = 520;
          const ribbonMidY = 74;
          const ribbonPts = ribbonDays.map((d, idx) => {
            const x = ribbonDays.length === 1 ? ribbonW / 2 : (idx / (ribbonDays.length - 1)) * ribbonW;
            const spread = Math.max(8, (d.caloriesKcal / ribbonMax) * 56);
            return {
              x,
              pct: ribbonDays.length === 1 ? 50 : (idx / (ribbonDays.length - 1)) * 100,
              spread,
              fullDate: d.localDate,
              label: d.localDate.slice(5),
              kcal: Math.round(d.caloriesKcal),
              protein: Math.round(d.proteinGrams ?? 0),
            };
          });
          const defaultRibbonIdx = Math.max(
            0,
            ribbonPts.findIndex((p) => p.fullDate === activeSummary?.localDate),
          );
          const activeRibbonIdx =
            ribbonIdx !== null && ribbonIdx >= 0 && ribbonIdx < ribbonPts.length
              ? ribbonIdx
              : defaultRibbonIdx >= 0
                ? defaultRibbonIdx
                : ribbonPts.length - 1;
          const activeRibbonPt = ribbonPts[activeRibbonIdx] ?? ribbonPts[0];
          const clampedPillLeft = Math.min(86, Math.max(14, activeRibbonPt.pct));
          const upperOuter = ribbonPts.map((p) => `${p.x},${ribbonMidY - p.spread}`).join(" ");
          const lowerOuter = [...ribbonPts].reverse().map((p) => `${p.x},${ribbonMidY + p.spread}`).join(" ");
          const upperInner = ribbonPts.map((p) => `${p.x},${ribbonMidY - p.spread * 0.55}`).join(" ");
          const lowerInner = [...ribbonPts].reverse().map((p) => `${p.x},${ribbonMidY + p.spread * 0.55}`).join(" ");

          const totalSegs = 24;
          const filledSegs = Math.min(
            totalSegs,
            Math.max(0, Math.round((kcalNow / Math.max(1, targetCalories)) * totalSegs)),
          );

          // Dual-wave 7-day curve: prefer weight if >=2 points, else sleepMinutes, else steps
          const hasWeightTrend = recent7.filter((s) => typeof s.weightKg === "number").length >= 2;
          const rawWaveSeries = hasWeightTrend
            ? recent7.map((s) => s.weightKg ?? latestWeight ?? 70)
            : recent7.some((s) => (s.sleepMinutes ?? 0) > 0)
              ? recent7.map((s) => s.sleepMinutes ?? 0)
              : recent7.map((s) => s.steps ?? 0);
          const waveSeries = rawWaveSeries.length >= 2 ? rawWaveSeries : [0, rawWaveSeries[0] ?? 0];
          const wMin = Math.min(...waveSeries);
          const wMax = Math.max(...waveSeries);
          const wSpan = Math.max(1, wMax - wMin);
          const wavePoints = waveSeries.map((val, idx, arr) => {
            const x = (idx / Math.max(1, arr.length - 1)) * 260;
            const y = wMax === wMin ? 36 : 54 - ((val - wMin) / wSpan) * 38;
            return { x, y };
          });
          const buildSmoothPath = (pts: Array<{ x: number; y: number }>) =>
            pts.reduce((acc, p, i, a) => {
              if (i === 0) return `M ${p.x} ${p.y}`;
              const prev = a[i - 1];
              const cx = (prev.x + p.x) / 2;
              return `${acc} C ${cx} ${prev.y}, ${cx} ${p.y}, ${p.x} ${p.y}`;
            }, "");
          const wavePath = buildSmoothPath(wavePoints);
          const comparePoints = wavePoints.map((p, i) => ({
            x: p.x,
            y: Math.min(58, Math.max(12, 36 + Math.sin(i * 1.1) * 10)),
          }));
          const comparePath = buildSmoothPath(comparePoints);
          const lastWavePt = wavePoints[wavePoints.length - 1] ?? { x: 260, y: 36 };

          return (
            <div className="space-y-5">
              {/* Row 1: 2x2 Metric Grid (5 cols) + Wide 7-Day Trend Card (7 cols) */}
              <div className="grid gap-5 lg:grid-cols-12">
                <div className="lg:col-span-5 grid grid-cols-2 gap-4">
                  <Surface className="flex flex-col justify-between gap-4 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Kalori Hari Ini</span>
                      <span className="text-[11px] font-mono text-accent bh-num">
                        {kcalPct}%
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="bh-figure text-3xl text-ink">
                        <NumberFlow value={kcalNow} locales="id-ID" />
                        <span className="ml-1 text-xs font-normal text-muted">kkal</span>
                      </div>
                      <ArrowUp size={15} className="text-accent shrink-0" aria-hidden="true" />
                    </div>
                  </Surface>

                  <Surface className="flex flex-col justify-between gap-4 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Protein</span>
                      <span className="text-[11px] font-mono text-muted bh-num">
                        /{targetProtein} g
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="bh-figure text-3xl text-ink">
                        {proteinNow}
                        <span className="ml-1 text-xs font-normal text-muted">g</span>
                      </div>
                      <ArrowUp size={15} className="text-accent shrink-0" aria-hidden="true" />
                    </div>
                  </Surface>

                  <Surface className="flex flex-col justify-between gap-4 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Langkah Harian</span>
                      <span className="text-[11px] font-mono text-muted bh-num">
                        {azm} AZM
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="bh-figure text-3xl text-ink">
                        {stepsNow >= 1000
                          ? `${(stepsNow / 1000).toFixed(1)}`
                          : stepsNow}
                        <span className="ml-1 text-xs font-normal text-muted">
                          {stepsNow >= 1000 ? "rb" : "lkh"}
                        </span>
                      </div>
                      <Activity size={15} className="text-accent shrink-0" aria-hidden="true" />
                    </div>
                  </Surface>

                  <Surface className="flex flex-col justify-between gap-4 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted">Hidrasi</span>
                      <span className="text-[11px] font-mono text-muted bh-num">
                        /{fmtID(waterGoal)} ml
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="bh-figure text-3xl text-ink">
                        {fmtID(waterNow)}
                        <span className="ml-1 text-xs font-normal text-muted">ml</span>
                      </div>
                      <span className="text-xs font-mono text-muted bh-num">
                        {Math.round((waterNow / Math.max(1, waterGoal)) * 100)}%
                      </span>
                    </div>
                  </Surface>
                </div>

                <Surface className="lg:col-span-7 flex flex-col justify-between gap-4 p-5 sm:p-6">
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <h2 className="text-sm font-medium text-muted">
                        Asupan &amp; Tren 7 Hari
                      </h2>
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="bh-figure text-3xl text-ink">
                          {fmtID(kcalNow)}
                          <span className="ml-1 text-sm font-normal text-muted">kkal</span>
                        </span>
                        <span className="text-xs font-medium text-accent bh-num">
                          Target {fmtID(targetCalories)} kkal
                        </span>
                      </div>
                      <p className="text-xs text-muted">
                        {remKcal > 0
                          ? `Tersisa ${fmtID(remKcal)} kkal menuju target harian (${activeSummary?.localDate ?? "hari ini"}).`
                          : `Target harian tercapai pada ${activeSummary?.localDate ?? "hari ini"}.`}
                      </p>
                    </div>
                  </header>

                  <div
                    className="relative w-full pt-2 select-none touch-none cursor-ew-resize"
                    onPointerMove={(e) => {
                      if (ribbonPts.length <= 1) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                      setRibbonIdx(Math.round(ratio * (ribbonPts.length - 1)));
                    }}
                    onPointerDown={(e) => {
                      if (ribbonPts.length <= 1) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                      const idx = Math.round(ratio * (ribbonPts.length - 1));
                      setRibbonIdx(idx);
                      const pt = ribbonPts[idx];
                      if (pt && pt.fullDate !== "Hari ini") {
                        setSelectedDate(pt.fullDate);
                      }
                    }}
                    onPointerLeave={() => setRibbonIdx(null)}
                  >
                    <svg
                      viewBox={`0 0 ${ribbonW} 148`}
                      className="h-36 w-full overflow-visible"
                      role="img"
                      aria-label="Grafik pita asupan kalori tujuh hari terakhir"
                    >
                      <line
                        x1="0"
                        y1={ribbonMidY}
                        x2={ribbonW}
                        y2={ribbonMidY}
                        stroke="var(--color-rule)"
                        strokeDasharray="3 4"
                      />
                      <polygon
                        points={`${upperOuter} ${lowerOuter}`}
                        fill="var(--data-water)"
                        opacity="0.22"
                      />
                      <polygon
                        points={`${upperInner} ${lowerInner}`}
                        fill="var(--color-accent)"
                        opacity="0.45"
                      />
                      <line
                        x1={activeRibbonPt.x}
                        y1="14"
                        x2={activeRibbonPt.x}
                        y2="134"
                        stroke="var(--color-accent)"
                        strokeWidth="1.5"
                        style={{ transition: "x1 120ms ease-out, x2 120ms ease-out" }}
                      />
                      <circle
                        cx={activeRibbonPt.x}
                        cy={ribbonMidY}
                        r="4"
                        fill="var(--color-accent)"
                        style={{ transition: "cx 120ms ease-out" }}
                      />
                    </svg>
                    <div
                      className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[left] duration-150 ease-out"
                      style={{ left: `${clampedPillLeft}%` }}
                    >
                      <div className="rounded-full border border-rule-strong bg-paper-2 px-3 py-1.5 text-center shadow-pop whitespace-nowrap">
                        <span className="block font-mono text-xs font-semibold text-ink bh-num">
                          {activeRibbonPt.label} · {fmtID(activeRibbonPt.kcal)} kkal
                        </span>
                        <span className="block font-mono text-[10px] text-muted bh-num">
                          {activeRibbonPt.protein > 0
                            ? `${activeRibbonPt.protein} g protein`
                            : "Belum ada catatan"}
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] font-mono bh-num">
                      {ribbonPts.map((p, i) => (
                        <button
                          key={`${p.label}-${i}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRibbonIdx(i);
                            if (p.fullDate !== "Hari ini") {
                              setSelectedDate(p.fullDate);
                            }
                          }}
                          className={`cursor-pointer rounded px-1 py-0.5 transition-colors ${
                            i === activeRibbonIdx
                              ? "font-semibold text-accent"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted">Catat cepat</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleEnqueueCommand("log_water", { ml: 250 })}
                      >
                        +250 ml Air
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleEnqueueCommand("log_water", { ml: 500 })}
                      >
                        +500 ml Air
                      </Button>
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
                      <Input
                        id="quick-weight-input"
                        type="text"
                        inputMode="decimal"
                        value={quickWeight}
                        onChange={(e) => setQuickWeight(e.target.value)}
                        placeholder="Berat (kg)"
                        className="h-8 w-28 text-xs"
                      />
                      <Button type="submit" variant="default" size="sm">
                        Simpan
                      </Button>
                    </form>
                  </div>
                </Surface>
              </div>

              {/* Row 2: 3-col Coach Card + Segmented Calories Card + Dual-Wave Weight/Sleep Card */}
              <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-12">
                <Surface
                  className="lg:col-span-4 flex flex-col justify-between gap-5 p-5 sm:p-6"
                  style={{
                    background:
                      "linear-gradient(145deg, color-mix(in oklab, var(--data-water) 14%, var(--color-paper-2)), color-mix(in oklab, var(--color-accent) 24%, var(--color-paper-2)))",
                  }}
                  onMouseEnter={() => setCoachPaused(true)}
                  onMouseLeave={() => setCoachPaused(false)}
                >
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={coachSlide % coachSlides.length}
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -5 }}
                      transition={{ duration: 0.35, ease: "easeOut" }}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex size-7 items-center justify-center rounded-full bg-paper-2 text-accent shadow-card">
                            <Target size={14} strokeWidth={1.75} />
                          </span>
                          <div>
                            <span className="block font-semibold text-ink">{activeSlide.tag}</span>
                            <span className="block text-[11px] text-muted">{activeSlide.read}</span>
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-muted">BlancHealth Coach</span>
                      </div>

                      <h2 className="text-lg font-semibold leading-snug text-ink">
                        {activeSlide.title}
                      </h2>
                      <p className="text-xs leading-relaxed text-ink-2">
                        {activeSlide.body}
                      </p>
                    </motion.div>
                  </AnimatePresence>

                  <div className="flex items-center justify-between pt-2">
                    <span className="font-mono text-xs font-medium text-ink bh-num">
                      {(coachSlide % coachSlides.length) + 1}/{coachSlides.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="icon-sm"
                        className="rounded-full bg-paper-2/85"
                        aria-label="Tips sebelumnya"
                        onClick={() =>
                          setCoachSlide((prev) => (prev - 1 + coachSlides.length) % coachSlides.length)
                        }
                      >
                        <ChevronLeft size={14} />
                      </Button>
                      <Button
                        variant="secondary"
                        size="icon-sm"
                        className="rounded-full bg-paper-2/85"
                        aria-label="Tips berikutnya"
                        onClick={() => setCoachSlide((prev) => (prev + 1) % coachSlides.length)}
                      >
                        <ChevronRight size={14} />
                      </Button>
                    </div>
                  </div>
                </Surface>

                <Surface className="lg:col-span-4 flex flex-col justify-between gap-5 p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex size-8 items-center justify-center rounded-full bg-accent-soft text-accent">
                        <Activity size={15} strokeWidth={1.75} />
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-ink">Kalori &amp; Makro</h2>
                        <p className="text-[11px] text-muted">Keseimbangan asupan harian</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="block font-mono text-xs font-semibold text-ink bh-num">
                        {fmtID(targetCalories)} kkal
                      </span>
                      <span className="block text-[11px] text-muted">Target harian</span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-baseline gap-1.5">
                      <span className="bh-figure text-3xl sm:text-4xl text-ink">
                        <NumberFlow value={kcalNow} locales="id-ID" />
                      </span>
                      <span className="text-sm text-muted">/kkal</span>
                    </div>

                    <div className="flex justify-between text-[11px] font-mono text-muted bh-num">
                      <span>0</span>
                      <span>{fmtID(targetCalories)}</span>
                    </div>

                    <div
                      className="grid grid-cols-24 gap-1"
                      role="img"
                      aria-label={`Progres kalori ${kcalPct} persen`}
                    >
                      {Array.from({ length: totalSegs }).map((_, idx) => (
                        <span
                          key={idx}
                          className={`h-8 rounded-[3px] transition-colors ${
                            idx < filledSegs ? "bg-accent" : "bg-paper-3"
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 border-t border-rule pt-3 text-xs">
                    <div>
                      <strong className="block font-mono text-sm font-semibold text-ink bh-num">
                        {carbsNow} <span className="text-[11px] font-normal text-muted">g</span>
                      </strong>
                      <span className="text-[11px] text-muted">Karbohidrat</span>
                    </div>
                    <div>
                      <strong className="block font-mono text-sm font-semibold text-ink bh-num">
                        {proteinNow} <span className="text-[11px] font-normal text-muted">g</span>
                      </strong>
                      <span className="text-[11px] text-muted">Protein</span>
                    </div>
                    <div>
                      <strong className="block font-mono text-sm font-semibold text-ink bh-num">
                        {fatNow} <span className="text-[11px] font-normal text-muted">g</span>
                      </strong>
                      <span className="text-[11px] text-muted">Lemak</span>
                    </div>
                  </div>
                </Surface>

                <Surface className="md:col-span-2 lg:col-span-4 flex flex-col justify-between gap-4 p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex size-8 items-center justify-center rounded-full bg-paper-3 text-ink">
                        <Moon size={15} strokeWidth={1.75} />
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-ink">Tidur &amp; Berat</h2>
                        <p className="text-[11px] text-muted">
                          {latestSleepSummary?.localDate
                            ? `Tidur ${latestSleepSummary.localDate}`
                            : "Tren 7 hari"}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="block font-mono text-xs font-semibold text-ink bh-num">
                        {typeof latestWeight === "number"
                          ? `${latestWeight.toFixed(1)} kg`
                          : "Belum dicatat"}
                      </span>
                      <span className="block text-[11px] text-muted">Berat badan</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-muted">
                      <span>7 hari terakhir</span>
                      <span>
                        {hasWeightTrend ? "Tren berat" : "Tren tidur & pemulihan"}
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 260 66"
                      className="h-16 w-full overflow-visible"
                      role="img"
                      aria-label="Kurva tren berat badan dan tidur"
                    >
                      <line
                        x1="0"
                        y1="36"
                        x2="260"
                        y2="36"
                        stroke="var(--color-rule)"
                        strokeDasharray="3 3"
                      />
                      <path
                        d={comparePath}
                        fill="none"
                        stroke="var(--color-rule-strong)"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                      />
                      <path
                        d={wavePath}
                        fill="none"
                        stroke="var(--data-water)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle
                        cx={lastWavePt.x}
                        cy={lastWavePt.y}
                        r="4.5"
                        fill="var(--color-accent)"
                        stroke="var(--color-paper-2)"
                        strokeWidth="2"
                      />
                    </svg>
                  </div>

                  <div className="flex items-end justify-between gap-3 border-t border-rule pt-3">
                    <div>
                      <span className="block text-[11px] text-muted">Tidur semalam</span>
                      <div className="bh-figure text-3xl text-ink">
                        {sleepMin ? fmtDuration(sleepMin) : "Belum ada"}
                      </div>
                    </div>
                    <div className="text-right space-y-0.5">
                      <span className="block text-[11px] text-muted">
                        Target tidur 7–9 jam
                      </span>
                      <span
                        className={`block text-xs font-semibold ${
                          sleepStatus.variant === "ok"
                            ? "text-success"
                            : sleepStatus.variant === "warn"
                              ? "text-accent"
                              : "text-muted"
                        }`}
                      >
                        {sleepStatus.label}
                      </span>
                    </div>
                  </div>
                </Surface>
              </div>

              {/* Row 3: Catatan makanan */}
              <Surface className="space-y-4">
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-ink">
                      Catatan makanan ({activeSummary?.localDate ?? "hari ini"})
                    </h2>
                    <p className="text-xs text-muted">
                      {demoMode && isViewingLatest
                        ? "Daftar contoh asupan harian beserta waktu"
                        : "Ringkasan nutrisi terkonfirmasi dari Telegram"}
                    </p>
                  </div>
                  {demoMode && isViewingLatest && (
                    <Badge variant="outline">Contoh</Badge>
                  )}
                </header>

                {demoMode && isViewingLatest ? (
                  <ul className="divide-y divide-rule text-sm">
                    {DEMO_MEALS.map((m) => (
                      <li
                        key={m.name}
                        className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-muted bh-num">{m.time}</span>
                            <span className="font-medium text-ink">{m.name}</span>
                          </div>
                          <div className="text-xs text-muted">{m.portion}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-semibold text-ink bh-num">
                            {m.kcal} kkal
                          </div>
                          <div className="font-mono text-xs text-muted bh-num">
                            P {m.protein}g / K {m.carbs}g / L {m.fat}g
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : activeSummary && activeSummary.caloriesKcal > 0 ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <Well className="!p-3">
                        <div className="text-xs text-muted">Total Kalori</div>
                        <div className="mt-1 font-mono text-base font-semibold text-ink bh-num">
                          {fmtID(Math.round(activeSummary.caloriesKcal))} kkal
                        </div>
                      </Well>
                      <Well className="!p-3">
                        <div className="text-xs text-muted">Protein</div>
                        <div className="mt-1 font-mono text-base font-semibold text-ink bh-num">
                          {Math.round(activeSummary.proteinGrams)} g
                        </div>
                      </Well>
                      <Well className="!p-3">
                        <div className="text-xs text-muted">Karbohidrat</div>
                        <div className="mt-1 font-mono text-base font-semibold text-ink bh-num">
                          {Math.round(activeSummary.carbsGrams)} g
                        </div>
                      </Well>
                      <Well className="!p-3">
                        <div className="text-xs text-muted">Lemak</div>
                        <div className="mt-1 font-mono text-base font-semibold text-ink bh-num">
                          {Math.round(activeSummary.fatGrams)} g
                        </div>
                      </Well>
                    </div>
                    <p className="text-xs text-muted">
                      Foto makanan diproses di memori dan tidak disimpan. Untuk melihat rincian per item atau membatalkan catatan terakhir, gunakan{" "}
                      <code className="font-mono text-ink">/today</code> atau{" "}
                      <code className="font-mono text-ink">/cancel</code> di{" "}
                      <a
                        href="https://t.me/blanchealthbot"
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:text-ink"
                      >
                        @blanchealthbot
                      </a>
                      .
                    </p>
                  </div>
                ) : (
                  <Well className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-ink">
                        Belum ada catatan makanan pada tanggal ini
                      </div>
                      <p className="text-xs text-muted">
                        Kirim foto makanan atau teks menu ke @blanchealthbot lalu balas <code className="font-mono text-ink">ya</code> untuk menyimpan estimasi nutrisi.
                      </p>
                    </div>
                    <a
                      href="https://t.me/blanchealthbot"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 shrink-0 items-center justify-center rounded-well bg-accent px-3 text-xs font-medium text-accent-ink no-underline transition-colors hover:bg-accent-hover"
                    >
                      Buka @blanchealthbot
                    </a>
                  </Well>
                )}
              </Surface>
            </div>
          );
        })()}

        {/* SCREEN 4: PERANGKAT */}
        {tab === "perangkat" && (
          <div className="space-y-6">
            {state.recentCommands[0]?.status === "failed" &&
              state.recentCommands[0]?.lastError && (
                <Alert variant="danger" role="alert">
                  Sinkronisasi terakhir gagal: {state.recentCommands[0].lastError}
                </Alert>
              )}
            <div className="grid gap-5 md:grid-cols-3">
              {[
                {
                  id: "google_health",
                  name: "Google Health / Fitbit",
                  metrics: "Tidur, langkah, zona aktif, berat",
                  supportsImport: false,
                },
                {
                  id: "whoop",
                  name: "Whoop",
                  metrics: "Tidur, pemulihan, berat (OAuth atau CSV/ZIP)",
                  supportsImport: true,
                },
                {
                  id: "garmin_agg",
                  name: "Garmin",
                  metrics: "Langkah, tidur, berat (Agregator atau CSV/ZIP)",
                  supportsImport: true,
                },
              ].map((p) => {
                const conn = state.connections.find((c) => c.provider === p.id);
                const connected = conn?.state === "connected";
                const isImporting = importingProvider === p.id;
                return (
                  <Surface key={p.id} className="flex flex-col justify-between gap-5 p-5 sm:p-6">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full ${
                              connected
                                ? "bg-accent-soft text-accent"
                                : "bg-paper-3 text-muted"
                            }`}
                          >
                            <Watch size={16} strokeWidth={1.75} aria-hidden="true" />
                          </span>
                          <div>
                            <h2 className="text-sm font-semibold text-ink">{p.name}</h2>
                            <p className="text-xs text-muted">{p.metrics}</p>
                          </div>
                        </div>
                        <Badge variant={connected ? "ok" : "neutral"} className="shrink-0">
                          {connected ? "Terhubung" : "Belum"}
                        </Badge>
                      </div>

                      <div className="rounded-well border border-rule bg-paper px-3 py-2 text-xs">
                        {conn?.lastError ? (
                          <span className="text-error">Gagal: {conn.lastError}</span>
                        ) : conn?.lastSyncAt ? (
                          <span className="text-ink-2 bh-num">
                            Auto-sync tiap 5 menit (terakhir{" "}
                            <strong className="font-medium text-ink">
                              {Math.max(1, Math.round((Date.now() - conn.lastSyncAt) / 60000))} menit lalu
                            </strong>
                            )
                          </span>
                        ) : (
                          <span className="text-muted">
                            {p.supportsImport
                              ? "Siap dihubungkan via OAuth atau unggah ekspor CSV/ZIP."
                              : "Izin baca saja — tidak mengubah data di akun Anda."}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-rule pt-4">
                      <div className="flex gap-2">
                        <Button
                          variant={connected ? "secondary" : "default"}
                          className="flex-1"
                          onClick={() =>
                            connected
                              ? handleEnqueueCommand("sync_now", { provider: p.id })
                              : handleConnectProvider(p.id)
                          }
                        >
                          <RefreshCw />
                          <span>{connected ? "Sinkron sekarang" : "Hubungkan"}</span>
                        </Button>
                        {connected && (
                          <Button
                            variant="ghost"
                            onClick={() =>
                              handleEnqueueCommand("disconnect_provider", { provider: p.id })
                            }
                          >
                            Putuskan
                          </Button>
                        )}
                      </div>
                      {p.supportsImport && (
                        <label className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--r-btn)] border border-rule bg-paper px-3 text-xs font-medium text-ink transition-colors hover:bg-paper-3">
                          <Upload size={14} strokeWidth={1.75} />
                          <span>
                            {isImporting
                              ? "Mengimpor file…"
                              : "Import Export CSV / ZIP"}
                          </span>
                          <input
                            type="file"
                            accept=".csv,.zip"
                            className="sr-only"
                            disabled={isImporting}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (file) {
                                void handleImportWearableFile(
                                  p.id as "garmin_agg" | "whoop",
                                  file,
                                );
                              }
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </Surface>
                );
              })}
            </div>

            <Surface className="space-y-5 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
                <div>
                  <h2 className="text-base font-semibold text-ink">Prioritas sumber data</h2>
                  <p className="mt-0.5 text-xs sm:text-sm text-muted">
                    Jika dua perangkat mencatat hari yang sama, hanya sumber teratas yang dipakai agar angka tidak ganda.
                  </p>
                </div>
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => saveSettings("Prioritas sumber data diperbarui.")}
                >
                  Simpan Prioritas
                </Button>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                {[
                  { label: "Tidur", items: sleepOrder, setter: setSleepOrder },
                  { label: "Langkah", items: stepsOrder, setter: setStepsOrder },
                  { label: "Berat badan", items: weightOrder, setter: setWeightOrder },
                ].map((group) => (
                  <Well key={group.label} className="space-y-2 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted pb-2 border-b border-rule">
                      {group.label}
                    </div>
                    {group.items.map((item, idx) => {
                      const labelMap: Record<string, string> = {
                        google_health: "Google Health",
                        whoop: "Whoop",
                        garmin_agg: "Garmin",
                        manual: "Manual",
                      };
                      const displayLabel = labelMap[item] ?? item;
                      return (
                        <div
                          key={item}
                          className="flex items-center justify-between rounded-[var(--r-sm)] px-2 py-1.5 text-sm hover:bg-paper-2 transition-colors"
                        >
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`inline-flex size-5 items-center justify-center rounded-md font-mono text-[11px] font-semibold bh-num ${
                                idx === 0
                                  ? "bg-accent text-accent-ink"
                                  : "bg-paper-3 text-muted"
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <span className="font-medium text-ink">{displayLabel}</span>
                          </div>
                          <div className="flex gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Naikkan ${item}`}
                            disabled={idx === 0}
                            onClick={() => moveItem(group.items, group.setter, idx, -1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Turunkan ${item}`}
                            disabled={idx === group.items.length - 1}
                            onClick={() => moveItem(group.items, group.setter, idx, 1)}
                          >
                            <ArrowDown />
                          </Button>
                        </div>
                      </div>
                      );
                    })}
                  </Well>
                ))}
              </div>
            </Surface>
          </div>
        )}

        {/* SCREEN 5: KANAL & NOTIFIKASI */}
        {tab === "kanal" && (
          <div className="grid gap-5 md:grid-cols-2">
            <Surface className="space-y-5">
              <h2 className="text-base font-semibold text-ink">Kanal chat</h2>
              <div className="divide-y divide-rule rounded-well border border-rule bg-paper">
                {(["telegram", "whatsapp", "line"] as const).map((ch) => (
                  <label
                    key={ch}
                    className="flex cursor-pointer items-center justify-between px-3.5 py-3"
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
                    <Badge variant={ch === "telegram" ? "ok" : "neutral"}>
                      {ch === "telegram" ? "Terhubung" : "Segera"}
                    </Badge>
                  </label>
                ))}
              </div>

              <div className="border-t border-rule pt-4 space-y-3">
                <Button variant="secondary" onClick={() => setPairCode("BH-9M3K7P")}>
                  Buat kode pairing /link
                </Button>
                {pairCode && (
                  <Well className="flex items-center justify-between gap-2">
                    <code className="font-mono text-sm font-semibold text-ink">
                      /link {pairCode}
                    </code>
                    <Button
                      variant="ghost"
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
                  </Well>
                )}
              </div>
            </Surface>

            <Surface className="space-y-5">
              <h2 className="text-base font-semibold text-ink">
                Jadwal notifikasi &amp; zona waktu
              </h2>
              <div className="flex items-center justify-between gap-3 rounded-well border border-rule bg-paper px-3.5 py-3">
                <Label htmlFor="daily-enabled-switch" className="cursor-pointer">
                  Kirim ringkasan harian dan Morning Coach
                </Label>
                <Switch
                  id="daily-enabled-switch"
                  checked={dailyEnabled}
                  onCheckedChange={setDailyEnabled}
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="hour-set" className="text-xs text-muted">
                    Laporan harian
                  </Label>
                  <Input
                    id="hour-set"
                    type="number"
                    min={0}
                    max={23}
                    value={dailyHour}
                    onChange={(e) => setDailyHour(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="quiet-s" className="text-xs text-muted">
                    Tenang mulai
                  </Label>
                  <Input
                    id="quiet-s"
                    type="number"
                    min={0}
                    max={23}
                    value={quietStart}
                    onChange={(e) => setQuietStart(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="quiet-e" className="text-xs text-muted">
                    Tenang selesai
                  </Label>
                  <Input
                    id="quiet-e"
                    type="number"
                    min={0}
                    max={23}
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="tz-search" className="text-xs text-muted">
                  Zona waktu
                </Label>
                <Input
                  id="tz-search"
                  type="text"
                  value={tzQuery}
                  onChange={(e) => setTzQuery(e.target.value)}
                  placeholder="Cari kota, mis. Jakarta"
                />
                <NativeSelect
                  aria-label="Pilih zona waktu"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  {filteredTimezones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              <Well className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <Bell size={13} />
                  <span>Pratinjau pesan {primaryChannel}</span>
                </div>
                <p className="text-sm text-ink">
                  {dailyEnabled
                    ? `Laporan harian dijadwalkan pukul ${String(dailyHour).padStart(2, "0")}:00 (${timezone}), hening pukul ${String(quietStart).padStart(2, "0")}:00–${String(quietEnd).padStart(2, "0")}:00.`
                    : "Notifikasi proaktif dinonaktifkan."}
                </p>
              </Well>

              <Button
                variant="default"
                onClick={() => saveSettings("Pengaturan kanal disimpan.")}
              >
                Simpan Pengaturan
              </Button>
            </Surface>
          </div>
        )}

        {/* SCREEN 6: TARGET KESEHATAN */}
        {tab === "target" && (
          <div className="grid gap-5 md:grid-cols-2 items-stretch">
            <Surface className="flex flex-col justify-between gap-6 p-5 sm:p-6">
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
                  <div>
                    <h2 className="text-base font-semibold text-ink">
                      Sesuaikan target harian
                    </h2>
                    <p className="text-xs text-muted">
                      Geser untuk mengatur target kalori, protein, dan hidrasi.
                    </p>
                  </div>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => saveSettings("Target kesehatan disimpan.")}
                  >
                    Simpan Target
                  </Button>
                </div>

                <div className="space-y-4">
                  <div className="rounded-well border border-rule bg-paper p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-sm">
                      <Label htmlFor="range-cal" className="font-medium text-ink">
                        Kalori harian
                      </Label>
                      <span className="font-mono text-sm font-semibold text-accent bh-num">
                        {fmtID(targetCalories)} kkal
                      </span>
                    </div>
                    <Slider
                      id="range-cal"
                      min={1200}
                      max={3500}
                      step={50}
                      value={[targetCalories]}
                      onValueChange={([v]) => setTargetCalories(v)}
                    />
                  </div>

                  <div className="rounded-well border border-rule bg-paper p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-sm">
                      <Label htmlFor="range-prot" className="font-medium text-ink">
                        Protein harian
                      </Label>
                      <span className="font-mono text-sm font-semibold text-accent bh-num">
                        {targetProtein} g
                      </span>
                    </div>
                    <Slider
                      id="range-prot"
                      min={40}
                      max={220}
                      step={5}
                      value={[targetProtein]}
                      onValueChange={([v]) => setTargetProtein(v)}
                    />
                  </div>

                  <div className="rounded-well border border-rule bg-paper p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-sm">
                      <Label htmlFor="range-water" className="font-medium text-ink">
                        Hidrasi harian
                      </Label>
                      <span className="font-mono text-sm font-semibold text-accent bh-num">
                        {fmtID(targetWater)} ml
                      </span>
                    </div>
                    <Slider
                      id="range-water"
                      min={1000}
                      max={4000}
                      step={100}
                      value={[targetWater]}
                      onValueChange={([v]) => setTargetWater(v)}
                    />
                  </div>
                </div>
              </div>

              <Well className="space-y-2">
                <div className="text-xs font-semibold text-ink">
                  Saran dari data wearable (Google Health, Whoop, Garmin)
                </div>
                {healthSuggestion ? (
                  <>
                    <p className="text-xs text-ink-2 leading-relaxed">
                      Dihitung dari berat{" "}
                      <span className="font-mono text-ink bh-num">
                        {healthSuggestion.latestWeight.toFixed(1).replace(".", ",")} kg
                      </span>{" "}
                      dan rata-rata{" "}
                      <span className="font-mono text-ink bh-num">
                        {fmtID(healthSuggestion.avgSteps)}
                      </span>{" "}
                      langkah per hari:{" "}
                      <span className="font-mono text-ink bh-num">
                        {fmtID(healthSuggestion.calories)} kkal
                      </span>
                      , protein{" "}
                      <span className="font-mono text-ink bh-num">
                        {healthSuggestion.protein} g
                      </span>
                      , air{" "}
                      <span className="font-mono text-ink bh-num">
                        {fmtID(healthSuggestion.water)} ml
                      </span>
                      .
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setTargetCalories(healthSuggestion.calories);
                        setTargetProtein(healthSuggestion.protein);
                        setTargetWater(healthSuggestion.water);
                        setNotice("Saran target dari data wearable diterapkan ke slider.");
                      }}
                    >
                      Terapkan Saran
                    </Button>
                  </>
                ) : (
                  <p className="text-xs text-muted">
                    Belum ada data berat badan dari wearable. Hubungkan perangkat di tab Perangkat atau catat berat badan lewat bot.
                  </p>
                )}
              </Well>
            </Surface>

            <Surface className="flex flex-col justify-between gap-5 p-5 sm:p-6">
              <div className="space-y-4">
                <div className="border-b border-rule pb-4">
                  <h2 className="text-base font-semibold text-ink">
                    Pratinjau Capaian Hari Ini
                  </h2>
                  <p className="text-xs text-muted">
                    Simulasi langsung terhadap catatan hari ini ({todaySummary?.localDate ?? "hari ini"})
                  </p>
                </div>

                <div className="space-y-3">
                  <ProgressRing
                    label="Pratinjau Kalori"
                    value={todaySummary?.caloriesKcal ?? 0}
                    target={targetCalories}
                    unit="kkal"
                    colorVar="var(--color-accent)"
                  />
                  <ProgressRing
                    label="Pratinjau Protein"
                    value={todaySummary?.proteinGrams ?? 0}
                    target={targetProtein}
                    unit="g"
                    colorVar="var(--data-protein)"
                  />
                  <ProgressRing
                    label="Pratinjau Air"
                    value={todaySummary?.waterMl ?? 0}
                    target={targetWater}
                    unit="ml"
                    colorVar="var(--data-water)"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 border-t border-rule pt-4 text-xs">
                <div className="rounded-well border border-rule bg-paper p-3">
                  <span className="block text-muted">Kalori protein</span>
                  <strong className="mt-1 block font-mono text-sm font-semibold text-ink bh-num">
                    {Math.round((targetProtein * 4 / Math.max(1, targetCalories)) * 100)}%
                  </strong>
                </div>
                <div className="rounded-well border border-rule bg-paper p-3">
                  <span className="block text-muted">Sisa kalori</span>
                  <strong className="mt-1 block font-mono text-sm font-semibold text-ink bh-num">
                    {fmtID(Math.max(0, targetCalories - Math.round(todaySummary?.caloriesKcal ?? 0)))} kkal
                  </strong>
                </div>
                <div className="rounded-well border border-rule bg-paper p-3">
                  <span className="block text-muted">Target dasar air</span>
                  <strong className="mt-1 block font-mono text-sm font-semibold text-ink bh-num">
                    {fmtID(targetWater)} ml
                  </strong>
                </div>
              </div>
            </Surface>
          </div>
        )}

        {/* SCREEN 7: KEAMANAN & PRIVASI */}
        {tab === "akun" && (
          <div className="space-y-5">
            <Surface className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Kunci AI (write-only)
                </h2>
                <p className="mt-1 text-sm text-ink-2">
                  Tempel API key Gemini, Claude, OpenRouter, OpenAI, atau Groq. Kunci dienkripsi di browser Anda sebelum dikirim dan tidak pernah ditampilkan kembali.
                </p>
              </div>

              {state.geminiSecret && !editingSecret ? (
                <Well className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <code className="font-mono text-sm font-semibold text-ink">
                      {state.geminiSecret.masked}
                    </code>
                    <p className="mt-1 text-xs text-muted">
                      {state.geminiSecret.status === "valid"
                        ? "Kunci valid. Siap dipakai."
                        : `Status: ${state.geminiSecret.status}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setEditingSecret(true)}>
                      Ganti
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        setState((prev) =>
                          prev ? { ...prev, geminiSecret: null } : prev,
                        )
                      }
                    >
                      Hapus
                    </Button>
                  </div>
                </Well>
              ) : (
                <form onSubmit={handleSaveGeminiKey} className="space-y-3 max-w-md">
                  <Input
                    type="password"
                    value={geminiInput}
                    onChange={(e) => setGeminiInput(e.target.value)}
                    placeholder="AIza... / sk-ant-... / sk-or-... / sk-..."
                    required
                  />
                  <div className="flex gap-2">
                    <Button type="submit" variant="default" disabled={secretBusy}>
                      {secretBusy ? "Memvalidasi…" : "Enkripsi dan Simpan"}
                    </Button>
                    {editingSecret && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditingSecret(false)}
                      >
                        Batal
                      </Button>
                    )}
                  </div>
                </form>
              )}
            </Surface>

            <Surface className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink">Di mana data Anda</h2>
                <Link
                  href="/privacy"
                  className="text-sm text-ink-2 underline decoration-rule-strong underline-offset-4 hover:text-ink"
                >
                  Baca Kebijakan Privasi
                </Link>
              </div>
              <div className="grid gap-4 border-t border-rule pt-4 md:grid-cols-3">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-ink">1. Chat</div>
                  <p className="text-xs text-ink-2 leading-relaxed">
                    Telegram langsung ke VPS. WhatsApp/LINE transit sementara di cloud lalu dihapus setelah diproses.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-ink">2. Server pribadi</div>
                  <p className="text-xs text-ink-2 leading-relaxed">
                    Data mentah makanan, tidur, berat, dan token terenkripsi disimpan lokal di SQLite VPS Anda.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-ink">3. Ringkasan di dashboard</div>
                  <p className="text-xs text-ink-2 leading-relaxed">
                    Hanya angka agregat harian yang dikirim ke cloud untuk menampilkan grafik di browser.
                  </p>
                </div>
              </div>
            </Surface>

            <Surface className="space-y-4">
              <h2 className="text-base font-semibold text-ink">
                Ekspor &amp; penghapusan data
              </h2>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="secondary"
                  onClick={() =>
                    setNotice("Permintaan ekspor data masuk antrean VPS.")
                  }
                >
                  <Download />
                  <span>Ekspor data</span>
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => setShowDeleteDialog(true)}
                >
                  <Trash2 />
                  <span>Hapus semua data</span>
                </Button>
              </div>

              <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Hapus semua data permanen?</DialogTitle>
                    <DialogDescription>
                      Semua catatan di server pribadi dan ringkasan di cloud akan dihapus permanen. Salinan di backup terenkripsi terhapus otomatis setelah masa retensi 30 hari. Ketik{" "}
                      <code className="font-mono font-semibold text-ink">HAPUS</code> untuk melanjutkan.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="mt-4 space-y-3">
                    <Input
                      aria-label="Konfirmasi penghapusan data"
                      type="text"
                      value={confirmDeleteText}
                      onChange={(e) => setConfirmDeleteText(e.target.value)}
                      placeholder="Ketik HAPUS"
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setShowDeleteDialog(false);
                          setConfirmDeleteText("");
                        }}
                      >
                        Batal
                      </Button>
                      <Button
                        variant="destructive-solid"
                        disabled={confirmDeleteText !== "HAPUS"}
                        onClick={() => {
                          setShowDeleteDialog(false);
                          setConfirmDeleteText("");
                          handleEnqueueCommand("delete_user_data", { confirmed: true });
                        }}
                      >
                        Konfirmasi Hapus
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            </Surface>
          </div>
        )}
      </main>
      </div>
    </div>
  );
}
