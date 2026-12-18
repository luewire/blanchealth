import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

const LEASE_DURATION_MS = 2 * 60 * 1000;
const CHANNEL_PAYLOAD_TTL_MS = 60 * 60 * 1000;

export const ALLOWED_COMMAND_TYPES = new Set([
  "sync_now",
  "disconnect_provider",
  "validate_secret",
  "delete_user_data",
  "refresh_config",
  "log_water",
  "log_weight",
]);

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export const lookupWorkerAuth = internalQuery({
  args: {
    workerId: v.optional(v.string()),
    tokenHash: v.string(),
  },
  handler: async (ctx, { workerId, tokenHash }) => {
    const normalizedId = workerId?.trim();
    if (normalizedId) {
      const worker = await ctx.db
        .query("workerHeartbeats")
        .withIndex("by_worker", (q) => q.eq("workerId", normalizedId))
        .unique();

      if (worker?.tokenHash) {
        return {
          mode: "per_worker" as const,
          workerId: worker.workerId,
          enabled: worker.enabled ?? true,
          tokenMatches: constantTimeEqualHex(tokenHash, worker.tokenHash),
        };
      }

      return {
        mode: "legacy_global" as const,
        workerId: worker?.workerId ?? normalizedId,
        enabled: worker ? (worker.enabled ?? true) : true,
        tokenMatches: false,
      };
    }

    const byToken = await ctx.db
      .query("workerHeartbeats")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();

    if (byToken?.tokenHash) {
      return {
        mode: "per_worker" as const,
        workerId: byToken.workerId,
        enabled: byToken.enabled ?? true,
        tokenMatches: constantTimeEqualHex(tokenHash, byToken.tokenHash),
      };
    }

    return {
      mode: "legacy_global" as const,
      workerId: undefined,
      enabled: true,
      tokenMatches: false,
    };
  },
});

export const claimCommand = internalMutation({
  args: { workerId: v.string() },
  handler: async (ctx, { workerId }) => {
    const now = Date.now();
    const normalizedWorkerId = workerId.trim() || "vps-1";
    const worker = await ctx.db
      .query("workerHeartbeats")
      .withIndex("by_worker", (q) => q.eq("workerId", normalizedWorkerId))
      .unique();
    if (worker && worker.enabled === false) {
      return null;
    }

    const pendingList = await ctx.db
      .query("commands")
      .withIndex("by_status_created", (q) => q.eq("status", "pending"))
      .take(25);

    for (const cmd of pendingList) {
      if (cmd.ttlExpiresAt < now) {
        await ctx.db.patch(cmd._id, {
          status: "expired",
          lastError: "TTL habis sebelum diambil worker",
          updatedAt: now,
        });
      }
    }

    const claimedList = await ctx.db
      .query("commands")
      .withIndex("by_status_created", (q) => q.eq("status", "claimed"))
      .take(25);

    for (const cmd of claimedList) {
      if (cmd.leaseExpiresAt !== undefined && cmd.leaseExpiresAt < now) {
        const nextStatus = cmd.attempts >= cmd.maxAttempts ? "failed" : "pending";
        await ctx.db.patch(cmd._id, {
          status: nextStatus,
          leaseExpiresAt: undefined,
          lastError: "Lease worker habis",
          updatedAt: now,
        });
      }
    }

    const freshPending = await ctx.db
      .query("commands")
      .withIndex("by_status_created", (q) => q.eq("status", "pending"))
      .first();

    if (!freshPending) return null;

    if (!ALLOWED_COMMAND_TYPES.has(freshPending.type)) {
      await ctx.db.patch(freshPending._id, {
        status: "failed",
        lastError: `Tipe command tidak diizinkan: ${freshPending.type}`,
        updatedAt: now,
      });
      return null;
    }

    await ctx.db.patch(freshPending._id, {
      status: "claimed",
      attempts: freshPending.attempts + 1,
      leaseExpiresAt: now + LEASE_DURATION_MS,
      claimedBy: workerId,
      updatedAt: now,
    });

    return {
      id: freshPending._id,
      userId: freshPending.userId,
      localUserId: freshPending.localUserId,
      type: freshPending.type,
      payloadJson: freshPending.payloadJson,
      idempotencyKey: freshPending.idempotencyKey,
    };
  },
});

