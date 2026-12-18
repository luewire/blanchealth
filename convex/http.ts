import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { authenticateWorker, extractBearerToken } from "./workerAuth";

const http = httpRouter();

function unauthorized() {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function verifyHmacSha256Hex(
  secret: string,
  rawBody: string,
  expectedHex: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex === expectedHex.toLowerCase();
}

async function verifyHmacSha256Base64(
  secret: string,
  rawBody: string,
  expectedB64: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return b64 === expectedB64;
}

// --- Scoped Worker Routes ---

http.route({
  path: "/worker/heartbeat",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!extractBearerToken(request)) return unauthorized();
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return json({ error: "invalid_json" }, 400);
    }
    const workerId = String(body.workerId ?? "vps-1");
    const auth = await authenticateWorker(ctx, request, { workerId });
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const res = await ctx.runMutation(internal.worker.recordHeartbeat, {
      workerId,
      version: String(body.version ?? "0.1.0"),
      uptimeSec: Number(body.uptimeSec ?? 0),
      queueDepth: Number(body.queueDepth ?? 0),
      memoryBytes: Number(body.memoryBytes ?? 0),
      googleHealthClientId: body.googleHealthClientId
        ? String(body.googleHealthClientId)
        : undefined,
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/commands/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!extractBearerToken(request)) return unauthorized();
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return json({ error: "invalid_json" }, 400);
    }
    const workerId = String(body.workerId ?? "vps-1");
    const auth = await authenticateWorker(ctx, request, { workerId });
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const cmd = await ctx.runMutation(internal.worker.claimCommand, {
      workerId,
    });
    return json({ command: cmd });
  }),
});

http.route({
  path: "/worker/commands/complete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.completeCommand, {
      commandId: body.commandId,
      ok: Boolean(body.ok),
      errorMessage: body.errorMessage ? String(body.errorMessage) : undefined,
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/settings",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const url = new URL(request.url);
    const sinceMs = Number(url.searchParams.get("sinceMs") ?? "0");
    const items = await ctx.runQuery(internal.worker.fetchSettingsSince, {
      sinceMs: Number.isFinite(sinceMs) ? sinceMs : 0,
    });
    return json({ settings: items });
  }),
});

http.route({
  path: "/worker/login/confirm",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.confirmLoginCode, {
      code: String(body.code ?? ""),
      externalAuthId: String(body.externalAuthId ?? ""),
      displayName: body.displayName ? String(body.displayName) : undefined,
      localUserId: Number(body.localUserId),
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/login/issue",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.issueTelegramLoginCode, {
      externalAuthId: String(body.externalAuthId ?? ""),
      displayName: body.displayName ? String(body.displayName) : undefined,
      localUserId: Number(body.localUserId),
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/link/verify",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.verifyLinkCode, {
      code: String(body.code ?? ""),
      channel: body.channel,
      externalId: String(body.externalId ?? ""),
      localUserId: Number(body.localUserId),
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/secrets/pending",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const url = new URL(request.url);
    const uid = url.searchParams.get("localUserId");
    const items = await ctx.runQuery(internal.worker.fetchPendingSecrets, {
      localUserId: uid ? Number(uid) : undefined,
    });
    return json({ secrets: items });
  }),
});

