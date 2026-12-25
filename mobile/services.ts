import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Device } from "@capacitor/device";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { OAUTH_REDIRECT, SUPABASE_ANON_KEY, SUPABASE_URL, syntheticEmail } from "../src/lib/config";

export const ALLOWED_ADMIN_EMAILS = ["prince.kumar.dev.in@gmail.com", "prince12kumarixc@gmail.com"];
export const ALLOWED_ADMIN_UIDS = ["cde9bed1-9a36-4744-9c20-68126d92eddf"];
export const UPI_ID = "prince6219@axl";

export interface MobileTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  thumb: string;
}

export interface MobilePlaylist {
  id: string;
  name: string;
  tracks: MobileTrack[];
  createdAt: number;
}

export interface MobileSession {
  mode: "guest" | "account" | null;
  userId: string | null;
  username: string | null;
  email: string | null;
  displayName: string | null;
  isAdmin: boolean;
}

export interface MobileEntitlement {
  plan: "none" | "monthly" | "lifetime";
  isLifetime: boolean;
  active: boolean;
  expiresAt: string | null;
}

export interface MobileLeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  points: number;
  totalSeconds: number;
  isPremium: boolean;
}

export interface MobileRoom {
  id: string;
  code: string;
  host_id: string;
  seq: number;
  track: MobileTrack | null;
  position_ms: number;
  playing: boolean;
  queue: MobileTrack[];
  members?: Array<{ user_id: string; display_name?: string; is_host?: boolean }>;
}

const GUEST_KEY = "pravix_mob:guest";
const LIKED_KEY = "pravix_mob:liked";
const RECENT_KEY = "pravix_mob:recent";
const PLAYLISTS_KEY = "pravix_mob:playlists";
const DEVICE_ID_KEY = "pravix_mob:device_id";
const WEBHOOK_KEY = "pravix_mob:webhook_url";
const DEFAULT_AUDIT_WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbynXFQocKFZEsN6pAdOzpAqkKGazU0sxjSmeOJT_L0NfPwkzHIb-U-FkYf9-DypoDtp/exec";
const OFFLINE_CACHE = "pravix-offline-audio-v1";
const OFFLINE_META_KEY = "pravix_mob:offline_ids";

function getMobileDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `android_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export async function getAuditWebhookUrlMobile(): Promise<string | null> {
  const local = localStorage.getItem(WEBHOOK_KEY);
  try {
    const sb = getSupabase();
    const { data } = await sb.from("app_config").select("value").eq("key", "audit_webhook_url").maybeSingle();
    const cloudUrl = typeof data?.value === "string" ? data.value : (data?.value?.url as string | undefined);
    if (cloudUrl) {
      localStorage.setItem(WEBHOOK_KEY, cloudUrl);
      return cloudUrl;
    }
  } catch { /* ignore */ }
  return local || DEFAULT_AUDIT_WEBHOOK_URL;
}

export async function setAuditWebhookUrlMobile(url: string | null): Promise<void> {
  const clean = url?.trim() || "";
  if (clean) localStorage.setItem(WEBHOOK_KEY, clean);
  else localStorage.removeItem(WEBHOOK_KEY);
  try {
    const sb = getSupabase();
    await sb.from("app_config").upsert({ key: "audit_webhook_url", value: clean ? { url: clean } : null });
  } catch { /* ignore */ }
}

async function sendToGoogleSheetWebhook(payload: Record<string, unknown>): Promise<void> {
  const url = await getAuditWebhookUrlMobile();
  if (!url) return;
  const body = JSON.stringify(payload);
  try {
    await fetch(url, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body,
      redirect: "follow",
    });
  } catch {
    try {
      if (Capacitor.isNativePlatform()) {
        await CapacitorHttp.post({
          url,
          headers: { "Content-Type": "application/json" },
          data: payload,
        });
      }
    } catch { /* ignore */ }
  }
}

export async function testWebhookMobile(urlOverride?: string): Promise<boolean> {
  const url = urlOverride?.trim() || (await getAuditWebhookUrlMobile());
  if (!url) throw new Error("Enter Google Sheet Webhook URL first");
  const payload = {
    timestamp: new Date().toISOString(),
    eventType: "TEST",
    username: "admin",
    pcUsername: "Android Admin Test",
    hostname: "Android",
    platform: "android",
    deviceId: getMobileDeviceId(),
  };
  await fetch(url, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    redirect: "follow",
  });
  return true;
}

export async function adminFetchDeviceLogs(): Promise<any[]> {
  const sb = getSupabase();
  const { data } = await sb.from("device_logs").select("*").order("created_at", { ascending: false }).limit(50);
  return data || [];
}

let cachedPhoneName: string | null = null;
async function getPhoneModelName(): Promise<string> {
  if (cachedPhoneName) return cachedPhoneName;
  try {
    const info = await Device.getInfo();
    const mfg = (info.manufacturer || "").trim();
    const model = (info.model || "").trim();
    const combined =
      mfg && model && !model.toLowerCase().startsWith(mfg.toLowerCase()) ? `${mfg} ${model}` : model || mfg;
    if (combined) {
      cachedPhoneName = combined;
      return combined;
    }
  } catch { /* ignore */ }
  const uaMatch = navigator.userAgent.match(/Android[^;]*;\s*([^)]+?)(?:\s+Build\/|\))/i);
  cachedPhoneName = uaMatch?.[1]?.trim() || "Android Phone";
  return cachedPhoneName;
}

export async function syncUserToDatabase(session: MobileSession, eventType: "LOGIN" | "BOOT" = "LOGIN"): Promise<void> {
  if (!session.userId || session.userId === "guest_user") return;
  const sb = getSupabase();
  const cleanUser = (session.username || session.email?.split("@")[0] || "listener")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .slice(0, 24) || "listener";
  const displayName = session.displayName || cleanUser;

  try {
    const { data: existing } = await sb.from("profiles").select("id,username").eq("id", session.userId).maybeSingle();
    if (!existing) {
      const { error: insErr } = await sb.from("profiles").insert({ id: session.userId, username: cleanUser });
      if (insErr) {
        await sb.from("profiles").insert({
          id: session.userId,
          username: `${cleanUser.slice(0, 18)}_${Math.random().toString(36).slice(2, 6)}`,
        });
      }
      const phoneName = await getPhoneModelName();
      void recordMobileActivity({
        eventType: "ACCOUNT_CREATED",
        eventId: `mob_acc_${session.userId}`,
        phoneName,
        deviceId: getMobileDeviceId(),
      });
    }
  } catch { /* ignore */ }

  try {
    await sb.from("display_names").upsert({ user_id: session.userId, name: displayName });
  } catch { /* ignore */ }

  try {
    await sb.rpc("record_listen_stats", {
      p_user_id: session.userId,
      p_username: cleanUser,
      p_display_name: displayName,
      p_seconds: eventType === "LOGIN" ? 5 : 0,
      p_is_premium: false,
    });
  } catch { /* ignore */ }

async function triggerMobileDiscordQueue(): Promise<void> {
  try {
    const sb = getSupabase();
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    await fetch(`${SUPABASE_URL}/functions/v1/discord-activity`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ action: "process_queue" }),
    });
  } catch { /* non-blocking */ }
}

async function recordMobileActivity(opts: {
  eventType: "ACCOUNT_CREATED" | "LOGIN" | "LOGOUT" | "SONG_PLAY";
  eventId: string;
  phoneName: string;
  deviceId: string;
  songTitle?: string;
  artist?: string;
  durationSec?: number;
}): Promise<void> {
  try {
    const sb = getSupabase();
    const { error } = await sb.rpc("record_activity_event", {
      p_event_id: opts.eventId,
      p_event_type: opts.eventType,
      p_platform: "Android",
      p_device_name: opts.phoneName,
      p_device_id: opts.deviceId,
      p_windows_username: null,
      p_pc_hostname: opts.phoneName,
      p_song_title: opts.songTitle ?? null,
      p_artist: opts.artist ?? null,
      p_duration_sec: opts.durationSec ?? null,
      p_event_metadata: { source: "ANDROID_APK" },
    });
    if (!error) {
      void triggerMobileDiscordQueue();
    }
  } catch { /* non-blocking */ }
}

  if (eventType === "LOGIN") {
    const ts = new Date().toISOString();
    const deviceId = getMobileDeviceId();
    const phoneName = await getPhoneModelName();
    try {
      await sb.from("device_logs").insert({
        user_id: session.userId,
        email: session.email,
        username: cleanUser,
        pc_username: displayName,
        hostname: phoneName,
        platform: "android",
        device_id: deviceId,
        event_type: "LOGIN",
        created_at: ts,
      });
    } catch { /* ignore */ }
    void recordMobileActivity({
      eventType: "LOGIN",
      eventId: `mob_login_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      phoneName,
      deviceId,
    });
    void sendToGoogleSheetWebhook({
      timestamp: ts,
      eventType: "LOGIN",
      userId: session.userId,
      email: session.email,
      username: cleanUser,
      pcUsername: displayName,
      hostname: phoneName,
      platform: "android",
      deviceId,
    });
  }
}

