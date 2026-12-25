import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  Crown,
  Heart,
  Home,
  KeyRound,
  Library,
  ListMusic,
  Loader2,
  LogOut,
  Mic2,
  Moon,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Search,
  Shield,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Trophy,
  UserRound,
  X,
} from "lucide-react";
import {
  adminApprovePayment,
  adminDeleteUserMobile,
  adminFetchDeviceLogs,
  adminFetchPayments,
  adminRejectPayment,
  adminSetVip,
  adminSetXp,
  continueGuestMobile,
  createListenRoom,
  downloadTrackOffline,
  fetchEntitlement,
  fetchLeaderboard,
  fetchLyrics,
  getAuditWebhookUrlMobile,
  getOfflineIds,
  getSessionInfo,
  joinListenRoom,
  leaveListenRoom,
  loadLikedTracks,
  loadPlaylists,
  loadRecentTracks,
  logMobileLogout,
  logMobileSongPlay,
  pushRecentTrack,
  recordListenXp,
  removeOfflineTrack,
  resolveMobileStreamUrl,
  saveLikedTracks,
  savePlaylists,
  searchYtmSongs,
  setAuditWebhookUrlMobile,
  signInPasswordMobile,
  signInWithGoogleMobile,
  signOutMobile,
  signUpPasswordMobile,
  submitUpiPayment,
  syncLibraryWithCloud,
  syncUserToDatabase,
  testWebhookMobile,
  updateListenRoom,
  UPI_ID,
  type LyricLine,
  type MobileEntitlement,
  type MobileLeaderboardEntry,
  type MobilePlaylist,
  type MobileRoom,
  type MobileSession,
  type MobileTrack,
} from "./services";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { ytEngine } from "./ytPlayer";