export const completeCommand = internalMutation({
  args: {
    commandId: v.id("commands"),
    ok: v.boolean(),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, { commandId, ok, errorMessage }) => {
    const cmd = await ctx.db.get(commandId);
    if (!cmd) return { found: false };
    const now = Date.now();

    if (ok) {
      await ctx.db.patch(commandId, {
        status: "succeeded",
        leaseExpiresAt: undefined,
        lastError: undefined,
        updatedAt: now,
      });
      return { found: true, status: "succeeded" };
    }

    const canRetry = cmd.attempts < cmd.maxAttempts && cmd.ttlExpiresAt > now;
    const nextStatus = canRetry ? "pending" : "failed";
    await ctx.db.patch(commandId, {
      status: nextStatus,
      leaseExpiresAt: undefined,
      lastError: errorMessage?.slice(0, 500) ?? "Eksekusi command gagal",
      updatedAt: now,
    });
    return { found: true, status: nextStatus };
  },
});

export const recordHeartbeat = internalMutation({
  args: {
    workerId: v.string(),
    version: v.string(),
    uptimeSec: v.number(),
    queueDepth: v.number(),
    memoryBytes: v.number(),
    googleHealthClientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const workerId = args.workerId.trim() || "vps-1";
    const existing = await ctx.db
      .query("workerHeartbeats")
      .withIndex("by_worker", (q) => q.eq("workerId", workerId))
      .unique();

    if (existing) {
      if (existing.enabled === false) {
        return {
          ok: false,
          error: "worker_disabled",
          lastSeenAt: existing.lastSeenAt,
        };
      }
      await ctx.db.patch(existing._id, {
        ...args,
        workerId,
        lastSeenAt: now,
      });
    } else {
      await ctx.db.insert("workerHeartbeats", {
        ...args,
        workerId,
        lastSeenAt: now,
      });
    }
    return { ok: true, lastSeenAt: now };
  },
});

export const fetchSettingsSince = internalQuery({
  args: { sinceMs: v.number() },
  handler: async (ctx, { sinceMs }) => {
    const rows = await ctx.db
      .query("settings")
      .withIndex("by_updated_at", (q) => q.gt("updatedAt", sinceMs))
      .take(100);
    return await Promise.all(
      rows.map(async (row) => {
        const user = await ctx.db.get(row.userId);
        return {
          ...row,
          isAdmin: user?.role === "admin",
        };
      }),
    );
  },
});

export const verifyLinkCode = internalMutation({
  args: {
    code: v.string(),
    channel: v.union(
      v.literal("telegram"),
      v.literal("whatsapp"),
      v.literal("line"),
    ),
    externalId: v.string(),
    localUserId: v.number(),
  },
  handler: async (ctx, { code, channel, externalId, localUserId }) => {
    const now = Date.now();
    const link = await ctx.db
      .query("linkCodes")
      .withIndex("by_code", (q) => q.eq("code", code.trim().toUpperCase()))
      .unique();

    if (!link || link.used || link.expiresAt < now || link.channel !== channel) {
      return { ok: false, reason: "Kode pairing tidak valid atau kedaluwarsa." };
    }

    await ctx.db.patch(link._id, { used: true });
    await ctx.db.patch(link.userId, { localUserId });

    for (const table of ["settings", "secrets", "connections", "commands"] as const) {
      const rows = await ctx.db
        .query(table)
        .filter((q) => q.eq(q.field("userId"), link.userId))
        .collect();
      for (const r of rows) {
        await ctx.db.patch(r._id, { localUserId });
      }
    }

    const existingIdentity = await ctx.db
      .query("channelIdentities")
      .withIndex("by_channel_external", (q) =>
        q.eq("channel", channel).eq("externalId", externalId),
      )
      .unique();
    if (!existingIdentity) {
      await ctx.db.insert("channelIdentities", {
        userId: link.userId,
        localUserId,
        channel,
        externalId,
        linkedAt: now,
      });
    }

    return { ok: true, userId: link.userId };
  },
});