export async function logMobileLogout(session: MobileSession | null): Promise<void> {
  if (!session?.userId || session.userId === "guest_user") return;
  const sb = getSupabase();
  const ts = new Date().toISOString();
  const deviceId = getMobileDeviceId();
  const phoneName = await getPhoneModelName();
  const cleanUser = session.username || session.email?.split("@")[0] || "listener";
  await recordMobileActivity({
    eventType: "LOGOUT",
    eventId: `mob_logout_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    phoneName,
    deviceId,
  });
  try {
    await sb.from("device_logs").insert({
      user_id: session.userId,
      email: session.email,
      username: cleanUser,
      pc_username: session.displayName || cleanUser,
      hostname: phoneName,
      platform: "android",
      device_id: deviceId,
      event_type: "LOGOUT",
      created_at: ts,
    });
  } catch { /* ignore */ }
  await sendToGoogleSheetWebhook({
    timestamp: ts,
    eventType: "LOGOUT",
    userId: session.userId,
    email: session.email,
    username: cleanUser,
    pcUsername: session.displayName || cleanUser,
    hostname: phoneName,
    platform: "android",
    deviceId,
  });
}

let lastMobSongKey = "";
let lastMobSongAt = 0;

export async function logMobileSongPlay(session: MobileSession, track: MobileTrack): Promise<void> {
  if (!session.userId || session.userId === "guest_user") return;
  const nowMs = Date.now();
  const dedupeKey = `${track.id}:${track.title}`;
  if (dedupeKey === lastMobSongKey && nowMs - lastMobSongAt < 15_000) return;
  lastMobSongKey = dedupeKey;
  lastMobSongAt = nowMs;

  const sb = getSupabase();
  const ts = new Date().toISOString();
  const deviceId = getMobileDeviceId();
  const phoneName = await getPhoneModelName();
  const cleanUser = session.username || session.email?.split("@")[0] || "listener";
  const displayName = session.displayName || cleanUser;
  const playId = `play_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
  void recordMobileActivity({
    eventType: "SONG_PLAY",
    eventId: playId,
    phoneName,
    deviceId,
    songTitle: track.title,
    artist: track.artist || "Unknown Artist",
    durationSec: track.duration > 0 ? Math.round(track.duration) : undefined,
  });
  try {
    await sb.from("device_logs").insert({
      user_id: session.userId,
      email: session.email,
      username: cleanUser,
      pc_username: `${track.title} — ${track.artist}`.slice(0, 120),
      hostname: phoneName,
      platform: "android",
      device_id: deviceId,
      event_type: "SONG_PLAY",
      created_at: ts,
    });
  } catch { /* ignore */ }
  void sendToGoogleSheetWebhook({
    id: playId,
    timestamp: ts,
    eventType: "SONG_PLAY",
    userId: session.userId,
    email: session.email,
    username: cleanUser,
    pcUsername: displayName,
    hostname: phoneName,
    platform: "android",
    deviceId,
    songTitle: track.title,
    songArtist: track.artist,
    trackId: track.id,
  });
}

let sbClient: SupabaseClient | null = null;
export function getSupabase(): SupabaseClient {
  if (!sbClient) {
    sbClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return sbClient;
}

async function httpRequest(opts: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
}): Promise<any> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url: opts.url,
      method: opts.method ?? "GET",
      headers: opts.headers,
      data: opts.data,
    });
    return typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(opts.url, {
    method: opts.method ?? "GET",
    headers: opts.headers,
    body: opts.data ? JSON.stringify(opts.data) : undefined,
  });
  return res.json();
}