interface PravixMediaPluginInterface {
  updateState(opts: {
    title: string;
    artist: string;
    thumb: string;
    durationMs: number;
    positionMs: number;
    playing: boolean;
  }): Promise<void>;
  stop(): Promise<void>;
  addListener(
    eventName: "mediaAction",
    listenerFunc: (data: { action: string; seekMs?: number }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const PravixMedia = registerPlugin<PravixMediaPluginInterface>("PravixMedia");

type TabId = "home" | "search" | "library" | "vip";

const GENRE_CARDS = [
  { label: "Bollywood Hits", query: "Bollywood top hits 2026", color: "from-rose-600 to-pink-800" },
  { label: "Punjabi Pop", query: "Punjabi latest hits", color: "from-amber-500 to-orange-700" },
  { label: "Hindi Lo-Fi", query: "Hindi lofi chill songs", color: "from-indigo-600 to-purple-800" },
  { label: "Desi Hip-Hop", query: "Indian hip hop rap hits", color: "from-emerald-600 to-teal-800" },
  { label: "Romantic", query: "Arijit Singh romantic hits", color: "from-fuchsia-600 to-rose-800" },
  { label: "Workout", query: "Gym workout bass songs", color: "from-red-600 to-orange-800" },
  { label: "Phonk", query: "Phonk drift bass", color: "from-slate-700 to-zinc-900" },
  { label: "English Pop", query: "Top English pop hits", color: "from-sky-600 to-blue-800" },
];

const COLLAGE_COVERS = [
  "https://i.ytimg.com/vi/JGwWNGJdvx8/hqdefault.jpg",
  "https://i.ytimg.com/vi/34Na4j8AVgA/hqdefault.jpg",
  "https://i.ytimg.com/vi/kJQP7kiw5Fk/hqdefault.jpg",
  "https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg",
  "https://i.ytimg.com/vi/V5cOvyDpWfM/hqdefault.jpg",
  "https://i.ytimg.com/vi/ApXoWvfEYVU/hqdefault.jpg",
  "https://i.ytimg.com/vi/pRpeEdMmmQ0/hqdefault.jpg",
  "https://i.ytimg.com/vi/50VNCymT-Cs/hqdefault.jpg",
  "https://i.ytimg.com/vi/kTJczUoc26U/hqdefault.jpg",
];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export default function App() {
  const [session, setSession] = useState<MobileSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authSheet, setAuthSheet] = useState<"none" | "signin" | "signup">("none");
  const [usernameInput, setUsernameInput] = useState("");
  const [displayInput, setDisplayInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabId>("home");
  const [entitlement, setEntitlement] = useState<MobileEntitlement>({
    plan: "none",
    isLifetime: false,
    active: false,
    expiresAt: null,
  });

  // Home & Search
  const [homeTracks, setHomeTracks] = useState<MobileTrack[]>([]);
  const [homeLoading, setHomeLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<MobileTrack[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // Library + Playlists + Offline + Cloud Sync
  const [liked, setLiked] = useState<MobileTrack[]>(() => loadLikedTracks());
  const [recent, setRecent] = useState<MobileTrack[]>(() => loadRecentTracks());
  const [playlists, setPlaylists] = useState<MobilePlaylist[]>(() => loadPlaylists());
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [showNewPlaylist, setShowNewPlaylist] = useState(false);
  const [addToPlTrack, setAddToPlTrack] = useState<MobileTrack | null>(null);
  const [offlineIds, setOfflineIds] = useState<string[]>(() => getOfflineIds());
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [libFilter, setLibFilter] = useState<"liked" | "playlists" | "recent" | "offline">("liked");

  // Player (YouTube IFrame + Offline <audio>)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingMode, setPlayingMode] = useState<"yt" | "offline">("yt");
  const [queue, setQueue] = useState<MobileTrack[]>([]);
  const [queueIdx, setQueueIdx] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [trackLoading, setTrackLoading] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [quality, setQuality] = useState<"high" | "normal">("high");
  const [sleepMins, setSleepMins] = useState<number>(0);
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [lyrics, setLyrics] = useState<{ synced: LyricLine[]; plain: string | null }>({ synced: [], plain: null });
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const listenedAccRef = useRef(0);

  // Listen Together Rooms
  const [room, setRoom] = useState<MobileRoom | null>(null);
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [showRoomModal, setShowRoomModal] = useState(false);

  // VIP & Leaderboard & Admin
  const [leaderboard, setLeaderboard] = useState<MobileLeaderboardEntry[]>([]);
  const [vipPlan, setVipPlan] = useState<"lifetime" | "monthly">("lifetime");
  const [utrInput, setUtrInput] = useState("");
  const [vipBusy, setVipBusy] = useState(false);
  const [vipMsg, setVipMsg] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [adminPayments, setAdminPayments] = useState<any[]>([]);
  const [adminLogs, setAdminLogs] = useState<any[]>([]);
  const [webhookInput, setWebhookInput] = useState("");
  const [webhookMsg, setWebhookMsg] = useState<string | null>(null);
  const [xpEdits, setXpEdits] = useState<Record<string, string>>({});

  const currentTrack = queueIdx >= 0 && queueIdx < queue.length ? queue[queueIdx] : null;
  const likedIds = useMemo(() => new Set(liked.map((t) => t.id)), [liked]);
  const offlineSet = useMemo(() => new Set(offlineIds), [offlineIds]);

  const queueRef = useRef(queue);
  const queueIdxRef = useRef(queueIdx);
  const repeatRef = useRef(repeat);
  const shuffleRef = useRef(shuffle);
  queueRef.current = queue;
  queueIdxRef.current = queueIdx;
  repeatRef.current = repeat;
  shuffleRef.current = shuffle;

  const offlineTracks = useMemo(() => {
    const map = new Map<string, MobileTrack>();
    for (const t of [...liked, ...recent, ...homeTracks, ...searchResults]) {
      if (offlineSet.has(t.id) && !map.has(t.id)) map.set(t.id, t);
    }
    return Array.from(map.values());
  }, [offlineSet, liked, recent, homeTracks, searchResults]);

  // Boot session + init YT Engine
  useEffect(() => {
    ytEngine.init("pravix-yt-hidden", {
      onPlay: () => {
        setPlaying(true);
        setTrackLoading(false);
        setPlayError(null);
      },
      onPause: () => setPlaying(false),
      onEnded: () => {
        if (repeatRef.current) {
          ytEngine.seekTo(0);
          ytEngine.play();
        } else {
          const q = queueRef.current;
          const idx = queueIdxRef.current;
          if (q.length) {
            const next = shuffleRef.current ? Math.floor(Math.random() * q.length) : (idx + 1) % q.length;
            void playTrackAt(q, next);
          }
        }
      },
      onTime: (cur, dur) => {
        setCurrentTime(cur);
        if (dur > 0) setDuration(dur);
      },
      onError: (msg) => {
        setTrackLoading(false);
        setPlayError(msg);
      },
    });

    void (async () => {
      try {
        const s = await getSessionInfo();
        setSession(s);
        if (s.mode) {
          void syncUserToDatabase(s, "BOOT");
          void refreshAccountData(s);
          void loadHomeFeed();
          void handleCloudSync(s.userId);
        }
      } finally {
        setAuthLoading(false);
      }
    })();
  }, []);

  async function refreshAccountData(s: MobileSession) {
    const [ent, lb] = await Promise.all([fetchEntitlement(s.userId), fetchLeaderboard(50)]);
    setEntitlement(ent);
    setLeaderboard(lb);
    if (s.isAdmin) {
      const [pays, logs, wh] = await Promise.all([
        adminFetchPayments().catch(() => []),
        adminFetchDeviceLogs().catch(() => []),
        getAuditWebhookUrlMobile().catch(() => null),
      ]);
      setAdminPayments(pays);
      setAdminLogs(logs);
      if (wh) setWebhookInput(wh);
    }
  }

  async function handleCloudSync(userId: string | null) {
    if (!userId || userId === "guest_user") return;
    setSyncingCloud(true);
    try {
      const res = await syncLibraryWithCloud(userId);
      setLiked(res.liked);
      setPlaylists(res.playlists);
    } finally {
      setSyncingCloud(false);
    }
  }

  async function loadHomeFeed() {
    setHomeLoading(true);
    try {
      const res = await searchYtmSongs("Bollywood top trending songs 2026");
      setHomeTracks(res.slice(0, 20));
    } catch {
      /* ignore */
    } finally {
      setHomeLoading(false);
    }
  }

  // Search debounce
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(() => {
      setSearchLoading(true);
      void searchYtmSongs(searchQuery)
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
        .finally(() => setSearchLoading(false));
    }, 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Sleep Timer watcher
  useEffect(() => {
    if (!sleepEndsAt) return;
    const t = setInterval(() => {
      if (Date.now() >= sleepEndsAt) {
        audioRef.current?.pause();
        ytEngine.pause();
        setSleepEndsAt(null);
        setSleepMins(0);
      }
    }, 2000);
    return () => clearInterval(t);
  }, [sleepEndsAt]);

  function cycleSleepTimer() {
    const steps = [0, 15, 30, 60];
    const next = steps[(steps.indexOf(sleepMins) + 1) % steps.length];
    setSleepMins(next);
    setSleepEndsAt(next > 0 ? Date.now() + next * 60_000 : null);
  }

  // Offline <audio> events + XP tracking
  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      const onTime = () => {
        if (playingMode === "offline") {
          setCurrentTime(el.currentTime || 0);
          setDuration(el.duration || currentTrack?.duration || 0);
        }
      };
      const onPlay = () => {
        if (playingMode === "offline") setPlaying(true);
      };
      const onPause = () => {
        if (playingMode === "offline") setPlaying(false);
      };
      const onEnded = () => {
        if (playingMode !== "offline") return;
        if (repeat) {
          el.currentTime = 0;
          void el.play();
        } else {
          void playNext();
        }
      };
      el.addEventListener("timeupdate", onTime);
      el.addEventListener("play", onPlay);
      el.addEventListener("pause", onPause);
      el.addEventListener("ended", onEnded);

      const xpTimer = setInterval(() => {
        if (playing && session?.userId && session.userId !== "guest_user") {
          listenedAccRef.current += 10;
          if (listenedAccRef.current >= 20) {
            const sec = listenedAccRef.current;
            listenedAccRef.current = 0;
            void recordListenXp(session, sec);
          }
        }
      }, 10000);

      return () => {
        el.removeEventListener("timeupdate", onTime);
        el.removeEventListener("play", onPlay);
        el.removeEventListener("pause", onPause);
        el.removeEventListener("ended", onEnded);
        clearInterval(xpTimer);
      };
    }
  }, [playing, playingMode, queueIdx, queue, repeat, shuffle, session?.userId]);

  // Android Lock Screen & Notification MediaSession controls
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!currentTrack) {
      navigator.mediaSession.playbackState = "none";
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: "Pravix Music",
        artwork: currentTrack.thumb
          ? [{ src: currentTrack.thumb, sizes: "512x512", type: "image/jpeg" }]
          : [],
      });
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => {
        if (playingMode === "offline") void audioRef.current?.play();
        else ytEngine.play();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        if (playingMode === "offline") audioRef.current?.pause();
        else ytEngine.pause();
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => void playPrev());
      navigator.mediaSession.setActionHandler("nexttrack", () => void playNext());
      navigator.mediaSession.setActionHandler("seekto", (d) => {
        if (typeof d.seekTime === "number") seekToSec(d.seekTime);
      });
    } catch { /* ignore */ }

