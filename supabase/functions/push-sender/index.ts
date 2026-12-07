// Edge Function: push-sender
// Called by reminder-dispatcher
// Responsibility: Sends push notifications (FCM V1 direct, or Expo push API as
//                 fallback for Expo-style tokens) and writes notification_log.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { internalError } from "../_shared/http.ts";

// ── OAuth2 (JWT bearer) minting for FCM V1 ───────────────────────────────────

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri: string;
};

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input;
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signWithPrivateKey(pem: string, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));

  const key = await crypto.subtle.importKey(
    "pkcs8",
    der.buffer as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, data));
}

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const serviceAccountRaw = Deno.env.get("FCM_SERVICE_ACCOUNT");
  if (!serviceAccountRaw) {
    throw new Error("FCM_SERVICE_ACCOUNT secret is not set");
  }
  const sa: ServiceAccount = JSON.parse(serviceAccountRaw);

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: sa.token_uri,
      iat: now,
      exp: now + 3600,
    })
  );
  const signingInput = `${header}.${claims}`;
  const signature = base64UrlEncode(
    await signWithPrivateKey(sa.private_key, new TextEncoder().encode(signingInput))
  );
  const assertion = `${signingInput}.${signature}`;

  const tokenResponse = await fetch(sa.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!tokenResponse.ok) {
    throw new Error(`OAuth token exchange failed (HTTP ${tokenResponse.status})`);
  }

  const tokenData = await tokenResponse.json();
  cachedAccessToken = {
    token: tokenData.access_token,
    expiresAt: now + (tokenData.expires_in ?? 3600) * 1000,
  };
  return cachedAccessToken.token;
}

type PushPayload = { title: string; body: string; reminderId: string; billId: string | null; daily?: boolean };

type PushResult =
  | { token: string; ok: true; providerId?: string }
  | { token: string; ok: false; error: string; unregistered?: boolean };

function failedPush(token: string, error: unknown): PushResult {
  return { token, ok: false, error: error instanceof Error ? error.message : String(error) };
}

// ── FCM V1 send ───────────────────────────────────────────────────────────────

async function sendFcmV1(
  token: string,
  payload: PushPayload,
  projectId: string
): Promise<PushResult> {
  const accessToken = await getAccessToken();

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: payload.title, body: payload.body },
          data: {
            reminderId: payload.reminderId,
            billId: payload.billId ?? "",
            ...(payload.daily ? { reminderType: "daily" } : {}),
          },
          android: {
            priority: "high",
            notification: {
              channelId: "reminders",
              ...(payload.daily ? { tag: payload.reminderId } : {}),
              sound: "default",
            },
          },
        },
      }),
    }
  );

  if (!response.ok) {
    const result = await response.json().catch(() => null) as {
      error?: { message?: string; details?: { errorCode?: string }[] };
    } | null;
    const unregistered = result?.error?.details?.some((detail) => detail.errorCode === "UNREGISTERED")
      || result?.error?.message === "NotRegistered";
    return {
      token,
      ok: false,
      error: unregistered ? "UNREGISTERED" : result?.error?.message ?? `HTTP ${response.status}`,
      unregistered,
    };
  }

  const result = await response.json();
  return { token, ok: true, providerId: result.name };
}

// ── Expo push API (fallback for ExponentPushToken[...] tokens) ───────────────

async function sendExpoPush(
  tokens: string[],
  payload: PushPayload
): Promise<PushResult[]> {
  const messages = tokens.map((t) => ({
    to: t,
    sound: "default",
    title: payload.title,
    body: payload.body,
    data: {
      reminderId: payload.reminderId,
      billId: payload.billId,
      ...(payload.daily ? { reminderType: "daily" } : {}),
    },
  }));

  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(messages),
  });

  const result = await response.json();
  if (!response.ok || !Array.isArray(result.data)) {
    return tokens.map((token) => failedPush(token, result.errors?.[0]?.message ?? `Expo HTTP ${response.status}`));
  }

  return tokens.map((token, index): PushResult => {
    const ticket = result.data[index];
    if (ticket?.status === "ok") return { token, ok: true, providerId: ticket.id };
    const unregistered = ticket?.details?.error === "DeviceNotRegistered" || ticket?.message === "NotRegistered";
    return {
      token, ok: false, unregistered,
      error: unregistered ? "DeviceNotRegistered" : ticket?.details?.error ?? "Expo did not accept the push",
    };
  });
}

