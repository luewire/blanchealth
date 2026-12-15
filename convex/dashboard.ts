import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

const COMMAND_TTL_MS = 10 * 60 * 1000;
const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const OAUTH_TTL_MS = 10 * 60 * 1000;

async function requireUser(ctx: any, externalAuthId: string) {
  const user = await ctx.db
    .query("users")
    .withIndex("by_external_auth", (q: any) =>
      q.eq("externalAuthId", externalAuthId),
    )
    .unique();
  if (!user) {
    throw new Error("Pengguna tidak ditemukan atau belum diundang ke beta.");
  }
  return user;
}

export const startTelegramLogin = mutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    const expiresAt = now + 10 * 60 * 1000;
    await ctx.db.insert("loginSessions", {
      code,
      status: "waiting",
      expiresAt,
      createdAt: now,
    });
    return { code, expiresAt };
  },
});

export const pollTelegramLogin = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const session = await ctx.db
      .query("loginSessions")
      .withIndex("by_code", (q) => q.eq("code", code.trim().toUpperCase()))
      .unique();
    if (!session) return null;
    if (session.status === "waiting" && session.expiresAt < Date.now()) {
      return { status: "expired" as const, externalAuthId: null, registered: false };
    }
    if (session.status !== "confirmed" || !session.externalAuthId) {
      return { status: session.status, externalAuthId: null, registered: false };
    }
    const existing = await ctx.db
      .query("users")
      .withIndex("by_external_auth", (q) =>
        q.eq("externalAuthId", session.externalAuthId!),
      )
      .unique();
    return {
      status: "confirmed" as const,
      externalAuthId: session.externalAuthId,
      displayName: session.displayName ?? null,
      registered: Boolean(existing),
    };
  },
});

export const verifyTelegramLoginCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      return {
        ok: false as const,
        reason: "Masukkan kode 6 karakter dari bot Telegram.",
      };
    }
    const session = await ctx.db
      .query("loginSessions")
      .withIndex("by_code", (q) => q.eq("code", normalized))
      .unique();
    if (!session || !session.externalAuthId) {
      return {
        ok: false as const,
        reason:
          "Kode tidak ditemukan. Kirim /login di @blanchealthbot untuk membuat kode baru.",
      };
    }
    if (session.status !== "confirmed" || session.expiresAt < Date.now()) {
      return {
        ok: false as const,
        reason:
          "Kode sudah dipakai atau kedaluwarsa (berlaku 30 menit). Kirim /login di @blanchealthbot untuk kode baru.",
      };
    }
    await ctx.db.patch(session._id, {
      status: "expired",
      expiresAt: 0,
    });
    return {
      ok: true as const,
      externalAuthId: session.externalAuthId,
      displayName: session.displayName ?? null,
    };
  },
});

export const redeemInvite = mutation({
  args: {
    externalAuthId: v.string(),
    inviteCode: v.string(),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, { externalAuthId, inviteCode, displayName }) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_external_auth", (q) =>
        q.eq("externalAuthId", externalAuthId),
      )
      .unique();
    if (existing) return existing._id;

    const invite = await ctx.db
      .query("invites")
      .withIndex("by_code", (q) => q.eq("code", inviteCode.trim()))
      .unique();
    if (!invite || invite.status !== "pending") {
      throw new Error("Kode undangan beta tidak valid atau sudah dipakai.");
    }

    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      externalAuthId,
      displayName,
      timezone: "Asia/Jakarta",
      primaryChannel: "telegram",
      role: "user",
      createdAt: now,
    });
    await ctx.db.patch(invite._id, {
      status: "accepted",
      acceptedByUserId: userId,
    });
    await ctx.db.insert("settings", {
      userId,
      localUserId: 0,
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
    return userId;
  },
});

