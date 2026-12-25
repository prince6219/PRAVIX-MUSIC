/**
 * Pravix Music - Listener Leaderboard & Competition View.
 *
 * Visual ranking system where users compete by streaming music.
 * Features an Olympic-style Top 3 Podium, live XP tracking, VIP badges,
 * and user standing card.
 */
import { useEffect, useState } from "react";
import {
  Award,
  Crown,
  Flame,
  HelpCircle,
  LogIn,
  Medal,
  Music2,
  RefreshCw,
  Sparkles,
  Trophy,
  Users,
  Zap,
} from "lucide-react";
import { useLeaderboard } from "../stores/leaderboard";
import { useSession } from "../lib/session";
import { usePremium } from "../stores/premium";
import { useUI } from "../stores/ui";
import { FitText } from "../components/FitText";
import type { LeaderboardEntry } from "../types";

function formatMinutes(seconds: number): string {
  const totalMins = Math.floor(seconds / 60);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `${hours}h ${mins}m`;
}

function PodiumCard({
  entry,
  place,
}: {
  entry?: LeaderboardEntry;
  place: 1 | 2 | 3;
}) {
  const isFirst = place === 1;
  const isSecond = place === 2;
  const isThird = place === 3;

  const bgStyle = isFirst
    ? "from-amber-500/25 via-yellow-500/10 to-transparent border-amber-400/50 shadow-amber-500/20"
    : isSecond
    ? "from-slate-300/20 via-zinc-400/10 to-transparent border-slate-300/40 shadow-slate-400/10"
    : "from-amber-700/25 via-orange-800/10 to-transparent border-amber-700/40 shadow-orange-700/10";

  const badgeColor = isFirst
    ? "bg-amber-400 text-black shadow-lg shadow-amber-400/50"
    : isSecond
    ? "bg-slate-300 text-black shadow-lg shadow-slate-300/50"
    : "bg-amber-700 text-white shadow-lg shadow-amber-700/50";

  const heightClass = isFirst ? "h-64 sm:h-72" : isSecond ? "h-56 sm:h-64" : "h-52 sm:h-60";

  if (!entry) {
    return (
      <div
        className={`flex-1 rounded-2xl border bg-gradient-to-b ${bgStyle} ${heightClass} p-4 flex flex-col items-center justify-end text-center opacity-40`}
      >
        <span className="text-xs text-ink-dim">Position #{place}</span>
      </div>
    );
  }

  return (
    <div
      className={`relative flex-1 rounded-2xl border bg-gradient-to-b ${bgStyle} ${heightClass} p-4 sm:p-5 flex flex-col items-center justify-between text-center shadow-xl transition-transform hover:-translate-y-1 select-none`}
    >
      {/* Crown / Rank Icon */}
      <div className="flex flex-col items-center">
        {isFirst && (
          <div className="relative mb-1">
            <Crown className="w-8 h-8 text-amber-400 fill-amber-400 drop-shadow-[0_0_12px_rgba(251,191,36,0.6)] animate-bounce" />
          </div>
        )}
        <div
          className={`w-7 h-7 rounded-full ${badgeColor} font-black text-xs grid place-items-center mb-2`}
        >
          #{place}
        </div>

        {/* Avatar */}
        <div
          className="w-14 h-14 sm:w-16 sm:h-16 rounded-full font-bold text-xl sm:text-2xl text-white grid place-items-center shadow-elev relative"
          style={{ backgroundColor: entry.avatarColor }}
        >
          {entry.avatarLetter}
          {entry.isPremium && (
            <span
              title="VIP Lifetime Member (1.5x XP Boost)"
              className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-400 text-black grid place-items-center shadow"
            >
              <Crown className="w-3 h-3 fill-current" />
            </span>
          )}
        </div>
      </div>

      {/* Details */}
      <div className="w-full min-w-0 mt-2">
        <div className="flex items-center justify-center gap-1">
          <FitText
            text={entry.displayName}
            className="text-sm sm:text-base font-bold text-ink-hi truncate"
          />
          {entry.isCurrentUser && (
            <span className="px-1.5 py-0.2 rounded bg-primary/20 text-primary text-[10px] font-bold">
              YOU
            </span>
          )}
        </div>
        <p className="text-[11px] text-ink-dim truncate">@{entry.username}</p>

        <div className="mt-2 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ink-hi/[0.08] text-xs font-extrabold text-amber-300">
          <Flame className="w-3.5 h-3.5 fill-current text-amber-400" />
          <span>{entry.points.toLocaleString()} XP</span>
        </div>

        <div className="mt-2 flex items-center justify-center gap-3 text-[11px] text-ink-faint">
          <span>{entry.tracksPlayed} tracks</span>
          <span>·</span>
          <span>{formatMinutes(entry.secondsListened)}</span>
        </div>
      </div>
    </div>
  );
}