// ── Handler ───────────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders(req) });
  }

  // Guard: only reminder-dispatcher (or any caller with CRON_SECRET) may send
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      headers: { ...corsHeaders(req), "Content-Type": "application/json" },
      status: 401,
    });
  }

  try {
    const { digestId, reminderId, userId, title, body, billId } = await req.json();

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Get user's push tokens
    const { data: tokens, error: tokenError } = await supabase
      .from("push_tokens")
      .select("expo_push_token")
      .eq("user_id", userId);

    if (tokenError) throw tokenError;

    if (!tokens || tokens.length === 0) {
      if (!digestId) {
        await supabase.from("scheduled_reminders")
          .update({ status: "skipped", sent_at: new Date().toISOString() })
          .eq("id", reminderId);
      }

      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: "no_push_tokens" }),
        {
          headers: { ...corsHeaders(req), "Content-Type": "application/json" },
          status: 200,
        }
      );
    }

    const payload: PushPayload = {
      title, body, reminderId: digestId ?? reminderId, billId: billId ?? null, daily: Boolean(digestId),
    };

    // Route each token: raw FCM registration tokens go through FCM V1;
    // Expo-format tokens through the Expo push API.
    const isExpoToken = (token: string) => /^(Expo|Exponent)PushToken\[/.test(token);
    const tokenValues = tokens.map((row) => row.expo_push_token);
    const expoTokens = tokenValues.filter(isExpoToken);
    const fcmTokens = tokenValues.filter((token) => !isExpoToken(token));

    const deliveryStarted = new Date().toISOString();
    const deliveries: Promise<PushResult | PushResult[]>[] = [];
    if (fcmTokens.length > 0) {
      const sa: ServiceAccount = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "{}");
      deliveries.push(...fcmTokens.map((token) => sendFcmV1(token, payload, sa.project_id)
        .catch((error) => failedPush(token, error))));
    }
    // Expo accepts up to 100 messages per request and returns matching tickets.
    for (let offset = 0; offset < expoTokens.length; offset += 100) {
      const batch = expoTokens.slice(offset, offset + 100);
      deliveries.push(sendExpoPush(batch, payload)
        .catch((error) => batch.map((token) => failedPush(token, error))));
    }

    const results = (await Promise.all(deliveries)).flat();
    const accepted = results.find((result) => result.ok);
    const staleTokens = results.filter((result) => !result.ok && result.unregistered).map((result) => result.token);
    const failure = results.find((result) => !result.ok && !result.unregistered);

    if (staleTokens.length > 0) {
      const { error } = await supabase.from("push_tokens").delete()
        .eq("user_id", userId)
        .in("expo_push_token", staleTokens)
        .lte("last_used_at", deliveryStarted);
      if (error) console.error("Could not remove unregistered push tokens", error.code);
    }

    const status = accepted ? "sent" : failure ? "failed" : "skipped";
    const { error: logError } = await supabase.from("notification_log").insert({
      ...(digestId ? { daily_reminder_id: digestId } : { scheduled_reminder_id: reminderId }),
      user_id: userId,
      channel: "push",
      provider_message_id: accepted?.providerId,
      status,
      error: failure?.ok === false ? failure.error : staleTokens.length > 0 ? "Unregistered device" : undefined,
    });
    if (logError) console.error("Could not log push delivery", logError.code);

    if (!digestId) {
      await supabase.from("scheduled_reminders")
        .update({ status, sent_at: new Date().toISOString() })
        .eq("id", reminderId);
    }

    return new Response(
      JSON.stringify({ success: status !== "failed", skipped: status === "skipped" }),
      {
        headers: { ...corsHeaders(req), "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (error) {
    return internalError(req, "push-sender", error);
  }
});