export const fetchPendingSecrets = internalQuery({
  args: { localUserId: v.optional(v.number()) },
  handler: async (ctx, { localUserId }) => {
    const rows = await ctx.db
      .query("secrets")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(20);
    return localUserId !== undefined
      ? rows.filter((r) => r.localUserId === localUserId)
      : rows;
  },
});

export const reportSecretStatus = internalMutation({
  args: {
    secretId: v.id("secrets"),
    status: v.union(v.literal("valid"), v.literal("invalid")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { secretId, status, error }) => {
    const existing = await ctx.db.get(secretId);
    if (!existing) return { ok: false };
    await ctx.db.patch(secretId, {
      status,
      error: error?.slice(0, 300),
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const pushDailySummary = internalMutation({
  args: {
    localUserId: v.number(),
    localDate: v.string(),
    caloriesKcal: v.number(),
    proteinGrams: v.number(),
    carbsGrams: v.number(),
    fatGrams: v.number(),
    waterMl: v.number(),
    sleepMinutes: v.optional(v.number()),
    steps: v.optional(v.number()),
    weightKg: v.optional(v.number()),
    weightSource: v.optional(v.string()),
    sleepSource: v.optional(v.string()),
    stepsSource: v.optional(v.string()),
    lightMinutes: v.optional(v.number()),
    moderateMinutes: v.optional(v.number()),
    vigorousMinutes: v.optional(v.number()),
    activeZoneMinutes: v.optional(v.number()),
    activityCaloriesKcal: v.optional(v.number()),
    exercisesSummary: v.optional(v.string()),
    workoutSessionKey: v.optional(v.string()),
    workoutSessionTitle: v.optional(v.string()),
    workoutReadinessChoice: v.optional(v.string()),
    workoutAdherenceStatus: v.optional(v.string()),
    workoutCompletedSource: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_local_user", (q) => q.eq("localUserId", args.localUserId))
      .unique();
    if (!user) return { ok: false, reason: "user_not_mapped" };

    const existing = await ctx.db
      .query("dailySummaries")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", user._id).eq("localDate", args.localDate),
      )
      .unique();

    // Jangan timpa AZM hasil impor CSV non-nol dengan 0 dari telepon idle
    const keepExistingAzm =
      (args.activeZoneMinutes === undefined || args.activeZoneMinutes === 0) &&
      !args.exercisesSummary &&
      typeof existing?.activeZoneMinutes === "number" &&
      existing.activeZoneMinutes > 0;

    const doc = {
      userId: user._id,
      ...args,
      ...(keepExistingAzm
        ? {
            activeZoneMinutes: existing!.activeZoneMinutes,
            activityCaloriesKcal:
              args.activityCaloriesKcal ?? existing!.activityCaloriesKcal,
          }
        : {}),
      computedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, doc);
    } else {
      await ctx.db.insert("dailySummaries", doc);
    }
    return { ok: true };
  },
});

export const replenishPkcePool = internalMutation({
  args: { challenges: v.array(v.string()) },
  handler: async (ctx, { challenges }) => {
    const unused = await ctx.db
      .query("pkcePool")
      .withIndex("by_consumed", (q) => q.eq("consumed", false))
      .collect();
    const now = Date.now();
    let added = 0;
    for (const challenge of challenges) {
      if (unused.length + added >= 16) break;
      await ctx.db.insert("pkcePool", {
        challenge,
        consumed: false,
        createdAt: now,
      });
      added++;
    }
    return { available: unused.length + added, added };
  },
});

export const pushWorkoutSettings = internalMutation({
  args: {
    localUserId: v.number(),
    workoutProgramEnabled: v.boolean(),
    workoutProgramMode: v.union(
      v.literal("hybrid"),
      v.literal("strength"),
      v.literal("endurance"),
    ),
    workoutEquipment: v.union(
      v.literal("gym"),
      v.literal("dumbbell"),
      v.literal("home"),
    ),
    workoutDaysPerWeek: v.number(),
    workoutPreferLowImpact: v.boolean(),
    workoutProteinPerKg: v.number(),
    runningFamiliar: v.optional(v.boolean()),
    anchorWeightKg: v.optional(v.number()),
    manualCaloriesBackup: v.optional(v.number()),
    manualProteinBackup: v.optional(v.number()),
    manualWaterBackup: v.optional(v.number()),
    targetCalories: v.optional(v.number()),
    targetProteinGrams: v.optional(v.number()),
    targetWaterMl: v.optional(v.number()),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_local_user", (q) => q.eq("localUserId", args.localUserId))
      .unique();
    if (!user) return { ok: false, reason: "user_not_mapped" };

    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .unique();

    const patch = {
      workoutProgramEnabled: args.workoutProgramEnabled,
      workoutProgramMode: args.workoutProgramMode,
      workoutEquipment: args.workoutEquipment,
      workoutDaysPerWeek: args.workoutDaysPerWeek,
      workoutPreferLowImpact: args.workoutPreferLowImpact,
      workoutProteinPerKg: args.workoutProteinPerKg,
      ...(args.runningFamiliar !== undefined
        ? { runningFamiliar: args.runningFamiliar }
        : {}),
      ...(args.anchorWeightKg !== undefined
        ? { anchorWeightKg: args.anchorWeightKg }
        : {}),
      ...(args.manualCaloriesBackup !== undefined
        ? { manualCaloriesBackup: args.manualCaloriesBackup }
        : {}),
      ...(args.manualProteinBackup !== undefined
        ? { manualProteinBackup: args.manualProteinBackup }
        : {}),
      ...(args.manualWaterBackup !== undefined
        ? { manualWaterBackup: args.manualWaterBackup }
        : {}),
      ...(args.targetCalories !== undefined
        ? { targetCalories: args.targetCalories }
        : {}),
      ...(args.targetProteinGrams !== undefined
        ? { targetProteinGrams: args.targetProteinGrams }
        : {}),
      ...(args.targetWaterMl !== undefined
        ? { targetWaterMl: args.targetWaterMl }
        : {}),
      updatedAt: args.updatedAt,
    };

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId: user._id,
        localUserId: args.localUserId,
        timezone: user.timezone || "Asia/Jakarta",
        dailyReportEnabled: true,
        dailyReportHour: 21,
        sourcePriorities: [],
        ...patch,
      });
    }
    return { ok: true };
  },
});

export const claimVerifyingOAuthSessions = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("oauthSessions")
      .withIndex("by_status", (q) => q.eq("status", "verifying"))
      .take(10);
  },
});

