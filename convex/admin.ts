import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const RETRY_TTL_MS = 30 * 60 * 1000;
const WORKER_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function generateRandomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return bytesToHex(new Uint8Array(digest));
}

function jakartaDateString(nowMs: number): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date(nowMs));
}

async function requireAdmin(ctx: QueryCtx | MutationCtx, token: string) {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length < 32) {
    throw new Error("Sesi admin tidak valid.");
  }
  const tokenHash = await sha256Hex(trimmed);
  const session = await ctx.db
    .query("adminSessions")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();

  if (!session || session.expiresAt <= Date.now()) {
    throw new Error("Sesi admin tidak valid.");
  }

  const user = await ctx.db.get(session.userId);
  if (!user || user.role !== "admin") {
    throw new Error("Sesi admin tidak valid.");
  }

  return { session, user };
}

export const verifyAdminLogin = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      return {
        ok: false as const,
        reason: "Masukkan kode 6 karakter dari perintah /login di bot.",
      };
    }

    const loginSession = await ctx.db
      .query("loginSessions")
      .withIndex("by_code", (q) => q.eq("code", normalized))
      .unique();

    const now = Date.now();
    if (
      !loginSession ||
      !loginSession.externalAuthId ||
      loginSession.status !== "confirmed" ||
      loginSession.expiresAt < now
    ) {
      return {
        ok: false as const,
        reason: "Kode tidak valid atau akun bukan admin.",
      };
    }

    const user = await ctx.db
      .query("users")
      .withIndex("by_external_auth", (q) =>
        q.eq("externalAuthId", loginSession.externalAuthId!),
      )
      .unique();

    if (!user || user.role !== "admin") {
      return {
        ok: false as const,
        reason: "Kode tidak valid atau akun bukan admin.",
      };
    }

    await ctx.db.patch(loginSession._id, {
      status: "expired",
      expiresAt: 0,
    });

    const token = generateRandomToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = now + ADMIN_SESSION_TTL_MS;

    await ctx.db.insert("adminSessions", {
      tokenHash,
      userId: user._id,
      expiresAt,
      createdAt: now,
    });

    return {
      ok: true as const,
      token,
      expiresAt,
      admin: {
        displayName: user.displayName ?? "Admin",
        externalAuthId: user.externalAuthId,
        role: user.role,
      },
    };
  },
});

export const endAdminSession = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const trimmed = token.trim();
    if (!trimmed) return { ok: true };
    const tokenHash = await sha256Hex(trimmed);
    const session = await ctx.db
      .query("adminSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (session) {
      await ctx.db.delete(session._id);
    }
    return { ok: true };
  },
});

