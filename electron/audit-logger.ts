/**
 * Pravix Security & Audit Logging Engine
 *
 * Tracks hardware device logins, PC username, hostname, OS, and Gmail/email
 * accounts. Provides device-level and account-level blacklisting/banning to
 * keep unauthorized users from accessing Pravix.
 */

import * as os from "os";
import * as crypto from "crypto";
import * as persist from "./persist";
import { getClient, sessionInfo } from "./supabase";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../src/lib/config";

export interface DeviceLogEntry {
  id: string;
  userId: string | null;
  email: string | null;
  username: string | null;
  pcUsername: string;
  hostname: string;
  platform: string;
  deviceId: string;
  eventType: "LOGIN" | "LOGOUT" | "BOOT_CHECK";
  timestamp: string;
  ipHint?: string;
}

export interface BlacklistEntry {
  id: string;
  target: string; // deviceId, pcUsername, or email
  type: "device_id" | "pc_username" | "email";
  reason: string;
  bannedAt: string;
  bannedBy: string;
}

const DEVICE_LOGS_STORE = "device-audit-logs";
const BLACKLIST_STORE = "device-blacklist";

/** Stable hardware device identifier */
let cachedDeviceId: string | null = null;

export function getDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;

  try {
    const raw = [
      os.hostname(),
      os.userInfo().username,
      os.platform(),
      os.arch(),
      os.cpus()[0]?.model || "",
    ].join("::");

    cachedDeviceId = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
  } catch {
    cachedDeviceId = `dev_${Math.random().toString(36).slice(2, 14)}`;
  }

  return cachedDeviceId;
}

export function getDeviceInfo() {
  const userInfo = os.userInfo();
  return {
    pcUsername: userInfo.username || process.env.USERNAME || "unknown",
    hostname: os.hostname() || "localhost",
    platform: `${process.platform} ${os.release()} (${os.arch()})`,
    deviceId: getDeviceId(),
  };
}

/** Check if current PC / device / user is banned */
export async function isDeviceBlacklisted(user?: {
  email?: string | null;
  username?: string | null;
}): Promise<{ banned: boolean; reason?: string }> {
  const dev = getDeviceInfo();
  const email = (user?.email ?? "").trim().toLowerCase();
  const username = (user?.username ?? "").trim().toLowerCase();

  // 1. Check local blacklist store
  const localList = (persist.readData(BLACKLIST_STORE) as BlacklistEntry[] | null) ?? [];
  for (const item of localList) {
    const t = item.target.toLowerCase();
    if (t === dev.deviceId.toLowerCase()) {
      return { banned: true, reason: item.reason || "This device has been blacklisted." };
    }
    if (t === dev.pcUsername.toLowerCase()) {
      return { banned: true, reason: item.reason || `PC user '${dev.pcUsername}' has been blacklisted.` };
    }
    if (email && t === email) {
      return { banned: true, reason: item.reason || `Account '${email}' has been blacklisted.` };
    }
    if (username && t === username) {
      return { banned: true, reason: item.reason || `Username '${username}' has been blacklisted.` };
    }
  }

  // 2. Check cloud Supabase blacklist if available
  const client = getClient();
  if (client) {
    try {
      const { data, error } = await client.from("device_blacklist").select("*");
      if (!error && Array.isArray(data)) {
        for (const item of data) {
          const t = (item.target || "").toLowerCase();
          if (t === dev.deviceId.toLowerCase()) {
            return { banned: true, reason: item.reason || "This device has been blacklisted by Pravix Security." };
          }
          if (t === dev.pcUsername.toLowerCase()) {
            return { banned: true, reason: item.reason || `PC user '${dev.pcUsername}' has been banned.` };
          }
          if (email && t === email) {
            return { banned: true, reason: item.reason || `Account '${email}' has been banned.` };
          }
        }
      }
    } catch {
      /* offline / table not created yet */
    }
  }

  return { banned: false };
}

/** Inbuilt Google Sheets Webhook URL so every PC & user streams LOGIN/LOGOUT/SONG_PLAY automatically */
const DEFAULT_AUDIT_WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbynXFQocKFZEsN6pAdOzpAqkKGazU0sxjSmeOJT_L0NfPwkzHIb-U-FkYf9-DypoDtp/exec";
let webhookUrl: string | null =
  (persist.readData("audit-webhook-url") as string | null) || DEFAULT_AUDIT_WEBHOOK_URL;