    if (Capacitor.isNativePlatform()) {
      void PravixMedia.updateState({
        title: currentTrack.title,
        artist: currentTrack.artist,
        thumb: currentTrack.thumb,
        durationMs: Math.round((duration || currentTrack.duration || 0) * 1000),
        positionMs: Math.round(currentTime * 1000),
        playing,
      }).catch(() => {});
    }
  }, [currentTrack?.id, playing, playingMode]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void PravixMedia.addListener("mediaAction", (ev) => {
      if (ev.action === "play") {
        if (playingMode === "offline") void audioRef.current?.play();
        else ytEngine.play();
      } else if (ev.action === "pause") {
        if (playingMode === "offline") audioRef.current?.pause();
        else ytEngine.pause();
      } else if (ev.action === "next") {
        void playNext();
      } else if (ev.action === "prev") {
        void playPrev();
      } else if (ev.action === "seek" && typeof ev.seekMs === "number") {
        seekToSec(ev.seekMs / 1000);
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove().catch(() => {});
    };
  }, [playingMode, queueIdx, queue, shuffle, repeat]);

  async function playTrackAt(list: MobileTrack[], index: number) {
    const track = list[index];
    if (!track) return;
    setQueue(list);
    setQueueIdx(index);
    setTrackLoading(true);
    setPlayError(null);
    setCurrentTime(0);
    setDuration(track.duration || 0);
    setShowLyrics(false);
    setShowQueue(false);
    setLyrics({ synced: [], plain: null });
    setRecent(pushRecentTrack(track));
    if (session?.userId) {
      void logMobileSongPlay(session, track);
      if (session.userId !== "guest_user") {
        void recordListenXp(session, 10)
          .then(() => fetchLeaderboard(50).then(setLeaderboard))
          .catch(() => {});
      }
    }

    // Offline cache check first
    if (offlineSet.has(track.id)) {
      try {
        ytEngine.stop();
        const url = await resolveMobileStreamUrl(track.id, quality);
        const el = audioRef.current;
        if (el) {
          setPlayingMode("offline");
          el.src = url;
          el.load();
          await el.play();
          setPlaying(true);
          setTrackLoading(false);
          return;
        }
      } catch { /* fallback to YT player */ }
    }

    // Primary reliable Android playback via YouTube IFrame Player
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
    }
    setPlayingMode("yt");
    ytEngine.loadAndPlay(track.id);
    setTimeout(() => setTrackLoading(false), 1800);

    if (room && session?.userId === room.host_id) {
      void updateListenRoom(room, track, 0, true).then(setRoom).catch(() => {});
    }
  }

  async function playNext() {
    if (!queue.length) return;
    const nextIdx = shuffle ? Math.floor(Math.random() * queue.length) : (queueIdx + 1) % queue.length;
    await playTrackAt(queue, nextIdx);
  }

  async function playPrev() {
    if (!queue.length) return;
    if (currentTime > 4) {
      seekToSec(0);
      return;
    }
    const prevIdx = (queueIdx - 1 + queue.length) % queue.length;
    await playTrackAt(queue, prevIdx);
  }

  function togglePlayPause() {
    if (!currentTrack) return;
    if (playingMode === "offline") {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) void el.play();
      else el.pause();
    } else {
      if (playing) ytEngine.pause();
      else ytEngine.play();
    }
  }

  function seekToSec(sec: number) {
    setCurrentTime(sec);
    if (playingMode === "offline") {
      if (audioRef.current) audioRef.current.currentTime = sec;
    } else {
      ytEngine.seekTo(sec);
    }
  }

  function toggleLike(track: MobileTrack) {
    const exists = likedIds.has(track.id);
    const next = exists ? liked.filter((t) => t.id !== track.id) : [track, ...liked];
    setLiked(next);
    saveLikedTracks(next);
  }

  async function handleToggleOffline(track: MobileTrack) {
    if (offlineSet.has(track.id)) {
      await removeOfflineTrack(track.id);
      setOfflineIds(getOfflineIds());
      return;
    }
    setDownloadingId(track.id);
    try {
      await downloadTrackOffline(track);
      setOfflineIds(getOfflineIds());
    } catch {
      /* ignore */
    } finally {
      setDownloadingId(null);
    }
  }

  function createPlaylist() {
    const name = newPlaylistName.trim();
    if (!name) return;
    const next: MobilePlaylist[] = [
      { id: `pl_${Date.now()}`, name, tracks: [], createdAt: Date.now() },
      ...playlists,
    ];
    setPlaylists(next);
    savePlaylists(next);
    setNewPlaylistName("");
    setShowNewPlaylist(false);
  }

  function addTrackToPlaylist(playlistId: string, track: MobileTrack) {
    const next = playlists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      if (pl.tracks.some((t) => t.id === track.id)) return pl;
      return { ...pl, tracks: [...pl.tracks, track] };
    });
    setPlaylists(next);
    savePlaylists(next);
    setAddToPlTrack(null);
  }

  async function openLyricsPanel() {
    if (!currentTrack) return;
    const next = !showLyrics;
    setShowLyrics(next);
    if (next) setShowQueue(false);
    if (next && !lyrics.synced.length && !lyrics.plain) {
      setLyricsLoading(true);
      const res = await fetchLyrics(currentTrack);
      setLyrics(res);
      setLyricsLoading(false);
    }
  }

  const activeLyricIdx = useMemo(() => {
    if (!lyrics.synced.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (lyrics.synced[i].timeSec <= currentTime + 0.3) idx = i;
      else break;
    }
    return idx;
  }, [lyrics.synced, currentTime]);

  async function handleGoogleLogin() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const s = await signInWithGoogleMobile();
      setSession(s);
      void refreshAccountData(s);
      void loadHomeFeed();
      void handleCloudSync(s.userId);
    } catch (e: any) {
      setAuthError(e?.message || "Google sign-in failed");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handlePasswordAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const s =
        authSheet === "signin"
          ? await signInPasswordMobile(usernameInput, passwordInput)
          : await signUpPasswordMobile(usernameInput, passwordInput, displayInput);
      setSession(s);
      setAuthSheet("none");
      void refreshAccountData(s);
      void loadHomeFeed();
      void handleCloudSync(s.userId);
    } catch (err: any) {
      setAuthError(err?.message || "Authentication failed");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGuest() {
    const s = await continueGuestMobile();
    setSession(s);
    void refreshAccountData(s);
    void loadHomeFeed();
  }

  async function handleSignOut() {
    const prevSession = session;
    ytEngine.stop();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
    }
    setPlaying(false);
    setNowPlayingOpen(false);
    setTab("home");
    setAuthSheet("none");
    setAuthBusy(false);
    setAuthError(null);
    setSession({ mode: null, userId: null, username: null, email: null, displayName: null, isAdmin: false });
    setEntitlement({ plan: "none", isLifetime: false, active: false, expiresAt: null });

    if (Capacitor.isNativePlatform()) {
      void PravixMedia.stop().catch(() => {});
    }
    void logMobileLogout(prevSession).catch(() => {});
    void signOutMobile().catch(() => {});
  }

  const activePlaylist = playlists.find((p) => p.id === activePlaylistId) || null;

  return (
    <div className="relative h-full w-full bg-black text-white">
      <audio ref={audioRef} playsInline preload="auto" />
      <div id="pravix-yt-hidden" className="pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-[0.01]" />

      {authLoading ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-black text-white">
          <img src="./pravix-icon.png" alt="Pravix" className="h-16 w-16 animate-pulse rounded-2xl shadow-2xl" />
          <p className="mt-4 text-xs font-bold tracking-[0.25em] text-zinc-400">PRAVIX</p>
        </div>
      ) : !session?.mode ? (
        <div className="safe-top safe-bottom relative flex h-full w-full flex-col justify-between overflow-hidden bg-black px-5 py-6 text-white">

        {/* Warm Ambient Glow + Animated 3D Album Collage (matches PC screenshot) */}
        <div className="pointer-events-none absolute -right-16 top-10 h-72 w-72 rounded-full bg-amber-500/15 blur-3xl animate-pulse-glow" />
        <div className="pointer-events-none absolute -right-10 top-6 grid w-64 grid-cols-3 gap-2 opacity-35 animate-float-slow">
          {COLLAGE_COVERS.map((src, i) => (
            <img key={i} src={src} alt="" className="aspect-square w-full rounded-lg object-cover shadow-lg" />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/75 to-transparent" />

        {/* Top Pravix Brand */}
        <div className="relative z-10 flex items-center gap-2.5 animate-fade-up">
          <img src="./pravix-icon.png" alt="Pravix" className="h-7 w-7 rounded-lg" />
          <span className="text-base font-extrabold tracking-tight text-white">Pravix</span>
        </div>

        {/* Center/Bottom Content */}
        <div className="relative z-10 my-auto pt-12">
          <div className="animate-fade-up">
            <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight text-white">
              Stream what&apos;s new.
              <br />
              <span className="text-zinc-500">Play what&apos;s yours.</span>
            </h1>
            <p className="mt-3 text-xs font-medium text-zinc-400">
              One library for both. Free and open source.
            </p>
          </div>

          {authError && (
            <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/15 px-3.5 py-2.5 text-xs text-red-200">
              {authError}
            </div>
          )}

          {authSheet === "none" ? (
            <div className="mt-6 space-y-2.5 animate-fade-up">
              {/* 1. Create an account */}
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthSheet("signup");
                }}
                className="flex w-full items-center justify-between rounded-xl bg-[#141416]/90 p-3.5 text-left ring-1 ring-white/10 active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-black">
                    <Cloud className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white">Create an account</p>
                    <p className="text-[11px] text-zinc-400">Keeps your library in sync on every device</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-400" />
              </button>

              {/* 2. Continue with Google */}
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleLogin}
                className="flex w-full items-center justify-between rounded-xl bg-[#141416]/90 p-3.5 text-left ring-1 ring-white/10 active:scale-[0.98] disabled:opacity-60"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/10">
                    {authBusy ? (
                      <Loader2 className="h-5 w-5 animate-spin text-white" />
                    ) : (
                      <svg className="h-5 w-5" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                      </svg>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white">Continue with Google</p>
                    <p className="text-[11px] text-zinc-400">Sign in or sign up through your browser</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-400" />
              </button>

              {/* 3. Sign in */}
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthSheet("signin");
                }}
                className="flex w-full items-center justify-between rounded-xl bg-[#141416]/90 p-3.5 text-left ring-1 ring-white/10 active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/10 text-zinc-200">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white">Sign in</p>
                    <p className="text-[11px] text-zinc-400">With your Pravix username and password</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-400" />
              </button>

              {/* 4. Continue as guest */}
              <button
                type="button"
                onClick={handleGuest}
                className="flex w-full items-center justify-between rounded-xl bg-[#141416]/90 p-3.5 text-left ring-1 ring-white/10 active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/10 text-zinc-200">
                    <UserRound className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white">Continue as guest</p>
                    <p className="text-[11px] text-zinc-400">Everything stays on this phone</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-400" />
              </button>
            </div>
          ) : (
            <form onSubmit={handlePasswordAuth} className="mt-6 space-y-3 rounded-2xl bg-[#111113]/95 p-4 ring-1 ring-white/10 animate-fade-up">
              <button
                type="button"
                onClick={() => setAuthSheet("none")}
                className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
              <h2 className="text-lg font-extrabold">
                {authSheet === "signin" ? "Sign in to Pravix" : "Create your account"}
              </h2>
              <input
                type="text"
                placeholder="Username or Email"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                className="w-full rounded-xl bg-[#1c1c1e] px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none ring-1 ring-white/10 focus:ring-white"
                required
              />
              {authSheet === "signup" && (
                <input
                  type="text"
                  placeholder="Display Name"
                  value={displayInput}
                  onChange={(e) => setDisplayInput(e.target.value)}
                  className="w-full rounded-xl bg-[#1c1c1e] px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none ring-1 ring-white/10 focus:ring-white"
                />
              )}
              <input
                type="password"
                placeholder="Password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="w-full rounded-xl bg-[#1c1c1e] px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none ring-1 ring-white/10 focus:ring-white"
                required
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-full bg-white py-3 text-sm font-bold text-black active:scale-[0.98] disabled:opacity-60"
              >
                {authBusy ? "Please wait..." : authSheet === "signin" ? "Sign in" : "Create account"}
              </button>
            </form>
          )}
        </div>

        <div className="relative z-10 text-center text-[10px] text-zinc-500">
          Pravix Music • Mobile &amp; Desktop Synced
        </div>
      </div>
      ) : (
        <div className="relative flex h-full w-full flex-col bg-black text-white">

      {/* Main Scrollable Viewport */}
      <div className="safe-top flex-1 overflow-y-auto pb-36">
        {/* HOME TAB */}
        {tab === "home" && (
          <div className="bg-gradient-to-b from-[#141414] via-black to-black px-4 pt-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img src="./pravix-icon.png" alt="Pravix" className="h-8 w-8 rounded-lg" />
                <h1 className="text-xl font-bold tracking-tight">{getGreeting()}</h1>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowRoomModal(true)}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    room ? "bg-white text-black" : "bg-white/10 text-zinc-200"
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                  {room ? room.code : "Room"}
                </button>
                {session.isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setTab("vip");
                      void refreshAccountData(session);
                    }}
                    className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-black"
                  >
                    <Shield className="h-3 w-3" /> Admin
                  </button>
                )}
                {entitlement.active && (
                  <span className="flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-1 text-[10px] font-bold text-amber-300">
                    <Crown className="h-3 w-3" /> VIP
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="rounded-full bg-white/10 p-2 text-zinc-300 active:bg-white/20"
                  title="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>

            {playError && (
              <div className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-xs text-red-200 ring-1 ring-red-500/30">
                {playError}
              </div>
            )}

            {/* Filter Pills */}
            <div className="mt-4 flex gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setTab("home")}
                className="rounded-full bg-white px-4 py-1.5 text-xs font-bold text-black"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("library");
                  setLibFilter("liked");
                }}
                className="rounded-full bg-[#1c1c1e] px-4 py-1.5 text-xs font-semibold text-white ring-1 ring-white/10"
              >
                Liked ({liked.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("library");
                  setLibFilter("offline");
                }}
                className="rounded-full bg-[#1c1c1e] px-4 py-1.5 text-xs font-semibold text-white ring-1 ring-white/10"
              >
                Offline ({offlineIds.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("vip")}
                className="rounded-full bg-[#1c1c1e] px-4 py-1.5 text-xs font-semibold text-white ring-1 ring-white/10"
              >
                Leaderboard
              </button>
            </div>

            {/* 2-Column Quick Picks Grid */}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  if (liked.length) void playTrackAt(liked, 0);
                  else setTab("library");
                }}
                className="flex items-center gap-2.5 overflow-hidden rounded-md bg-[#1c1c1e] text-left ring-1 ring-white/10 active:bg-white/15"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center bg-gradient-to-br from-zinc-200 to-zinc-500 text-black">
                  <Heart className="h-5 w-5 fill-black" />
                </div>
                <span className="truncate pr-2 text-xs font-bold">Liked Songs</span>
              </button>

              {(recent.length ? recent : homeTracks).slice(0, 5).map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void playTrackAt(recent.length ? recent : homeTracks, i)}
                  className="flex items-center gap-2.5 overflow-hidden rounded-md bg-[#1c1c1e] text-left ring-1 ring-white/10 active:bg-white/15"
                >
                  <img src={t.thumb} alt="" className="h-12 w-12 shrink-0 object-cover" />
                  <span className="line-clamp-2 pr-2 text-xs font-semibold leading-tight">{t.title}</span>
                </button>
              ))}
            </div>

            {/* Trending India Horizontal Cards */}
            <div className="mt-6">
              <h2 className="mb-3 text-lg font-bold tracking-tight">Trending in India</h2>
              {homeLoading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-white" /> Loading tracks...
                </div>
              ) : (
                <div className="flex gap-3.5 overflow-x-auto pb-2 no-scrollbar">
                  {homeTracks.slice(0, 10).map((t, idx) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => void playTrackAt(homeTracks, idx)}
                      className="w-36 shrink-0 text-left active:opacity-80"
                    >
                      <img src={t.thumb} alt="" className="h-36 w-36 rounded-lg object-cover shadow-lg ring-1 ring-white/10" />
                      <p className="mt-2 truncate text-xs font-semibold text-white">{t.title}</p>
                      <p className="truncate text-[11px] text-zinc-400">{t.artist}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Jump Back In */}
            <div className="mt-6">
              <h2 className="mb-2 text-lg font-bold tracking-tight">Jump back in</h2>
              <div className="space-y-1">
                {homeTracks.slice(5, 18).map((t, i) => (
                  <TrackRow
                    key={t.id}
                    track={t}
                    active={currentTrack?.id === t.id}
                    liked={likedIds.has(t.id)}
                    offline={offlineSet.has(t.id)}
                    downloading={downloadingId === t.id}
                    onPlay={() => void playTrackAt(homeTracks, i + 5)}
                    onToggleLike={() => toggleLike(t)}
                    onDownload={() => void handleToggleOffline(t)}
                    onAddToPlaylist={() => setAddToPlTrack(t)}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* SEARCH TAB */}
        {tab === "search" && (
          <div className="px-4 pt-3">
            <h1 className="text-2xl font-extrabold tracking-tight">Search</h1>
            <div className="sticky top-2 z-10 mt-3 flex items-center gap-2.5 rounded-xl bg-[#1c1c1e] px-3.5 py-2.5 text-white ring-1 ring-white/15 shadow-lg">
              <Search className="h-5 w-5 shrink-0 text-zinc-400" />
              <input
                type="text"
                placeholder="What do you want to listen to?"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-transparent text-sm font-medium text-white placeholder-zinc-500 outline-none"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery("")}>
                  <X className="h-4 w-4 text-zinc-400" />
                </button>
              )}
            </div>

            {!searchQuery.trim() ? (
              <div className="mt-5">
                <h2 className="mb-3 text-sm font-bold text-white">Browse all</h2>
                <div className="grid grid-cols-2 gap-3">
                  {GENRE_CARDS.map((g) => (
                    <button
                      key={g.label}
                      type="button"
                      onClick={() => setSearchQuery(g.query)}
                      className={`h-24 rounded-xl bg-gradient-to-br ${g.color} p-3 text-left shadow active:scale-[0.98]`}
                    >
                      <span className="text-sm font-extrabold text-white">{g.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : searchLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin text-white" /> Searching...
              </div>
            ) : (
              <div className="mt-4 space-y-1">
                {searchResults.map((t, i) => (
                  <TrackRow
                    key={t.id}
                    track={t}
                    active={currentTrack?.id === t.id}
                    liked={likedIds.has(t.id)}
                    offline={offlineSet.has(t.id)}
                    downloading={downloadingId === t.id}
                    onPlay={() => void playTrackAt(searchResults, i)}
                    onToggleLike={() => toggleLike(t)}
                    onDownload={() => void handleToggleOffline(t)}
                    onAddToPlaylist={() => setAddToPlTrack(t)}
                  />
                ))}
                {!searchResults.length && (
                  <p className="py-10 text-center text-xs text-zinc-400">No results found.</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* LIBRARY TAB */}
        {tab === "library" && (
          <div className="px-4 pt-3">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-extrabold tracking-tight">Your Library</h1>
              <div className="flex items-center gap-2">
                {session.mode === "account" && (
                  <button
                    type="button"
                    onClick={() => void handleCloudSync(session.userId)}
                    className="flex items-center gap-1 rounded-full bg-[#1c1c1e] px-3 py-1.5 text-[11px] font-semibold text-zinc-200 ring-1 ring-white/10"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? "animate-spin text-white" : ""}`} />
                    Sync PC
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowNewPlaylist(true)}
                  className="rounded-full bg-[#1c1c1e] p-2 text-white ring-1 ring-white/10"
                  title="New Playlist"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex gap-2 overflow-x-auto no-scrollbar">
              {(["liked", "playlists", "recent", "offline"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setLibFilter(f);
                    setActivePlaylistId(null);
                  }}
                  className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-bold capitalize ${
                    libFilter === f ? "bg-white text-black" : "bg-[#1c1c1e] text-white ring-1 ring-white/10"
                  }`}
                >
                  {f === "liked"
                    ? `Liked (${liked.length})`
                    : f === "playlists"
                    ? `Playlists (${playlists.length})`
                    : f === "offline"
                    ? `Offline (${offlineIds.length})`
                    : `Recent (${recent.length})`}
                </button>
              ))}
            </div>

            {libFilter === "playlists" && !activePlaylist && (
              <div className="mt-4 space-y-2">
                {playlists.map((pl) => (
                  <div
                    key={pl.id}
                    className="flex items-center justify-between rounded-xl bg-[#141416] p-3 ring-1 ring-white/10"
                  >
                    <button
                      type="button"
                      onClick={() => setActivePlaylistId(pl.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#1c1c1e]">
                        <ListMusic className="h-5 w-5 text-white" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{pl.name}</p>
                        <p className="text-xs text-zinc-400">{pl.tracks.length} songs</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = playlists.filter((p) => p.id !== pl.id);
                        setPlaylists(next);
                        savePlaylists(next);
                      }}
                      className="p-2 text-zinc-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {!playlists.length && (
                  <p className="py-10 text-center text-xs text-zinc-400">Tap + above to create your first playlist.</p>
                )}
              </div>
            )}

            {libFilter === "playlists" && activePlaylist && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setActivePlaylistId(null)}
                  className="mb-3 text-xs font-bold text-white underline"
                >
                  ← Back to Playlists
                </button>
                <h2 className="mb-2 text-lg font-extrabold">{activePlaylist.name}</h2>
                <div className="space-y-1">
                  {activePlaylist.tracks.map((t, i) => (
                    <TrackRow
                      key={t.id}
                      track={t}
                      active={currentTrack?.id === t.id}
                      liked={likedIds.has(t.id)}
                      offline={offlineSet.has(t.id)}
                      downloading={downloadingId === t.id}
                      onPlay={() => void playTrackAt(activePlaylist.tracks, i)}
                      onToggleLike={() => toggleLike(t)}
                      onDownload={() => void handleToggleOffline(t)}
                    />
                  ))}
                  {!activePlaylist.tracks.length && (
                    <p className="py-8 text-center text-xs text-zinc-400">No songs yet. Tap + on any song to add.</p>
                  )}
                </div>
              </div>
            )}

            {libFilter !== "playlists" && (
              <div className="mt-4 space-y-1">
                {(libFilter === "liked" ? liked : libFilter === "offline" ? offlineTracks : recent).map((t, i, arr) => (
                  <TrackRow
                    key={t.id}
                    track={t}
                    active={currentTrack?.id === t.id}
                    liked={likedIds.has(t.id)}
                    offline={offlineSet.has(t.id)}
                    downloading={downloadingId === t.id}
                    onPlay={() => void playTrackAt(arr, i)}
                    onToggleLike={() => toggleLike(t)}
                    onDownload={() => void handleToggleOffline(t)}
                    onAddToPlaylist={() => setAddToPlTrack(t)}
                  />
                ))}
                {(libFilter === "liked" ? liked : libFilter === "offline" ? offlineTracks : recent).length === 0 && (
                  <p className="py-12 text-center text-xs text-zinc-400">Nothing here yet.</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* VIP, LEADERBOARD & ADMIN TAB */}
        {tab === "vip" && (
          <div className="space-y-5 px-4 pt-3">
            {/* VIP Card */}
            <div className="rounded-2xl bg-[#111113] p-4 ring-1 ring-white/15">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Crown className="h-5 w-5 text-amber-400" />
                  <h2 className="text-lg font-extrabold">Pravix VIP</h2>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    entitlement.active ? "bg-white text-black" : "bg-white/10 text-zinc-300"
                  }`}
                >
                  {entitlement.active ? "ACTIVE VIP" : "FREE PLAN"}
                </span>
              </div>

              {!entitlement.active && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setVipPlan("lifetime")}
                      className={`rounded-xl p-3 text-left ring-1 ${
                        vipPlan === "lifetime" ? "bg-white/10 ring-white" : "bg-black/40 ring-white/10"
                      }`}
                    >
                      <p className="text-xs font-bold text-white">LIFETIME LAUNCH</p>
                      <p className="mt-0.5 text-lg font-extrabold">₹149</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVipPlan("monthly")}
                      className={`rounded-xl p-3 text-left ring-1 ${
                        vipPlan === "monthly" ? "bg-white/10 ring-white" : "bg-black/40 ring-white/10"
                      }`}
                    >
                      <p className="text-xs font-bold text-zinc-400">MONTHLY</p>
                      <p className="mt-0.5 text-lg font-extrabold">₹49</p>
                    </button>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-black/50 px-3 py-2.5 text-xs ring-1 ring-white/10">
                    <div>
                      <p className="text-zinc-400">Pay via UPI ID</p>
                      <p className="font-bold text-white">{UPI_ID}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(UPI_ID);
                        setCopiedUpi(true);
                        setTimeout(() => setCopiedUpi(false), 1500);
                      }}
                      className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 font-semibold"
                    >
                      {copiedUpi ? <Check className="h-3.5 w-3.5 text-white" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedUpi ? "Copied" : "Copy"}
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Enter 12-digit UTR number"
                      value={utrInput}
                      onChange={(e) => setUtrInput(e.target.value)}
                      className="flex-1 rounded-xl bg-[#1c1c1e] px-3 py-2.5 text-xs text-white placeholder-zinc-500 outline-none ring-1 ring-white/10"
                    />
                    <button
                      type="button"
                      disabled={vipBusy}
                      onClick={async () => {
                        setVipBusy(true);
                        setVipMsg(null);
                        try {
                          await submitUpiPayment(session, vipPlan, utrInput);
                          setUtrInput("");
                          setVipMsg("UTR submitted! Admin will verify shortly.");
                        } catch (e: any) {
                          setVipMsg(e?.message || "Failed to submit");
                        } finally {
                          setVipBusy(false);
                        }
                      }}
                      className="rounded-xl bg-white px-4 text-xs font-bold text-black disabled:opacity-60"
                    >
                      Submit
                    </button>
                  </div>
                  {vipMsg && <p className="text-xs text-white">{vipMsg}</p>}
                </div>
              )}
            </div>

            {/* Weekly Leaderboard */}
            <div className="rounded-2xl bg-[#111113] p-4 ring-1 ring-white/10">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="h-5 w-5 text-white" />
                  <h2 className="text-base font-extrabold">Weekly Leaderboard</h2>
                </div>
                <span className="text-[10px] text-zinc-400">Resets Mon 12 AM IST</span>
              </div>
              <div className="mt-3 space-y-2">
                {leaderboard.slice(0, 20).map((entry) => (
                  <div
                    key={entry.userId}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs ${
                      entry.userId === session.userId ? "bg-white/15 ring-1 ring-white/40" : "bg-[#18181b]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="w-5 text-center font-extrabold text-zinc-400">#{entry.rank}</span>
                      <span className="truncate font-semibold text-white">{entry.displayName}</span>
                      {entry.isPremium && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                    </div>
                    <span className="font-bold text-white">{entry.points} XP</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Full Phone Admin Panel */}
            {session.isAdmin && (
              <div className="space-y-4 rounded-2xl bg-[#111113] p-4 ring-1 ring-white/25">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Shield className="h-5 w-5 text-white" />
                    <h2 className="text-base font-extrabold">Admin Panel</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshAccountData(session)}
                    className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold"
                  >
                    Refresh
                  </button>
                </div>

                {/* Google Sheet Webhook Config */}
                <div className="rounded-xl bg-black/50 p-3 ring-1 ring-white/10">
                  <p className="text-xs font-bold text-zinc-300">Google Sheet Audit Webhook URL</p>
                  <input
                    type="text"
                    placeholder="https://script.google.com/macros/s/.../exec"
                    value={webhookInput}
                    onChange={(e) => setWebhookInput(e.target.value)}
                    className="mt-2 w-full rounded-lg bg-[#1c1c1e] px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none ring-1 ring-white/10"
                  />
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await setAuditWebhookUrlMobile(webhookInput);
                        setWebhookMsg("Webhook saved & synced to cloud!");
                      }}
                      className="rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-black"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await testWebhookMobile(webhookInput);
                          setWebhookMsg("Test row sent to Google Sheet!");
                        } catch (e: any) {
                          setWebhookMsg(e?.message || "Test failed");
                        }
                      }}
                      className="rounded-lg bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      Test
                    </button>
                  </div>
                  {webhookMsg && <p className="mt-1.5 text-[11px] text-zinc-300">{webhookMsg}</p>}
                </div>

                {/* Pending Payments */}
                <div>
                  <p className="text-xs font-bold text-zinc-300">Pending UPI Payments</p>
                  <div className="mt-2 space-y-2">
                    {adminPayments
                      .filter((p) => p.payment_status === "pending")
                      .map((p) => (
                        <div key={p.id} className="flex items-center justify-between rounded-xl bg-black/50 p-2.5 text-xs ring-1 ring-white/10">
                          <div className="min-w-0 pr-2">
                            <p className="truncate font-semibold">{p.user_name || p.user_email || p.user_id}</p>
                            <p className="text-[11px] text-zinc-400">
                              ₹{p.amount_inr} • UTR: {p.utr}
                            </p>
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await adminApprovePayment(p.id, p.user_id);
                                void refreshAccountData(session);
                              }}
                              className="rounded-lg bg-white px-2.5 py-1 font-bold text-black"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await adminRejectPayment(p.id);
                                void refreshAccountData(session);
                              }}
                              className="rounded-lg bg-red-500/20 px-2.5 py-1 font-bold text-red-300"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    {adminPayments.filter((p) => p.payment_status === "pending" || p.payment_status === "pending_verification").length === 0 && (
                      <p className="text-[11px] text-zinc-500">No pending payments.</p>
                    )}
                  </div>
                </div>

                {/* Manual XP & VIP Manager */}
                <div>
                  <p className="text-xs font-bold text-zinc-300">Users VIP &amp; Manual XP</p>
                  <div className="mt-2 space-y-2">
                    {leaderboard.slice(0, 25).map((u) => (
                      <div key={u.userId} className="rounded-xl bg-black/50 p-2.5 text-xs ring-1 ring-white/10">
                        <div className="flex items-center justify-between">
                          <span className="truncate font-semibold">{u.displayName}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminSetVip(u.userId, !u.isPremium);
                              void refreshAccountData(session);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              u.isPremium ? "bg-amber-400 text-black" : "bg-white/10 text-zinc-300"
                            }`}
                          >
                            {u.isPremium ? "VIP ON" : "FREE"}
                          </button>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <input
                            type="number"
                            placeholder={String(u.points)}
                            value={xpEdits[u.userId] ?? ""}
                            onChange={(e) => setXpEdits((prev) => ({ ...prev, [u.userId]: e.target.value }))}
                            className="w-24 rounded-lg bg-[#1c1c1e] px-2.5 py-1 text-xs text-white outline-none ring-1 ring-white/10"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const val = Number(xpEdits[u.userId]);
                              if (!Number.isFinite(val)) return;
                              await adminSetXp(u.userId, val);
                              setXpEdits((prev) => ({ ...prev, [u.userId]: "" }));
                              void refreshAccountData(session);
                            }}
                            className="rounded-lg bg-white px-3 py-1 font-bold text-black"
                          >
                            Set XP
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminDeleteUserMobile(u.userId);
                              void refreshAccountData(session);
                            }}
                            className="rounded-lg bg-red-500/20 px-2.5 py-1 font-bold text-red-300"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Recent Device Logs */}
                <div>
                  <p className="text-xs font-bold text-zinc-300">Recent Login / Song Play Logs</p>
                  <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto">
                    {adminLogs.slice(0, 25).map((l, idx) => (
                      <div key={idx} className="rounded-lg bg-black/50 px-2.5 py-2 text-[11px] ring-1 ring-white/5">
                        <div className="flex items-center justify-between font-bold">
                          <span className="text-white">{l.event_type}</span>
                          <span className="text-zinc-400">{l.platform}</span>
                        </div>
                        <p className="truncate text-zinc-300">{l.pc_username || l.username || l.email}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Mini-Player */}
      {currentTrack && !nowPlayingOpen && (
        <div
          onClick={() => setNowPlayingOpen(true)}
          className="fixed bottom-[64px] left-2 right-2 z-30 overflow-hidden rounded-xl bg-[#161618]/95 backdrop-blur-md shadow-2xl ring-1 ring-white/15"
          style={{ marginBottom: "env(safe-area-inset-bottom)" }}
        >
          <div className="flex items-center justify-between px-2.5 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <img src={currentTrack.thumb} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-white">{currentTrack.title}</p>
                <p className="truncate text-[11px] text-zinc-400">{currentTrack.artist}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 pl-2" onClick={(e) => e.stopPropagation()}>
              <button type="button" onClick={() => toggleLike(currentTrack)} className="p-1.5">
                <Heart
                  className={`h-5 w-5 ${likedIds.has(currentTrack.id) ? "fill-white text-white" : "text-zinc-400"}`}
                />
              </button>
              <button type="button" onClick={togglePlayPause} className="p-1.5 text-white">
                {trackLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : playing ? (
                  <Pause className="h-5 w-5 fill-white" />
                ) : (
                  <Play className="h-5 w-5 fill-white" />
                )}
              </button>
            </div>
          </div>
          <div className="h-[2px] w-full bg-white/15">
            <div
              className="h-full bg-white"
              style={{ width: `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` }}
            />
          </div>
        </div>
      )}

      {/* Bottom Navigation Bar */}
      <nav className="safe-bottom fixed bottom-0 left-0 right-0 z-30 flex h-[60px] items-center justify-around border-t border-white/10 bg-black/95 backdrop-blur-md">
        <NavBtn icon={<Home className="h-5 w-5" />} label="Home" active={tab === "home"} onClick={() => setTab("home")} />
        <NavBtn icon={<Search className="h-5 w-5" />} label="Search" active={tab === "search"} onClick={() => setTab("search")} />
        <NavBtn
          icon={<Library className="h-5 w-5" />}
          label="Library"
          active={tab === "library"}
          onClick={() => setTab("library")}
        />
        <NavBtn
          icon={session.isAdmin ? <Shield className="h-5 w-5" /> : <Crown className="h-5 w-5" />}
          label={session.isAdmin ? "VIP & Admin" : "VIP & Rank"}
          active={tab === "vip"}
          onClick={() => {
            setTab("vip");
            if (session) void refreshAccountData(session);
          }}
        />
      </nav>

      {/* Full-Screen Now Playing Modal */}
      {nowPlayingOpen && currentTrack && (
        <div className="safe-top safe-bottom fixed inset-0 z-50 flex flex-col justify-between bg-gradient-to-b from-[#1c1c1e] via-[#0c0c0c] to-black px-6 py-4">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setNowPlayingOpen(false)} className="p-2 text-white">
              <ChevronDown className="h-6 w-6" />
            </button>
            <div className="text-center">
              <span className="text-[11px] font-bold uppercase tracking-widest text-zinc-300">Now Playing</span>
              <p className="text-[10px] text-zinc-400">
                {playingMode === "offline" ? "Offline" : quality === "high" ? "High Audio" : "Data Saver"}
                {sleepMins > 0 ? ` • Sleep ${sleepMins}m` : ""}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={openLyricsPanel}
                className={`rounded-full p-2 ${showLyrics ? "bg-white text-black" : "text-zinc-300"}`}
              >
                <Mic2 className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowQueue(!showQueue);
                  setShowLyrics(false);
                }}
                className={`rounded-full p-2 ${showQueue ? "bg-white text-black" : "text-zinc-300"}`}
              >
                <ListMusic className="h-5 w-5" />
              </button>
            </div>
          </div>

          {!showLyrics && !showQueue ? (
            <div className="my-auto flex flex-col items-center">
              <img
                src={currentTrack.thumb}
                alt=""
                className="aspect-square w-full max-w-[320px] rounded-2xl object-cover shadow-2xl ring-1 ring-white/15"
              />
            </div>
          ) : showQueue ? (
            <div className="my-4 flex-1 overflow-y-auto rounded-2xl bg-black/50 p-3 ring-1 ring-white/10">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-400">Up Next ({queue.length})</p>
              <div className="space-y-1">
                {queue.map((t, i) => (
                  <button
                    key={`${t.id}-${i}`}
                    type="button"
                    onClick={() => void playTrackAt(queue, i)}
                    className={`flex w-full items-center gap-2.5 rounded-lg p-2 text-left ${
                      i === queueIdx ? "bg-white/15 text-white" : "text-zinc-300"
                    }`}
                  >
                    <img src={t.thumb} alt="" className="h-9 w-9 rounded object-cover" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{t.title}</p>
                      <p className="truncate text-[10px] text-zinc-400">{t.artist}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="my-4 flex-1 overflow-y-auto rounded-2xl bg-black/50 p-4 ring-1 ring-white/10">
              {lyricsLoading ? (
                <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading lyrics...
                </div>
              ) : lyrics.synced.length > 0 ? (
                <div className="space-y-3">
                  {lyrics.synced.map((line, i) => (
                    <p
                      key={i}
                      onClick={() => seekToSec(line.timeSec)}
                      className={`text-base font-bold transition-colors ${
                        i === activeLyricIdx ? "text-white" : "text-zinc-500"
                      }`}
                    >
                      {line.text || "♪"}
                    </p>
                  ))}
                </div>
              ) : lyrics.plain ? (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-200">{lyrics.plain}</pre>
              ) : (
                <p className="py-16 text-center text-xs text-zinc-400">Lyrics not available for this track.</p>
              )}
            </div>
          )}

          <div className="space-y-4 pb-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-xl font-extrabold text-white">{currentTrack.title}</h2>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery(currentTrack.artist);
                    setTab("search");
                    setNowPlayingOpen(false);
                  }}
                  className="truncate text-sm text-zinc-400 underline-offset-2 active:underline"
                >
                  {currentTrack.artist}
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => void handleToggleOffline(currentTrack)} className="p-1.5">
                  {downloadingId === currentTrack.id ? (
                    <Loader2 className="h-5 w-5 animate-spin text-white" />
                  ) : (
                    <ArrowDownToLine
                      className={`h-5 w-5 ${offlineSet.has(currentTrack.id) ? "text-white" : "text-zinc-400"}`}
                    />
                  )}
                </button>
                <button type="button" onClick={() => toggleLike(currentTrack)} className="shrink-0 p-1.5">
                  <Heart
                    className={`h-6 w-6 ${likedIds.has(currentTrack.id) ? "fill-white text-white" : "text-zinc-400"}`}
                  />
                </button>
              </div>
            </div>

            <div>
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={(e) => seekToSec(Number(e.target.value))}
                className="spotify-range w-full"
              />
              <div className="mt-1 flex justify-between text-[11px] font-medium text-zinc-400">
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between px-2">
              <button
                type="button"
                onClick={() => setShuffle(!shuffle)}
                className={shuffle ? "text-white" : "text-zinc-500"}
              >
                <Shuffle className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => void playPrev()} className="text-white active:scale-90">
                <SkipBack className="h-8 w-8 fill-white" />
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-xl active:scale-95"
              >
                {trackLoading ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : playing ? (
                  <Pause className="h-7 w-7 fill-black" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-black" />
                )}
              </button>
              <button type="button" onClick={() => void playNext()} className="text-white active:scale-90">
                <SkipForward className="h-8 w-8 fill-white" />
              </button>
              <button
                type="button"
                onClick={() => setRepeat(!repeat)}
                className={repeat ? "text-white" : "text-zinc-500"}
              >
                <Repeat className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between pt-1 text-[11px] font-semibold text-zinc-400">
              <button type="button" onClick={cycleSleepTimer} className="flex items-center gap-1">
                <Moon className={`h-4 w-4 ${sleepMins > 0 ? "text-white" : ""}`} />
                {sleepMins > 0 ? `Sleep: ${sleepMins}m` : "Sleep Timer"}
              </button>
              <button
                type="button"
                onClick={() => setQuality(quality === "high" ? "normal" : "high")}
                className="rounded-full bg-white/10 px-2.5 py-1 text-zinc-200"
              >
                Quality: {quality === "high" ? "High" : "Normal"}
              </button>
              <button type="button" onClick={() => setAddToPlTrack(currentTrack)} className="flex items-center gap-1">
                <Plus className="h-4 w-4" /> Playlist
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Playlist Modal */}
      {showNewPlaylist && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-6">
          <div className="w-full max-w-sm rounded-2xl bg-[#161618] p-5 ring-1 ring-white/15">
            <h3 className="text-base font-extrabold">Create Playlist</h3>
            <input
              type="text"
              placeholder="Playlist name"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              className="mt-3 w-full rounded-xl bg-black px-3.5 py-2.5 text-sm text-white outline-none ring-1 ring-white/15"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewPlaylist(false)}
                className="rounded-full px-4 py-2 text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createPlaylist}
                className="rounded-full bg-white px-5 py-2 text-xs font-bold text-black"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add to Playlist Modal */}
      {addToPlTrack && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75">
          <div className="safe-bottom w-full rounded-t-2xl bg-[#161618] p-5 ring-1 ring-white/15">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Add to Playlist</h3>
              <button type="button" onClick={() => setAddToPlTrack(null)}>
                <X className="h-5 w-5 text-zinc-400" />
              </button>
            </div>
            <div className="mt-3 max-h-60 space-y-2 overflow-y-auto">
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => addTrackToPlaylist(pl.id, addToPlTrack)}
                  className="flex w-full items-center justify-between rounded-xl bg-black/60 px-4 py-3 text-left text-sm font-semibold ring-1 ring-white/10"
                >
                  <span>{pl.name}</span>
                  <span className="text-xs text-zinc-400">{pl.tracks.length}</span>
                </button>
              ))}
              {!playlists.length && (
                <p className="py-4 text-center text-xs text-zinc-400">Create a playlist in Library first.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Listen Together Room Modal */}
      {showRoomModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-6">
          <div className="w-full max-w-sm rounded-2xl bg-[#161618] p-5 ring-1 ring-white/15">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="h-5 w-5 text-white" />
                <h3 className="text-base font-extrabold">Listen Together</h3>
              </div>
              <button type="button" onClick={() => setShowRoomModal(false)}>
                <X className="h-5 w-5 text-zinc-400" />
              </button>
            </div>

            {roomError && <p className="mt-2 text-xs text-red-300">{roomError}</p>}

            {!room ? (
              <div className="mt-4 space-y-3">
                <button
                  type="button"
                  disabled={roomBusy}
                  onClick={async () => {
                    setRoomBusy(true);
                    setRoomError(null);
                    try {
                      const r = await createListenRoom();
                      setRoom(r);
                    } catch (e: any) {
                      setRoomError(e?.message || "Failed to create room");
                    } finally {
                      setRoomBusy(false);
                    }
                  }}
                  className="w-full rounded-full bg-white py-2.5 text-xs font-bold text-black"
                >
                  Create New Room
                </button>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Enter Room Code"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                    className="flex-1 rounded-xl bg-black px-3 py-2 text-xs uppercase text-white outline-none ring-1 ring-white/15"
                  />
                  <button
                    type="button"
                    disabled={roomBusy}
                    onClick={async () => {
                      setRoomBusy(true);
                      setRoomError(null);
                      try {
                        const r = await joinListenRoom(roomCodeInput);
                        setRoom(r);
                        if (r.track) void playTrackAt([r.track], 0);
                      } catch (e: any) {
                        setRoomError(e?.message || "Failed to join room");
                      } finally {
                        setRoomBusy(false);
                      }
                    }}
                    className="rounded-xl bg-white px-4 text-xs font-bold text-black"
                  >
                    Join
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="rounded-xl bg-black p-3 text-center ring-1 ring-white/10">
                  <p className="text-[11px] text-zinc-400">ROOM CODE</p>
                  <p className="mt-0.5 text-2xl font-extrabold tracking-widest text-white">{room.code}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await leaveListenRoom(room.id);
                    setRoom(null);
                  }}
                  className="w-full rounded-full bg-red-500/20 py-2.5 text-xs font-bold text-red-300"
                >
                  Leave Room
                </button>
              </div>
            )}
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}

