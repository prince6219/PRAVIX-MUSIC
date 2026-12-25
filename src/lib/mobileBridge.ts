/**
 * Capacitor / Android mobile fallback bridge.
 * Only activates when the Electron preload (`window.pravix` / `window.bytune`) is absent.
 * Desktop Electron behavior is completely untouched.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import { OAUTH_REDIRECT, SUPABASE_ANON_KEY, SUPABASE_URL, syntheticEmail } from "./config";
import type { PravixApi } from "../../electron/preload";
import type {
  AdminLaunchConfig,
  AdminUserEntry,
  LeaderboardData,
  PaymentRecord,
  PremiumPlan,
  PremiumPricing,
  Track,
  UserEntitlement,
} from "../types";

const ALLOWED_ADMIN_EMAILS = ["prince.kumar.dev.in@gmail.com", "prince12kumarixc@gmail.com"];
const ALLOWED_ADMIN_UIDS = ["cde9bed1-9a36-4744-9c20-68126d92eddf"];
const STORAGE_PREFIX = "pravix_mob:";
const GUEST_KEY = `${STORAGE_PREFIX}guest_profile`;

let sbClient: SupabaseClient | null = null;
function getSupabase(): SupabaseClient {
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

const authListeners = new Set<(info: { mode: string | null; userId: string | null; username: string | null; freshInstall?: boolean }) => void>();
function emitAuth(info: { mode: string | null; userId: string | null; username: string | null; freshInstall?: boolean }) {
  for (const cb of authListeners) {
    try { cb(info); } catch { /* ignore */ }
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, data: unknown): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(data));
  } catch { /* quota */ }
}

async function httpRequest(opts: { url: string; method?: string; headers?: Record<string, string>; data?: unknown }): Promise<any> {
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
      "Origin": "https://music.youtube.com",
      "Referer": "https://music.youtube.com/",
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

function extractTracksFromYtmSearch(data: any): Track[] {
  const tracks: Track[] = [];
  const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs ?? [];
  const contents = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
  for (const sec of contents) {
    const items = sec?.musicShelfRenderer?.contents ?? [];
    for (const item of items) {
      const r = item?.musicResponsiveListItemRenderer;
      if (!r) continue;
      const vid = r?.playlistItemData?.videoId || r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (!vid) continue;
      const flex = r?.flexColumns ?? [];
      const title = flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x: any) => x.text).join("") || "Unknown";
      const subRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const artist = subRuns[0]?.text || "Unknown Artist";
      const durText = subRuns[subRuns.length - 1]?.text;
      const thumb = pickThumb(r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
      tracks.push({
        id: vid,
        title,
        artist,
        album: "",
        duration: parseDurationSec(durText),
        thumb,
      });
    }
  }
  return tracks;
}

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
];

async function resolveStreamUrl(videoId: string): Promise<{ url: string; mimeType: string; bitrate: number }> {
  // Try YTM ANDROID_MUSIC player first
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
      .sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
    if (audioFormats[0]?.url) {
      return {
        url: audioFormats[0].url,
        mimeType: audioFormats[0].mimeType || "audio/mp4",
        bitrate: audioFormats[0].bitrate || 128000,
      };
    }
  } catch { /* fallback to Piped */ }

  for (const base of PIPED_INSTANCES) {
    try {
      const data = await httpRequest({ url: `${base}/streams/${videoId}` });
      const streams = (data?.audioStreams ?? [])
        .filter((s: any) => s.url)
        .sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
      if (streams[0]?.url) {
        return {
          url: streams[0].url,
          mimeType: streams[0].mimeType || "audio/mp4",
          bitrate: streams[0].bitrate || 128000,
        };
      }
    } catch { /* try next */ }
  }
  throw new Error("Could not resolve audio stream on Android");
}