export function setAuditWebhookUrl(url: string | null): void {
  const clean = url?.trim() || null;
  webhookUrl = clean || DEFAULT_AUDIT_WEBHOOK_URL;
  void persist.writeData("audit-webhook-url", clean);
}

export function getAuditWebhookUrl(): string | null {
  return webhookUrl;
}

/** Record login/logout event with PC username and device info */
export async function logAuthEvent(
  eventType: "LOGIN" | "LOGOUT" | "BOOT_CHECK",
  user?: { userId?: string | null; email?: string | null; username?: string | null }
): Promise<DeviceLogEntry> {
  const dev = getDeviceInfo();
  const session = user || sessionInfo();

  const entry: DeviceLogEntry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: session.userId || null,
    email: session.email || null,
    username: session.username || null,
    pcUsername: dev.pcUsername,
    hostname: dev.hostname,
    platform: dev.platform,
    deviceId: dev.deviceId,
    eventType,
    timestamp: new Date().toISOString(),
  };

  // 1. Save to local audit log history (keep last 500)
  try {
    const logs = (persist.readData(DEVICE_LOGS_STORE) as DeviceLogEntry[] | null) ?? [];
    logs.unshift(entry);
    await persist.writeData(DEVICE_LOGS_STORE, logs.slice(0, 500));
  } catch (err) {
    console.warn("[audit] local log write failed:", err);
  }

  // 2. Send to Supabase device_logs table if available
  const client = getClient();
  if (client) {
    try {
      await client.from("device_logs").insert({
        user_id: entry.userId,
        email: entry.email,
        username: entry.username,
        pc_username: entry.pcUsername,
        hostname: entry.hostname,
        platform: entry.platform,
        device_id: entry.deviceId,
        event_type: entry.eventType,
        created_at: entry.timestamp,
      });
    } catch {
      /* table not created yet or offline */
    }
  }

  // 3. Send to Google Sheets / Webhook if configured
  if (webhookUrl) {
    try {
      void fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
        redirect: "follow",
      }).catch(() => undefined);
    } catch {
      /* non-blocking webhook error */
    }
  }

  // 4. Record in global pravix_activity_events + trigger Discord notification queue
  if (eventType === "LOGIN" || eventType === "LOGOUT") {
    void recordGlobalActivityEvent({
      eventType,
      eventId: entry.id,
      metadata: { source: "DESKTOP_ELECTRON" },
    });
  }

  return entry;
}