const YTM_CONTEXT = {
  client: {
    clientName: "WEB_REMIX",
    clientVersion: "1.20241106.01.00",
    hl: "en",
    gl: "IN",
  },
};

async function ytmPost(endpoint: string, body: Record<string, unknown>): Promise<any> {
  return httpRequest({
    url: `https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
    },
    data: { context: YTM_CONTEXT, ...body },
  });
}

function pickThumb(thumbs?: Array<{ url?: string }>): string {
  if (!Array.isArray(thumbs) || !thumbs.length) return "";
  return thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || "";
}

function parseDurationSec(text?: string): number {
  if (!text) return 0;
  const parts = text.split(":").map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export async function searchYtmSongs(query: string): Promise<MobileTrack[]> {
  if (!query.trim()) return [];
  const data = await ytmPost("search", { query, params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D" });
  const tracks: MobileTrack[] = [];
  const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs ?? [];
  const contents = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
  for (const sec of contents) {
    const items = sec?.musicShelfRenderer?.contents ?? [];
    for (const item of items) {
      const r = item?.musicResponsiveListItemRenderer;
      if (!r) continue;
      const vid =
        r?.playlistItemData?.videoId ||
        r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint
          ?.videoId;
      if (!vid) continue;
      const flex = r?.flexColumns ?? [];
      const title =
        flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x: any) => x.text).join("") || "Unknown";
      const subRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const artist = subRuns[0]?.text || "Unknown Artist";
      const durText = subRuns[subRuns.length - 1]?.text;
      const thumb = pickThumb(r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
      tracks.push({ id: vid, title, artist, duration: parseDurationSec(durText), thumb });
    }
  }
  return tracks;
}

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
];

export async function resolveMobileStreamUrl(videoId: string, quality: "high" | "normal" = "high"): Promise<string> {
  // Check offline cache first
  try {
    if (typeof caches !== "undefined") {
      const cache = await caches.open(OFFLINE_CACHE);
      const cached = await cache.match(`https://pravix.offline/${videoId}`);
      if (cached) {
        const blob = await cached.blob();
        return URL.createObjectURL(blob);
      }
    }
  } catch { /* ignore */ }

  try {
    const data = await httpRequest({
      url: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "com.google.android.apps.youtube.music/6.42.52 (Linux; U; Android 14)",
      },
      data: {
        context: {
          client: {
            clientName: "ANDROID_MUSIC",
            clientVersion: "6.42.52",
            androidSdkVersion: 34,
            hl: "en",
            gl: "IN",
          },
        },
        videoId,
      },
    });
    const formats = data?.streamingData?.adaptiveFormats ?? [];
    const audioFormats = formats
      .filter((f: any) => typeof f.mimeType === "string" && f.mimeType.startsWith("audio/") && f.url)
      .sort((a: any, b: any) => (quality === "high" ? (b.bitrate || 0) - (a.bitrate || 0) : (a.bitrate || 0) - (b.bitrate || 0)));
    if (audioFormats[0]?.url) return audioFormats[0].url;
  } catch { /* fallback */ }

  for (const base of PIPED_INSTANCES) {
    try {
      const data = await httpRequest({ url: `${base}/streams/${videoId}` });
      const streams = (data?.audioStreams ?? [])
        .filter((s: any) => s.url)
        .sort((a: any, b: any) => (quality === "high" ? (b.bitrate || 0) - (a.bitrate || 0) : (a.bitrate || 0) - (b.bitrate || 0)));
      if (streams[0]?.url) return streams[0].url;
    } catch { /* next */ }
  }
  throw new Error("Could not load audio stream");
}

