/**
 * PipApp — Pravix's native desktop floating music overlay with intelligent
 * screen-edge docking, auto-collapse and hover-to-expand.
 *
 * Sizing & Layout:
 *   - Collapsed state: Small attractive rounded glassmorphism tab/pill attached to the edge.
 *   - Expanded state: Full Spotify-scale player (340×348) or compact bar (320×110).
 *
 * Edge docking:
 *   - Left, Right: Vertical tabs (44×116) with album thumb, equalizer bars, expand chevron.
 *   - Top, Bottom: Horizontal tabs (140×42) with album thumb, title, equalizer bars, chevron.
 *   - Hovering the tab slides the player into full view without clicking.
 *   - Leaving the player starts a 1.5s delay before smooth slide-out and window shrinking.
 *   - Slider interaction (seek/volume) suppresses auto-collapse.
 */
import { useEffect, useRef, useState, type ReactNode, type FocusEvent } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FoldVertical,
  Loader2,
  Music,
  UnfoldVertical,
} from "lucide-react";
import {
  SpCheck,
  SpCoverNote,
  SpNext,
  SpPause,
  SpPlay,
  SpPlus,
  SpPrev,
  SpRepeat,
  SpRepeatOne,
  SpShuffle,
  SpVolumeHigh,
  SpVolumeOff,
} from "../components/SpotifyIcons";
import { fmtTime, shortTitle } from "../lib/format";
import { FitText } from "../components/FitText";
import { upgradeArtwork } from "../lib/artwork";
import { isWindows } from "../lib/platform";
import type { DockEdge, PipCommand, PipDockState, PipSnapshot } from "./types";

type AnimPhase = "collapsed" | "expanding" | "expanded" | "collapsing";

const dragRegion = { WebkitAppRegion: "drag" } as React.CSSProperties;
const noDragRegion = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

/** Geometry (logical px) */
const TOP_BAR_H = 26;
const INSET = 4;
const TOP_INSET = isWindows ? INSET + 1 : INSET;
const CARD_W = 340;
const GRADIENT = "linear-gradient(rgba(18, 18, 18, 0.55) 0%, rgb(10, 10, 10) 100%)";
const BAR_SHADE = "linear-gradient(90deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.6) 40%, rgba(0,0,0,0.85) 100%)";

/** Confetti for like-burst */
const LIKE_CONFETTI = [
  { size: 4, color: "#1ed760", tx: -3, ty: -17, rot: 95, delay: 0 },
  { size: 3, color: "#9af0b4", tx: 7, ty: -15, rot: -60, delay: 20 },
  { size: 3, color: "#169c46", tx: 15, ty: -7, rot: 140, delay: 10 },
  { size: 4, color: "#1ed760", tx: 18, ty: 3, rot: -110, delay: 30 },
  { size: 3, color: "#b7f5c4", tx: 13, ty: 12, rot: 70, delay: 0 },
  { size: 3, color: "#169c46", tx: 2, ty: 17, rot: -150, delay: 25 },
  { size: 4, color: "#1ed760", tx: -10, ty: 14, rot: 120, delay: 15 },
  { size: 3, color: "#9af0b4", tx: -17, ty: 5, rot: -90, delay: 35 },
  { size: 3, color: "#1ed760", tx: -18, ty: -6, rot: 60, delay: 20 },
  { size: 3, color: "#169c46", tx: -11, ty: -14, rot: -45, delay: 0 },
];

function SpCopyLink({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
      <path d="M1 5.75A.75.75 0 0 1 1.75 5H4v1.5H2.5v8h11v-8H12V5h2.25a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75z" />
      <path d="M8 9.576a.75.75 0 0 0 .75-.75V2.903l1.454 1.454a.75.75 0 0 0 1.06-1.06L8 .03 4.735 3.296a.75.75 0 0 0 1.06 1.061L7.25 2.903v5.923c0 .414.336.75.75.75" />
    </svg>
  );
}

function SpGrip({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M6 13a1 1 0 1 1 0 2 1 1 0 0 1 0-2m0-4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m4 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m0-4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m4 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m0-4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m4 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2m0-4a1 1 0 1 1 0 2 1 1 0 0 1 0-2" />
    </svg>
  );
}

function SpClose({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
      <path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 1 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06" />
    </svg>
  );
}

function send(command: PipCommand): void {
  window.pravix?.pipSendCommand(command);
}

function IconBtn({
  onClick,
  active,
  title,
  disabled,
  children,
  className = "h-8 w-8",
}: {
  onClick?: () => void;
  active?: boolean;
  title: string;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      style={noDragRegion}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`relative grid ${className} shrink-0 cursor-pointer place-items-center rounded-full transition-all duration-150 hover:bg-white/10 active:scale-90 disabled:pointer-events-none disabled:opacity-40 ${
        active ? "text-white" : "text-white/90 hover:text-white"
      } focus-visible:text-white`}
    >
      {children}
      {active && (
        <span className="absolute bottom-[2px] left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white" />
      )}
    </button>
  );
}

function sharableId(id: string | null | undefined): boolean {
  return !!id && !id.includes(":") && !id.includes("/") && !id.includes("\\");
}