/** Admin: Send a test ping to the configured webhook / Google Sheet */
export async function testAuditWebhookAdmin(customUrl?: string): Promise<{ success: boolean; message: string }> {
  const targetUrl = customUrl?.trim() || webhookUrl;
  if (!targetUrl) {
    return { success: false, message: "No Google Sheet Webhook URL configured." };
  }

  const dev = getDeviceInfo();
  const testEntry: DeviceLogEntry = {
    id: `test_ping_${Date.now()}`,
    userId: "admin_test",
    email: "admin@pravix.music",
    username: "Prince Kumar (Admin Test Ping)",
    pcUsername: dev.pcUsername,
    hostname: dev.hostname,
    platform: dev.platform,
    deviceId: dev.deviceId,
    eventType: "BOOT_CHECK",
    timestamp: new Date().toISOString(),
  };

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(testEntry),
      redirect: "follow",
    });

    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* not json */
    }

    if (text.includes("accounts.google.com") || text.includes("ServiceLogin")) {
      return {
        success: false,
        message: "Google Auth Required: In Apps Script Deploy settings, change 'Who has access' to 'Anyone'.",
      };
    }

    if (parsed && parsed.status === "error") {
      return {
        success: false,
        message: `Google Apps Script error: ${parsed.error || text}`,
      };
    }

    // Save test log locally so it immediately appears in the Admin Dashboard table
    const logs = (persist.readData(DEVICE_LOGS_STORE) as DeviceLogEntry[] | null) ?? [];
    logs.unshift(testEntry);
    await persist.writeData(DEVICE_LOGS_STORE, logs.slice(0, 500));

    return {
      success: true,
      message: `Ping sent successfully (HTTP ${res.status})! Row added to your Google Sheet.`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Failed to ping webhook: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export interface SongPlayLogEntry {
  id: string;
  eventType: "SONG_PLAY";
  timestamp: string;
  pcUsername: string;
  hostname: string;
  platform?: string;
  email: string;
  username: string;
  deviceId: string;
  songTitle: string;
  songArtist: string;
  trackId: string;
}

const SONG_PLAYS_STORE = "live-song-plays";

/** Record when any user plays a track — streams in real-time to Google Sheets & Admin Live Feed */
let lastSongPlayKey = "";
let lastSongPlayAt = 0;

export async function logSongPlay(track: { title: string; artist: string; id: string; duration?: number }): Promise<void> {
  if (!track || !track.title) return;
  const nowMs = Date.now();
  const dedupeKey = `${track.id}:${track.title}`;
  if (dedupeKey === lastSongPlayKey && nowMs - lastSongPlayAt < 15_000) {
    return;
  }
  lastSongPlayKey = dedupeKey;
  lastSongPlayAt = nowMs;

  const dev = getDeviceInfo();
  const session = sessionInfo();

  const resolvedUser =
    session.username ||
    session.displayName ||
    (session.email ? session.email.split("@")[0] : null) ||
    dev.pcUsername;

  const entry: SongPlayLogEntry = {
    id: `play_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    eventType: "SONG_PLAY",
    timestamp: new Date().toISOString(),
    pcUsername: dev.pcUsername,
    hostname: dev.hostname,
    platform: dev.platform,
    email: session.email || (session.username ? `@${session.username}` : dev.pcUsername),
    username: resolvedUser,
    deviceId: dev.deviceId,
    songTitle: track.title,
    songArtist: track.artist || "Unknown Artist",
    trackId: track.id,
  };

  const songSummary = `🎵 ${entry.songTitle} - ${entry.songArtist}`;

  // 1. Send live row directly to Google Sheets Webhook!
  if (webhookUrl) {
    try {
      void fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: entry.id,
          userId: session.userId || "guest",
          eventType: `SONG_PLAY | ${songSummary}`,
          timestamp: entry.timestamp,
          pcUsername: entry.pcUsername,
          hostname: entry.hostname,
          platform: `${dev.platform} | ${songSummary}`,
          email: entry.email,
          username: `${resolvedUser} (${songSummary})`,
          song: `${entry.songTitle} - ${entry.songArtist}`,
          songTitle: entry.songTitle,
          songArtist: entry.songArtist,
          trackId: entry.trackId,
          deviceId: entry.deviceId,
        }),
        redirect: "follow",
      }).catch(() => undefined);
    } catch {
      // non-blocking webhook error
    }
  }

  // 2. Also log in Supabase device_logs with song info in username
  const client = getClient();
  if (client) {
    try {
      await client.from("device_logs").insert({
        user_id: session.userId,
        email: entry.email,
        username: `${entry.username} (🎵 ${entry.songTitle} - ${entry.songArtist})`,
        pc_username: entry.pcUsername,
        hostname: entry.hostname,
        platform: dev.platform,
        device_id: entry.deviceId,
        event_type: "SONG_PLAY",
        created_at: entry.timestamp,
      });
    } catch {
      // ignore
    }
  }

  // 3. Save to local live song plays cache (keep last 300)
  try {
    const list = (persist.readData(SONG_PLAYS_STORE) as SongPlayLogEntry[] | null) ?? [];
    list.unshift(entry);
    await persist.writeData(SONG_PLAYS_STORE, list.slice(0, 300));
  } catch (err) {
    console.warn("[audit] song play log cache failed:", err);
  }

  // 4. Record in global pravix_activity_events + Discord queue
  void recordGlobalActivityEvent({
    eventType: "SONG_PLAY",
    eventId: entry.id,
    songTitle: entry.songTitle,
    artist: entry.songArtist,
    durationSec: typeof track.duration === "number" && track.duration > 0 ? Math.round(track.duration) : undefined,
    metadata: { track_id: track.id },
  });
}

export function getLiveSongPlays(): SongPlayLogEntry[] {
  return (persist.readData(SONG_PLAYS_STORE) as SongPlayLogEntry[] | null) ?? [];
}

/** Admin: Get all logged device entries */
export async function getDeviceLogsAdmin(): Promise<DeviceLogEntry[]> {
  const client = getClient();
  if (client) {
    try {
      const { data, error } = await client
        .from("device_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);

      if (!error && Array.isArray(data) && data.length > 0) {
        return data.map((d) => ({
          id: d.id,
          userId: d.user_id,
          email: d.email,
          username: d.username,
          pcUsername: d.pc_username,
          hostname: d.hostname,
          platform: d.platform,
          deviceId: d.device_id,
          eventType: d.event_type,
          timestamp: d.created_at,
        }));
      }
    } catch {
      /* fallback to local store */
    }
  }

  return (persist.readData(DEVICE_LOGS_STORE) as DeviceLogEntry[] | null) ?? [];
}

/** Admin: Ban a device, PC username, or email */
export async function banTargetAdmin(
  target: string,
  type: "device_id" | "pc_username" | "email",
  reason = "Suspicious activity or unauthorized access"
): Promise<{ success: boolean; message: string }> {
  const clean = target.trim().toLowerCase();
  const entry: BlacklistEntry = {
    id: `ban_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    target: clean,
    type,
    reason,
    bannedAt: new Date().toISOString(),
    bannedBy: "Prince Kumar (Admin)",
  };

  // 1. Save to local blacklist
  const list = (persist.readData(BLACKLIST_STORE) as BlacklistEntry[] | null) ?? [];
  if (!list.some((b) => b.target.toLowerCase() === clean)) {
    list.unshift(entry);
    await persist.writeData(BLACKLIST_STORE, list);
  }

  // 2. Save to Supabase device_blacklist table
  const client = getClient();
  let cloudSaved = false;
  let cloudError: string | null = null;
  if (client) {
    try {
      const { error } = await client.from("device_blacklist").upsert(
        {
          target: clean,
          type,
          reason,
          banned_at: entry.bannedAt,
          banned_by: entry.bannedBy,
        },
        { onConflict: "target" }
      );
      if (error) {
        const { error: insertErr } = await client.from("device_blacklist").insert({
          target: clean,
          type,
          reason,
          banned_at: entry.bannedAt,
          banned_by: entry.bannedBy,
        });
        if (insertErr) {
          cloudError = insertErr.message;
        } else {
          cloudSaved = true;
        }
      } else {
        cloudSaved = true;
      }
    } catch (err) {
      cloudError = err instanceof Error ? err.message : String(err);
    }
  }

  if (cloudError) {
    console.warn("[audit] Supabase device_blacklist save failed:", cloudError);
    return {
      success: true,
      message: `Banned '${target}' locally, but cloud sync failed (${cloudError}).`,
    };
  }

  return {
    success: true,
    message: cloudSaved
      ? `Successfully banned ${type} '${target}' (synced to cloud).`
      : `Successfully banned ${type} '${target}' locally.`,
  };
}

/** Admin: Unban a target */
export async function unbanTargetAdmin(target: string): Promise<{ success: boolean; message: string }> {
  const clean = target.trim().toLowerCase();

  // 1. Remove from local store
  const list = (persist.readData(BLACKLIST_STORE) as BlacklistEntry[] | null) ?? [];
  const filtered = list.filter((b) => b.target.toLowerCase() !== clean);
  await persist.writeData(BLACKLIST_STORE, filtered);

  // 2. Remove from Supabase
  const client = getClient();
  let cloudError: string | null = null;
  if (client) {
    try {
      const { error } = await client.from("device_blacklist").delete().eq("target", clean);
      if (error) {
        cloudError = error.message;
      }
    } catch (err) {
      cloudError = err instanceof Error ? err.message : String(err);
    }
  }

  if (cloudError) {
    console.warn("[audit] Supabase device_blacklist delete failed:", cloudError);
    return {
      success: true,
      message: `Unbanned '${target}' locally, but cloud sync failed (${cloudError}).`,
    };
  }

  return { success: true, message: `Successfully unbanned '${target}'.` };
}

/** Admin: Get current blacklist */
export async function getBlacklistAdmin(): Promise<BlacklistEntry[]> {
  const client = getClient();
  if (client) {
    try {
      const { data, error } = await client.from("device_blacklist").select("*");
      if (!error && Array.isArray(data)) {
        return data.map((d) => ({
          id: d.id,
          target: d.target,
          type: d.type,
          reason: d.reason,
          bannedAt: d.banned_at,
          bannedBy: d.banned_by,
        }));
      }
    } catch {
      /* ignore */
    }
  }

  return (persist.readData(BLACKLIST_STORE) as BlacklistEntry[] | null) ?? [];
}

// ---------------------------------------------------------------------------
// Global Activity Monitoring + 8-Channel Discord Edge Function Integration
// ---------------------------------------------------------------------------

function platformDisplayName(p: string): string {
  if (p === "win32") return "Windows";
  if (p === "darwin") return "macOS";
  if (p === "linux") return "Linux";
  return p || "Desktop";
}

export async function triggerDiscordQueueDispatch(): Promise<void> {
  try {
    const client = getClient();
    const token = client ? (await client.auth.getSession()).data?.session?.access_token : undefined;
    await fetch(`${SUPABASE_URL}/functions/v1/discord-activity`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ action: "process_queue" }),
    });
  } catch {
    /* Never crash or block caller if Discord / Edge Function is unreachable */
  }
}