// Offline Downloads
export function getOfflineIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_META_KEY) || "[]");
  } catch {
    return [];
  }
}

export async function downloadTrackOffline(track: MobileTrack): Promise<void> {
  if (typeof caches === "undefined") throw new Error("Offline cache unsupported");
  const url = await resolveMobileStreamUrl(track.id, "high");
  const res = await fetch(url);
  if (!res.ok) throw new Error("Download failed");
  const cache = await caches.open(OFFLINE_CACHE);
  await cache.put(`https://pravix.offline/${track.id}`, res);
  const ids = Array.from(new Set([track.id, ...getOfflineIds()]));
  localStorage.setItem(OFFLINE_META_KEY, JSON.stringify(ids));
}

export async function removeOfflineTrack(trackId: string): Promise<void> {
  if (typeof caches !== "undefined") {
    const cache = await caches.open(OFFLINE_CACHE);
    await cache.delete(`https://pravix.offline/${trackId}`);
  }
  const ids = getOfflineIds().filter((id) => id !== trackId);
  localStorage.setItem(OFFLINE_META_KEY, JSON.stringify(ids));
}

export interface LyricLine {
  timeSec: number;
  text: string;
}

export async function fetchLyrics(track: MobileTrack): Promise<{ synced: LyricLine[]; plain: string | null }> {
  try {
    const q = new URLSearchParams({ track_name: track.title, artist_name: track.artist });
    const list = await httpRequest({ url: `https://lrclib.net/api/search?${q.toString()}` });
    const hit = Array.isArray(list) ? list[0] : null;
    if (!hit) return { synced: [], plain: null };
    const synced: LyricLine[] = [];
    if (typeof hit.syncedLyrics === "string") {
      for (const line of hit.syncedLyrics.split("\n")) {
        const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
        if (m) {
          synced.push({ timeSec: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() });
        }
      }
    }
    return { synced, plain: hit.plainLyrics || null };
  } catch {
    return { synced: [], plain: null };
  }
}

export async function getSessionInfo(): Promise<MobileSession> {
  const sb = getSupabase();
  const { data } = await sb.auth.getSession();
  const session: Session | null = data?.session ?? null;
  if (session?.user) {
    try {
      const { error: uErr } = await sb.auth.getUser();
      if (uErr && (uErr.status === 401 || uErr.status === 403 || uErr.status === 404 || /does not exist|not found/i.test(uErr.message || ""))) {
        await sb.auth.signOut().catch(() => {});
        return { mode: null, userId: null, username: null, email: null, displayName: null, isAdmin: false };
      }
    } catch { /* offline */ }
    const email = (session.user.email || "").toLowerCase();
    const uid = session.user.id;
    const isAdmin = ALLOWED_ADMIN_EMAILS.includes(email) || ALLOWED_ADMIN_UIDS.includes(uid);
    const meta = session.user.user_metadata || {};
    const username = meta.username || email.split("@")[0];
    return {
      mode: "account",
      userId: uid,
      username,
      email: session.user.email || null,
      displayName: meta.display_name || meta.full_name || username,
      isAdmin,
    };
  }
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (raw) {
      const g = JSON.parse(raw);
      return {
        mode: "guest",
        userId: "guest_user",
        username: null,
        email: null,
        displayName: g.displayName || "Guest",
        isAdmin: false,
      };
    }
  } catch { /* ignore */ }
  return { mode: null, userId: null, username: null, email: null, displayName: null, isAdmin: false };
}