export const getOverview = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const { user } = await requireAdmin(ctx, token);
    const now = Date.now();
    const todayLocalDate = jakartaDateString(now);

    const [
      users,
      todaySummaries,
      invites,
      commands,
      providerEvents,
      channelEvents,
      connections,
      heartbeats,
    ] = await Promise.all([
      ctx.db.query("users").collect(),
      ctx.db
        .query("dailySummaries")
        .withIndex("by_local_date", (q) => q.eq("localDate", todayLocalDate))
        .collect(),
      ctx.db.query("invites").collect(),
      ctx.db.query("commands").collect(),
      ctx.db.query("providerEvents").collect(),
      ctx.db.query("channelEvents").collect(),
      ctx.db.query("connections").collect(),
      ctx.db.query("workerHeartbeats").collect(),
    ]);

    const activeUserIds = new Set<string>();
    for (const s of todaySummaries) {
      activeUserIds.add(s.userId);
    }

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
    for (const cmd of commands) {
      commandCounts[cmd.status] += 1;
    }

    let providerPending = 0;
    let providerDeadLetter = 0;
    for (const ev of providerEvents) {
      if (ev.status === "pending" || ev.status === "processing") providerPending += 1;
      if (ev.status === "dead_letter") providerDeadLetter += 1;
    }

    let channelPending = 0;
    let channelDeadLetter = 0;
    for (const ev of channelEvents) {
      if (ev.status === "pending" || ev.status === "processing") channelPending += 1;
      if (ev.status === "dead_letter") channelDeadLetter += 1;
    }

    const connectionCounts = {
      connected: 0,
      error: 0,
      waiting: 0,
      disconnected: 0,
    };
    for (const conn of connections) {
      if (conn.state === "connected") connectionCounts.connected += 1;
      else if (conn.state === "error" || conn.state === "timeout") {
        connectionCounts.error += 1;
      } else if (conn.state === "waiting" || conn.state === "verifying") {
        connectionCounts.waiting += 1;
      } else {
        connectionCounts.disconnected += 1;
      }
    }

    const userMap = new Map<string, string>();
    for (const u of users) {
      userMap.set(u._id, u.displayName ?? u.externalAuthId);
    }

    type FailureRow = {
      id: string;
      source: "commands" | "providerEvents" | "channelEvents";
      kind: string;
      status: string;
      attempts: number;
      error?: string;
      subject: string;
      createdAt: number;
    };

    const failures: FailureRow[] = [];
    for (const c of commands) {
      if (c.status === "failed" || c.status === "expired") {
        failures.push({
          id: c._id,
          source: "commands",
          kind: c.type,
          status: c.status,
          attempts: c.attempts,
          error: c.lastError,
          subject: userMap.get(c.userId) ?? `User #${c.localUserId}`,
          createdAt: c.updatedAt,
        });
      }
    }
    for (const ev of providerEvents) {
      if (ev.status === "dead_letter") {
        failures.push({
          id: ev._id,
          source: "providerEvents",
          kind: `${ev.provider}:${ev.eventType}`,
          status: ev.status,
          attempts: ev.attempts,
          subject: ev.externalUserId ?? ev.provider,
          createdAt: ev.receivedAt,
        });
      }
    }
    for (const ev of channelEvents) {
      if (ev.status === "dead_letter") {
        failures.push({
          id: ev._id,
          source: "channelEvents",
          kind: `${ev.channel}:${ev.messageType}`,
          status: ev.status,
          attempts: ev.attempts,
          subject: ev.externalUserId,
          createdAt: ev.receivedAt,
        });
      }
    }
    failures.sort((a, b) => b.createdAt - a.createdAt);

    return {
      admin: {
        displayName: user.displayName ?? "Admin",
        externalAuthId: user.externalAuthId,
      },
      todayLocalDate,
      counts: {
        totalUsers: users.length,
        adminUsers: users.filter((u) => u.role === "admin").length,
        activeTodayUsers: activeUserIds.size,
        pendingQueue:
          commandCounts.pending +
          commandCounts.claimed +
          providerPending +
          channelPending,
        deadLetterAndFailed:
          commandCounts.failed +
          commandCounts.expired +
          providerDeadLetter +
          channelDeadLetter,
        invites: inviteCounts,
        commands: commandCounts,
        connections: connectionCounts,
      },
      workers: heartbeats.map((h) => ({
        workerId: h.workerId,
        version: h.version,
        uptimeSec: h.uptimeSec,
        queueDepth: h.queueDepth,
        memoryBytes: h.memoryBytes,
        memoryLimitBytes: WORKER_MEMORY_LIMIT_BYTES,
        hasGoogleHealthClientId: Boolean(h.googleHealthClientId),
        lastSeenAt: h.lastSeenAt,
      })),
      recentFailures: failures.slice(0, 8),
    };
  },
});

