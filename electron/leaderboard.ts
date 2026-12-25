/**
 * Pravix Music - Listening Leaderboard & Competition Engine (Electron Main Process).
 *
 * Tracks song plays and listening minutes for logged-in users, awards competition
 * XP points, ranks listeners, and synchronizes with Supabase / local persistence.
 *
 * Scoring:
 *   - 10 points per completed track listen (>= 15 seconds)
 *   - 1 point per 60 seconds of playback
 *   - 1.5x XP Boost for PRAVIX Premium members!
 */

import * as persist from "./persist";
import * as auth from "./supabase";
import * as premium from "./premium";

const LEADERBOARD_STORE = "listening-leaderboard-cache";
const USER_STATS_STORE = "user-listening-stats";
const WEEK_KEY_STORE = "listening-leaderboard-week";
const ADMIN_BOOST_STORE = "admin-leaderboard-boost";

export function getAdminBoostEnabled(): boolean {
  const stored = persist.readData(ADMIN_BOOST_STORE) as { enabled?: boolean } | null;
  return Boolean(stored?.enabled);
}

export async function setAdminBoostEnabled(enabled: boolean): Promise<boolean> {
  const session = auth.sessionInfo();
  if (!premium.isAdminUser(session)) {
    throw new Error("Unauthorized: Admin access required");
  }
  const next = Boolean(enabled);
  await persist.writeData(ADMIN_BOOST_STORE, { enabled: next });
  return next;
}

/**
 * Returns the Monday 12:00 AM IST week key (e.g. "2026-11-23") for any timestamp.
 * Every Monday at 00:00:00 Asia/Kolkata, this key advances, triggering a full XP reset.
 */
export function currentIstWeekKey(date: Date = new Date()): string {
  // Shift UTC timestamp by +5h30m so UTC getters read IST wall-clock components
  const istMs = date.getTime() + 330 * 60 * 1000;
  const ist = new Date(istMs);
  const day = ist.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const daysSinceMonday = (day + 6) % 7;
  const monday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysSinceMonday));
  return monday.toISOString().slice(0, 10);
}

/** Reset local XP stats to 0 whenever a new Monday 12:00 AM IST week begins */
export async function ensureWeeklyReset(now: Date = new Date()): Promise<boolean> {
  const weekKey = currentIstWeekKey(now);
  const saved = persist.readData(WEEK_KEY_STORE) as { weekKey?: string } | null;
  if (saved?.weekKey === weekKey) return false;

  const statsMap = getStoredStats();
  let changed = false;
  for (const entry of Object.values(statsMap)) {
    if (entry.points !== 0 || entry.tracksPlayed !== 0 || entry.secondsListened !== 0) {
      entry.points = 0;
      entry.tracksPlayed = 0;
      entry.secondsListened = 0;
      changed = true;
    }
  }
  if (changed) {
    await persist.writeData(USER_STATS_STORE, statsMap);
  }
  await persist.writeData(WEEK_KEY_STORE, { weekKey, resetAt: now.toISOString() });
  return true;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarLetter: string;
  tracksPlayed: number;
  secondsListened: number;
  points: number;
  isPremium: boolean;
  streakDays: number;
  isCurrentUser?: boolean;
}

export interface LeaderboardData {
  entries: LeaderboardEntry[];
  myEntry: LeaderboardEntry | null;
  totalParticipants: number;
}

/** Color palette for real user avatar badges */
const AVATAR_COLORS = [
  "#6366f1", "#ec4899", "#8b5cf6", "#06b6d4",
  "#10b981", "#f59e0b", "#3b82f6", "#e11d48", "#14b8a6",
];