export const completeOAuthSession = internalMutation({
  args: {
    sessionId: v.id("oauthSessions"),
    ok: v.boolean(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { sessionId, ok, error }) => {
    const session = await ctx.db.get(sessionId);
    if (!session) return { ok: false };
    const now = Date.now();

    // Hapus code sekali pakai segera setelah ditukar
    await ctx.db.patch(sessionId, {
      code: undefined,
      status: ok ? "connected" : "failed",
      error: error?.slice(0, 300),
    });

    const conn = await ctx.db
      .query("connections")
      .withIndex("by_user_provider", (q) =>
        q.eq("userId", session.userId).eq("provider", session.provider),
      )
      .unique();
    const connPatch = {
      state: (ok ? "connected" : "error") as "connected" | "error",
      lastError: error?.slice(0, 300),
      updatedAt: now,
    };
    if (conn) {
      await ctx.db.patch(conn._id, connPatch);
    } else {
      await ctx.db.insert("connections", {
        userId: session.userId,
        localUserId: session.localUserId,
        provider: session.provider,
        ...connPatch,
      });
    }
    return { ok: true };
  },
});

export const reportConnectionStatus = internalMutation({
  args: {
    localUserId: v.number(),
    provider: v.string(),
    state: v.union(
      v.literal("waiting"),
      v.literal("verifying"),
      v.literal("connected"),
      v.literal("error"),
      v.literal("timeout"),
      v.literal("disconnected"),
    ),
    lastSyncAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_local_user", (q) => q.eq("localUserId", args.localUserId))
      .unique();
    if (!user) return { ok: false };
    const existing = await ctx.db
      .query("connections")
      .withIndex("by_user_provider", (q) =>
        q.eq("userId", user._id).eq("provider", args.provider),
      )
      .unique();
    const patch = {
      state: args.state,
      ...(args.lastSyncAt !== undefined ? { lastSyncAt: args.lastSyncAt } : {}),
      lastError: args.lastError?.slice(0, 300),
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("connections", {
        userId: user._id,
        localUserId: args.localUserId,
        provider: args.provider,
        ...patch,
      });
    }
    return { ok: true };
  },
});

export const enqueueChannelEvent = internalMutation({
  args: {
    channel: v.union(v.literal("whatsapp"), v.literal("line")),
    externalEventId: v.string(),
    externalUserId: v.string(),
    replyTarget: v.optional(v.string()),
    messageType: v.string(),
    payloadText: v.optional(v.string()),
    mediaId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("channelEvents")
      .withIndex("by_external_event", (q) =>
        q.eq("channel", args.channel).eq("externalEventId", args.externalEventId),
      )
      .unique();
    if (existing) return { deduped: true };

    const now = Date.now();
    await ctx.db.insert("channelEvents", {
      ...args,
      status: "pending",
      attempts: 0,
      receivedAt: now,
      ttlExpiresAt: now + CHANNEL_PAYLOAD_TTL_MS,
    });
    return { deduped: false };
  },
});

export const claimChannelEvents = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const pending = await ctx.db
      .query("channelEvents")
      .withIndex("by_status_received", (q) => q.eq("status", "pending"))
      .take(20);

    const out = [];
    for (const ev of pending) {
      if (ev.ttlExpiresAt < now) {
        // TTL 1 jam habis: hapus payload sensitif dan tandai dead_letter
        await ctx.db.patch(ev._id, {
          status: "dead_letter",
          payloadText: undefined,
          mediaId: undefined,
        });
        continue;
      }
      await ctx.db.patch(ev._id, {
        status: "processing",
        attempts: ev.attempts + 1,
      });
      out.push(ev);
    }
    return out;
  },
});

