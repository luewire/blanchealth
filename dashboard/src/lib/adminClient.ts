import { anyApi } from "convex/server";
import { getConvexClient } from "./convexClient";

export const ADMIN_TOKEN_KEY = "blanchealth_admin_token";
export const ADMIN_DEMO_KEY = "blanchealth_admin_demo";
export const ADMIN_INFO_KEY = "blanchealth_admin_info";

export interface AdminIdentity {
  displayName: string;
  externalAuthId: string;
  role: "admin";
}

export interface AdminOverview {
  admin: {
    displayName: string;
    externalAuthId: string;
  };
  todayLocalDate: string;
  counts: {
    totalUsers: number;
    adminUsers: number;
    activeTodayUsers: number;
    pendingQueue: number;
    deadLetterAndFailed: number;
    invites: { pending: number; accepted: number; revoked: number };
    commands: {
      pending: number;
      claimed: number;
      succeeded: number;
      failed: number;
      expired: number;
    };
    connections: {
      connected: number;
      error: number;
      waiting: number;
      disconnected: number;
    };
  };
  workers: Array<{
    workerId: string;
    version: string;
    uptimeSec: number;
    queueDepth: number;
    memoryBytes: number;
    memoryLimitBytes: number;
    hasGoogleHealthClientId: boolean;
    lastSeenAt: number;
  }>;
  recentFailures: Array<{
    id: string;
    source: "commands" | "providerEvents" | "channelEvents";
    kind: string;
    status: string;
    attempts: number;
    error?: string;
    subject: string;
    createdAt: number;
  }>;
}

export interface AdminUserRow {
  _id: string;
  displayName: string;
  externalAuthId: string;
  primaryChannel: "telegram" | "whatsapp" | "line";
  channels: string[];
  role: "user" | "admin";
  timezone: string;
  createdAt: number;
  connectedProviders: string[];
  errorProviders: string[];
  geminiKeyStatus: string;
}

export interface AdminInviteRow {
  _id: string;
  code: string;
  channel: "telegram" | "whatsapp" | "line" | null;
  externalId: string | null;
  email: string | null;
  status: "pending" | "accepted" | "revoked";
  acceptedBy: string | null;
  createdAt: number;
}

export type QueueSource = "commands" | "providerEvents" | "channelEvents";

export interface QueueItemRow {
  _id: string;
  source: QueueSource;
  kind: string;
  subject: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AdminIntegrationsData {
  connections: Array<{
    _id: string;
    provider: string;
    state: string;
    userName: string;
    primaryChannel: string;
    lastSyncAt: number | null;
    lastError: string | null;
    updatedAt: number;
  }>;
  secretCounts: { valid: number; invalid: number; pending: number };
  recentOAuthIssues: Array<{
    _id: string;
    provider: string;
    status: string;
    error: string | null;
    userName: string;
    createdAt: number;
  }>;
}

export async function verifyAdminCode(code: string) {
  const client = getConvexClient();
  return (await client.mutation(anyApi.admin.verifyAdminLogin, {
    code,
  })) as
    | {
        ok: true;
        token: string;
        expiresAt: number;
        admin: AdminIdentity;
      }
    | { ok: false; reason: string };
}

export async function endAdminSession(token: string) {
  const client = getConvexClient();
  return client.mutation(anyApi.admin.endAdminSession, { token });
}

export async function fetchAdminOverview(token: string): Promise<AdminOverview> {
  const client = getConvexClient();
  return client.query(anyApi.admin.getOverview, { token });
}

export async function fetchAdminUsers(
  token: string,
  params: { search?: string; role?: "all" | "user" | "admin"; limit?: number },
): Promise<{ totalMatched: number; items: AdminUserRow[] }> {
  const client = getConvexClient();
  return client.query(anyApi.admin.listUsers, {
    token,
    search: params.search || undefined,
    role: params.role || "all",
    limit: params.limit ?? 100,
  });
}

export async function fetchAdminInvites(
  token: string,
  status?: "all" | "pending" | "accepted" | "revoked",
): Promise<AdminInviteRow[]> {
  const client = getConvexClient();
  return client.query(anyApi.admin.listInvites, {
    token,
    status: status ?? "all",
  });
}

export async function createAdminInvite(
  token: string,
  input: {
    channel?: "telegram" | "whatsapp" | "line";
    externalId?: string;
    email?: string;
  },
): Promise<{ _id: string; code: string }> {
  const client = getConvexClient();
  return client.mutation(anyApi.admin.createInvite, {
    token,
    channel: input.channel || undefined,
    externalId: input.externalId || undefined,
    email: input.email || undefined,
  });
}

export async function revokeAdminInvite(token: string, inviteId: string) {
  const client = getConvexClient();
  return client.mutation(anyApi.admin.revokeInvite, { token, inviteId });
}

export async function fetchAdminQueue(
  token: string,
  source: QueueSource,
  status?: string,
): Promise<QueueItemRow[]> {
  const client = getConvexClient();
  return client.query(anyApi.admin.listQueue, {
    token,
    source,
    status: status && status !== "all" ? status : undefined,
    limit: 100,
  });
}

export async function retryAdminQueueItem(
  token: string,
  source: QueueSource,
  id: string,
) {
  const client = getConvexClient();
  return client.mutation(anyApi.admin.retryQueueItem, { token, source, id });
}

export async function fetchAdminIntegrations(
  token: string,
  state?: string,
): Promise<AdminIntegrationsData> {
  const client = getConvexClient();
  return client.query(anyApi.admin.listIntegrations, {
    token,
    state: state && state !== "all" ? state : undefined,
  });
}
