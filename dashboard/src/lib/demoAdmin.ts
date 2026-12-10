import type {
  AdminIdentity,
  AdminIntegrationsData,
  AdminInviteRow,
  AdminOverview,
  AdminUserRow,
  QueueItemRow,
  QueueSource,
} from "./adminClient";

const NOW = 1796588400000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const DEMO_ADMIN_IDENTITY: AdminIdentity = {
  displayName: "Operator Contoh",
  externalAuthId: "demo_admin_01",
  role: "admin",
};

export const DEMO_USERS: AdminUserRow[] = [
  {
    _id: "usr_demo_1",
    displayName: "Pengguna Contoh A",
    externalAuthId: "100200301",
    primaryChannel: "telegram",
    channels: ["telegram"],
    role: "admin",
    timezone: "Asia/Jakarta",
    createdAt: NOW - 14 * DAY,
    connectedProviders: ["google_health"],
    errorProviders: [],
    geminiKeyStatus: "valid",
  },
  {
    _id: "usr_demo_2",
    displayName: "Pengguna Contoh B",
    externalAuthId: "100200302",
    primaryChannel: "telegram",
    channels: ["telegram", "whatsapp"],
    role: "user",
    timezone: "Asia/Jakarta",
    createdAt: NOW - 9 * DAY,
    connectedProviders: ["google_health"],
    errorProviders: [],
    geminiKeyStatus: "valid",
  },
  {
    _id: "usr_demo_3",
    displayName: "Pengguna Contoh C",
    externalAuthId: "100200303",
    primaryChannel: "telegram",
    channels: ["telegram"],
    role: "user",
    timezone: "Asia/Makassar",
    createdAt: NOW - 4 * DAY,
    connectedProviders: [],
    errorProviders: ["google_health"],
    geminiKeyStatus: "invalid",
  },
  {
    _id: "usr_demo_4",
    displayName: "Pengguna Contoh D",
    externalAuthId: "100200304",
    primaryChannel: "whatsapp",
    channels: ["whatsapp"],
    role: "user",
    timezone: "Asia/Jakarta",
    createdAt: NOW - 2 * DAY,
    connectedProviders: [],
    errorProviders: [],
    geminiKeyStatus: "missing",
  },
];

export const INITIAL_DEMO_INVITES: AdminInviteRow[] = [
  {
    _id: "inv_demo_1",
    code: "BH-7K9M2P",
    channel: "telegram",
    externalId: null,
    email: "uji-beta@example.com",
    status: "pending",
    acceptedBy: null,
    createdAt: NOW - 5 * HOUR,
  },
  {
    _id: "inv_demo_2",
    code: "BH-4Q8W3R",
    channel: "telegram",
    externalId: "100200302",
    email: null,
    status: "accepted",
    acceptedBy: "Pengguna Contoh B",
    createdAt: NOW - 9 * DAY,
  },
  {
    _id: "inv_demo_3",
    code: "BH-2X6N9T",
    channel: "whatsapp",
    externalId: null,
    email: null,
    status: "revoked",
    acceptedBy: null,
    createdAt: NOW - 12 * DAY,
  },
];

export const INITIAL_DEMO_QUEUE: Record<QueueSource, QueueItemRow[]> = {
  commands: [
    {
      _id: "cmd_demo_1",
      source: "commands",
      kind: "sync_now",
      subject: "Pengguna Contoh C",
      status: "failed",
      attempts: 3,
      maxAttempts: 3,
      error: "OAuth refresh token kedaluwarsa saat sinkronisasi.",
      createdAt: NOW - 38 * MIN,
      updatedAt: NOW - 35 * MIN,
    },
    {
      _id: "cmd_demo_2",
      source: "commands",
      kind: "validate_secret",
      subject: "Pengguna Contoh B",
      status: "succeeded",
      attempts: 1,
      maxAttempts: 3,
      error: null,
      createdAt: NOW - 2 * HOUR,
      updatedAt: NOW - 2 * HOUR + 4000,
    },
    {
      _id: "cmd_demo_3",
      source: "commands",
      kind: "refresh_config",
      subject: "Pengguna Contoh A",
      status: "pending",
      attempts: 0,
      maxAttempts: 3,
      error: null,
      createdAt: NOW - 4 * MIN,
      updatedAt: NOW - 4 * MIN,
    },
  ],
  providerEvents: [
    {
      _id: "pev_demo_1",
      source: "providerEvents",
      kind: "google_health:daily_rollup",
      subject: "100200303",
      status: "dead_letter",
      attempts: 5,
      maxAttempts: 5,
      error: null,
      createdAt: NOW - 52 * MIN,
      updatedAt: NOW - 52 * MIN,
    },
    {
      _id: "pev_demo_2",
      source: "providerEvents",
      kind: "google_health:sleep",
      subject: "100200301",
      status: "done",
      attempts: 1,
      maxAttempts: 5,
      error: null,
      createdAt: NOW - 3 * HOUR,
      updatedAt: NOW - 3 * HOUR,
    },
  ],
  channelEvents: [
    {
      _id: "cev_demo_1",
      source: "channelEvents",
      kind: "whatsapp:text",
      subject: "628120000001",
      status: "dead_letter",
      attempts: 5,
      maxAttempts: 5,
      error: null,
      createdAt: NOW - 95 * MIN,
      updatedAt: NOW - 95 * MIN,
    },
    {
      _id: "cev_demo_2",
      source: "channelEvents",
      kind: "whatsapp:image",
      subject: "628120000002",
      status: "done",
      attempts: 1,
      maxAttempts: 5,
      error: null,
      createdAt: NOW - 4 * HOUR,
      updatedAt: NOW - 4 * HOUR,
    },
  ],
};

