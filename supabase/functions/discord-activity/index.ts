// Pravix Music: Global Activity Monitoring & 8-Channel Discord Webhook Edge Function
// Deploy: supabase functions deploy discord-activity --no-verify-jwt
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const ADMIN_EMAILS = new Set(["prince.kumar.dev.in@gmail.com", "prince12kumarixc@gmail.com"]);

const WEBHOOK_CONFIG: Record<
  string,
  { secret: string; channel: string; title: string; color: number }
> = {
  ACCOUNT_CREATED: {
    secret: "DISCORD_WEBHOOK_ACCOUNT_CREATED",
    channel: "#account-created",
    title: "Pravix Music - New Account Created",
    color: 3447003, // Blue
  },
  LOGIN: {
    secret: "DISCORD_WEBHOOK_LOGIN",
    channel: "#user-login",
    title: "Pravix Music - User Login",
    color: 3066993, // Green
  },
  LOGOUT: {
    secret: "DISCORD_WEBHOOK_LOGOUT",
    channel: "#user-logout",
    title: "Pravix Music - User Logout",
    color: 15158332, // Red
  },
  SONG_PLAY: {
    secret: "DISCORD_WEBHOOK_SONG_PLAY",
    channel: "#song-play",
    title: "Pravix Music - Now Playing",
    color: 10181046, // Purple
  },
  VIP_ACTIVATED: {
    secret: "DISCORD_WEBHOOK_VIP_ACTIVATED",
    channel: "#vip-activated",
    title: "Pravix Music - VIP Activated",
    color: 15844367, // Gold
  },
  VIP_DEACTIVATED: {
    secret: "DISCORD_WEBHOOK_VIP_DEACTIVATED",
    channel: "#vip-deactivated",
    title: "Pravix Music - VIP Deactivated",
    color: 15105570, // Orange
  },
  ACCOUNT_DELETED: {
    secret: "DISCORD_WEBHOOK_ACCOUNT_DELETED",
    channel: "#account-deleted",
    title: "Pravix Music - Account Deleted",
    color: 10038562, // Dark Red
  },
  SYSTEM_ALERTS: {
    secret: "DISCORD_WEBHOOK_SYSTEM_ALERTS",
    channel: "#system-alerts",
    title: "Pravix Music - System Alert",
    color: 13632027, // Crimson
  },
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function formatIst(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  return (
    d.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }) + " IST"
  );
}