export async function recordGlobalActivityEvent(opts: {
  eventType: "ACCOUNT_CREATED" | "LOGIN" | "LOGOUT" | "SONG_PLAY";
  eventId?: string;
  songTitle?: string;
  artist?: string;
  durationSec?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const client = getClient();
  if (!client) return;
  const session = sessionInfo();
  if (!session.userId || session.mode === "guest") return;

  const dev = getDeviceInfo();
  const eventId = opts.eventId || `${opts.eventType.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    const { error } = await client.rpc("record_activity_event", {
      p_event_id: eventId,
      p_event_type: opts.eventType,
      p_platform: platformDisplayName(dev.platform),
      p_device_name: dev.hostname,
      p_device_id: dev.deviceId,
      p_windows_username: dev.pcUsername,
      p_pc_hostname: dev.hostname,
      p_song_title: opts.songTitle ?? null,
      p_artist: opts.artist ?? null,
      p_duration_sec: opts.durationSec ?? null,
      p_event_metadata: opts.metadata ?? {},
    });
    if (!error) {
      void triggerDiscordQueueDispatch();
    } else {
      console.warn("[audit] record_activity_event failed:", error.message);
    }
  } catch (err) {
    console.warn("[audit] recordGlobalActivityEvent error:", err instanceof Error ? err.message : String(err));
  }
}

async function callDiscordEdgeAdmin(payload: Record<string, unknown>): Promise<any> {
  const client = getClient();
  if (!client) throw new Error("Not signed in");
  const { data } = await client.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Authentication token required");

  const res = await fetch(`${SUPABASE_URL}/functions/v1/discord-activity`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Edge Function failed (HTTP ${res.status})`);
  }
  return json;
}