function colorForUser(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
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

function isBotOrTestUsername(name: string | null | undefined): boolean {
  const u = (name || "").trim().toLowerCase();
  if (!u) return true;
  return (
    DEMO_SEED_USERNAMES.has(u) ||
    u.startsWith("qaphase") ||
    u.startsWith("seed") ||
    u.startsWith("test") ||
    u.startsWith("dummy") ||
    u.startsWith("bot") ||
    u === "guest listener" ||
    u === "guest_user"
  );
}

/** Read or initialize stored real user stats */
function getStoredStats(): Record<string, Omit<LeaderboardEntry, "rank" | "isCurrentUser">> {
  const cached = persist.readData(USER_STATS_STORE) as Record<string, Omit<LeaderboardEntry, "rank" | "isCurrentUser">> | null;
  if (!cached) return {};
  const cleaned: Record<string, Omit<LeaderboardEntry, "rank" | "isCurrentUser">> = {};
  let removedBot = false;
  for (const [key, entry] of Object.entries(cached)) {
    if (isBotOrTestUsername(entry?.username)) {
      removedBot = true;
      continue;
    }
    cleaned[key] = entry;
  }
  if (removedBot) {
    void persist.writeData(USER_STATS_STORE, cleaned);
  }
  return cleaned;
}

/** Record a song listen and award competition XP */
export async function recordListen(seconds: number): Promise<LeaderboardData> {
  await ensureWeeklyReset();
  const session = auth.sessionInfo();
  const userId = session.userId ?? (session.mode === "account" ? "acc_user" : "guest_user");
  const resolvedName =
    session.username ||
    session.displayName ||
    (session.email ? session.email.split("@")[0] : null);
  const username = resolvedName || (session.mode === "account" ? `user_${userId.slice(0, 6)}` : "Guest");
  const displayName = session.displayName || username;

  const ent = await premium.getUserEntitlement();
  const isPremium = ent.active;
  const adminMultiplier = premium.isAdminUser(session) && getAdminBoostEnabled() ? 3 : 1;
  const cleanSeconds = Math.max(0, Math.round(seconds));

  // Base points: 10 pts per track + 1 pt per 60s
  let earnedPoints = 10 + Math.floor(cleanSeconds / 60);
  if (isPremium) {
    // 1.5x Premium XP Bonus!
    earnedPoints = Math.round(earnedPoints * 1.5);
  }
  earnedPoints *= adminMultiplier;

  // Update local store first so we have exact totals
  const statsMap = getStoredStats();
  const existing = statsMap[userId] ?? {
    userId,
    username,
    displayName,
    avatarColor: colorForUser(userId),
    avatarLetter: (displayName[0] ?? "P").toUpperCase(),
    tracksPlayed: 0,
    secondsListened: 0,
    points: 0,
    isPremium,
    streakDays: 1,
  };

  existing.username = username;
  existing.displayName = displayName;
  existing.tracksPlayed += adminMultiplier;
  existing.secondsListened += cleanSeconds * adminMultiplier;
  existing.points += earnedPoints;
  existing.isPremium = isPremium;

  statsMap[userId] = existing;
  await persist.writeData(USER_STATS_STORE, statsMap);

  // Real-time cloud sync to Supabase listening_leaderboard
  const client = auth.getClient();
  if (client && session.mode === "account" && session.userId && !isBotOrTestUsername(username)) {
    try {
      let { error: rpcErr } = await client.rpc("record_listen_stats", {
        p_seconds: Math.round(seconds),
        p_is_premium: isPremium,
        p_admin_boost: adminMultiplier === 3,
      });
      if (rpcErr) {
        // Fallback to legacy 2-arg signature if migration has not been applied yet
        const retry = await client.rpc("record_listen_stats", {
          p_seconds: Math.round(seconds),
          p_is_premium: isPremium,
        });
        rpcErr = retry.error;
      }
      if (rpcErr) {
        // Direct upsert fallback so points & username always sync to DB in real time
        await client.from("listening_leaderboard").upsert({
          user_id: session.userId,
          username,
          display_name: displayName,
          avatar_color: existing.avatarColor,
          avatar_letter: existing.avatarLetter,
          tracks_played: existing.tracksPlayed,
          seconds_listened: existing.secondsListened,
          points: existing.points,
          is_premium: isPremium,
          last_listened_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.warn("[leaderboard] cloud sync failed, using local store:", err);
    }
  }

  return getLeaderboard();
}

/** Deduct competition XP when a user listens muted or below the 20% minimum volume. */
export async function penalizeLowVolumeListen(seconds: number): Promise<LeaderboardData> {
  await ensureWeeklyReset();
  const session = auth.sessionInfo();
  const userId = session.userId ?? (session.mode === "account" ? "acc_user" : "guest_user");
  const resolvedName =
    session.username ||
    session.displayName ||
    (session.email ? session.email.split("@")[0] : null);
  const username = resolvedName || (session.mode === "account" ? `user_${userId.slice(0, 6)}` : "Guest");
  const displayName = session.displayName || username;

  const penalty = Math.max(5, 5 + Math.floor(Math.max(0, seconds) / 15));
  const statsMap = getStoredStats();
  const existing = statsMap[userId];
  if (existing) {
    existing.points = Math.max(0, existing.points - penalty);
    statsMap[userId] = existing;
    await persist.writeData(USER_STATS_STORE, statsMap);

    const client = auth.getClient();
    if (client && session.mode === "account" && session.userId && !isBotOrTestUsername(username)) {
      try {
        await client.from("listening_leaderboard").upsert({
          user_id: session.userId,
          username,
          display_name: displayName,
          avatar_color: existing.avatarColor,
          avatar_letter: existing.avatarLetter,
          tracks_played: existing.tracksPlayed,
          seconds_listened: existing.secondsListened,
          points: existing.points,
          is_premium: existing.isPremium,
          last_listened_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        console.warn("[leaderboard] low-volume penalty cloud sync failed:", err);
      }
    }
  }
  return getLeaderboard();
}

/** Get sorted leaderboard with current user position */
export async function getLeaderboard(limit = 50): Promise<LeaderboardData> {
  await ensureWeeklyReset();
  const session = auth.sessionInfo();
  const currentUserId = session.userId ?? (session.mode === "account" ? "acc_user" : "guest_user");

  // Attempt Supabase fetch if connected (use anon client even in guest mode for public leaderboard)
  const client = auth.getClient() ?? auth.ensureClient();
  if (client) {
    try {
      const resolvedSessionUsername =
        session.username ||
        session.displayName ||
        (session.email ? session.email.split("@")[0] : null);

      // Ensure logged-in real user's username is present in listening_leaderboard
      if (session.mode === "account" && session.userId && resolvedSessionUsername && !isBotOrTestUsername(resolvedSessionUsername)) {
        const localUser = getStoredStats()[session.userId];
        const ent = await premium.getUserEntitlement().catch(() => null);
        await client
          .from("listening_leaderboard")
          .upsert(
            {
              user_id: session.userId,
              username: resolvedSessionUsername,
              display_name: session.displayName || resolvedSessionUsername,
              avatar_color: colorForUser(session.userId),
              avatar_letter: (resolvedSessionUsername[0] ?? "P").toUpperCase(),
              tracks_played: localUser?.tracksPlayed ?? 0,
              seconds_listened: localUser?.secondsListened ?? 0,
              points: localUser?.points ?? 0,
              is_premium: ent?.active ?? false,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id", ignoreDuplicates: true }
          )
          .then(() => undefined, () => undefined);
      }

      const { data, error } = await client.rpc("get_leaderboard", { p_limit: limit });
      if (!error && Array.isArray(data) && data.length > 0) {
        const filtered = data.filter((row: any) => !isBotOrTestUsername(row.username));

        const cloudEntries: LeaderboardEntry[] = filtered.map((row: any, idx: number) => {
          const uname = row.username;
          return {
            rank: idx + 1,
            userId: row.user_id,
            username: uname,
            displayName: row.display_name || uname,
            avatarColor: row.avatar_color || colorForUser(row.user_id),
            avatarLetter: row.avatar_letter || (uname[0] ?? "P").toUpperCase(),
            tracksPlayed: Number(row.tracks_played),
            secondsListened: Number(row.seconds_listened),
            points: Number(row.points),
            isPremium: Boolean(row.is_premium),
            streakDays: 1,
            isCurrentUser: row.user_id === currentUserId,
          };
        });

        if (cloudEntries.length > 0) {
          const myEntry = cloudEntries.find((e) => e.isCurrentUser) ?? null;
          return {
            entries: cloudEntries,
            myEntry,
            totalParticipants: cloudEntries.length,
          };
        }
      }

      // Direct table query fallback if RPC is unavailable (NEVER pull 50 random profiles!)
      const { data: tableRows, error: tErr } = await client
        .from("listening_leaderboard")
        .select("*")
        .order("points", { ascending: false })
        .limit(Math.min(limit, 50));

      if (!tErr && Array.isArray(tableRows)) {
        const filteredRows = tableRows.filter((r: any) => !isBotOrTestUsername(r.username));
        const directEntries: LeaderboardEntry[] = filteredRows.map((row: any, idx: number) => ({
          rank: idx + 1,
          userId: row.user_id,
          username: row.username,
          displayName: row.display_name || row.username,
          avatarColor: row.avatar_color || colorForUser(row.user_id),
          avatarLetter: row.avatar_letter || (row.username[0] ?? "P").toUpperCase(),
          tracksPlayed: Number(row.tracks_played || 0),
          secondsListened: Number(row.seconds_listened || 0),
          points: Number(row.points || 0),
          isPremium: Boolean(row.is_premium),
          streakDays: 1,
          isCurrentUser: row.user_id === currentUserId,
        }));
        const myEntry = directEntries.find((e) => e.isCurrentUser) ?? null;
        return {
          entries: directEntries,
          myEntry,
          totalParticipants: directEntries.length,
        };
      }
    } catch (err) {
      console.warn("[leaderboard] failed to fetch real users from cloud:", err);
    }
  }

  // Local calculation
  const statsMap = getStoredStats();
  const allUsers = Object.values(statsMap).filter((u) => !isBotOrTestUsername(u.username));

  // Sort by points descending, then tracks played descending
  allUsers.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    return b.tracksPlayed - a.tracksPlayed;
  });

  const entries: LeaderboardEntry[] = allUsers.slice(0, limit).map((u, idx) => ({
    ...u,
    rank: idx + 1,
    isCurrentUser: u.userId === currentUserId,
  }));

  const myIndex = allUsers.findIndex((u) => u.userId === currentUserId);
  const myEntry: LeaderboardEntry | null =
    myIndex >= 0
      ? {
          ...allUsers[myIndex],
          rank: myIndex + 1,
          isCurrentUser: true,
        }
      : null;

  return {
    entries,
    myEntry,
    totalParticipants: allUsers.length,
  };
}