export const listUsers = query({
  args: {
    token: v.string(),
    search: v.optional(v.string()),
    role: v.optional(v.union(v.literal("all"), v.literal("user"), v.literal("admin"))),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { token, search, role, limit }) => {
    await requireAdmin(ctx, token);
    const maxItems = Math.min(Math.max(limit ?? 100, 1), 200);
    const users = await ctx.db
      .query("users")
      .withIndex("by_created")
      .order("desc")
      .collect();

    const [identities, connections, secrets] = await Promise.all([
      ctx.db.query("channelIdentities").collect(),
      ctx.db.query("connections").collect(),
      ctx.db.query("secrets").collect(),
    ]);

    const identityMap = new Map<string, string[]>();
    for (const id of identities) {
      const list = identityMap.get(id.userId) ?? [];
      list.push(id.channel);
      identityMap.set(id.userId, list);
    }

    const connMap = new Map<
      string,
      Array<{ provider: string; state: string; lastSyncAt?: number }>
    >();
    for (const c of connections) {
      const list = connMap.get(c.userId) ?? [];
      list.push({
        provider: c.provider,
        state: c.state,
        lastSyncAt: c.lastSyncAt,
      });
      connMap.set(c.userId, list);
    }

    const secretMap = new Map<string, { status: string; masked: string }>();
    for (const s of secrets) {
      if (s.kind === "gemini_api_key") {
        secretMap.set(s.userId, { status: s.status, masked: s.masked });
      }
    }

    const q = search?.trim().toLowerCase() ?? "";
    const filtered = users.filter((u) => {
      if (role && role !== "all" && u.role !== role) return false;
      if (!q) return true;
      return (
        (u.displayName ?? "").toLowerCase().includes(q) ||
        u.externalAuthId.toLowerCase().includes(q) ||
        u.primaryChannel.toLowerCase().includes(q)
      );
    });

    return {
      totalMatched: filtered.length,
      items: filtered.slice(0, maxItems).map((u) => {
        const userConns = connMap.get(u._id) ?? [];
        const userSecret = secretMap.get(u._id);
        return {
          _id: u._id,
          displayName: u.displayName ?? "Tanpa nama",
          externalAuthId: u.externalAuthId,
          primaryChannel: u.primaryChannel,
          channels: identityMap.get(u._id) ?? [u.primaryChannel],
          role: u.role,
          timezone: u.timezone,
          createdAt: u.createdAt,
          connectedProviders: userConns
            .filter((c) => c.state === "connected")
            .map((c) => c.provider),
          errorProviders: userConns
            .filter((c) => c.state === "error" || c.state === "timeout")
            .map((c) => c.provider),
          geminiKeyStatus: userSecret?.status ?? "missing",
        };
      }),
    };
  },
});

export const listInvites = query({
  args: {
    token: v.string(),
    status: v.optional(
      v.union(
        v.literal("all"),
        v.literal("pending"),
        v.literal("accepted"),
        v.literal("revoked"),
      ),
    ),
  },
  handler: async (ctx, { token, status }) => {
    await requireAdmin(ctx, token);
    const allInvites = await ctx.db.query("invites").collect();
    const users = await ctx.db.query("users").collect();
    const userMap = new Map<string, string>();
    for (const u of users) {
      userMap.set(u._id, u.displayName ?? u.externalAuthId);
    }

    const filtered = allInvites
      .filter((inv) => !status || status === "all" || inv.status === status)
      .sort((a, b) => b.createdAt - a.createdAt);

    return filtered.map((inv) => ({
      _id: inv._id,
      code: inv.code,
      channel: inv.channel ?? null,
      externalId: inv.externalId ?? null,
      email: inv.email ?? null,
      status: inv.status,
      acceptedBy: inv.acceptedByUserId
        ? (userMap.get(inv.acceptedByUserId) ?? "Pengguna")
        : null,
      createdAt: inv.createdAt,
    }));
  },
});