export const getDashboardState = query({
  args: { externalAuthId: v.string() },
  handler: async (ctx, { externalAuthId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_external_auth", (q) =>
        q.eq("externalAuthId", externalAuthId),
      )
      .unique();
    if (!user) return null;

    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .unique();
    const identities = await ctx.db
      .query("channelIdentities")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    const connections = await ctx.db
      .query("connections")
      .withIndex("by_user_provider", (q) => q.eq("userId", user._id))
      .collect();
    const geminiSecret = await ctx.db
      .query("secrets")
      .withIndex("by_user_kind", (q) =>
        q.eq("userId", user._id).eq("kind", "gemini_api_key"),
      )
      .unique();
    const recentCommands = await ctx.db
      .query("commands")
      .withIndex("by_user_created", (q) => q.eq("userId", user._id))
      .order("desc")
      .take(10);
    const summaries = await ctx.db
      .query("dailySummaries")
      .withIndex("by_user_date", (q) => q.eq("userId", user._id))
      .order("desc")
      .take(14);
    // Phase 0.5: Pastikan berat badan terakhir tidak hilang walau >14 hari belum menimbang
    const recentForWeight = await ctx.db
      .query("dailySummaries")
      .withIndex("by_user_date", (q) => q.eq("userId", user._id))
      .order("desc")
      .take(90);
    const latestWeightRow = recentForWeight.find(
      (s) => typeof s.weightKg === "number" && s.weightKg > 0,
    );
    const latestKnownWeight = latestWeightRow
      ? {
          weightKg: latestWeightRow.weightKg!,
          localDate: latestWeightRow.localDate,
          source: latestWeightRow.weightSource,
        }
      : typeof settings?.anchorWeightKg === "number"
        ? {
            weightKg: settings.anchorWeightKg,
            localDate: "",
            source: "anchor",
          }
        : null;
    const heartbeats = await ctx.db.query("workerHeartbeats").take(5);

    return {
      user,
      settings,
      identities,
      connections,
      geminiSecret: geminiSecret
        ? {
            masked: geminiSecret.masked,
            status: geminiSecret.status,
            error: geminiSecret.error,
            keyVersion: geminiSecret.keyVersion,
            updatedAt: geminiSecret.updatedAt,
          }
        : null,
      recentCommands,
      summaries: summaries.reverse(),
      latestKnownWeight,
      workerHeartbeat: heartbeats[0] ?? null,
    };
  },
});

