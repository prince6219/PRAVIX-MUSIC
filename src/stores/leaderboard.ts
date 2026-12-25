/**
 * Listening Leaderboard & Competition Store.
 *
 * Tracks competition XP, rankings, podium positions, and playback listens.
 */
import { create } from "zustand";
import type { LeaderboardData, LeaderboardEntry, Track } from "../types";
import { hasBridge } from "../lib/bridge";

interface LeaderboardState {
  entries: LeaderboardEntry[];
  myEntry: LeaderboardEntry | null;
  totalParticipants: number;
  loading: boolean;
  lastUpdated: number;

  fetchLeaderboard: (limit?: number) => Promise<void>;
  recordTrackListen: (track: Track, seconds: number) => Promise<void>;
  penalizeLowVolume: (seconds: number) => Promise<void>;
}

export const useLeaderboard = create<LeaderboardState>((set, get) => ({
  entries: [],
  myEntry: null,
  totalParticipants: 0,
  loading: false,
  lastUpdated: 0,

  fetchLeaderboard: async (limit = 50) => {
    if (!hasBridge()) return;
    set({ loading: true });
    try {
      const data = (await (window.pravix as any)?.getLeaderboard?.(limit)) as LeaderboardData | undefined;
      if (data && Array.isArray(data.entries)) {
        set({
          entries: data.entries,
          myEntry: data.myEntry ?? null,
          totalParticipants: data.totalParticipants ?? data.entries.length,
          lastUpdated: Date.now(),
        });
      }
    } catch (err) {
      console.warn("[leaderboard] failed to fetch leaderboard:", err);
    } finally {
      set({ loading: false });
    }
  },

  recordTrackListen: async (track: Track, seconds: number) => {
    // Only record if listened for at least 10 seconds
    if (!hasBridge() || seconds < 10 || !track?.id) return;
    try {
      const data = (await (window.pravix as any)?.recordListenStats?.(seconds)) as LeaderboardData | undefined;
      if (data && Array.isArray(data.entries)) {
        set({
          entries: data.entries,
          myEntry: data.myEntry ?? null,
          totalParticipants: data.totalParticipants ?? data.entries.length,
          lastUpdated: Date.now(),
        });
      }
    } catch (err) {
      console.warn("[leaderboard] failed to record listen stats:", err);
    }
  },

  penalizeLowVolume: async (seconds: number) => {
    if (!hasBridge() || seconds < 10) return;
    try {
      const data = (await (window.pravix as any)?.penalizeLowVolumeStats?.(seconds)) as LeaderboardData | undefined;
      if (data && Array.isArray(data.entries)) {
        set({
          entries: data.entries,
          myEntry: data.myEntry ?? null,
          totalParticipants: data.totalParticipants ?? data.entries.length,
          lastUpdated: Date.now(),
        });
      }
    } catch (err) {
      console.warn("[leaderboard] failed to penalize low-volume listen:", err);
    }
  },
}));