export const DEMO_INTEGRATIONS: AdminIntegrationsData = {
  connections: [
    {
      _id: "conn_demo_1",
      provider: "google_health",
      state: "connected",
      userName: "Pengguna Contoh A",
      primaryChannel: "telegram",
      lastSyncAt: NOW - 12 * MIN,
      lastError: null,
      updatedAt: NOW - 12 * MIN,
    },
    {
      _id: "conn_demo_2",
      provider: "google_health",
      state: "connected",
      userName: "Pengguna Contoh B",
      primaryChannel: "telegram",
      lastSyncAt: NOW - 19 * MIN,
      lastError: null,
      updatedAt: NOW - 19 * MIN,
    },
    {
      _id: "conn_demo_3",
      provider: "google_health",
      state: "error",
      userName: "Pengguna Contoh C",
      primaryChannel: "telegram",
      lastSyncAt: NOW - 2 * DAY,
      lastError: "invalid_grant pada penyegaran token OAuth.",
      updatedAt: NOW - 35 * MIN,
    },
  ],
  secretCounts: { valid: 2, invalid: 1, pending: 0 },
  recentOAuthIssues: [
    {
      _id: "oauth_demo_1",
      provider: "google_health",
      status: "failed",
      error: "Redirect state kedaluwarsa sebelum verifikasi worker.",
      userName: "Pengguna Contoh C",
      createdAt: NOW - 3 * HOUR,
    },
  ],
};

export function buildDemoOverview(
  invites: AdminInviteRow[],
  queue: Record<QueueSource, QueueItemRow[]>,
): AdminOverview {
  const inviteCounts = { pending: 0, accepted: 0, revoked: 0 };
  for (const inv of invites) {
    inviteCounts[inv.status] += 1;
  }

  const commandCounts = {
    pending: 0,
    claimed: 0,
    succeeded: 0,
    failed: 0,
    expired: 0,
  };
  for (const c of queue.commands) {
    if (c.status in commandCounts) {
      commandCounts[c.status as keyof typeof commandCounts] += 1;
    }
  }

  const providerPending = queue.providerEvents.filter(
    (e) => e.status === "pending" || e.status === "processing",
  ).length;
  const providerDead = queue.providerEvents.filter(
    (e) => e.status === "dead_letter",
  ).length;

  const channelPending = queue.channelEvents.filter(
    (e) => e.status === "pending" || e.status === "processing",
  ).length;
  const channelDead = queue.channelEvents.filter(
    (e) => e.status === "dead_letter",
  ).length;

  const recentFailures = [
    ...queue.commands
      .filter((c) => c.status === "failed" || c.status === "expired")
      .map((c) => ({
        id: c._id,
        source: "commands" as const,
        kind: c.kind,
        status: c.status,
        attempts: c.attempts,
        error: c.error ?? undefined,
        subject: c.subject,
        createdAt: c.updatedAt,
      })),
    ...queue.providerEvents
      .filter((e) => e.status === "dead_letter")
      .map((e) => ({
        id: e._id,
        source: "providerEvents" as const,
        kind: e.kind,
        status: e.status,
        attempts: e.attempts,
        subject: e.subject,
        createdAt: e.createdAt,
      })),
    ...queue.channelEvents
      .filter((e) => e.status === "dead_letter")
      .map((e) => ({
        id: e._id,
        source: "channelEvents" as const,
        kind: e.kind,
        status: e.status,
        attempts: e.attempts,
        subject: e.subject,
        createdAt: e.createdAt,
      })),
  ].sort((a, b) => b.createdAt - a.createdAt);

  return {
    admin: {
      displayName: DEMO_ADMIN_IDENTITY.displayName,
      externalAuthId: DEMO_ADMIN_IDENTITY.externalAuthId,
    },
    todayLocalDate: "2026-12-07",
    counts: {
      totalUsers: DEMO_USERS.length,
      adminUsers: DEMO_USERS.filter((u) => u.role === "admin").length,
      activeTodayUsers: 3,
      pendingQueue:
        commandCounts.pending +
        commandCounts.claimed +
        providerPending +
        channelPending,
      deadLetterAndFailed:
        commandCounts.failed +
        commandCounts.expired +
        providerDead +
        channelDead,
      invites: inviteCounts,
      commands: commandCounts,
      connections: {
        connected: 2,
        error: 1,
        waiting: 0,
        disconnected: 0,
      },
    },
    workers: [
      {
        workerId: "vps-jakarta-01",
        version: "0.1.0",
        uptimeSec: 172840,
        queueDepth:
          commandCounts.pending +
          commandCounts.claimed +
          providerPending +
          channelPending,
        memoryBytes: 88 * 1024 * 1024,
        memoryLimitBytes: 256 * 1024 * 1024,
        hasGoogleHealthClientId: true,
        lastSeenAt: Date.now() - 18000,
      },
    ],
    recentFailures,
  };
}