function buildEmbed(ev: any) {
  const cfg = WEBHOOK_CONFIG[ev.event_type] ?? WEBHOOK_CONFIG.SYSTEM_ALERTS;
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  const meta = ev.event_metadata || {};

  if (ev.event_type !== "SYSTEM_ALERTS") {
    fields.push({ name: "Username", value: String(ev.username || "Pravix Listener"), inline: true });
    fields.push({ name: "Event", value: String(ev.event_type), inline: true });
  }

  if (ev.event_type === "LOGIN") {
    fields.push({ name: "Platform", value: String(ev.platform || "Unknown"), inline: true });
    if (meta.app_version) fields.push({ name: "App Version", value: String(meta.app_version), inline: true });
  } else if (ev.event_type === "LOGOUT") {
    fields.push({ name: "Platform", value: String(ev.platform || "Unknown"), inline: true });
    if (typeof meta.session_duration_sec === "number" && meta.session_duration_sec >= 0) {
      const m = Math.floor(meta.session_duration_sec / 60);
      const s = meta.session_duration_sec % 60;
      fields.push({ name: "Session Duration", value: `${m}m ${s}s`, inline: true });
    }
  } else if (ev.event_type === "ACCOUNT_CREATED") {
    fields.push({ name: "Platform", value: String(ev.platform || "Unknown"), inline: true });
  } else if (ev.event_type === "SONG_PLAY") {
    fields.push({ name: "Song", value: String(ev.song_title || "Unknown Track"), inline: true });
    fields.push({ name: "Artist", value: String(ev.artist || "Unknown Artist"), inline: true });
    if (meta.album) fields.push({ name: "Album", value: String(meta.album), inline: true });
    if (typeof ev.duration_sec === "number" && ev.duration_sec > 0) {
      const m = Math.floor(ev.duration_sec / 60);
      const s = ev.duration_sec % 60;
      fields.push({ name: "Duration", value: `${m}:${s < 10 ? "0" : ""}${s}`, inline: true });
    }
    fields.push({ name: "Platform", value: String(ev.platform || "Unknown"), inline: true });
  } else if (ev.event_type === "VIP_ACTIVATED" || ev.event_type === "VIP_DEACTIVATED") {
    const v = ev.vip_details || {};
    const isAct = ev.event_type === "VIP_ACTIVATED";
    fields.push({ name: "Status", value: isAct ? "Activated" : "Deactivated", inline: true });
    fields.push({ name: "Plan", value: String(v.plan || (isAct ? "LIFETIME" : "FREE")).toUpperCase(), inline: true });
    if (v.previous_plan) fields.push({ name: "Previous Plan", value: String(v.previous_plan).toUpperCase(), inline: true });
    if (v.source) fields.push({ name: "Source", value: String(v.source), inline: true });
    if (v.reason) fields.push({ name: "Reason", value: String(v.reason), inline: true });
  } else if (ev.event_type === "ACCOUNT_DELETED") {
    fields.push({ name: "Status", value: "Account Deleted", inline: true });
    if (meta.source) fields.push({ name: "Source", value: String(meta.source), inline: true });
  } else if (ev.event_type === "SYSTEM_ALERTS") {
    fields.push({ name: "Category", value: String(meta.category || "Queue Delivery"), inline: true });
    fields.push({ name: "Subsystem", value: String(meta.subsystem || "discord-activity"), inline: true });
    fields.push({ name: "Error", value: String(meta.error || "Unknown system alert").slice(0, 900), inline: false });
  }

  fields.push({ name: "Time (IST)", value: formatIst(ev.created_at), inline: false });

  return {
    embeds: [
      {
        title: `${ev.event_type} — ${cfg.title}`,
        color: cfg.color,
        fields,
        footer: { text: `Pravix Global Activity Monitor • ${cfg.channel}` },
        timestamp: ev.created_at || new Date().toISOString(),
      },
    ],
  };
}