/** 4-bar lively animated equalizer indicating live playback — guaranteed never to vanish */
function AnimatedEqualizer({ playing, className = "" }: { playing: boolean; className?: string }) {
  return (
    <div
      className={`flex h-[15px] items-end justify-center gap-[2.5px] ${className}`}
      aria-hidden="true"
      style={{ filter: playing ? "drop-shadow(0 0 4px rgba(30, 215, 96, 0.75))" : "none" }}
    >
      <style>{`
        @keyframes pravix-eq-1 { 0%, 100% { transform: scaleY(0.35); } 50% { transform: scaleY(1.0); } }
        @keyframes pravix-eq-2 { 0%, 100% { transform: scaleY(0.95); } 50% { transform: scaleY(0.3); } }
        @keyframes pravix-eq-3 { 0%, 100% { transform: scaleY(0.45); } 50% { transform: scaleY(1.0); } }
        @keyframes pravix-eq-4 { 0%, 100% { transform: scaleY(0.85); } 50% { transform: scaleY(0.35); } }
      `}</style>
      <span
        className="block w-[2.5px] h-[14px] rounded-full bg-[#1ed760]"
        style={{
          transformOrigin: "bottom",
          willChange: "transform",
          animation: playing ? "pravix-eq-1 0.72s ease-in-out infinite" : "none",
          transform: playing ? undefined : "scaleY(0.45)",
          opacity: playing ? 1 : 0.7,
        }}
      />
      <span
        className="block w-[2.5px] h-[14px] rounded-full bg-[#1ed760]"
        style={{
          transformOrigin: "bottom",
          willChange: "transform",
          animation: playing ? "pravix-eq-2 0.52s ease-in-out infinite" : "none",
          transform: playing ? undefined : "scaleY(0.9)",
          opacity: playing ? 1 : 0.7,
        }}
      />
      <span
        className="block w-[2.5px] h-[14px] rounded-full bg-[#1ed760]"
        style={{
          transformOrigin: "bottom",
          willChange: "transform",
          animation: playing ? "pravix-eq-3 0.65s ease-in-out infinite" : "none",
          transform: playing ? undefined : "scaleY(0.6)",
          opacity: playing ? 1 : 0.7,
        }}
      />
      <span
        className="block w-[2.5px] h-[14px] rounded-full bg-[#1ed760]"
        style={{
          transformOrigin: "bottom",
          willChange: "transform",
          animation: playing ? "pravix-eq-4 0.58s ease-in-out infinite" : "none",
          transform: playing ? undefined : "scaleY(0.75)",
          opacity: playing ? 1 : 0.7,
        }}
      />
    </div>
  );
}