export async function signInWithGoogleMobile(): Promise<MobileSession> {
  const sb = getSupabase();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: OAUTH_REDIRECT, skipBrowserRedirect: true },
  });
  if (error) throw new Error(error.message);
  if (!data?.url) throw new Error("Could not start Google login");

  if (!Capacitor.isNativePlatform()) {
    window.open(data.url, "_blank");
    return getSessionInfo();
  }

  return new Promise(async (resolve, reject) => {
    let settled = false;
    let urlSub: { remove: () => Promise<void> } | null = null;
    let finishSub: { remove: () => Promise<void> } | null = null;

    const cleanup = () => {
      void urlSub?.remove().catch(() => {});
      void finishSub?.remove().catch(() => {});
    };

    const handleCallback = async (rawUrl: string) => {
      if (settled) return;
      try {
        const parsed = new URL(rawUrl);
        const errDesc = parsed.searchParams.get("error_description") || parsed.searchParams.get("error");
        if (errDesc) throw new Error(errDesc);

        const code = parsed.searchParams.get("code");
        if (code) {
          const { error: exErr } = await sb.auth.exchangeCodeForSession(code);
          if (exErr) throw new Error(exErr.message);
        } else if (parsed.hash) {
          const hp = new URLSearchParams(parsed.hash.replace(/^#/, ""));
          const access_token = hp.get("access_token");
          const refresh_token = hp.get("refresh_token");
          if (access_token && refresh_token) {
            const { error: setErr } = await sb.auth.setSession({ access_token, refresh_token });
            if (setErr) throw new Error(setErr.message);
          } else {
            throw new Error("No auth token returned");
          }
        } else {
          throw new Error("No auth code returned");
        }

        settled = true;
        cleanup();
        const info = await getSessionInfo();
        void syncUserToDatabase(info, "LOGIN").catch(() => {});
        resolve(info);
      } catch (e) {
        settled = true;
        cleanup();
        reject(e instanceof Error ? e : new Error("Google sign-in failed"));
      }
    };

    urlSub = await CapApp.addListener("appUrlOpen", (event) => {
      if (event?.url && event.url.startsWith("pravix://")) {
        void handleCallback(event.url);
      }
    });

    finishSub = await Browser.addListener("browserFinished", () => {
      setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error("Google sign-in cancelled"));
        }
      }, 900);
    });

    await Browser.open({ url: data.url });
  });
}

export async function signInPasswordMobile(usernameOrEmail: string, password: string): Promise<MobileSession> {
  const sb = getSupabase();
  const email = usernameOrEmail.includes("@") ? usernameOrEmail.trim() : syntheticEmail(usernameOrEmail.trim());
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  const info = await getSessionInfo();
  await syncUserToDatabase(info, "LOGIN");
  return info;
}

export async function signUpPasswordMobile(username: string, password: string, displayName: string): Promise<MobileSession> {
  const sb = getSupabase();
  const email = syntheticEmail(username.trim());
  const { error } = await sb.auth.signUp({
    email,
    password,
    options: { data: { username: username.trim(), display_name: displayName.trim() || username.trim() } },
  });
  if (error) throw new Error(error.message);
  const info = await getSessionInfo();
  await syncUserToDatabase(info, "LOGIN");
  return info;
}

export async function continueGuestMobile(): Promise<MobileSession> {
  localStorage.setItem(GUEST_KEY, JSON.stringify({ displayName: "Guest" }));
  return getSessionInfo();
}

export async function signOutMobile(): Promise<void> {
  const sb = getSupabase();
  await sb.auth.signOut().catch(() => {});
  localStorage.removeItem(GUEST_KEY);
}