async function getSessionInfo(): Promise<{
  mode: "guest" | "account" | null;
  userId: string | null;
  username: string | null;
  email: string | null;
  displayName: string | null;
  isAdmin: boolean;
}> {
  const sb = getSupabase();
  const { data } = await sb.auth.getSession();
  const session: Session | null = data?.session ?? null;
  if (session?.user) {
    const email = (session.user.email || "").toLowerCase();
    const uid = session.user.id;
    const isAdmin = ALLOWED_ADMIN_EMAILS.includes(email) || ALLOWED_ADMIN_UIDS.includes(uid);
    const meta = session.user.user_metadata || {};
    const username = meta.username || (email.endsWith("@users.pravix.local") ? email.split("@")[0] : email.split("@")[0]);
    return {
      mode: "account",
      userId: uid,
      username,
      email: session.user.email || null,
      displayName: meta.display_name || meta.full_name || username,
      isAdmin,
    };
  }
  const guestRaw = localStorage.getItem(GUEST_KEY);
  if (guestRaw) {
    try {
      const g = JSON.parse(guestRaw);
      return {
        mode: "guest",
        userId: "guest_user",
        username: null,
        email: null,
        displayName: g.displayName || "Guest",
        isAdmin: false,
      };
    } catch { /* ignore */ }
  }
  return { mode: null, userId: null, username: null, email: null, displayName: null, isAdmin: false };
}

