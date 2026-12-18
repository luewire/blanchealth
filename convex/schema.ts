import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    externalAuthId: v.string(),
    localUserId: v.optional(v.number()),
    displayName: v.optional(v.string()),
    timezone: v.string(),
    primaryChannel: v.union(
      v.literal("telegram"),
      v.literal("whatsapp"),
      v.literal("line"),
    ),
    role: v.union(v.literal("user"), v.literal("admin")),
    createdAt: v.number(),
  })
    .index("by_external_auth", ["externalAuthId"])
    .index("by_local_user", ["localUserId"])
    .index("by_created", ["createdAt"]),

  invites: defineTable({
    code: v.string(),
    channel: v.optional(
      v.union(v.literal("telegram"), v.literal("whatsapp"), v.literal("line")),
    ),
    externalId: v.optional(v.string()),
    email: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("revoked"),
    ),
    acceptedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_status", ["status", "createdAt"]),

  channelIdentities: defineTable({
    userId: v.id("users"),
    localUserId: v.optional(v.number()),
    channel: v.union(
      v.literal("telegram"),
      v.literal("whatsapp"),
      v.literal("line"),
    ),
    externalId: v.string(),
    linkedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_channel_external", ["channel", "externalId"]),

  linkCodes: defineTable({
    userId: v.id("users"),
    localUserId: v.optional(v.number()),
    channel: v.union(
      v.literal("telegram"),
      v.literal("whatsapp"),
      v.literal("line"),
    ),
    code: v.string(),
    used: v.boolean(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_user", ["userId"]),

  loginSessions: defineTable({
    code: v.string(),
    status: v.union(
      v.literal("waiting"),
      v.literal("confirmed"),
      v.literal("expired"),
    ),
    externalAuthId: v.optional(v.string()),
    displayName: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
  }).index("by_code", ["code"]),

  settings: defineTable({
    userId: v.id("users"),
    localUserId: v.number(),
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
    runningFamiliar: v.optional(v.boolean()),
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
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_updated_at", ["updatedAt"]),

  secrets: defineTable({
    userId: v.id("users"),
    localUserId: v.number(),
    kind: v.literal("gemini_api_key"),
    ciphertextB64: v.string(),
    keyVersion: v.number(),
    masked: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("valid"),
      v.literal("invalid"),
    ),
    error: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_user_kind", ["userId", "kind"])
    .index("by_status", ["status"]),

  connections: defineTable({
    userId: v.id("users"),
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
    updatedAt: v.number(),
  })
    .index("by_user_provider", ["userId", "provider"])
    .index("by_state", ["state", "updatedAt"]),

  pkcePool: defineTable({
    challenge: v.string(),
    consumed: v.boolean(),
    createdAt: v.number(),
  }).index("by_consumed", ["consumed", "createdAt"]),

  oauthSessions: defineTable({
    userId: v.id("users"),
    localUserId: v.number(),
    provider: v.string(),
    state: v.string(),
    codeChallenge: v.string(),
    redirectUri: v.optional(v.string()),
    code: v.optional(v.string()),
    status: v.union(
      v.literal("waiting"),
      v.literal("verifying"),
      v.literal("connected"),
      v.literal("failed"),
      v.literal("timeout"),
    ),
    error: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_state", ["state"])
    .index("by_status", ["status", "createdAt"])
    .index("by_user_provider", ["userId", "provider"]),

  commands: defineTable({
    userId: v.id("users"),
    localUserId: v.number(),
    type: v.union(
      v.literal("sync_now"),
      v.literal("disconnect_provider"),
      v.literal("validate_secret"),
      v.literal("delete_user_data"),
      v.literal("refresh_config"),
      v.literal("log_water"),
      v.literal("log_weight"),
      v.literal("log_workout_session"),
      v.literal("log_musculo_session"),
      v.literal("import_wearable_rows"),
    ),
    payloadJson: v.string(),
    idempotencyKey: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("claimed"),
      v.literal("succeeded"),
      v.literal("failed"),
      v.literal("expired"),
    ),
    attempts: v.number(),
    maxAttempts: v.number(),
    leaseExpiresAt: v.optional(v.number()),
    ttlExpiresAt: v.number(),
    claimedBy: v.optional(v.string()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_created", ["status", "createdAt"])
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_user_created", ["userId", "createdAt"]),

  providerEvents: defineTable({
    provider: v.string(),
    externalEventId: v.string(),
    externalUserId: v.optional(v.string()),
    eventType: v.string(),
    payloadJson: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("done"),
      v.literal("dead_letter"),
    ),
    attempts: v.number(),
    receivedAt: v.number(),
    ttlExpiresAt: v.number(),
  })
    .index("by_status_received", ["status", "receivedAt"])
    .index("by_external_event", ["provider", "externalEventId"]),

  channelEvents: defineTable({
    channel: v.union(v.literal("whatsapp"), v.literal("line")),
    externalEventId: v.string(),
    externalUserId: v.string(),
    replyTarget: v.optional(v.string()),
    messageType: v.string(),
    payloadText: v.optional(v.string()),
    mediaId: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("done"),
      v.literal("dead_letter"),
    ),
    attempts: v.number(),
    receivedAt: v.number(),
    ttlExpiresAt: v.number(),
  })
    .index("by_status_received", ["status", "receivedAt"])
    .index("by_external_event", ["channel", "externalEventId"]),

  dailySummaries: defineTable({
    userId: v.id("users"),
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
    computedAt: v.number(),
  })
    .index("by_user_date", ["userId", "localDate"])
    .index("by_local_user_date", ["localUserId", "localDate"])
    .index("by_local_date", ["localDate"]),

  musculoGymLogs: defineTable({
    userId: v.id("users"),
    localUserId: v.number(),
    localDate: v.string(),
    timestampMs: v.number(),
    status: v.union(v.literal("rest"), v.literal("light"), v.literal("gym")),
    lightKind: v.optional(v.string()),
    didStrengthTraining: v.boolean(),
    planKey: v.string(),
    outbound: v.string(),
    inbound: v.string(),
    outboundMinutes: v.number(),
    inboundMinutes: v.number(),
    soreness: v.union(
      v.literal("segar"),
      v.literal("agak_pegal"),
      v.literal("sangat_pegal"),
    ),
    treadmillType: v.string(),
    treadmillMinutes: v.number(),
    treadmillRpe: v.number(),
    treadmillLoad: v.number(),
    strengthDuration: v.number(),
    strengthRpe: v.number(),
    strengthLoad: v.number(),
    duration: v.number(),
    rpe: v.number(),
    sessionLoad: v.number(),
    aerobicMinutes: v.number(),
    isHardTreadmill: v.boolean(),
    isHeavyLegs: v.boolean(),
    isHeavyStrength: v.boolean(),
    exercisesActual: v.array(
      v.object({
        name: v.string(),
        actual: v.string(),
      }),
    ),
    notes: v.string(),
    updatedAt: v.number(),
  }).index("by_user_date", ["userId", "localDate"]),

  adminSessions: defineTable({
    tokenHash: v.string(),
    userId: v.id("users"),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_user", ["userId"]),

  workerHeartbeats: defineTable({
    workerId: v.string(),
    version: v.string(),
    uptimeSec: v.number(),
    queueDepth: v.number(),
    memoryBytes: v.number(),
    memoryLimitBytes: v.optional(v.number()),
    googleHealthClientId: v.optional(v.string()),
    region: v.optional(v.string()),
    notes: v.optional(v.string()),
    enabled: v.optional(v.boolean()),
    tokenHash: v.optional(v.string()),
    tokenPrefix: v.optional(v.string()),
    registeredAt: v.optional(v.number()),
    registeredBy: v.optional(v.id("users")),
    lastSeenAt: v.number(),
  })
    .index("by_worker", ["workerId"])
    .index("by_token_hash", ["tokenHash"]),
});