export const createInvite = mutation({
  args: {
    token: v.string(),
    channel: v.optional(
      v.union(v.literal("telegram"), v.literal("whatsapp"), v.literal("line")),
    ),
    externalId: v.optional(v.string()),
    email: v.optional(v.string()),
  },
  handler: async (ctx, { token, channel, externalId, email }) => {
    await requireAdmin(ctx, token);
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let attempt = 0; attempt < 6; attempt++) {
      const bytes = new Uint8Array(6);
      crypto.getRandomValues(bytes);
      let suffix = "";
      for (let i = 0; i < 6; i++) {
        suffix += alphabet[bytes[i] % alphabet.length];
      }
      const candidate = `BH-${suffix}`;
      const existing = await ctx.db
        .query("invites")
        .withIndex("by_code", (q) => q.eq("code", candidate))
        .unique();
      if (!existing) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      throw new Error("Gagal membuat kode undangan unik.");
    }

    const id = await ctx.db.insert("invites", {
      code,
      channel,
      externalId: externalId?.trim() || undefined,
      email: email?.trim() || undefined,
      status: "pending",
      createdAt: Date.now(),
    });
    return { _id: id, code };
  },
});

export const revokeInvite = mutation({
  args: {
    token: v.string(),
    inviteId: v.id("invites"),
  },
  handler: async (ctx, { token, inviteId }) => {
    await requireAdmin(ctx, token);
    const invite = await ctx.db.get(inviteId);
    if (!invite) {
      throw new Error("Undangan tidak ditemukan.");
    }
    if (invite.status !== "pending") {
      throw new Error("Hanya undangan tertunda yang bisa dicabut.");
    }
    await ctx.db.patch(inviteId, { status: "revoked" });
    return { ok: true };
  },
});