export const updateSettings = mutation({
  args: {
    externalAuthId: v.string(),
    timezone: v.string(),
    dailyReportEnabled: v.boolean(),
    dailyReportHour: v.number(),
    quietHoursStart: v.optional(v.number()),
    quietHoursEnd: v.optional(v.number()),
    targetCalories: v.optional(v.number()),
    targetProteinGrams: v.optional(v.number()),
    targetWaterMl: v.optional(v.number()),
    workoutProgramEnabled: v.optional(v.boolean()),
    workoutProgramMode: v.optional(
      v.union(
        v.literal("hybrid"),
        v.literal("strength"),
        v.literal("endurance"),
      ),
    ),
    workoutEquipment: v.optional(
      v.union(v.literal("gym"), v.literal("dumbbell"), v.literal("home")),
    ),
    workoutDaysPerWeek: v.optional(v.number()),
    workoutPreferLowImpact: v.optional(v.boolean()),
    workoutProteinPerKg: v.optional(v.number()),
    anchorWeightKg: v.optional(v.number()),
    manualCaloriesBackup: v.optional(v.number()),
    manualProteinBackup: v.optional(v.number()),
    manualWaterBackup: v.optional(v.number()),
    sourcePriorities: v.array(
      v.object({
        metric: v.string(),
        provider: v.string(),
        rank: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx, args.externalAuthId);
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .unique();
    const now = Date.now();
    const patch = {
      timezone: args.timezone,
      dailyReportEnabled: args.dailyReportEnabled,
      dailyReportHour: args.dailyReportHour,
      quietHoursStart: args.quietHoursStart,
      quietHoursEnd: args.quietHoursEnd,
      targetCalories: args.targetCalories,
      targetProteinGrams: args.targetProteinGrams,
      targetWaterMl: args.targetWaterMl,
      ...(args.workoutProgramEnabled !== undefined
        ? { workoutProgramEnabled: args.workoutProgramEnabled }
        : {}),
      ...(args.workoutProgramMode !== undefined
        ? { workoutProgramMode: args.workoutProgramMode }
        : {}),
      ...(args.workoutEquipment !== undefined
        ? { workoutEquipment: args.workoutEquipment }
        : {}),
      ...(args.workoutDaysPerWeek !== undefined
        ? { workoutDaysPerWeek: args.workoutDaysPerWeek }
        : {}),
      ...(args.workoutPreferLowImpact !== undefined
        ? { workoutPreferLowImpact: args.workoutPreferLowImpact }
        : {}),
      ...(args.workoutProteinPerKg !== undefined
        ? { workoutProteinPerKg: args.workoutProteinPerKg }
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
      sourcePriorities: args.sourcePriorities,
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        ...patch,
      });
    }
    return { ok: true, updatedAt: now };
  },
});

export const enqueueCommand = mutation({
  args: {
    externalAuthId: v.string(),
    type: v.union(
      v.literal("sync_now"),
      v.literal("disconnect_provider"),
      v.literal("validate_secret"),
      v.literal("delete_user_data"),
      v.literal("refresh_config"),
      v.literal("log_water"),
      v.literal("log_weight"),
      v.literal("log_workout_session"),
      v.literal("import_wearable_rows"),
    ),
    payloadJson: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, { externalAuthId, type, payloadJson, idempotencyKey }) => {
    const user = await requireUser(ctx, externalAuthId);
    const existing = await ctx.db
      .query("commands")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (existing) return existing._id;

    const now = Date.now();
    return await ctx.db.insert("commands", {
      userId: user._id,
      localUserId: user.localUserId ?? 0,
      type,
      payloadJson,
      idempotencyKey,
      status: "pending",
      attempts: 0,
      maxAttempts: 3,
      ttlExpiresAt: now + COMMAND_TTL_MS,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const createLinkCode = mutation({
  args: {
    externalAuthId: v.string(),
    channel: v.union(
      v.literal("telegram"),
      v.literal("whatsapp"),
      v.literal("line"),
    ),
  },
  handler: async (ctx, { externalAuthId, channel }) => {
    const user = await requireUser(ctx, externalAuthId);
    const now = Date.now();
    const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
    const code = `BH-${randomPart}`;
    await ctx.db.insert("linkCodes", {
      userId: user._id,
      localUserId: user.localUserId,
      channel,
      code,
      used: false,
      expiresAt: now + LINK_CODE_TTL_MS,
      createdAt: now,
    });
    return { code, expiresAt: now + LINK_CODE_TTL_MS };
  },
});

export const storeSecret = mutation({
  args: {
    externalAuthId: v.string(),
    ciphertextB64: v.string(),
    keyVersion: v.number(),
    masked: v.string(),
  },
  handler: async (ctx, { externalAuthId, ciphertextB64, keyVersion, masked }) => {
    const user = await requireUser(ctx, externalAuthId);
    const now = Date.now();
    const existing = await ctx.db
      .query("secrets")
      .withIndex("by_user_kind", (q) =>
        q.eq("userId", user._id).eq("kind", "gemini_api_key"),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        ciphertextB64,
        keyVersion,
        masked,
        status: "pending",
        error: undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("secrets", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        kind: "gemini_api_key",
        ciphertextB64,
        keyVersion,
        masked,
        status: "pending",
        updatedAt: now,
      });
    }

    await ctx.db.insert("commands", {
      userId: user._id,
      localUserId: user.localUserId ?? 0,
      type: "validate_secret",
      payloadJson: JSON.stringify({ kind: "gemini_api_key" }),
      idempotencyKey: `validate_secret:${user._id}:${now}`,
      status: "pending",
      attempts: 0,
      maxAttempts: 3,
      ttlExpiresAt: now + COMMAND_TTL_MS,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true };
  },
});

export const deleteSecret = mutation({
  args: { externalAuthId: v.string() },
  handler: async (ctx, { externalAuthId }) => {
    const user = await requireUser(ctx, externalAuthId);
    const existing = await ctx.db
      .query("secrets")
      .withIndex("by_user_kind", (q) =>
        q.eq("userId", user._id).eq("kind", "gemini_api_key"),
      )
      .unique();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
    return { ok: true };
  },
});

export const startOAuthSession = mutation({
  args: {
    externalAuthId: v.string(),
    provider: v.string(),
    state: v.string(),
    redirectUri: v.optional(v.string()),
  },
  handler: async (ctx, { externalAuthId, provider, state, redirectUri }) => {
    const user = await requireUser(ctx, externalAuthId);
    const pooled = await ctx.db
      .query("pkcePool")
      .withIndex("by_consumed", (q) => q.eq("consumed", false))
      .first();
    if (!pooled) {
      throw new Error(
        "Kumpulan PKCE dari VPS belum tersedia (worker mungkin sedang offline).",
      );
    }
    await ctx.db.patch(pooled._id, { consumed: true });

    const now = Date.now();
    await ctx.db.insert("oauthSessions", {
      userId: user._id,
      localUserId: user.localUserId ?? 0,
      provider,
      state,
      codeChallenge: pooled.challenge,
      redirectUri,
      status: "waiting",
      expiresAt: now + OAUTH_TTL_MS,
      createdAt: now,
    });
    return { codeChallenge: pooled.challenge };
  },
});

export const recordOAuthCallbackCode = mutation({
  args: {
    state: v.string(),
    code: v.string(),
  },
  handler: async (ctx, { state, code }) => {
    const session = await ctx.db
      .query("oauthSessions")
      .withIndex("by_state", (q) => q.eq("state", state))
      .unique();
    if (!session || session.status !== "waiting") {
      throw new Error("State OAuth tidak valid atau sudah digunakan.");
    }
    if (session.expiresAt < Date.now()) {
      await ctx.db.patch(session._id, {
        status: "timeout",
        error: "Sesi OAuth kedaluwarsa.",
      });
      throw new Error("Sesi OAuth sudah kedaluwarsa.");
    }
    await ctx.db.patch(session._id, {
      code,
      status: "verifying",
    });
    return { ok: true, provider: session.provider };
  },
});

export const importWearableSummaries = mutation({
  args: {
    externalAuthId: v.string(),
    provider: v.union(v.literal("garmin_agg"), v.literal("whoop")),
    rows: v.array(
      v.object({
        localDate: v.string(),
        steps: v.optional(v.number()),
        sleepMinutes: v.optional(v.number()),
        weightKg: v.optional(v.number()),
        activeZoneMinutes: v.optional(v.number()),
        activityCaloriesKcal: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { externalAuthId, provider, rows }) => {
    const user = await requireUser(ctx, externalAuthId);
    const now = Date.now();
    const recent = rows
      .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.localDate))
      .sort((a, b) => a.localDate.localeCompare(b.localDate))
      .slice(-60);

    for (const row of recent) {
      const existing = await ctx.db
        .query("dailySummaries")
        .withIndex("by_user_date", (q) =>
          q.eq("userId", user._id).eq("localDate", row.localDate),
        )
        .unique();

      const patch: Record<string, unknown> = { computedAt: now };
      if (typeof row.steps === "number") {
        patch.steps = Math.round(row.steps);
        patch.stepsSource = provider;
      }
      if (typeof row.sleepMinutes === "number") {
        patch.sleepMinutes = Math.round(row.sleepMinutes);
        patch.sleepSource = provider;
      }
      if (typeof row.weightKg === "number") {
        patch.weightKg = Number(row.weightKg.toFixed(2));
        patch.weightSource = provider;
      }
      if (typeof row.activeZoneMinutes === "number") {
        patch.activeZoneMinutes = Math.round(row.activeZoneMinutes);
      }
      if (typeof row.activityCaloriesKcal === "number") {
        patch.activityCaloriesKcal = Math.round(row.activityCaloriesKcal);
      }

      if (existing) {
        await ctx.db.patch(existing._id, patch);
      } else {
        await ctx.db.insert("dailySummaries", {
          userId: user._id,
          localUserId: user.localUserId ?? 0,
          localDate: row.localDate,
          caloriesKcal: 0,
          proteinGrams: 0,
          carbsGrams: 0,
          fatGrams: 0,
          waterMl: 0,
          steps: typeof row.steps === "number" ? Math.round(row.steps) : undefined,
          sleepMinutes:
            typeof row.sleepMinutes === "number"
              ? Math.round(row.sleepMinutes)
              : undefined,
          weightKg:
            typeof row.weightKg === "number"
              ? Number(row.weightKg.toFixed(2))
              : undefined,
          activeZoneMinutes:
            typeof row.activeZoneMinutes === "number"
              ? Math.round(row.activeZoneMinutes)
              : undefined,
          activityCaloriesKcal:
            typeof row.activityCaloriesKcal === "number"
              ? Math.round(row.activityCaloriesKcal)
              : undefined,
          stepsSource: typeof row.steps === "number" ? provider : undefined,
          sleepSource: typeof row.sleepMinutes === "number" ? provider : undefined,
          weightSource: typeof row.weightKg === "number" ? provider : undefined,
          computedAt: now,
        });
      }
    }

    const conn = await ctx.db
      .query("connections")
      .withIndex("by_user_provider", (q) =>
        q.eq("userId", user._id).eq("provider", provider),
      )
      .unique();
    if (conn) {
      await ctx.db.patch(conn._id, {
        state: "connected",
        lastSyncAt: now,
        lastError: undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("connections", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        provider,
        state: "connected",
        lastSyncAt: now,
        updatedAt: now,
      });
    }

    if ((user.localUserId ?? 0) > 0 && recent.length > 0) {
      await ctx.db.insert("commands", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        type: "import_wearable_rows",
        payloadJson: JSON.stringify({ provider, rows: recent }),
        idempotencyKey: `import_wearable_rows:${user._id}:${provider}:${now}`,
        status: "pending",
        attempts: 0,
        maxAttempts: 3,
        ttlExpiresAt: now + COMMAND_TTL_MS,
        createdAt: now,
        updatedAt: now,
      });
    }

    return { ok: true, importedCount: recent.length };
  },
});

export const setWorkoutDayState = mutation({
  args: {
    externalAuthId: v.string(),
    localDate: v.string(),
    readiness: v.optional(
      v.union(v.literal("full"), v.literal("light"), v.literal("recovery")),
    ),
    completed: v.optional(v.boolean()),
    sessionKey: v.optional(v.string()),
    sessionTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx, args.externalAuthId);
    const now = Date.now();
    const existing = await ctx.db
      .query("dailySummaries")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", user._id).eq("localDate", args.localDate),
      )
      .unique();

    const patch: Record<string, unknown> = { computedAt: now };
    if (args.readiness !== undefined) {
      patch.workoutReadinessChoice = args.readiness;
    }
    if (args.sessionKey !== undefined) {
      patch.workoutSessionKey = args.sessionKey;
    }
    if (args.sessionTitle !== undefined) {
      patch.workoutSessionTitle = args.sessionTitle;
    }
    if (args.completed === true) {
      patch.workoutAdherenceStatus = "completed_manual";
      patch.workoutCompletedSource = "web";
    } else if (args.completed === false) {
      patch.workoutAdherenceStatus = "planned";
      patch.workoutCompletedSource = undefined;
    }

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("dailySummaries", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        localDate: args.localDate,
        caloriesKcal: 0,
        proteinGrams: 0,
        carbsGrams: 0,
        fatGrams: 0,
        waterMl: 0,
        workoutReadinessChoice: args.readiness ?? "full",
        workoutSessionKey: args.sessionKey,
        workoutSessionTitle: args.sessionTitle,
        workoutAdherenceStatus:
          args.completed === true ? "completed_manual" : "planned",
        workoutCompletedSource: args.completed === true ? "web" : undefined,
        computedAt: now,
      });
    }

    if ((user.localUserId ?? 0) > 0) {
      await ctx.db.insert("commands", {
        userId: user._id,
        localUserId: user.localUserId ?? 0,
        type: "log_workout_session",
        payloadJson: JSON.stringify({
          localDate: args.localDate,
          readiness: args.readiness,
          completed: args.completed,
        }),
        idempotencyKey: `log_workout_session:${user._id}:${args.localDate}:${now}`,
        status: "pending",
        attempts: 0,
        maxAttempts: 3,
        ttlExpiresAt: now + COMMAND_TTL_MS,
        createdAt: now,
        updatedAt: now,
      });
    }

    return { ok: true };
  },
});