export async function getActivityMonitoringAdmin(filters?: {
  page?: number;
  pageSize?: number;
  search?: string;
  eventType?: string;
  platform?: string;
  vipOnly?: boolean;
  dateFrom?: string | null;
  dateTo?: string | null;
  sort?: "newest" | "oldest";
}): Promise<any> {
  const client = getClient();
  if (!client) throw new Error("Supabase not connected");
  const { data, error } = await client.rpc("admin_get_activity_monitoring", {
    p_page: filters?.page ?? 1,
    p_page_size: filters?.pageSize ?? 25,
    p_search: filters?.search ?? "",
    p_event_type: filters?.eventType ?? "ALL",
    p_platform: filters?.platform ?? "ALL",
    p_vip_only: Boolean(filters?.vipOnly),
    p_date_from: filters?.dateFrom || null,
    p_date_to: filters?.dateTo || null,
    p_sort: filters?.sort ?? "newest",
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function getDiscordStatusAdmin(): Promise<any> {
  return callDiscordEdgeAdmin({ action: "status" });
}

export async function updateDiscordSettingsAdmin(patch: {
  globalEnabled?: boolean;
  enabledEvents?: Record<string, boolean>;
}): Promise<any> {
  return callDiscordEdgeAdmin({ action: "update_settings", ...patch });
}

export async function testDiscordWebhookAdmin(eventType: string): Promise<any> {
  return callDiscordEdgeAdmin({ action: "test_webhook", eventType });
}

export async function retryFailedDiscordAdmin(): Promise<any> {
  return callDiscordEdgeAdmin({ action: "retry_failed" });
}
