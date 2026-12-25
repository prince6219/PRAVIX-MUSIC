/**
 * Pravix Music — Discord Rich Presence (Local IPC)
 *
 * Connects to the local Discord Desktop client via named pipe / Unix socket
 * to display Spotify-style "Listening to Pravix" status with song title,
 * artist, album art, live progress timestamps, and a "Download Pravix" button.
 *
 * Fails silently and never blocks playback if Discord is not installed or closed.
 */

import * as net from "net";
import * as crypto from "crypto";

/**
 * Create a Discord Application named "Pravix" at:
 * https://discord.com/developers/applications
 * and paste its Application ID (Client ID) here (or set PRAVIX_DISCORD_CLIENT_ID).
 */
export const DISCORD_RPC_CLIENT_ID = (process.env.PRAVIX_DISCORD_CLIENT_ID || "1580324907622076572").trim();

/** Public website / download URL shown on the "Download Pravix" Discord button. */
export const PRAVIX_RPC_DOWNLOAD_URL = (
  process.env.PRAVIX_WEBSITE_URL || "https://github.com/prince6219/Pravix/releases/latest"
).trim();

export interface DiscordPresenceTrack {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  art?: string;
  durationSec?: number;
  positionSec?: number;
  playing: boolean;
}

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

let socket: net.Socket | null = null;
let ready = false;
let connecting = false;
let lastConnectAttemptMs = 0;
let lastStateKey = "";
let pendingPayload: DiscordPresenceTrack | null | undefined = undefined;

function ipcPaths(): string[] {
  if (process.platform === "win32") {
    return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  }
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || "/tmp";
  return Array.from({ length: 10 }, (_, i) => `${base.replace(/\/$/, "")}/discord-ipc-${i}`);
}

function encodeFrame(op: number, data: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(data), "utf8");
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function safeStr(value: unknown, maxLen = 128): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(rem).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Build a Spotify-style Listening Rich Presence payload. */
export function buildDiscordActivityPayload(
  track: DiscordPresenceTrack | null,
  downloadUrl = PRAVIX_RPC_DOWNLOAD_URL,
  nowMs = Date.now()
): Record<string, unknown> | null {
  if (!track || !track.title?.trim()) return null;

  const title = safeStr(track.title, 128) || "Unknown Track";
  const artist = safeStr(track.artist, 120) || "Unknown Artist";
  const album = safeStr(track.album, 128);
  const artUrl =
    typeof track.art === "string" && /^https?:\/\//i.test(track.art.trim())
      ? track.art.trim().slice(0, 256)
      : "pravix_logo";

  const hasDuration = typeof track.durationSec === "number" && track.durationSec > 0;
  const durSec = hasDuration ? track.durationSec! : 0;
  const posSec = Math.max(0, hasDuration ? Math.min(durSec, track.positionSec ?? 0) : (track.positionSec ?? 0));

  let stateText: string;
  if (track.playing) {
    stateText = `by ${artist}`;
  } else if (hasDuration) {
    stateText = `Paused (${formatClock(posSec)} / ${formatClock(durSec)}) • ${artist}`;
  } else if (posSec > 0) {
    stateText = `Paused (${formatClock(posSec)}) • ${artist}`;
  } else {
    stateText = `Paused • ${artist}`;
  }

  const activity: Record<string, unknown> = {
    type: 2, // 2 = Listening (Spotify-style)
    details: title,
    state: safeStr(stateText, 128) || `by ${artist}`,
    assets: {
      large_image: artUrl,
      large_text: album || "Pravix Music",
    },
    instance: false,
  };

  if (track.playing) {
    const start = Math.floor(nowMs - posSec * 1000);
    if (hasDuration) {
      const end = Math.floor(nowMs + Math.max(1, durSec - posSec) * 1000);
      activity.timestamps = { start, end };
    } else {
      activity.timestamps = { start };
    }
  }

  if (/^https?:\/\//i.test(downloadUrl)) {
    activity.buttons = [
      {
        label: "Download Pravix",
        url: downloadUrl,
      },
    ];
  }

  return activity;
}

function teardownSocket(): void {
  ready = false;
  connecting = false;
  if (socket) {
    try {
      socket.removeAllListeners();
      socket.destroy();
    } catch {
      /* ignore */
    }
    socket = null;
  }
}

function sendActivity(track: DiscordPresenceTrack | null): void {
  if (!socket || !ready) return;
  const activity = buildDiscordActivityPayload(track);
  try {
    socket.write(
      encodeFrame(OP_FRAME, {
        cmd: "SET_ACTIVITY",
        args: {
          pid: process.pid,
          activity,
        },
        nonce: crypto.randomUUID(),
      })
    );
  } catch {
    teardownSocket();
  }
}

function tryConnect(index = 0): void {
  if (!DISCORD_RPC_CLIENT_ID) return;
  const paths = ipcPaths();
  if (index >= paths.length) {
    connecting = false;
    return;
  }

  const sock = net.createConnection(paths[index]);
  let buf = Buffer.alloc(0);

  sock.once("connect", () => {
    socket = sock;
    try {
      sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: DISCORD_RPC_CLIENT_ID }));
    } catch {
      teardownSocket();
    }
  });

  sock.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0);
      const len = buf.readInt32LE(4);
      if (buf.length < 8 + len) break;
      const bodyStr = buf.subarray(8, 8 + len).toString("utf8");
      buf = buf.subarray(8 + len);

      if (op === OP_CLOSE) {
        teardownSocket();
        return;
      }
      if (!ready && op === OP_FRAME) {
        try {
          const msg = JSON.parse(bodyStr);
          if (msg?.evt === "READY") {
            ready = true;
            connecting = false;
            if (pendingPayload !== undefined) {
              const latest = pendingPayload;
              pendingPayload = undefined;
              sendActivity(latest);
            }
          }
        } catch {
          /* ignore */
        }
      }
    }
  });

  sock.once("error", () => {
    try {
      sock.destroy();
    } catch {
      /* ignore */
    }
    if (!ready && socket !== sock) {
      tryConnect(index + 1);
    } else {
      teardownSocket();
    }
  });

  sock.once("close", () => {
    if (socket === sock) teardownSocket();
  });
}

export function updateDiscordPresence(track: DiscordPresenceTrack | null): void {
  if (!DISCORD_RPC_CLIENT_ID) return;

  const key = track
    ? `${track.id}|${track.playing ? 1 : 0}|${Math.round(track.positionSec ?? 0)}|${Math.round(track.durationSec ?? 0)}`
    : "clear";
  if (key === lastStateKey) return;
  lastStateKey = key;

  if (ready && socket) {
    sendActivity(track);
    return;
  }

  pendingPayload = track;
  const now = Date.now();
  if (!connecting && now - lastConnectAttemptMs > 15_000) {
    connecting = true;
    lastConnectAttemptMs = now;
    tryConnect(0);
  }
}

export function clearDiscordPresence(): void {
  lastStateKey = "clear";
  pendingPayload = undefined;
  if (ready && socket) {
    sendActivity(null);
  }
  teardownSocket();
}