async function sendDiscord(
  webhookUrl: string,
  payload: unknown,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; retryAfterMs?: number; error?: string }> {
  try {
    const res = await fetchFn(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return { ok: true, status: res.status };
    if (res.status === 429) {
      let retryAfterMs = 5000;
      try {
        const body = await res.json();
        if (typeof body?.retry_after === "number") {
          retryAfterMs = Math.ceil(body.retry_after * 1000) + 500;
        }
      } catch { /* ignore */ }
      return { ok: false, status: 429, retryAfterMs, error: "Discord rate limit (429)" };
    }
    const text = await res.text().catch(() => "");
    return { ok: false, status: res.status, error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : "Network error" };
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length === 0 || ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

export interface HandlerDeps {
  createClientFn?: typeof createClient;
  envGet?: (key: string) => string | undefined;
  fetchFn?: typeof fetch;
}

async function processQueue(
  adminClient: any,
  envGet: (key: string) => string | undefined = (k) => Deno.env.get(k),
  fetchFn: typeof fetch = fetch
) {
  // Reclaim any jobs left stuck in 'processing' for > 2 minutes after a worker crash
  const staleBeforeIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  await adminClient
    .from("pravix_notification_queue")
    .update({ status: "pending", locked_at: null, last_error: "Worker lease expired; reclaimed" })
    .eq("status", "processing")
    .lt("locked_at", staleBeforeIso);

  const nowIso = new Date().toISOString();
  const { data: jobs, error: qErr } = await adminClient
    .from("pravix_notification_queue")
    .select("*, pravix_activity_events(*)")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", nowIso)
    .order("created_at", { ascending: true })
    .limit(20);

  if (qErr) {
    throw new Error(`Queue query failed: ${qErr.message}`);
  }
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return { processed: 0, delivered: 0, failed: 0 };
  }

  const { data: settings } = await adminClient
    .from("pravix_discord_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  let delivered = 0;
  let failed = 0;

  for (const job of jobs) {
    if (job.attempts >= job.max_attempts) continue;
    const ev = job.pravix_activity_events;
    if (!ev) continue;

    // Atomic claim with lease timestamp to prevent duplicate Discord delivery across concurrent workers
    const { data: claimed } = await adminClient
      .from("pravix_notification_queue")
      .update({ status: "processing", locked_at: new Date().toISOString() })
      .eq("id", job.id)
      .in("status", ["pending", "failed"])
      .select("id");
    if (!Array.isArray(claimed) || claimed.length === 0) continue;

    const globalEnabled = settings?.enabled ?? true;
    const evEnabled = settings?.enabled_events?.[job.event_type] ?? true;
    if (!globalEnabled || !evEnabled) {
      await adminClient
        .from("pravix_notification_queue")
        .update({ status: "skipped", locked_at: null })
        .eq("id", job.id);
      continue;
    }

    const cfg = WEBHOOK_CONFIG[job.event_type];
    const webhookUrl = cfg ? envGet(cfg.secret) : undefined;
    if (!webhookUrl) {
      await adminClient
        .from("pravix_notification_queue")
        .update({
          status: "failed",
          locked_at: null,
          attempts: job.attempts + 1,
          last_error: `Missing Supabase secret: ${cfg?.secret ?? "UNKNOWN"}`,
          next_attempt_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        })
        .eq("id", job.id);
      failed++;
      continue;
    }

    const result = await sendDiscord(webhookUrl, buildEmbed(ev), fetchFn);
    if (result.ok) {
      await adminClient
        .from("pravix_notification_queue")
        .update({
          status: "delivered",
          locked_at: null,
          attempts: job.attempts + 1,
          last_error: null,
          delivered_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      delivered++;
    } else {
      const nextAttempts = job.attempts + 1;
      const backoffMs = result.retryAfterMs ?? Math.min(3600_000, 30_000 * Math.pow(2, nextAttempts));
      await adminClient
        .from("pravix_notification_queue")
        .update({
          status: "failed",
          locked_at: null,
          attempts: nextAttempts,
          last_error: result.error || "Delivery failed",
          next_attempt_at: new Date(Date.now() + backoffMs).toISOString(),
        })
        .eq("id", job.id);
      failed++;

      // Emit non-looping SYSTEM_ALERTS on permanent failure
      if (nextAttempts >= job.max_attempts && job.event_type !== "SYSTEM_ALERTS") {
        const alertUrl = envGet("DISCORD_WEBHOOK_SYSTEM_ALERTS");
        if (alertUrl) {
          await sendDiscord(
            alertUrl,
            buildEmbed({
              event_type: "SYSTEM_ALERTS",
              platform: "System",
              created_at: new Date().toISOString(),
              event_metadata: { error: `Permanent Discord failure for ${job.event_type} (${job.event_id}): ${result.error}` },
            }),
            fetchFn
          );
        }
      }
    }
  }

  return { processed: jobs.length, delivered, failed };
}

export async function handleRequest(req: Request, deps: HandlerDeps = {}): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const createClientFn = deps.createClientFn ?? createClient;
  const envGet = deps.envGet ?? ((k: string) => Deno.env.get(k));
  const fetchFn = deps.fetchFn ?? fetch;

  try {
    const supabaseUrl = envGet("SUPABASE_URL")!;
    const serviceKey = envGet("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = envGet("SUPABASE_ANON_KEY")!;

    const adminClient = createClientFn(supabaseUrl, serviceKey);
    const body = await req.json().catch(() => ({}));
    const action = body?.action || "process_queue";

    // Authenticate caller via Supabase JWT or dedicated Vault/Edge cron secret
    const authHeader = req.headers.get("Authorization") || "";
    let callerUserId = "";
    let callerEmail = "";
    if (authHeader.startsWith("Bearer ")) {
      const userClient = createClientFn(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data } = await userClient.auth.getUser();
      callerUserId = data?.user?.id || "";
      callerEmail = (data?.user?.email || "").toLowerCase();
    }
    const isAuthenticatedUser = Boolean(callerUserId);
    const isAdmin = Boolean(callerEmail && ADMIN_EMAILS.has(callerEmail));

    const expectedCronSecret = envGet("DISCORD_CRON_SECRET") || "";
    const providedCronSecret = req.headers.get("x-cron-secret") || "";
    const isValidCron = Boolean(
      expectedCronSecret &&
        providedCronSecret &&
        timingSafeEqual(providedCronSecret, expectedCronSecret)
    );

    if (action === "process_queue") {
      if (!isValidCron && !isAuthenticatedUser) {
        return new Response(
          JSON.stringify({ error: "Unauthorized: Valid JWT or cron secret required" }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
      const res = await processQueue(adminClient, envGet, fetchFn);
      return new Response(JSON.stringify({ ok: true, ...res }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!isAdmin) {
      return new Response(JSON.stringify({ error: "Unauthorized: Admin privileges required" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "status") {
      const { data: settings } = await adminClient
        .from("pravix_discord_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

      const { data: queueRows } = await adminClient
        .from("pravix_notification_queue")
        .select("event_type, status, last_error, delivered_at, created_at")
        .order("created_at", { ascending: false })
        .limit(500);

      const channels = Object.entries(WEBHOOK_CONFIG).map(([eventType, cfg]) => {
        const rows = (queueRows || []).filter((r: any) => r.event_type === eventType);
        const lastOk = rows.find((r: any) => r.status === "delivered");
        const lastFail = rows.find((r: any) => r.status === "failed");
        return {
          eventType,
          channel: cfg.channel,
          configured: Boolean(envGet(cfg.secret)),
          enabled: settings?.enabled_events?.[eventType] ?? true,
          pendingCount: rows.filter((r: any) => r.status === "pending" || r.status === "processing").length,
          failedCount: rows.filter((r: any) => r.status === "failed").length,
          lastDeliveredAt: lastOk?.delivered_at || null,
          lastError: lastFail?.last_error || null,
        };
      });

      return new Response(
        JSON.stringify({
          ok: true,
          globalEnabled: settings?.enabled ?? true,
          enabledEvents: settings?.enabled_events ?? {},
          channels,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "update_settings") {
      const { globalEnabled, enabledEvents } = body;
      const { error } = await adminClient
        .from("pravix_discord_settings")
        .update({
          ...(typeof globalEnabled === "boolean" ? { enabled: globalEnabled } : {}),
          ...(enabledEvents && typeof enabledEvents === "object" ? { enabled_events: enabledEvents } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "test_webhook") {
      const eventType = String(body?.eventType || "SYSTEM_ALERTS");
      const cfg = WEBHOOK_CONFIG[eventType];
      if (!cfg) throw new Error(`Unknown event type: ${eventType}`);
      const url = envGet(cfg.secret);
      if (!url) {
        return new Response(
          JSON.stringify({ ok: false, error: `Secret ${cfg.secret} is not configured in Supabase Secrets.` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const sent = await sendDiscord(
        url,
        buildEmbed({
          event_type: eventType,
          email: callerEmail,
          username: "Admin Test",
          platform: "Admin",
          song_title: eventType === "SONG_PLAY" ? "Pravix Connection Test" : undefined,
          artist: eventType === "SONG_PLAY" ? "Pravix Audio" : undefined,
          vip_details:
            eventType === "VIP_ACTIVATED" || eventType === "VIP_DEACTIVATED"
              ? { plan: "LIFETIME", source: "ADMIN_TEST", admin_email: callerEmail }
              : undefined,
          event_metadata: { source: "ADMIN_TEST", error: "Test system alert ping" },
          created_at: new Date().toISOString(),
        }),
        fetchFn
      );
      return new Response(JSON.stringify({ ok: sent.ok, error: sent.error }), {
        status: sent.ok ? 200 : 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "retry_failed") {
      await adminClient
        .from("pravix_notification_queue")
        .update({ status: "pending", attempts: 0, next_attempt_at: new Date().toISOString() })
        .eq("status", "failed");
      const res = await processQueue(adminClient, envGet, fetchFn);
      return new Response(JSON.stringify({ ok: true, ...res }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unsupported action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve((req) => handleRequest(req));
}