export const completeChannelEvent = internalMutation({
  args: {
    eventId: v.id("channelEvents"),
    ok: v.boolean(),
  },
  handler: async (ctx, { eventId, ok }) => {
    const ev = await ctx.db.get(eventId);
    if (!ev) return { ok: false };
    const nextStatus = ok
      ? "done"
      : ev.attempts >= 3
        ? "dead_letter"
        : "pending";
    // Hapus payload teks/media segera setelah diproses VPS
    await ctx.db.patch(eventId, {
      status: nextStatus,
      payloadText: nextStatus === "pending" ? ev.payloadText : undefined,
      mediaId: nextStatus === "pending" ? ev.mediaId : undefined,
    });
    return { ok: true };
  },
});

export const enqueueProviderEvent = internalMutation({
  args: {
    provider: v.string(),
    externalEventId: v.string(),
    externalUserId: v.optional(v.string()),
    eventType: v.string(),
    payloadJson: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("providerEvents")
      .withIndex("by_external_event", (q) =>
        q.eq("provider", args.provider).eq("externalEventId", args.externalEventId),
      )
      .unique();
    if (existing) return { deduped: true };

    const now = Date.now();
    await ctx.db.insert("providerEvents", {
      ...args,
      status: "pending",
      attempts: 0,
      receivedAt: now,
      ttlExpiresAt: now + 24 * 60 * 60 * 1000,
    });
    return { deduped: false };
  },
});