export function PipApp() {
  const [snap, setSnap] = useState<PipSnapshot | null>(null);
  const [cursorInside, setCursorInside] = useState(true);
  const [focusWithin, setFocusWithin] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const volTimer = useRef<number | null>(null);
  const [likeBurst, setLikeBurst] = useState(false);
  const likeBurstTimer = useRef<number | null>(null);
  const [seek, setSeek] = useState<{ v: number; sent: boolean } | null>(null);
  const seekRef = useRef(seek);
  seekRef.current = seek;
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const [ambient, setAmbient] = useState("#1f1f1f");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const interactingRef = useRef(false);

  // Edge docking state from Electron main process
  const [dockState, setDockState] = useState<PipDockState>({
    edge: "right",
    offsetRatio: 0.35,
    displayId: 0,
    collapsed: true,
    compact: false,
  });

  const [animPhase, setAnimPhase] = useState<AnimPhase>(() =>
    dockState.collapsed ? "collapsed" : "expanded"
  );
  const animTimeoutRef = useRef<number | null>(null);

  // Sync animation phase with dock state from main process
  useEffect(() => {
    if (dockState.collapsed) {
      if (animPhase === "expanded" || animPhase === "expanding") {
        setAnimPhase("collapsing");
        if (animTimeoutRef.current !== null) {
          window.clearTimeout(animTimeoutRef.current);
        }
        animTimeoutRef.current = window.setTimeout(() => {
          animTimeoutRef.current = null;
          window.pravix?.pipCollapseDone?.();
          setAnimPhase("collapsed");
        }, 240);
      } else if (animPhase !== "collapsing") {
        setAnimPhase("collapsed");
      }
    } else {
      if (animTimeoutRef.current !== null) {
        window.clearTimeout(animTimeoutRef.current);
        animTimeoutRef.current = null;
      }
      if (animPhase === "collapsed") {
        setAnimPhase("expanding");
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setAnimPhase("expanded");
          });
        });
      } else if (animPhase === "collapsing") {
        setAnimPhase("expanded");
      }
    }
  }, [dockState.collapsed]);

  useEffect(() => {
    return () => {
      if (animTimeoutRef.current !== null) {
        window.clearTimeout(animTimeoutRef.current);
      }
    };
  }, []);

  // Ensure transparent window canvas
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);

  // Sync dock state from main process
  useEffect(() => {
    const off = window.pravix?.onPipDockState?.((state) => {
      setDockState(state);
    });
    return off;
  }, []);

  // Sync playback state
  useEffect(() => {
    const off = window.pravix?.onPipState((s) => setSnap(s as PipSnapshot));
    return off;
  }, []);
  const snapRef = useRef(snap);
  snapRef.current = snap;

  // Track cursor within
  useEffect(() => {
    const off = window.pravix?.onPipCursorInside((inside) => {
      setCursorInside(inside);
    });
    return off;
  }, []);

  // Handle interacting state changes to block collapse
  const setInteracting = (interacting: boolean): void => {
    interactingRef.current = interacting;
    window.pravix?.pipSetInteracting?.(interacting);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const arrow = e.code.startsWith("Arrow");
      if (arrow && e.target instanceof HTMLInputElement) return;
      if (e.repeat && (!arrow || e.shiftKey)) return;
      const s = snapRef.current;
      switch (e.code) {
        case "Space":
          e.preventDefault();
          send({ type: "toggle" });
          break;
        case "ArrowRight":
          if (e.shiftKey) send({ type: "next" });
          else if (s) send({ type: "seek", sec: s.position + 5 });
          break;
        case "ArrowLeft":
          if (e.shiftKey) send({ type: "prev" });
          else if (s) send({ type: "seek", sec: Math.max(0, s.position - 5) });
          break;
        case "ArrowUp":
        case "ArrowDown":
          e.preventDefault();
          if (s) send({ type: "volume", v: s.volume + (e.code === "ArrowUp" ? 0.05 : -0.05) });
          break;
        case "KeyM":
          send({ type: "mute" });
          break;
        case "KeyS":
          send({ type: "shuffle" });
          break;
        case "KeyR":
          send({ type: "repeat" });
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Transport row scaling
  useEffect(() => {
    const zone = zoneRef.current;
    if (!zone) return;
    const ro = new ResizeObserver(() => {
      const s = Math.min(1.3, (zone.clientWidth - 2 * INSET) / CARD_W, (zone.clientHeight - TOP_BAR_H) / 120);
      zone.style.setProperty("--pip-s", s.toFixed(3));
    });
    ro.observe(zone);
    return () => ro.disconnect();
  }, [dockState.compact, dockState.collapsed]);

  const track = snap?.track ?? null;
  const trackId = track?.id ?? null;
  const thumb = track?.thumb ? upgradeArtwork(track.thumb) : "";
  useEffect(() => setSeek(null), [trackId]);

  // Extract ambient color
  useEffect(() => {
    if (!thumb) {
      setAmbient("#1f1f1f");
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const c = document.createElement("canvas");
        c.width = 48;
        c.height = 48;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 48, 48);
        const data = ctx.getImageData(0, 0, 48, 48).data;
        const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
          e.n++;
          e.r += r;
          e.g += g;
          e.b += b;
          buckets.set(key, e);
        }
        let best: { n: number; r: number; g: number; b: number } | null = null;
        let bestScore = -1;
        for (const e of buckets.values()) {
          const mx = Math.max(e.r, e.g, e.b) / e.n;
          const mn = Math.min(e.r, e.g, e.b) / e.n;
          const sat = mx === 0 ? 0 : (mx - mn) / mx;
          const score = e.n * (0.3 + sat);
          if (score > bestScore) {
            bestScore = score;
            best = e;
          }
        }
        if (!best || best.n === 0) return;
        setAmbient(`rgb(${Math.round(best.r / best.n)},${Math.round(best.g / best.n)},${Math.round(best.b / best.n)})`);
      } catch {
        /* fallback to neutral */
      }
    };
    img.src = thumb;
    return () => {
      cancelled = true;
    };
  }, [thumb]);

  useEffect(
    () => () => {
      if (volTimer.current !== null) window.clearTimeout(volTimer.current);
      if (likeBurstTimer.current !== null) window.clearTimeout(likeBurstTimer.current);
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    []
  );

  const controlsExpanded = cursorInside || focusWithin;
  const playing = snap?.playing ?? false;
  const buffering = snap?.buffering ?? false;
  const duration = snap?.duration ?? 0;
  const position = Math.min(snap?.position ?? 0, duration > 0 ? duration : Infinity);
  const max = duration > 0 ? duration : 1;
  const shownSeek = Math.min(seek?.v ?? position, max);

  const commitSeek = (): void => {
    setInteracting(false);
    const s = seekRef.current;
    if (!s || s.sent) return;
    seekRef.current = { v: s.v, sent: true };
    send({ type: "seek", sec: s.v });
    setSeek(seekRef.current);
  };

  useEffect(() => {
    window.addEventListener("pointerup", commitSeek);
    return () => window.removeEventListener("pointerup", commitSeek);
  }, []);

  useEffect(() => {
    if (seek?.sent && Math.abs(position - seek.v) < 1.5) setSeek(null);
  }, [seek, position]);

  useEffect(() => {
    if (!seek?.sent) return;
    const t = window.setTimeout(() => setSeek(null), 1500);
    return () => window.clearTimeout(t);
  }, [seek]);

  const canShare = sharableId(track?.id ?? null);

  const onCardFocus = (e: FocusEvent<HTMLDivElement>): void => setFocusWithin((e.target as Element).matches(":focus-visible"));
  const onCardBlur = (e: FocusEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
  };

  const openVol = (): void => {
    if (volTimer.current !== null) {
      window.clearTimeout(volTimer.current);
      volTimer.current = null;
    }
    setVolOpen(true);
  };
  const scheduleVolClose = (): void => {
    if (volTimer.current !== null) window.clearTimeout(volTimer.current);
    volTimer.current = window.setTimeout(() => {
      volTimer.current = null;
      setVolOpen(false);
    }, 180);
  };

  const copyShareLink = async (): Promise<void> => {
    if (!track || !canShare) return;
    const url = `https://music.youtube.com/watch?v=${track.id}`;
    let ok = true;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      ok = false;
    }
    if (!ok) return;
    setCopied(true);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1500);
  };

  const openInMain = (to: "album" | "artist"): void => {
    window.pravix?.pipShowMain();
    if (track) send({ type: "open", to });
  };

  const toggleLike = (): void => {
    if (!snap?.liked && !likeBurst) {
      setLikeBurst(true);
      if (likeBurstTimer.current !== null) window.clearTimeout(likeBurstTimer.current);
      likeBurstTimer.current = window.setTimeout(() => setLikeBurst(false), 900);
    }
    send({ type: "like" });
  };

  const likeButton = (box: string, icon: string): ReactNode =>
    track && (
      <button
        type="button"
        style={noDragRegion}
        onClick={toggleLike}
        title={snap?.liked ? "Remove from Liked Songs" : "Save to Liked Songs"}
        aria-label={snap?.liked ? "Remove from Liked Songs" : "Save to Liked Songs"}
        aria-pressed={snap?.liked}
        className={`relative grid ${box} shrink-0 cursor-pointer place-items-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-90`}
      >
        <span key={snap?.liked ? "liked" : "unliked"} className="icon-swap">
          {snap?.liked ? (
            <SpCheck className={`${icon} text-[#1ed760]`} />
          ) : (
            <SpPlus className={`${icon} text-white/70 hover:text-white`} />
          )}
        </span>
        {likeBurst && (
          <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-0 w-0">
            {LIKE_CONFETTI.map((p, i) => (
              <span
                key={i}
                className="absolute block"
                style={
                  {
                    width: p.size,
                    height: p.size,
                    left: -p.size / 2,
                    top: -p.size / 2,
                    background: p.color,
                    animation: `pip-like-confetti 700ms ease-out ${p.delay}ms both`,
                    "--tx": `${p.tx}px`,
                    "--ty": `${p.ty}px`,
                    "--rot": `${p.rot}deg`,
                  } as React.CSSProperties
                }
              />
            ))}
            <span
              className="absolute block rounded-full border-2 border-[#1d7a3c]"
              style={{ width: 28, height: 28, left: -14, top: -14, animation: "pip-like-ring 800ms ease-out both" }}
            />
            <span
              className="absolute grid place-items-center rounded-full bg-[#1ed760]"
              style={{ width: 27, height: 27, left: -13.5, top: -13.5, animation: "pip-like-pop 850ms ease-out both" }}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#000" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M5.5 12.5l4.4 4.4L18.5 8.3" />
              </svg>
            </span>
          </span>
        )}
      </button>
    );

  const onStripPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!track) return;
    e.preventDefault();
    setInteracting(true);
    const strip = e.currentTarget;
    strip.setPointerCapture(e.pointerId);
    const hold = (clientX: number): void => {
      const r = strip.getBoundingClientRect();
      seekRef.current = { v: Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * max, sent: false };
      setSeek(seekRef.current);
    };
    const move = (ev: PointerEvent): void => hold(ev.clientX);
    const up = (ev: PointerEvent): void => {
      strip.removeEventListener("pointermove", move);
      strip.removeEventListener("pointerup", up);
      hold(ev.clientX);
      commitSeek();
    };
    hold(e.clientX);
    strip.addEventListener("pointermove", move);
    strip.addEventListener("pointerup", up);
  };

  const reveal = (extra = ""): string =>
    `${extra} transition-all duration-200 ease-[cubic-bezier(0.2,0.8,0.3,1)] ${
      controlsExpanded ? "opacity-100" : "pointer-events-none opacity-0"
    }`;

  // Request expand from main process
  const triggerExpand = (): void => {
    window.pravix?.pipExpand?.();
  };

  // Determine transition transforms along docked edge
  const getSlideTransform = (edge: DockEdge, offscreen: boolean): string => {
    if (!offscreen) return "translate(0, 0)";
    switch (edge) {
      case "left":
        return "translateX(-100%)";
      case "right":
        return "translateX(100%)";
      case "top":
        return "translateY(-100%)";
      case "bottom":
        return "translateY(100%)";
    }
  };

  const handleTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (animPhase === "collapsing") {
      if (animTimeoutRef.current !== null) {
        window.clearTimeout(animTimeoutRef.current);
        animTimeoutRef.current = null;
      }
      window.pravix?.pipCollapseDone?.();
      setAnimPhase("collapsed");
    }
  };

  // ---------------------------------------------------------------------------
  // COLLAPSED DOCKED TAB COMPONENT
  // ---------------------------------------------------------------------------
  if (animPhase === "collapsed") {
    const isVertical = dockState.edge === "left" || dockState.edge === "right";

    return (
      <div
        className="fixed inset-0 flex select-none overflow-hidden bg-transparent"
        onMouseEnter={triggerExpand}
        onClick={triggerExpand}
        onDoubleClick={(e) => {
          e.stopPropagation();
          window.pravix?.pipShowMain?.();
        }}
        title="Pravix Music Overlay (Hover or Click to Expand • Double-Click to Open Main Window)"
      >
        <div
          className={`group flex h-full w-full cursor-pointer items-center justify-between border border-white/20 bg-black/85 backdrop-blur-2xl shadow-[0_12px_36px_rgba(0,0,0,0.65)] transition-all duration-200 hover:bg-black/95 hover:border-white/35 active:scale-[0.98] ${
            dockState.edge === "left"
              ? "rounded-r-2xl border-l-0 pl-1.5 pr-2.5 py-3 flex-col"
              : dockState.edge === "right"
                ? "rounded-l-2xl border-r-0 pr-1.5 pl-2.5 py-3 flex-col"
                : dockState.edge === "top"
                  ? "rounded-b-2xl border-t-0 pt-1 pb-1.5 px-3 flex-row"
                  : "rounded-t-2xl border-b-0 pb-1 pt-1.5 px-3 flex-row"
          }`}
          style={noDragRegion}
        >
          {/* Album artwork thumbnail or placeholder note */}
          <div
            className={`relative shrink-0 overflow-hidden rounded-full border border-white/25 bg-[#181818] shadow-md transition-transform duration-200 group-hover:scale-105 ${
              isVertical ? "h-7 w-7" : "h-6 w-6"
            }`}
          >
            {thumb ? (
              <img
                src={thumb}
                alt=""
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="grid h-full w-full place-items-center text-white/50">
                <Music className="h-3.5 w-3.5" />
              </div>
            )}
          </div>

          {/* Equalizer animation */}
          <div className="flex shrink-0 items-center justify-center">
            <AnimatedEqualizer playing={playing} />
          </div>

          {/* Horizontal mode title preview */}
          {!isVertical && (
            <div className="mx-1.5 min-w-0 flex-1 truncate text-left text-[11px] font-medium text-white/90">
              {track ? shortTitle(track.title) : "Pravix"}
            </div>
          )}

          {/* Directional Expand Chevron */}
          <div className="shrink-0 text-white/60 transition-colors duration-150 group-hover:text-white">
            {dockState.edge === "left" && <ChevronRight className="h-4 w-4" />}
            {dockState.edge === "right" && <ChevronLeft className="h-4 w-4" />}
            {dockState.edge === "top" && <ChevronDown className="h-3.5 w-3.5" />}
            {dockState.edge === "bottom" && <ChevronUp className="h-3.5 w-3.5" />}
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // EXPANDED OVERLAY COMPONENT
  // ---------------------------------------------------------------------------
  const isOffscreen = animPhase === "expanding" || animPhase === "collapsing";

  return (
    <div
      ref={rootRef}
      onFocus={onCardFocus}
      onBlur={onCardBlur}
      onPointerEnter={() => {
        setCursorInside(true);
        window.pravix?.pipExpand?.();
      }}
      onPointerLeave={() => {
        if (!interactingRef.current) {
          window.pravix?.pipCollapse?.(150);
        }
      }}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("button, input, a")) return;
        window.pravix?.pipShowMain?.();
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="pip-root fixed inset-0 flex select-none flex-col overflow-hidden bg-transparent text-white"
    >
      <div
        className={`relative flex h-full w-full flex-col overflow-hidden border border-white/20 bg-black/90 shadow-[0_16px_48px_rgba(0,0,0,0.7)] backdrop-blur-2xl transition-[transform,opacity] ${
          animPhase === "collapsing"
            ? "duration-220 ease-[cubic-bezier(0.4,0,0.2,1)]"
            : "duration-260 ease-[cubic-bezier(0.16,1,0.3,1)]"
        } ${
          dockState.edge === "left"
            ? "rounded-r-2xl border-l-0"
            : dockState.edge === "right"
              ? "rounded-l-2xl border-r-0"
              : dockState.edge === "top"
                ? "rounded-b-2xl border-t-0"
                : "rounded-t-2xl border-b-0"
        }`}
        style={{
          transform: getSlideTransform(dockState.edge, isOffscreen),
          opacity: isOffscreen ? (animPhase === "expanding" ? 0.05 : 0) : 1,
        }}
        onTransitionEnd={handleTransitionEnd}
      >
        {dockState.compact ? (
          <>
            {/* ------------------------- COMPACT BAR LAYOUT ------------------------- */}
            <div aria-hidden className="absolute inset-0" style={dragRegion} />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ backgroundColor: ambient }}
            >
              {thumb && (
                <img
                  key={trackId ?? "none"}
                  src={thumb}
                  alt=""
                  draggable={false}
                  className="animate-art-in absolute inset-0 h-full w-full scale-125 object-cover opacity-80 blur-2xl saturate-150"
                />
              )}
              <div className="absolute inset-0" style={{ background: BAR_SHADE }} />
            </div>

            <div className="relative flex min-h-0 flex-1 items-center gap-2.5 px-3 pb-[3px]">
              <div className="h-18 w-18 shrink-0 overflow-hidden rounded-xl bg-[#181818] shadow-[0_4px_14px_rgba(0,0,0,0.5)]">
                {thumb ? (
                  <img
                    key={trackId ?? "none"}
                    src={thumb}
                    alt=""
                    draggable={false}
                    className="animate-art-in h-full w-full object-cover"
                  />
                ) : (
                  <div key={trackId ?? "none"} className="animate-art-in grid h-full w-full place-items-center">
                    <SpCoverNote className="h-1/2 w-1/2 text-white/25" />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1" style={noDragRegion}>
                <button
                  key={trackId ?? "t"}
                  type="button"
                  onClick={() => openInMain("album")}
                  title={track ? "Go to album" : "Open Pravix"}
                  className={`animate-meta-in block w-full min-w-0 cursor-pointer text-left text-[13px] font-semibold leading-[1.35] text-white ${
                    track ? "hover:underline" : ""
                  }`}
                >
                  <FitText mode="auto" text={track ? shortTitle(track.title) : "Nothing playing"} full={track?.title} />
                </button>
                <button
                  key={trackId ? `${trackId}-a` : "a"}
                  type="button"
                  onClick={() => openInMain("artist")}
                  title={track ? "Go to artist" : "Open Pravix"}
                  className={`animate-meta-in block w-full min-w-0 cursor-pointer text-left text-[11px] leading-[1.4] text-white/60 ${
                    track ? "hover:text-white hover:underline" : ""
                  }`}
                >
                  <FitText mode="auto" text={track ? track.artist : ""} />
                </button>
              </div>

              <AnimatedEqualizer playing={playing} className="mx-0.5 shrink-0" />
              {likeButton("h-7 w-7", "h-4 w-4")}

              <div className="flex shrink-0 items-center gap-0.5" style={noDragRegion}>
                <IconBtn className="h-7 w-7" onClick={() => send({ type: "prev" })} title="Previous" disabled={!track}>
                  <SpPrev className="h-4 w-4" />
                </IconBtn>
                <button
                  type="button"
                  style={noDragRegion}
                  onClick={() => send({ type: "toggle" })}
                  disabled={!track}
                  title={playing ? "Pause" : "Play"}
                  aria-label={playing ? "Pause" : "Play"}
                  className="mx-0.5 grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-white text-black shadow-[0_2px_8px_rgba(0,0,0,0.4)] transition-transform duration-150 hover:scale-[1.06] active:scale-95 focus-visible:scale-[1.06] disabled:pointer-events-none disabled:opacity-40"
                >
                  {buffering ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <span key={playing ? "pause" : "play"} className="icon-swap">
                      {playing ? <SpPause className="h-4 w-4" /> : <SpPlay className="ml-0.5 h-4 w-4" />}
                    </span>
                  )}
                </button>
                <IconBtn className="h-7 w-7" onClick={() => send({ type: "next" })} title="Next" disabled={!track}>
                  <SpNext className="h-4 w-4" />
                </IconBtn>
              </div>
            </div>

            {/* Seek strip */}
            <div
              aria-hidden
              style={noDragRegion}
              onPointerDown={onStripPointerDown}
              title={duration > 0 ? `${fmtTime(shownSeek)} / ${fmtTime(duration)}` : undefined}
              className="group/seek absolute inset-x-0 bottom-0 z-20 h-[3px] cursor-pointer bg-white/15 transition-[height] duration-150 hover:h-[6px]"
            >
              <div
                className="relative h-full bg-white"
                style={{ width: `${Math.min(100, Math.max(0, (shownSeek / max) * 100))}%` }}
              >
                <span className="absolute right-0 top-1/2 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-white opacity-0 shadow transition-opacity group-hover/seek:opacity-100" />
              </div>
            </div>

            {/* Compact Window Actions */}
            <div
              className={`absolute right-1.5 top-1.5 z-30 flex items-center gap-1 transition-opacity duration-150 ${
                controlsExpanded ? "opacity-100" : "opacity-40"
              }`}
              style={noDragRegion}
            >
              <button
                type="button"
                onClick={() => window.pravix?.pipCollapse?.(0)}
                title="Collapse to screen edge"
                aria-label="Collapse to screen edge"
                className="grid h-4 w-4 cursor-pointer place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
              >
                {dockState.edge === "left" && <ChevronLeft className="h-3 w-3" />}
                {dockState.edge === "right" && <ChevronRight className="h-3 w-3" />}
                {dockState.edge === "top" && <ChevronUp className="h-3 w-3" />}
                {dockState.edge === "bottom" && <ChevronDown className="h-3 w-3" />}
              </button>
              <button
                type="button"
                onClick={() => window.pravix?.pipSetCompact(false)}
                title="Full miniplayer"
                aria-label="Full miniplayer"
                className="grid h-4 w-4 cursor-pointer place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
              >
                <UnfoldVertical className="h-3 w-3" strokeWidth={2.25} aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => window.pravix?.pipMinimize()}
                title="Minimize miniplayer"
                aria-label="Minimize miniplayer"
                className="grid h-4 w-4 cursor-pointer place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
              >
                <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M3.27 8h9.46" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => window.pravix?.pipClose()}
                title="Close miniplayer"
                aria-label="Close miniplayer"
                className="grid h-4 w-4 cursor-pointer place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
              >
                <SpClose className="h-2.5 w-2.5" />
              </button>
            </div>
          </>
        ) : (
          <>
            {/* ------------------------- FULL SQUARE LAYOUT ------------------------- */}
            <div ref={zoneRef} className="relative min-h-0 flex-1 overflow-hidden">
              <div aria-hidden className="absolute inset-0" style={dragRegion} />

              {/* Artwork */}
              <div
                className={`absolute left-[4px] right-[4px] overflow-hidden rounded-[8px] transition-transform ${
                  controlsExpanded ? "duration-200 ease-out" : "duration-[250ms] ease-in"
                }`}
                style={{
                  top: TOP_INSET,
                  height: `calc(100% - ${TOP_INSET}px)`,
                  transform: controlsExpanded ? `translateY(${TOP_BAR_H - TOP_INSET}px)` : "translateY(0px)",
                  backgroundColor: ambient,
                }}
              >
                {thumb ? (
                  <img
                    key={trackId ?? "none"}
                    src={thumb}
                    alt=""
                    draggable={false}
                    className="animate-art-in h-full w-full object-cover"
                  />
                ) : (
                  <div key={trackId ?? "none"} className="animate-art-in grid h-full w-full place-items-center">
                    <SpCoverNote className="h-12 w-12 text-white/25" />
                  </div>
                )}
              </div>

              {/* Transport Overlay on Hover */}
              <div
                aria-hidden={!controlsExpanded}
                className={`absolute bottom-0 left-[4px] right-[4px] rounded-[8px] transition-opacity duration-300 ease-[cubic-bezier(0,0,0.5,1)] ${
                  controlsExpanded ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
                style={{ top: TOP_BAR_H, backgroundImage: GRADIENT }}
              >
                <div className={`absolute inset-0 flex items-center justify-center ${reveal()}`}>
                  <div className="pip-controls flex items-center justify-center gap-[2px] px-1">
                    {/* Volume */}
                    <div
                      className="relative"
                      onMouseEnter={openVol}
                      onMouseLeave={scheduleVolClose}
                      onFocus={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) openVol();
                      }}
                      onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) scheduleVolClose();
                      }}
                    >
                      <IconBtn onClick={() => send({ type: "mute" })} title={snap?.muted ? "Unmute" : "Mute"}>
                        <span key={snap?.muted ? "off" : "on"} className="icon-swap">
                          {snap?.muted ? <SpVolumeOff /> : <SpVolumeHigh />}
                        </span>
                      </IconBtn>
                      <div
                        className={`absolute bottom-full left-0 pb-2 transition-all duration-150 ease-[cubic-bezier(0.2,0.8,0.3,1)] ${
                          volOpen && controlsExpanded ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-1 opacity-0"
                        }`}
                        style={noDragRegion}
                      >
                        <div className="w-[96px] rounded-xl bg-[#282828] px-2.5 py-2 shadow-elev">
                          <input
                            type="range"
                            aria-label="Volume"
                            min={0}
                            max={1}
                            step={0.01}
                            value={snap?.muted ? 0 : snap?.volume ?? 0.8}
                            onMouseDown={() => setInteracting(true)}
                            onMouseUp={() => setInteracting(false)}
                            onChange={(e) => send({ type: "volume", v: Number(e.target.value) })}
                            className="slider mp-slider w-full"
                            style={{ "--fill": `${Math.round((snap?.muted ? 0 : (snap?.volume ?? 0.8)) * 100)}%` } as React.CSSProperties}
                          />
                        </div>
                      </div>
                    </div>

                    <IconBtn onClick={() => send({ type: "shuffle" })} active={snap?.shuffle} title="Shuffle" disabled={!track}>
                      <SpShuffle />
                    </IconBtn>
                    <IconBtn onClick={() => send({ type: "prev" })} title="Previous" disabled={!track}>
                      <SpPrev />
                    </IconBtn>
                    <button
                      type="button"
                      style={noDragRegion}
                      onClick={() => send({ type: "toggle" })}
                      disabled={!track}
                      title={playing ? "Pause" : "Play"}
                      aria-label={playing ? "Pause" : "Play"}
                      className="mx-1.5 grid h-12 w-12 cursor-pointer shrink-0 place-items-center rounded-full bg-white text-black shadow-[0_4px_16px_rgba(0,0,0,0.45)] transition-transform duration-150 hover:scale-[1.06] active:scale-95 focus-visible:scale-[1.06] disabled:pointer-events-none disabled:opacity-40"
                    >
                      {buffering ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <span key={playing ? "pause" : "play"} className="icon-swap">
                          {playing ? <SpPause className="h-5 w-5" /> : <SpPlay className="ml-0.5 h-5 w-5" />}
                        </span>
                      )}
                    </button>
                    <IconBtn onClick={() => send({ type: "next" })} title="Next" disabled={!track}>
                      <SpNext />
                    </IconBtn>
                    <IconBtn
                      onClick={() => send({ type: "repeat" })}
                      active={snap?.repeat !== "off"}
                      title={snap?.repeat === "one" ? "Repeat one" : "Repeat"}
                      disabled={!track}
                    >
                      {snap?.repeat === "one" ? <SpRepeatOne /> : <SpRepeat />}
                    </IconBtn>
                    <IconBtn onClick={() => void copyShareLink()} disabled={!canShare} title={copied ? "Link copied" : "Copy link to Song"}>
                      <span key={copied ? "copied" : "copy"} className="icon-swap">
                        {copied ? (
                          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                            <path d="M3 8.5l3.2 3.2L13 4.8" />
                          </svg>
                        ) : (
                          <SpCopyLink className="h-4 w-4" />
                        )}
                      </span>
                    </IconBtn>
                  </div>
                </div>
              </div>

              {/* Seek Bar */}
              <div
                className={`absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black via-black/70 to-transparent px-3 pb-2 pt-5 ${reveal()}`}
                style={noDragRegion}
                aria-hidden={!controlsExpanded}
              >
                <div className="flex items-center gap-2">
                  <span className="w-7 shrink-0 text-right text-[10px] tabular-nums leading-none text-white/70">
                    {fmtTime(shownSeek)}
                  </span>
                  <input
                    type="range"
                    aria-label="Seek"
                    className="slider mp-slider min-w-0 flex-1"
                    min={0}
                    max={max}
                    step="any"
                    value={Math.round(shownSeek * 1000) / 1000}
                    disabled={!track}
                    onMouseDown={() => setInteracting(true)}
                    onMouseUp={commitSeek}
                    onChange={(e) => setSeek({ v: Number(e.target.value), sent: false })}
                    onKeyUp={commitSeek}
                    onBlur={commitSeek}
                    style={{ "--fill": `${Math.min(100, (shownSeek / max) * 100)}%` } as React.CSSProperties}
                  />
                  <span className="w-7 shrink-0 text-[10px] tabular-nums leading-none text-white/70">
                    {fmtTime(duration)}
                  </span>
                </div>
              </div>

              {/* Top Bar with Drag Handle and Action Buttons */}
              <div className="absolute inset-x-0 top-[1px] z-20 h-[26px]">
                <div
                  className={`relative flex h-full w-full items-center justify-center bg-black/90 transition-[transform,opacity] ${
                    controlsExpanded
                      ? "translate-y-0 opacity-100 duration-200 ease-out"
                      : "pointer-events-none -translate-y-full opacity-0 duration-[250ms] ease-in"
                  }`}
                >
                  <div className="flex cursor-grab items-center" style={dragRegion}>
                    <SpGrip className="h-6 w-6 text-[#b3b3b3]" />
                  </div>
                  <button
                    type="button"
                    style={noDragRegion}
                    onClick={() => window.pravix?.pipCollapse?.(0)}
                    title="Collapse to screen edge"
                    aria-label="Collapse to screen edge"
                    className="group absolute right-[65px] top-[3px] grid h-5 w-5 cursor-pointer place-items-center rounded-full text-white active:scale-95"
                  >
                    <span className="grid h-3.5 w-3.5 place-items-center rounded-full transition-colors duration-150 group-hover:bg-white/10">
                      {dockState.edge === "left" && <ChevronLeft className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />}
                      {dockState.edge === "right" && <ChevronRight className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />}
                      {dockState.edge === "top" && <ChevronUp className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />}
                      {dockState.edge === "bottom" && <ChevronDown className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />}
                    </span>
                  </button>
                  <button
                    type="button"
                    style={noDragRegion}
                    onClick={() => window.pravix?.pipSetCompact(true)}
                    title="Compact player"
                    aria-label="Compact player"
                    className="group absolute right-[45px] top-[3px] grid h-5 w-5 cursor-pointer place-items-center rounded-full text-white active:scale-95"
                  >
                    <span className="grid h-3 w-3 place-items-center rounded-full transition-colors duration-150 group-hover:bg-white/10">
                      <FoldVertical className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    </span>
                  </button>
                  <button
                    type="button"
                    style={noDragRegion}
                    onClick={() => window.pravix?.pipMinimize()}
                    title="Minimize miniplayer"
                    aria-label="Minimize miniplayer"
                    className="group absolute right-[25px] top-[3px] grid h-5 w-5 cursor-pointer place-items-center rounded-full text-white active:scale-95"
                  >
                    <span className="grid h-3 w-3 place-items-center rounded-full transition-colors duration-150 group-hover:bg-white/10">
                      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                        <path d="M3.27 8h9.46" />
                      </svg>
                    </span>
                  </button>
                  <button
                    type="button"
                    style={noDragRegion}
                    onClick={() => window.pravix?.pipClose()}
                    title="Close miniplayer"
                    aria-label="Close miniplayer"
                    className="group absolute right-[5px] top-[3px] grid h-5 w-5 cursor-pointer place-items-center rounded-full text-white active:scale-95"
                  >
                    <span className="grid h-3 w-3 place-items-center rounded-full transition-colors duration-150 group-hover:bg-white/10">
                      <SpClose className="h-3.5 w-3.5" />
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Metadata Bar */}
            <div className="relative z-10 mx-2.5 mb-[10px] flex h-12 shrink-0 items-center gap-1">
              <div className="min-w-0 flex-1">
                <button
                  key={trackId ?? "t"}
                  type="button"
                  onClick={() => openInMain("album")}
                  title={track ? "Go to album" : "Open Pravix"}
                  className={`animate-meta-in block w-full min-w-0 cursor-pointer text-left text-[15px] font-semibold leading-[1.35] text-white ${
                    track ? "hover:underline" : ""
                  }`}
                >
                  <FitText mode="auto" text={track ? shortTitle(track.title) : "Nothing playing"} full={track?.title} />
                </button>
                <button
                  key={trackId ? `${trackId}-a` : "a"}
                  type="button"
                  onClick={() => openInMain("artist")}
                  title={track ? "Go to artist" : "Open Pravix"}
                  className={`animate-meta-in block w-full min-w-0 cursor-pointer text-left text-[12px] leading-[1.4] text-white/60 ${
                    track ? "hover:text-white hover:underline" : ""
                  }`}
                >
                  <FitText mode="auto" text={track ? track.artist : ""} />
                </button>
              </div>

              <AnimatedEqualizer playing={playing} className="mx-1 shrink-0" />
              {likeButton("h-8 w-8", "h-[18px] w-[18px]")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