export function LeaderboardView() {
  const { entries, myEntry, totalParticipants, loading, fetchLeaderboard } = useLeaderboard();
  const session = useSession();
  const entitlement = usePremium((s) => s.entitlement);
  const openModal = usePremium((s) => s.openModal);
  const [filter, setFilter] = useState<"all" | "weekly">("all");

  const isLoggedIn = session.mode === "account";
  const isPremium = entitlement?.active === true;

  useEffect(() => {
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

  const top1 = entries[0];
  const top2 = entries[1];
  const top3 = entries[2];
  const rest = entries.slice(3);

  // Motivation calculation
  const aheadTarget = myEntry && myEntry.rank > 1 ? entries[myEntry.rank - 2] : null;
  const pointDiff = aheadTarget && myEntry ? aheadTarget.points - myEntry.points : 0;
  const tracksNeeded = Math.max(1, Math.ceil(pointDiff / (isPremium ? 15 : 10)));

  return (
    <div className="relative max-w-5xl mx-auto pb-24 px-2 sm:px-4 space-y-8 animate-fade-in">
      {/* Header */}
      <div className="relative overflow-hidden rounded-3xl border border-ink-hi/10 bg-gradient-to-br from-indigo-900/30 via-ink-hi/[0.03] to-purple-900/20 p-6 sm:p-8 shadow-elev">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-bold uppercase tracking-wider">
              <Trophy className="w-3.5 h-3.5" />
              <span>PRAVIX Music Championship</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white flex items-center gap-3">
              <span>Listener Leaderboard</span>
              <Sparkles className="w-6 h-6 text-amber-400" />
            </h1>
            <p className="text-sm text-neutral-300 max-w-xl">
              Every song you stream earns XP. Compete with music lovers across the community, rise through the ranks, and crown yourself the #1 listener!
            </p>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300/90">
              <span>Resets every Monday at 12:00 AM IST (0 XP fresh start)</span>
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-3 shrink-0">
            <button
              onClick={() => void fetchLeaderboard()}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-ink-hi/[0.08] hover:bg-ink-hi/[0.14] text-xs font-semibold text-ink-hi transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh Standings</span>
            </button>

            {isPremium ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold">
                <Crown className="w-3.5 h-3.5 fill-current" />
                <span>1.5x Premium XP Active</span>
              </div>
            ) : (
              <button
                onClick={openModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-amber-400/20 to-amber-500/20 hover:from-amber-400/30 hover:to-amber-500/30 border border-amber-500/30 text-amber-300 text-xs font-semibold transition-all cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Get 1.5x XP Boost with Premium</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* User Standing Bar */}
      {isLoggedIn ? (
        <div className="p-4 sm:p-5 rounded-2xl border border-primary/30 bg-primary/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className="w-12 h-12 rounded-full font-bold text-lg text-white grid place-items-center shadow shrink-0"
              style={{ backgroundColor: myEntry?.avatarColor ?? "#6366f1" }}
            >
              {myEntry?.avatarLetter ?? session.username?.[0]?.toUpperCase() ?? "U"}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-ink-hi">Your Competition Standing</h3>
                <span className="px-2 py-0.5 rounded-full bg-primary/20 text-primary text-xs font-black">
                  RANK #{myEntry?.rank ?? "—"}
                </span>
              </div>
              <p className="text-xs text-ink-dim mt-0.5">
                {myEntry?.rank === 1
                  ? "👑 You are currently in 1st Place! Keep listening to defend your title!"
                  : aheadTarget
                  ? `🚀 Play ~${tracksNeeded} more tracks to overtake @${aheadTarget.username} and reach #${myEntry ? myEntry.rank - 1 : 1}!`
                  : "Start streaming to earn your first leaderboard points!"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-semibold tabular-nums shrink-0">
            <div className="text-left sm:text-right">
              <span className="text-ink-faint block text-[10px] uppercase tracking-wide">Total Score</span>
              <span className="text-amber-300 text-sm font-extrabold">{myEntry?.points.toLocaleString() ?? 0} XP</span>
            </div>
            <div className="w-px h-8 bg-ink-hi/15" />
            <div className="text-left sm:text-right">
              <span className="text-ink-faint block text-[10px] uppercase tracking-wide">Songs Played</span>
              <span className="text-ink-hi text-sm font-bold">{myEntry?.tracksPlayed ?? 0}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 sm:p-5 rounded-2xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-300 grid place-items-center shrink-0">
              <LogIn className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-ink-hi">Join the PRAVIX Competition</h4>
              <p className="text-xs text-ink-dim">
                Sign in to save your listening score, appear on the public leaderboard, and compete for top ranks!
              </p>
            </div>
          </div>
          <button
            onClick={() => useUI.getState().openSettings("account")}
            className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-bold text-xs shrink-0 shadow transition-all cursor-pointer"
          >
            Sign In with Google / Account
          </button>
        </div>
      )}

      {/* Top 3 Olympic Podium */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink-hi flex items-center gap-2">
            <Medal className="w-5 h-5 text-amber-400" />
            <span>Top Listeners Podium</span>
          </h2>
          <span className="text-xs text-ink-dim">{totalParticipants} listeners competing</span>
        </div>

        <div className="flex items-end justify-center gap-2 sm:gap-4 pt-4">
          <PodiumCard entry={top2} place={2} />
          <PodiumCard entry={top1} place={1} />
          <PodiumCard entry={top3} place={3} />
        </div>
      </div>

      {/* Full Leaderboard Table (Ranks 4+) */}
      <div className="rounded-2xl border border-ink-hi/10 bg-ink-hi/[0.02] overflow-hidden">
        <div className="px-5 py-4 border-b border-ink-hi/10 flex items-center justify-between">
          <h3 className="text-sm font-bold text-ink-hi flex items-center gap-2">
            <Users className="w-4 h-4 text-ink-dim" />
            <span>Community Rankings</span>
          </h3>
          <span className="text-xs text-ink-faint">Scoring: 10 pts / track + 1 pt / min</span>
        </div>

        {rest.length === 0 && !top1 ? (
          <div className="py-12 text-center text-ink-dim text-sm">
            No listeners on the leaderboard yet. Start playing music to claim #1!
          </div>
        ) : (
          <div className="divide-y divide-ink-hi/[0.06]">
            {rest.map((entry) => (
              <div
                key={entry.userId}
                className={`flex items-center justify-between gap-4 px-4 sm:px-6 py-3.5 transition-colors ${
                  entry.isCurrentUser ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-ink-hi/[0.03]"
                }`}
              >
                {/* Left: Rank & Avatar & User Info */}
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span className="w-7 text-center font-bold text-sm text-ink-dim shrink-0">
                    #{entry.rank}
                  </span>

                  <div
                    className="w-10 h-10 rounded-full font-bold text-sm text-white grid place-items-center shadow shrink-0 relative"
                    style={{ backgroundColor: entry.avatarColor }}
                  >
                    {entry.avatarLetter}
                    {entry.isPremium && (
                      <span
                        title="VIP Lifetime Member"
                        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-400 text-black grid place-items-center shadow"
                      >
                        <Crown className="w-2.5 h-2.5 fill-current" />
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-ink-hi truncate">
                        {entry.displayName}
                      </span>
                      {entry.isCurrentUser && (
                        <span className="px-1.5 py-0.2 rounded bg-primary/20 text-primary text-[10px] font-bold">
                          YOU
                        </span>
                      )}
                      {entry.isPremium && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                          VIP
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-dim truncate">@{entry.username}</p>
                  </div>
                </div>

                {/* Right: Stats & Points */}
                <div className="flex items-center gap-4 sm:gap-8 shrink-0 text-right">
                  <div className="hidden sm:block text-xs text-ink-dim">
                    <span className="font-semibold text-ink">{entry.tracksPlayed}</span> tracks
                  </div>

                  <div className="hidden sm:block text-xs text-ink-dim">
                    <span className="font-semibold text-ink">{formatMinutes(entry.secondsListened)}</span>
                  </div>

                  <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink-hi/[0.06] text-amber-300 font-extrabold text-xs sm:text-sm">
                    <Flame className="w-3.5 h-3.5 fill-current text-amber-400" />
                    <span>{entry.points.toLocaleString()}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rules & Competition Info */}
      <div className="p-4 rounded-xl border border-ink-hi/10 bg-ink-hi/[0.02] text-xs text-ink-dim flex items-start gap-3">
        <HelpCircle className="w-4 h-4 text-ink-faint shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-ink-hi">How Competition Points Work:</span> Each completed song stream (15+ seconds) earns 10 Base XP plus 1 XP for every minute listened. PRAVIX Lifetime Premium members receive an automatic 1.5x XP Boost on all streams. Standings update continuously as you play!
        </div>
      </div>
    </div>
  );
}