async function ensureTelegramUser(
  ctx: any,
  externalAuthId: string,
  displayName: string | undefined,
  localUserId: number,
  now: number,
) {
  const user = await ctx.db
    .query("users")
    .withIndex("by_external_auth", (q: any) =>
      q.eq("externalAuthId", externalAuthId),
    )
    .unique();

  if (user) {
    await ctx.db.patch(user._id, { localUserId });
    for (const table of ["settings", "secrets", "connections", "commands"] as const) {
      const rows = await ctx.db
        .query(table)
        .filter((q: any) => q.eq(q.field("userId"), user._id))
        .collect();
      for (const r of rows) {
        await ctx.db.patch(r._id, { localUserId });
      }
    }
    const existingIdentity = await ctx.db
      .query("channelIdentities")
      .withIndex("by_channel_external", (q: any) =>
        q.eq("channel", "telegram").eq("externalId", externalAuthId),
      )
      .unique();
    if (!existingIdentity) {
      await ctx.db.insert("channelIdentities", {
        userId: user._id,
        localUserId,
        channel: "telegram",
        externalId: externalAuthId,
        linkedAt: now,
      });
    }
    return user._id;
  }

  const userId = await ctx.db.insert("users", {
    externalAuthId,
    localUserId,
    displayName,
    timezone: "Asia/Jakarta",
    primaryChannel: "telegram",
    role: "user",
    createdAt: now,
  });
  await ctx.db.insert("settings", {
    userId,
    localUserId,
    timezone: "Asia/Jakarta",
    dailyReportEnabled: true,
    dailyReportHour: 21,
    targetCalories: 2000,
    targetProteinGrams: 100,
    targetWaterMl: 2000,
    sourcePriorities: [
      { metric: "weight", provider: "google_health", rank: 1 },
      { metric: "sleep", provider: "google_health", rank: 1 },
      { metric: "steps", provider: "google_health", rank: 1 },
    ],
    updatedAt: now,
  });
  await ctx.db.insert("channelIdentities", {
    userId,
    localUserId,
    channel: "telegram",
    externalId: externalAuthId,
    linkedAt: now,
  });
  return userId;
}

export const confirmLoginCode = internalMutation({
  args: {
    code: v.string(),
    externalAuthId: v.string(),
    displayName: v.optional(v.string()),
    localUserId: v.number(),
  },
  handler: async (ctx, { code, externalAuthId, displayName, localUserId }) => {
    const now = Date.now();
    const session = await ctx.db
      .query("loginSessions")
      .withIndex("by_code", (q) => q.eq("code", code.trim().toUpperCase()))
      .unique();

    if (!session || session.status !== "waiting" || session.expiresAt < now) {
      return { ok: false, reason: "Kode login tidak valid atau kedaluwarsa." };
    }

    await ctx.db.patch(session._id, {
      status: "confirmed",
      externalAuthId,
      displayName,
    });

    await ensureTelegramUser(ctx, externalAuthId, displayName, localUserId, now);
    return { ok: true };
  },
});

export const issueTelegramLoginCode = internalMutation({
  args: {
    externalAuthId: v.string(),
    displayName: v.optional(v.string()),
    localUserId: v.number(),
  },
  handler: async (ctx, { externalAuthId, displayName, localUserId }) => {
    const now = Date.now();
    await ensureTelegramUser(ctx, externalAuthId, displayName, localUserId, now);

    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    const expiresAt = now + 30 * 60 * 1000;
    await ctx.db.insert("loginSessions", {
      code,
      status: "confirmed",
      externalAuthId,
      displayName,
      expiresAt,
      createdAt: now,
    });
    return { code, expiresAt };
  },
});

export const seedInvite = internalMutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const existing = await ctx.db
      .query("invites")
      .withIndex("by_code", (q) => q.eq("code", code.trim()))
      .unique();
    if (existing) return { ok: true, alreadyExists: true };
    await ctx.db.insert("invites", {
      code: code.trim(),
      status: "pending",
      createdAt: Date.now(),
    });
    return { ok: true, alreadyExists: false };
  },
});

export const deleteUserCloudData = internalMutation({
  args: { localUserId: v.number() },
  handler: async (ctx, { localUserId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_local_user", (q) => q.eq("localUserId", localUserId))
      .unique();
    if (!user) return { deleted: false };

    const tables = [
      "channelIdentities",
      "linkCodes",
      "settings",
      "secrets",
      "connections",
      "oauthSessions",
      "commands",
      "dailySummaries",
      "musculoGymLogs",
    ] as const;

    for (const table of tables) {
      const rows = await ctx.db
        .query(table)
        .filter((q) => q.eq(q.field("userId"), user._id))
        .collect();
      for (const r of rows) {
        await ctx.db.delete(r._id);
      }
    }
    await ctx.db.delete(user._id);
    return { deleted: true };
  },
});