function TrackRow({
  track,
  active,
  liked,
  offline,
  downloading,
  onPlay,
  onToggleLike,
  onDownload,
  onAddToPlaylist,
}: {
  track: MobileTrack;
  active: boolean;
  liked: boolean;
  offline: boolean;
  downloading: boolean;
  onPlay: () => void;
  onToggleLike: () => void;
  onDownload: () => void;
  onAddToPlaylist?: () => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg py-1.5 active:bg-white/5">
      <button type="button" onClick={onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <img src={track.thumb} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover ring-1 ring-white/10" />
        <div className="min-w-0">
          <p className={`truncate text-sm font-semibold ${active ? "text-white underline" : "text-white"}`}>{track.title}</p>
          <p className="truncate text-xs text-zinc-400">{track.artist}</p>
        </div>
      </button>
      <div className="flex items-center">
        <button type="button" onClick={onDownload} className="p-2">
          {downloading ? (
            <Loader2 className="h-4 w-4 animate-spin text-white" />
          ) : (
            <ArrowDownToLine className={`h-4 w-4 ${offline ? "text-white" : "text-zinc-500"}`} />
          )}
        </button>
        {onAddToPlaylist && (
          <button type="button" onClick={onAddToPlaylist} className="p-2">
            <Plus className="h-4 w-4 text-zinc-400" />
          </button>
        )}
        <button type="button" onClick={onToggleLike} className="p-2">
          <Heart className={`h-4 w-4 ${liked ? "fill-white text-white" : "text-zinc-500"}`} />
        </button>
      </div>
    </div>
  );
}

function NavBtn({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-1 text-[10px] font-semibold ${
        active ? "text-white" : "text-zinc-500"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