export const listQueue = query({
  args: {
    token: v.string(),
    source: v.union(
      v.literal("commands"),
      v.literal("providerEvents"),
      v.literal("channelEvents"),
    ),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { token, source, status, limit }) => {
    await requireAdmin(ctx, token);
    const maxItems = Math.min(Math.max(limit ?? 80, 1), 200);

    if (source === "commands") {
      const [rows, users] = await Promise.all([
        ctx.db.query("commands").order("desc").take(250),
        ctx.db.query("users").collect(),
      ]);
      const userMap = new Map<string, string>();
      for (const u of users) {
        userMap.set(u._id, u.displayName ?? u.externalAuthId);
      }
      const filtered = rows.filter(
        (r) => !status || status === "all" || r.status === status,
      );
      return filtered.slice(0, maxItems).map((r) => ({
        _id: r._id,
        source: "commands" as const,
        kind: r.type,
        subject: userMap.get(r.userId) ?? `User #${r.localUserId}`,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.maxAttempts,
        error: r.lastError ?? null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
    }

    if (source === "providerEvents") {
      const rows = await ctx.db.query("providerEvents").order("desc").take(250);
      const filtered = rows.filter(
        (r) => !status || status === "all" || r.status === status,
      );
      return filtered.slice(0, maxItems).map((r) => ({
        _id: r._id,
        source: "providerEvents" as const,
        kind: `${r.provider}:${r.eventType}`,
        subject: r.externalUserId ?? r.externalEventId,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: 5,
        error: null,
        createdAt: r.receivedAt,
        updatedAt: r.receivedAt,
      }));
    }

    const rows = await ctx.db.query("channelEvents").order("desc").take(250);
    const filtered = rows.filter(
      (r) => !status || status === "all" || r.status === status,
    );
    return filtered.slice(0, maxItems).map((r) => ({
      _id: r._id,
      source: "channelEvents" as const,
      kind: `${r.channel}:${r.messageType}`,
      subject: r.externalUserId,
      status: r.status,
      attempts: r.attempts,
      maxAttempts: 5,
      error: null,
      createdAt: r.receivedAt,
      updatedAt: r.receivedAt,
    }));
  },
});

export const retryQueueItem = mutation({
  args: {
    token: v.string(),
    source: v.union(
      v.literal("commands"),
      v.literal("providerEvents"),
      v.literal("channelEvents"),
    ),
    id: v.string(),
  },
  handler: async (ctx, { token, source, id }) => {
    await requireAdmin(ctx, token);
    const now = Date.now();

    if (source === "commands") {
      const doc = await ctx.db.get(id as Id<"commands">);
      if (!doc) throw new Error("Item perintah tidak ditemukan.");
      if (doc.status !== "failed" && doc.status !== "expired") {
        throw new Error("Hanya perintah failed atau expired yang dapat diulang.");
      }
      await ctx.db.patch(doc._id, {
        status: "pending",
        attempts: 0,
        leaseExpiresAt: undefined,
        claimedBy: undefined,
        lastError: undefined,
        ttlExpiresAt: now + RETRY_TTL_MS,
        updatedAt: now,
      });
      return { ok: true };
    }

    if (source === "providerEvents") {
      const doc = await ctx.db.get(id as Id<"providerEvents">);
      if (!doc) throw new Error("Event provider tidak ditemukan.");
      if (doc.status !== "dead_letter") {
        throw new Error("Hanya event dead_letter yang dapat diulang.");
      }
      await ctx.db.patch(doc._id, {
        status: "pending",
        attempts: 0,
        ttlExpiresAt: now + RETRY_TTL_MS,
      });
      return { ok: true };
    }

    const doc = await ctx.db.get(id as Id<"channelEvents">);
    if (!doc) throw new Error("Event kanal tidak ditemukan.");
    if (doc.status !== "dead_letter") {
      throw new Error("Hanya event dead_letter yang dapat diulang.");
    }
    await ctx.db.patch(doc._id, {
      status: "pending",
      attempts: 0,
      ttlExpiresAt: now + RETRY_TTL_MS,
    });
    return { ok: true };
  },
});

export const listIntegrations = query({
  args: {
    token: v.string(),
    state: v.optional(v.string()),
  },
  handler: async (ctx, { token, state }) => {
    await requireAdmin(ctx, token);
    const [connections, users, secrets, oauthSessions] = await Promise.all([
      ctx.db.query("connections").collect(),
      ctx.db.query("users").collect(),
      ctx.db.query("secrets").collect(),
      ctx.db.query("oauthSessions").order("desc").take(100),
    ]);

    const userMap = new Map<
      string,
      { displayName: string; primaryChannel: string }
    >();
    for (const u of users) {
      userMap.set(u._id, {
        displayName: u.displayName ?? u.externalAuthId,
        primaryChannel: u.primaryChannel,
      });
    }

    const filteredConnections = connections
      .filter((c) => !state || state === "all" || c.state === state)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => {
        const owner = userMap.get(c.userId);
        return {
          _id: c._id,
          provider: c.provider,
          state: c.state,
          userName: owner?.displayName ?? `User #${c.localUserId}`,
          primaryChannel: owner?.primaryChannel ?? "telegram",
          lastSyncAt: c.lastSyncAt ?? null,
          lastError: c.lastError ?? null,
          updatedAt: c.updatedAt,
        };
      });

    const secretCounts = { valid: 0, invalid: 0, pending: 0 };
    for (const s of secrets) {
      if (s.kind === "gemini_api_key") {
        secretCounts[s.status] += 1;
      }
    }

    const recentOAuthIssues = oauthSessions
      .filter((o) => o.status === "failed" || o.status === "timeout")
      .slice(0, 12)
      .map((o) => ({
        _id: o._id,
        provider: o.provider,
        status: o.status,
        error: o.error ?? null,
        userName: userMap.get(o.userId)?.displayName ?? `User #${o.localUserId}`,
        createdAt: o.createdAt,
      }));

    return {
      connections: filteredConnections,
      secretCounts,
      recentOAuthIssues,
    };
  },
});

export const setRole = internalMutation({
  args: {
    externalAuthId: v.string(),
    role: v.union(v.literal("user"), v.literal("admin")),
  },
  handler: async (ctx, { externalAuthId, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_external_auth", (q) =>
        q.eq("externalAuthId", externalAuthId.trim()),
      )
      .unique();
    if (!user) {
      throw new Error(`Pengguna dengan externalAuthId "${externalAuthId}" tidak ditemukan.`);
    }
    await ctx.db.patch(user._id, { role });
    return {
      ok: true,
      userId: user._id,
      displayName: user.displayName ?? null,
      role,
    };
  },
});