http.route({
  path: "/worker/secrets/report",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.reportSecretStatus, {
      secretId: body.secretId,
      status: body.status,
      error: body.error ? String(body.error) : undefined,
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/summaries",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.pushDailySummary, {
      localUserId: Number(body.localUserId),
      localDate: String(body.localDate ?? ""),
      caloriesKcal: Number(body.caloriesKcal ?? 0),
      proteinGrams: Number(body.proteinGrams ?? 0),
      carbsGrams: Number(body.carbsGrams ?? 0),
      fatGrams: Number(body.fatGrams ?? 0),
      waterMl: Number(body.waterMl ?? 0),
      sleepMinutes:
        typeof body.sleepMinutes === "number" ? body.sleepMinutes : undefined,
      steps: typeof body.steps === "number" ? body.steps : undefined,
      weightKg: typeof body.weightKg === "number" ? body.weightKg : undefined,
      weightSource:
        typeof body.weightSource === "string" ? body.weightSource : undefined,
      sleepSource:
        typeof body.sleepSource === "string" ? body.sleepSource : undefined,
      stepsSource:
        typeof body.stepsSource === "string" ? body.stepsSource : undefined,
      lightMinutes:
        typeof body.lightMinutes === "number" ? body.lightMinutes : undefined,
      moderateMinutes:
        typeof body.moderateMinutes === "number"
          ? body.moderateMinutes
          : undefined,
      vigorousMinutes:
        typeof body.vigorousMinutes === "number"
          ? body.vigorousMinutes
          : undefined,
      activeZoneMinutes:
        typeof body.activeZoneMinutes === "number"
          ? body.activeZoneMinutes
          : undefined,
      activityCaloriesKcal:
        typeof body.activityCaloriesKcal === "number"
          ? body.activityCaloriesKcal
          : undefined,
      exercisesSummary:
        typeof body.exercisesSummary === "string"
          ? body.exercisesSummary
          : undefined,
      workoutSessionKey:
        typeof body.workoutSessionKey === "string"
          ? body.workoutSessionKey
          : undefined,
      workoutSessionTitle:
        typeof body.workoutSessionTitle === "string"
          ? body.workoutSessionTitle
          : undefined,
      workoutReadinessChoice:
        typeof body.workoutReadinessChoice === "string"
          ? body.workoutReadinessChoice
          : undefined,
      workoutAdherenceStatus:
        typeof body.workoutAdherenceStatus === "string"
          ? body.workoutAdherenceStatus
          : undefined,
      workoutCompletedSource:
        typeof body.workoutCompletedSource === "string"
          ? body.workoutCompletedSource
          : undefined,
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/settings/workout",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const mode =
      body.workoutProgramMode === "strength" ||
      body.workoutProgramMode === "endurance"
        ? body.workoutProgramMode
        : "hybrid";
    const eq =
      body.workoutEquipment === "dumbbell" || body.workoutEquipment === "home"
        ? body.workoutEquipment
        : "gym";
    const res = await ctx.runMutation(internal.worker.pushWorkoutSettings, {
      localUserId: Number(body.localUserId),
      workoutProgramEnabled: Boolean(body.workoutProgramEnabled),
      workoutProgramMode: mode,
      workoutEquipment: eq,
      workoutDaysPerWeek: Number(body.workoutDaysPerWeek ?? 4),
      workoutPreferLowImpact: Boolean(body.workoutPreferLowImpact),
      workoutProteinPerKg: Number(body.workoutProteinPerKg ?? 1.6),
      runningFamiliar:
        typeof body.runningFamiliar === "boolean"
          ? body.runningFamiliar
          : undefined,
      anchorWeightKg:
        typeof body.anchorWeightKg === "number"
          ? body.anchorWeightKg
          : undefined,
      manualCaloriesBackup:
        typeof body.manualCaloriesBackup === "number"
          ? body.manualCaloriesBackup
          : undefined,
      manualProteinBackup:
        typeof body.manualProteinBackup === "number"
          ? body.manualProteinBackup
          : undefined,
      manualWaterBackup:
        typeof body.manualWaterBackup === "number"
          ? body.manualWaterBackup
          : undefined,
      targetCalories:
        typeof body.targetCalories === "number"
          ? body.targetCalories
          : undefined,
      targetProteinGrams:
        typeof body.targetProteinGrams === "number"
          ? body.targetProteinGrams
          : undefined,
      targetWaterMl:
        typeof body.targetWaterMl === "number" ? body.targetWaterMl : undefined,
      updatedAt: Number(body.updatedAt ?? Date.now()),
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/pkce/replenish",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.replenishPkcePool, {
      challenges: Array.isArray(body.challenges) ? body.challenges : [],
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/oauth/verifying",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const sessions = await ctx.runQuery(
      internal.worker.claimVerifyingOAuthSessions,
      {},
    );
    return json({ sessions });
  }),
});

http.route({
  path: "/worker/oauth/complete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.completeOAuthSession, {
      sessionId: body.sessionId,
      ok: Boolean(body.ok),
      error: body.error ? String(body.error) : undefined,
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/connections/status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.reportConnectionStatus, body);
    return json(res);
  }),
});