function buildMobileBridge(): PravixApi {
  const noop = () => {};
  const noopUnsub = () => noop;

  const bridge: Record<string, any> = {
    platform: "android",
    versions: { app: "1.1.3", electron: "", chrome: navigator.userAgent, node: "" },

    // Music
    search: async (query: string) => {
      const data = await ytmPost("search", { query, params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D" });
      return { tracks: extractTracksFromYtmSearch(data), artists: [], albums: [], playlists: [] };
    },
    searchPage: async (query: string) => {
      const data = await ytmPost("search", { query });
      return { tracks: extractTracksFromYtmSearch(data), continuation: null };
    },
    searchMore: async () => ({ tracks: [], continuation: null }),
    suggestions: async (query: string) => {
      try {
        const data = await ytmPost("music/get_search_suggestions", { input: query });
        const runs = data?.contents?.[0]?.searchSuggestionsSectionRenderer?.contents ?? [];
        const items = runs.map((c: any) => {
          const text = c?.searchSuggestionRenderer?.suggestion?.runs?.map((r: any) => r.text).join("") || "";
          return text ? { text } : null;
        }).filter(Boolean);
        return { items };
      } catch {
        return { items: [] };
      }
    },
    getAlbum: async () => ({ id: "", title: "", artist: "", thumb: "", tracks: [] }),
    getArtist: async () => ({ id: "", name: "", thumb: "", topTracks: [], albums: [], singles: [] }),
    getPlaylist: async () => ({ id: "", title: "", thumb: "", tracks: [] }),
    getPlaylistPage: async () => ({ id: "", title: "", thumb: "", tracks: [] }),
    getHome: async () => ({ shelves: [] }),
    getRadio: async () => ({ tracks: [], continuation: null }),
    getCharts: async () => ({ tracks: [], playlists: [] }),
    getMoods: async () => [],
    getMoodCovers: async () => [],
    getMoodPage: async () => ({ title: "", shelves: [] }),
    marketInfo: async () => ({ country: "IN", source: "mobile" }),
    getLyrics: async (track: { id: string; title: string; artist: string; album?: string; duration?: number }) => {
      try {
        const q = new URLSearchParams({ track_name: track.title, artist_name: track.artist });
        const list = await httpRequest({ url: `https://lrclib.net/api/search?${q.toString()}` });
        const hit = Array.isArray(list) ? list[0] : null;
        return {
          synced: hit?.syncedLyrics || null,
          plain: hit?.plainLyrics || null,
          source: hit ? "lrclib" : null,
        };
      } catch {
        return { synced: null, plain: null, source: null };
      }
    },
    enrichDurations: async () => ({}),
    playbackEvent: noop,
    statsSummary: async () => ({ totalSeconds: 0, tracksPlayed: 0 }),
    getStreamUrl: async (id: string) => resolveStreamUrl(id),
    localLibrary: async () => [],
    scanLibrary: async () => [],
    setLibraryFolders: async () => [],
    addLibraryFolders: async () => [],
    renameLibraryFolder: async () => [],
    removeLibraryFolder: async () => [],
    libraryFolderStatuses: async () => [],
    localTrackUrl: async () => "",
    localArtBytes: async () => null,
    remoteArtBytes: async () => null,
    getCanvas: async () => null,

    // Updates
    updateState: async () => ({ status: "idle", version: "1.1.3" }),
    checkForUpdates: async () => {},
    installUpdate: async () => {},
    restartToUpdate: async () => {},
    onUpdateState: noopUnsub,

    // Premium & Admin
    getPremiumPricing: async (): Promise<PremiumPricing> => {
      const sb = getSupabase();
      const { data } = await sb.rpc("get_premium_pricing");
      return data || {
        currency: "INR",
        launchPriceInr: 149,
        regularPriceInr: 199,
        currentPriceInr: 149,
        isLaunchOffer: true,
        launchEndsAt: null,
      };
    },
    getEntitlement: async (): Promise<UserEntitlement> => {
      const info = await getSessionInfo();
      if (!info.userId || info.userId === "guest_user") {
        return { plan: "none", isLifetime: false, active: false, expiresAt: null, grantedAt: "", initialAmountInr: 0 };
      }
      const sb = getSupabase();
      const { data } = await sb.from("user_entitlements").select("*").eq("user_id", info.userId).maybeSingle();
      if (data && data.active) {
        return {
          plan: data.plan || "lifetime",
          isLifetime: !!data.is_lifetime,
          active: true,
          expiresAt: data.expires_at || null,
          grantedAt: data.granted_at || "",
          initialAmountInr: data.initial_amount_inr || 149,
        };
      }
      return { plan: "none", isLifetime: false, active: false, expiresAt: null, grantedAt: "", initialAmountInr: 0 };
    },
    createPremiumOrder: async (plan: PremiumPlan, _method = "upi", details?: { utr?: string; upiId?: string }) => {
      const info = await getSessionInfo();
      if (!info.userId || info.userId === "guest_user") throw new Error("Sign in required");
      const sb = getSupabase();
      const id = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const amountInr = plan === "lifetime" ? 149 : 49;
      const payment = {
        id,
        userId: info.userId,
        userEmail: info.email || undefined,
        plan,
        amountInr,
        status: "pending",
        utr: details?.utr,
        upiId: details?.upiId,
        createdAt: new Date().toISOString(),
      } as unknown as PaymentRecord;
      await sb.from("pending_payments").insert({
        id,
        user_id: info.userId,
        user_email: info.email,
        user_name: info.displayName || info.username,
        plan,
        amount_inr: amountInr,
        utr: details?.utr || "",
        payment_status: "pending",
      });
      return {
        success: true,
        payment,
        entitlement: { plan: "none", isLifetime: false, active: false, expiresAt: null, grantedAt: null, initialAmountInr: 0 },
        message: "Payment submitted for admin verification.",
      };
    },
    getPaymentHistory: async () => {
      const info = await getSessionInfo();
      if (!info.userId || info.userId === "guest_user") return [];
      const sb = getSupabase();
      const { data } = await sb.from("pending_payments").select("*").eq("user_id", info.userId).order("created_at", { ascending: false });
      return (data || []) as any[];
    },
    getAdminLaunchConfig: async (): Promise<AdminLaunchConfig> => {
      const sb = getSupabase();
      const { data } = await sb.from("app_config").select("value").eq("key", "launch_offer").maybeSingle();
      return (data?.value as AdminLaunchConfig) || { enabled: true, launchPriceInr: 149, regularPriceInr: 199, endsAt: null };
    },
    updateAdminLaunchConfig: async (patch: Partial<AdminLaunchConfig>) => patch as AdminLaunchConfig,
    getAllPaymentsAdmin: async () => {
      const sb = getSupabase();
      const { data } = await sb.from("pending_payments").select("*").order("created_at", { ascending: false });
      return (data || []) as any[];
    },
    approvePaymentOrder: async (paymentId: string) => {
      const sb = getSupabase();
      const { data: p } = await sb.from("pending_payments").select("*").eq("id", paymentId).maybeSingle();
      if (!p) throw new Error("Payment not found");
      await sb.from("pending_payments").update({ payment_status: "completed" }).eq("id", paymentId);
      if (p.user_id) {
        await sb.rpc("admin_set_user_entitlement", { p_target_user_id: p.user_id, p_plan: "lifetime", p_is_lifetime: true, p_active: true });
      }
      return { success: true, message: "Approved" };
    },
    rejectPaymentOrder: async (paymentId: string) => {
      const sb = getSupabase();
      await sb.from("pending_payments").update({ payment_status: "rejected" }).eq("id", paymentId);
      return { success: true, message: "Rejected" };
    },
    adminListUsers: async (): Promise<AdminUserEntry[]> => {
      const sb = getSupabase();
      const { data } = await sb.from("listening_leaderboard").select("*").order("points", { ascending: false }).limit(200);
      return (data || []).map((r: any) => ({
        userId: r.user_id,
        username: r.username,
        displayName: r.display_name,
        isLifetime: !!r.is_premium,
        plan: r.is_premium ? "lifetime" : "free",
        points: r.points || 0,
      })) as any[];
    },
    adminSetUserPlan: async (userId: string, plan: "lifetime" | "free") => {
      const sb = getSupabase();
      const { error } = await sb.rpc("admin_set_user_entitlement", {
        p_target_user_id: userId,
        p_plan: plan === "lifetime" ? "lifetime" : "none",
        p_is_lifetime: plan === "lifetime",
        p_active: plan === "lifetime",
      });
      if (error) throw new Error(error.message);
      return { success: true, message: `Updated plan to ${plan}` };
    },
    adminSetUserXp: async (userId: string, points: number) => {
      const sb = getSupabase();
      const { error } = await sb.rpc("admin_set_user_xp", { p_target_user_id: userId, p_points: points });
      if (error) throw new Error(error.message);
      return { success: true, message: `XP updated to ${points}` };
    },

    // Audit
    getDeviceLogsAdmin: async () => [],
    getBlacklistAdmin: async () => [],
    banTargetAdmin: async () => ({ success: false }),
    unbanTargetAdmin: async () => ({ success: false }),
    setAuditWebhookUrl: async () => ({ success: false }),
    getAuditWebhookUrl: async () => null,
    testAuditWebhook: async () => ({ success: false, message: "Desktop only" }),
    logSongPlay: async () => ({ ok: true }),
    getSongPlaysAdmin: async () => [],
    checkDeviceBlacklist: async () => ({ banned: false }),

    // Startup
    getOpenAtLogin: async () => false,
    setOpenAtLogin: async () => false,

    // Leaderboard
    getLeaderboard: async (limit = 50): Promise<LeaderboardData> => {
      const sb = getSupabase();
      const info = await getSessionInfo();
      const { data } = await sb.from("listening_leaderboard").select("*").order("points", { ascending: false }).limit(limit);
      const entries = (data || []).map((r: any, idx: number) => ({
        rank: idx + 1,
        userId: r.user_id,
        username: r.username || "listener",
        displayName: r.display_name || r.username || "Listener",
        points: Number(r.points || 0),
        totalSeconds: Number(r.total_seconds || 0),
        isPremium: !!r.is_premium,
      }));
      const mine = entries.find((e: any) => e.userId === info.userId) || null;
      return { entries, me: mine, resetAt: null } as any;
    },
    recordListenStats: async (seconds: number): Promise<LeaderboardData> => {
      const sb = getSupabase();
      const info = await getSessionInfo();
      if (info.userId && info.userId !== "guest_user") {
        await sb.rpc("record_listen_stats", {
          p_user_id: info.userId,
          p_username: info.username || "listener",
          p_display_name: info.displayName || info.username || "Listener",
          p_seconds: Math.min(Math.max(1, Math.round(seconds)), 3600),
          p_is_premium: false,
        });
      }
      return bridge.getLeaderboard(50);
    },

    // Window & PiP no-ops
    windowMinimize: noop,
    windowMaximizeToggle: noop,
    windowClose: noop,
    isMaximized: async () => false,
    introDone: noop,
    naturalScrolling: async () => null,
    setOverlayChrome: async () => {},
    setFullScreen: async () => {},
    onMaximizeChange: noopUnsub,
    onFullScreenChange: noopUnsub,
    pipToggle: async () => false,
    pipIsOpen: async () => false,
    pipClose: noop,
    pipMinimize: noop,
    pipSetCompact: noop,
    pipShowMain: noop,
    pipSendState: noop,
    pipSendCommand: noop,
    onPipState: noopUnsub,
    onPipCommand: noopUnsub,
    onPipOpenChange: noopUnsub,
    onPipNeedState: noopUnsub,
    onPipCursorInside: noopUnsub,
    pipExpand: noop,
    pipCollapse: noop,
    pipCollapseDone: noop,
    pipSetInteracting: noop,
    onPipDockState: noopUnsub,

    // Persistence
    readData: async (name: string) => readJson(name),
    writeData: async (name: string, data: unknown) => { writeJson(name, data); },
    resetData: async () => {
      Object.keys(localStorage).filter((k) => k.startsWith(STORAGE_PREFIX)).forEach((k) => localStorage.removeItem(k));
    },

    // Backup / Spotify / Rooms / Replay
    backupExport: async () => ({ cancelled: true }),
    backupImport: async () => ({ cancelled: true }),
    playlistExport: async () => ({ cancelled: true }),
    playlistImport: async () => null,
    spotifyPublicPlaylist: async () => ({ name: "", tracks: [] }),
    spotifyStatus: async () => ({ connected: false }),
    spotifyConnect: async () => ({ connected: false }),
    spotifyDisconnect: async () => ({ connected: false }),
    spotifyPlaylists: async () => [],
    spotifyPlaylist: async () => ({ name: "", tracks: [] }),
    matchSong: async () => null,
    roomCurrent: async () => ({ active: false } as any),
    roomCreate: async () => ({ active: false } as any),
    roomJoin: async () => ({ active: false } as any),
    roomLeave: async () => ({ active: false } as any),
    roomUpdate: async () => ({ active: false } as any),
    roomHostOnly: async () => ({ active: false } as any),
    roomMakeHost: async () => ({ active: false } as any),
    roomRemove: async () => ({ active: false } as any),
    roomStash: async () => {},
    roomUnstash: async () => null,
    roomTakeInvite: async () => null,
    onRoomState: noopUnsub,
    onRoomInvite: noopUnsub,
    saveReplayImage: async () => ({ cancelled: true }),
    copyReplayImage: async () => false,
    localGainDb: async () => null,
    getPodcast: async () => ({ id: "", title: "", episodes: [] } as any),
    getPodcasts: async () => [],

    // Auth
    authGetSession: async () => getSessionInfo(),
    authSignUp: async (username: string, password: string, displayName: string) => {
      const sb = getSupabase();
      const email = syntheticEmail(username);
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { username, display_name: displayName || username } },
      });
      if (error) throw new Error(error.message);
      const info = await getSessionInfo();
      emitAuth({ mode: "account", userId: data.user?.id || null, username });
      return info;
    },
    authSignIn: async (username: string, password: string) => {
      const sb = getSupabase();
      const email = username.includes("@") ? username : syntheticEmail(username);
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
      const info = await getSessionInfo();
      emitAuth({ mode: info.mode, userId: info.userId, username: info.username });
      return info;
    },
    authSignInGoogle: async () => {
      const sb = getSupabase();
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: OAUTH_REDIRECT, skipBrowserRedirect: true },
      });
      if (error) throw new Error(error.message);
      if (!data?.url) throw new Error("Failed to start Google sign-in");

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

        const completeWithUrl = async (rawUrl: string) => {
          if (settled) return;
          try {
            const parsed = new URL(rawUrl);
            const errDesc = parsed.searchParams.get("error_description") || parsed.searchParams.get("error");
            if (errDesc) {
              settled = true;
              cleanup();
              void Browser.close().catch(() => {});
              reject(new Error(errDesc));
              return;
            }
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
                throw new Error("No auth code or token in callback");
              }
            } else {
              throw new Error("No auth code in callback");
            }
            settled = true;
            cleanup();
            void Browser.close().catch(() => {});
            const info = await getSessionInfo();
            emitAuth({ mode: info.mode, userId: info.userId, username: info.username });
            resolve(info);
          } catch (e) {
            settled = true;
            cleanup();
            void Browser.close().catch(() => {});
            reject(e instanceof Error ? e : new Error("Google sign-in failed"));
          }
        };

        urlSub = await CapApp.addListener("appUrlOpen", (event) => {
          if (event?.url && event.url.startsWith("pravix://")) {
            void completeWithUrl(event.url);
          }
        });

        finishSub = await Browser.addListener("browserFinished", () => {
          setTimeout(() => {
            if (!settled) {
              settled = true;
              cleanup();
              reject(new Error("Sign-in cancelled"));
            }
          }, 800);
        });

        await Browser.open({ url: data.url });
      });
    },
    authSubmitOAuthCode: async (codeOrUrl: string) => {
      const sb = getSupabase();
      let code = codeOrUrl.trim();
      try {
        const u = new URL(code);
        code = u.searchParams.get("code") || code;
      } catch { /* raw code */ }
      const { error } = await sb.auth.exchangeCodeForSession(code);
      if (error) throw new Error(error.message);
      const info = await getSessionInfo();
      emitAuth({ mode: info.mode, userId: info.userId, username: info.username });
      return info;
    },
    authContinueGuest: async (displayName = "Guest") => {
      localStorage.setItem(GUEST_KEY, JSON.stringify({ displayName }));
      const info = await getSessionInfo();
      emitAuth({ mode: "guest", userId: "guest_user", username: null });
      return info;
    },
    authClearGuestProfile: async () => {
      localStorage.removeItem(GUEST_KEY);
      emitAuth({ mode: null, userId: null, username: null });
    },
    authUsernameAvailable: async (username: string) => {
      const sb = getSupabase();
      const { data } = await sb.from("profiles").select("id").eq("username", username.toLowerCase()).maybeSingle();
      return !data;
    },
    authSetUsername: async (username: string, displayName?: string) => {
      const sb = getSupabase();
      await sb.auth.updateUser({ data: { username, ...(displayName ? { display_name: displayName } : {}) } });
      return getSessionInfo();
    },
    authSkipUsername: async (displayName?: string) => {
      if (displayName) {
        const sb = getSupabase();
        await sb.auth.updateUser({ data: { display_name: displayName } });
      }
      return getSessionInfo();
    },
    authSetDisplayName: async (name: string) => {
      const sb = getSupabase();
      await sb.auth.updateUser({ data: { display_name: name } });
      return getSessionInfo();
    },
    authSignOut: async () => {
      const sb = getSupabase();
      await sb.auth.signOut();
      localStorage.removeItem(GUEST_KEY);
      emitAuth({ mode: null, userId: null, username: null });
    },
    onAuthChanged: (cb: any) => {
      authListeners.add(cb);
      return () => authListeners.delete(cb);
    },
    syncStatus: async () => ({ status: "idle" }),
    syncNow: async () => {},
    syncBackupNow: async () => {},
    syncRestoreNow: async () => {},
    onSyncRestored: noopUnsub,

    // Menu / Media / Files / Downloads
    onMenuCommand: noopUnsub,
    menuPushState: noop,
    mediaSetMetadata: noop,
    mediaSetPosition: noop,
    onMediaAction: noopUnsub,
    takeOpenedFiles: async () => [],
    onFilesOpened: noopUnsub,
    openedFiles: async () => [],
    forgetOpenedFile: async () => [],
    defaultDownloadDir: async () => "",
    pickFolder: async () => null,
    revealPath: async () => {},
    openPath: async () => {},
    startDownload: async () => {},
    cancelDownload: async () => {},
    downloadQueue: async () => [],
    onDownloadEvent: noopUnsub,
    onDownloadProgress: noopUnsub,
  };

  return bridge as unknown as PravixApi;
}

export function ensureMobileBridge(): void {
  if (typeof window === "undefined") return;
  if (window.pravix || window.bytune) return;
  const mobileApi = buildMobileBridge();
  window.pravix = mobileApi;
  window.bytune = mobileApi;
}