// Local Library + Playlists + Cloud Sync (PC <-> Mobile)
export function loadLikedTracks(): MobileTrack[] {
  try {
    return JSON.parse(localStorage.getItem(LIKED_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveLikedTracks(tracks: MobileTrack[]): void {
  localStorage.setItem(LIKED_KEY, JSON.stringify(tracks));
}

export function loadRecentTracks(): MobileTrack[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
  } catch {
    return [];
  }
}

export function pushRecentTrack(track: MobileTrack): MobileTrack[] {
  const prev = loadRecentTracks().filter((t) => t.id !== track.id);
  const next = [track, ...prev].slice(0, 30);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  return next;
}

export function loadPlaylists(): MobilePlaylist[] {
  try {
    return JSON.parse(localStorage.getItem(PLAYLISTS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function savePlaylists(list: MobilePlaylist[]): void {
  localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(list));
}

export async function syncLibraryWithCloud(userId: string | null): Promise<{ liked: MobileTrack[]; playlists: MobilePlaylist[] }> {
  const localLiked = loadLikedTracks();
  const localPlaylists = loadPlaylists();
  if (!userId || userId === "guest_user") {
    return { liked: localLiked, playlists: localPlaylists };
  }
  const sb = getSupabase();
  const { data: rows } = await sb.from("user_data").select("store_name,payload").eq("user_id", userId);

  let mergedLiked = [...localLiked];
  let mergedPlaylists = [...localPlaylists];

  if (Array.isArray(rows)) {
    const colRow = rows.find((r: any) => r.store_name === "collection");
    const cloudLikes: any[] = colRow?.payload?.likedSongs || colRow?.payload?.liked || [];
    if (Array.isArray(cloudLikes)) {
      const seen = new Set(mergedLiked.map((t) => t.id));
      for (const t of cloudLikes) {
        if (t?.id && !seen.has(t.id)) {
          seen.add(t.id);
          mergedLiked.push({
            id: t.id,
            title: t.title || "Unknown",
            artist: t.artist || "Unknown",
            duration: Number(t.duration || 0),
            thumb: t.thumb || t.artwork || "",
          });
        }
      }
    }

    const plRow = rows.find((r: any) => r.store_name === "playlists");
    const cloudPls: any[] = plRow?.payload?.playlists || (Array.isArray(plRow?.payload) ? plRow.payload : []);
    if (Array.isArray(cloudPls)) {
      const seenPl = new Set(mergedPlaylists.map((p) => p.id));
      for (const p of cloudPls) {
        if (p?.id && p?.name && !seenPl.has(p.id)) {
          seenPl.add(p.id);
          mergedPlaylists.push({
            id: p.id,
            name: p.name,
            tracks: Array.isArray(p.tracks) ? p.tracks : [],
            createdAt: p.createdAt || Date.now(),
          });
        }
      }
    }
  }

  saveLikedTracks(mergedLiked);
  savePlaylists(mergedPlaylists);

  // Push merged back if local had additions
  if (mergedLiked.length > 0) {
    await sb
      .from("user_data")
      .upsert(
        {
          user_id: userId,
          store_name: "collection",
          payload: { likedSongs: mergedLiked },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,store_name" }
      )
      .then(() => {}, () => {});
  }

  return { liked: mergedLiked, playlists: mergedPlaylists };
}

// Listen Together Rooms (same Supabase RPCs as PC)
export async function createListenRoom(): Promise<MobileRoom> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("room_create");
  if (error) throw new Error(error.message);
  return data as MobileRoom;
}

export async function joinListenRoom(code: string): Promise<MobileRoom> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("room_join", { p_code: code.trim().toUpperCase() });
  if (error) throw new Error(error.message);
  return data as MobileRoom;
}

export async function leaveListenRoom(roomId: string): Promise<void> {
  const sb = getSupabase();
  await sb.rpc("room_leave", { p_room: roomId }).then(() => {}, () => {});
}

export async function updateListenRoom(room: MobileRoom, track: MobileTrack | null, positionMs: number, playing: boolean): Promise<MobileRoom> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("room_update", {
    p_room: room.id,
    p_seq: room.seq || 0,
    p_track: track,
    p_position_ms: Math.max(0, Math.round(positionMs)),
    p_playing: playing,
    p_queue: room.queue || [],
    p_lead: "",
    p_note: "",
  });
  if (error) throw new Error(error.message);
  return (data as MobileRoom) || room;
}

export async function fetchEntitlement(userId: string | null): Promise<MobileEntitlement> {
  if (!userId || userId === "guest_user") {
    return { plan: "none", isLifetime: false, active: false, expiresAt: null };
  }
  const sb = getSupabase();
  const { data } = await sb.from("user_entitlements").select("*").eq("user_id", userId).maybeSingle();
  if (data && data.active) {
    return {
      plan: data.plan || "lifetime",
      isLifetime: !!data.is_lifetime,
      active: true,
      expiresAt: data.expires_at || null,
    };
  }
  return { plan: "none", isLifetime: false, active: false, expiresAt: null };
}

const DEMO_SEED_USERNAMES = new Set([
  "aarav_beats",
  "rohit_melody",
  "ananya_vibes",
  "kunal_sound",
  "sneha_tunes",
  "dev_rhythm",
  "priya_soundtrack",
  "vikram_bass",
  "prince_testing",
]);

export async function fetchLeaderboard(limit = 50): Promise<MobileLeaderboardEntry[]> {
  const sb = getSupabase();
  const { data } = await sb.from("listening_leaderboard").select("*").order("points", { ascending: false }).limit(limit);
  return (data || [])
    .filter((r: any) => !DEMO_SEED_USERNAMES.has(String(r.username || "").toLowerCase()))
    .map((r: any, idx: number) => ({
    rank: idx + 1,
    userId: r.user_id,
    username: r.username || "listener",
    displayName: r.display_name || r.username || "Listener",
    points: Number(r.points || 0),
    totalSeconds: Number(r.seconds_listened || r.total_seconds || 0),
    isPremium: !!r.is_premium,
  }));
}

export async function recordListenXp(session: MobileSession, seconds: number): Promise<void> {
  if (!session.userId || session.userId === "guest_user" || seconds < 5) return;
  const sb = getSupabase();
  await sb.rpc("record_listen_stats", {
    p_user_id: session.userId,
    p_username: session.username || "listener",
    p_display_name: session.displayName || session.username || "Listener",
    p_seconds: Math.min(Math.round(seconds), 3600),
    p_is_premium: false,
  });
}

export async function submitUpiPayment(session: MobileSession, plan: "lifetime" | "monthly", utr: string): Promise<void> {
  if (!session.userId || session.userId === "guest_user") throw new Error("Please sign in first");
  if (!utr.trim()) throw new Error("Enter valid 12-digit UTR / Reference ID");
  const sb = getSupabase();
  const id = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { error } = await sb.from("pending_payments").insert({
    id,
    user_id: session.userId,
    user_email: session.email,
    username: session.displayName || session.username,
    plan,
    amount_inr: plan === "lifetime" ? 149 : 49,
    utr: utr.trim(),
    payment_status: "pending_verification",
  });
  if (error) throw new Error(error.message);
}

export async function adminFetchPayments(): Promise<any[]> {
  const sb = getSupabase();
  const { data } = await sb.from("pending_payments").select("*").order("created_at", { ascending: false }).limit(50);
  return data || [];
}

export async function adminApprovePayment(paymentId: string, userId: string): Promise<void> {
  const sb = getSupabase();
  await sb.from("pending_payments").update({ payment_status: "completed" }).eq("id", paymentId);
  if (userId) {
    const { error } = await sb.rpc("admin_set_user_entitlement", {
      p_target_user_id: userId,
      p_plan: "lifetime",
      p_is_lifetime: true,
      p_active: true,
      p_source: "PAYMENT",
    });
    if (error) throw new Error(error.message);
    void triggerMobileDiscordQueue();
  }
}

export async function adminRejectPayment(paymentId: string): Promise<void> {
  const sb = getSupabase();
  await sb.from("pending_payments").update({ payment_status: "rejected" }).eq("id", paymentId);
}

export async function adminSetVip(userId: string, active: boolean): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("admin_set_user_entitlement", {
    p_target_user_id: userId,
    p_plan: active ? "lifetime" : "none",
    p_is_lifetime: active,
    p_active: active,
    p_source: "ADMIN",
  });
  if (error) throw new Error(error.message);
  void triggerMobileDiscordQueue();
}

export async function adminSetXp(userId: string, points: number): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("admin_set_user_xp", {
    p_target_user_id: userId,
    p_points: points,
  });
  if (error) throw new Error(error.message);
}

export async function adminDeleteUserMobile(userId: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("admin_delete_user", { p_target_user_id: userId });
  if (error) throw new Error(error.message);
}