http.route({
  path: "/worker/channel-events/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const events = await ctx.runMutation(internal.worker.claimChannelEvents, {});
    return json({ events });
  }),
});

http.route({
  path: "/worker/channel-events/complete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.completeChannelEvent, {
      eventId: body.eventId,
      ok: Boolean(body.ok),
    });
    return json(res);
  }),
});

http.route({
  path: "/worker/users/delete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticateWorker(ctx, request);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const body = await request.json();
    const res = await ctx.runMutation(internal.worker.deleteUserCloudData, {
      localUserId: Number(body.localUserId),
    });
    return json(res);
  }),
});

// --- Public Webhook Receivers (Signature Verified) ---

http.route({
  path: "/webhooks/whatsapp",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (
      mode === "subscribe" &&
      token &&
      token === process.env.WHATSAPP_VERIFY_TOKEN
    ) {
      return new Response(challenge, { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }),
});

http.route({
  path: "/webhooks/whatsapp",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.WHATSAPP_APP_SECRET;
    const sig = request.headers.get("x-hub-signature-256") ?? "";
    const rawBody = await request.text();
    if (
      !secret ||
      !sig.startsWith("sha256=") ||
      !(await verifyHmacSha256Hex(secret, rawBody, sig.slice(7)))
    ) {
      return unauthorized();
    }

    const payload = JSON.parse(rawBody);
    const entries = Array.isArray(payload.entry) ? payload.entry : [];
    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        const value = change.value ?? {};
        for (const msg of value.messages ?? []) {
          await ctx.runMutation(internal.worker.enqueueChannelEvent, {
            channel: "whatsapp",
            externalEventId: String(msg.id ?? ""),
            externalUserId: String(msg.from ?? ""),
            replyTarget: value.metadata?.phone_number_id
              ? String(value.metadata.phone_number_id)
              : undefined,
            messageType: String(msg.type ?? "text"),
            payloadText: msg.text?.body ? String(msg.text.body) : undefined,
            mediaId: msg.image?.id ? String(msg.image.id) : undefined,
          });
        }
      }
    }
    return json({ ok: true });
  }),
});

http.route({
  path: "/webhooks/line",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.LINE_CHANNEL_SECRET;
    const sig = request.headers.get("x-line-signature") ?? "";
    const rawBody = await request.text();
    if (!secret || !(await verifyHmacSha256Base64(secret, rawBody, sig))) {
      return unauthorized();
    }

    const payload = JSON.parse(rawBody);
    for (const ev of payload.events ?? []) {
      const userId = ev.source?.userId ? String(ev.source.userId) : "";
      if (!userId) continue;
      await ctx.runMutation(internal.worker.enqueueChannelEvent, {
        channel: "line",
        externalEventId: String(ev.webhookEventId ?? ev.message?.id ?? ""),
        externalUserId: userId,
        replyTarget: ev.replyToken ? String(ev.replyToken) : undefined,
        messageType: String(ev.message?.type ?? ev.type ?? "text"),
        payloadText: ev.message?.text ? String(ev.message.text) : undefined,
        mediaId:
          ev.message?.type === "image" && ev.message?.id
            ? String(ev.message.id)
            : undefined,
      });
    }
    return json({ ok: true });
  }),
});

http.route({
  path: "/webhooks/whoop",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const secret = process.env.WHOOP_CLIENT_SECRET;
    const sig = request.headers.get("x-whoop-signature");
    if (secret && sig) {
      const ok = await verifyHmacSha256Base64(secret, rawBody, sig);
      if (!ok) return unauthorized();
    }
    const payload = JSON.parse(rawBody);
    await ctx.runMutation(internal.worker.enqueueProviderEvent, {
      provider: "whoop",
      externalEventId: String(
        payload.trace_id ?? payload.id ?? crypto.randomUUID(),
      ),
      externalUserId: payload.user_id ? String(payload.user_id) : undefined,
      eventType: String(payload.type ?? "unknown"),
      payloadJson: rawBody,
    });
    return json({ ok: true });
  }),
});

export default http;
