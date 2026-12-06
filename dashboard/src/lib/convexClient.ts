import { ConvexClient, ConvexHttpClient } from "convex/browser";

let realtimeSingleton: ConvexClient | null = null;

export function getConvexClient(): ConvexHttpClient {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL belum dikonfigurasi.");
  }
  return new ConvexHttpClient(url);
}

export function getRealtimeConvexClient(): ConvexClient | null {
  if (typeof window === "undefined") return null;
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return null;
  if (!realtimeSingleton) {
    realtimeSingleton = new ConvexClient(url);
  }
  return realtimeSingleton;
}

export interface SourcePriority {
  metric: string;
  provider: string;
  rank: number;
}

export interface DailySummary {
  localDate: string;
  caloriesKcal: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  waterMl: number;
  sleepMinutes?: number;
  steps?: number;
  weightKg?: number;
  weightSource?: string;
  sleepSource?: string;
  stepsSource?: string;
  lightMinutes?: number;
  moderateMinutes?: number;
  vigorousMinutes?: number;
  activeZoneMinutes?: number;
  activityCaloriesKcal?: number;
  exercisesSummary?: string;
}

export interface DashboardState {
  user: {
    _id: string;
    externalAuthId: string;
    displayName?: string;
    timezone: string;
    primaryChannel: "telegram" | "whatsapp" | "line";
  };
  settings: {
    timezone: string;
    dailyReportEnabled: boolean;
    dailyReportHour: number;
    quietHoursStart?: number;
    quietHoursEnd?: number;
    targetCalories?: number;
    targetProteinGrams?: number;
    targetWaterMl?: number;
    sourcePriorities: SourcePriority[];
  } | null;
  identities: Array<{
    _id: string;
    channel: "telegram" | "whatsapp" | "line";
    externalId: string;
    linkedAt: number;
  }>;
  connections: Array<{
    _id: string;
    provider: string;
    state:
      | "waiting"
      | "verifying"
      | "connected"
      | "error"
      | "timeout"
      | "disconnected";
    lastSyncAt?: number;
    lastError?: string;
  }>;
  geminiSecret: {
    masked: string;
    status: "pending" | "valid" | "invalid";
    error?: string;
    keyVersion: number;
    updatedAt: number;
  } | null;
  recentCommands: Array<{
    _id: string;
    type: string;
    status: string;
    lastError?: string;
    createdAt: number;
  }>;
  summaries: DailySummary[];
  workerHeartbeat: {
    workerId: string;
    version: string;
    uptimeSec: number;
    memoryBytes: number;
    googleHealthClientId?: string;
    lastSeenAt: number;
  } | null;
}
