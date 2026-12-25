/**
 * Updates. The installed app asks GitHub for Pravix's newest release at launch, every six hours and
 * on "Check for updates", and says so when there's one: a button in the top bar, Settings › About,
 * and, once per version, a system notification.
 *
 * Windows installs it from there with electron-updater, which reads the release's latest.yml: Update
 * downloads it, Restart to update installs it and opens Pravix again. Nothing installs without that
 * click (an install on quit can be cut off half way by a shutdown, as ZCode found).
 *
 * A Mac can't install in place: macOS refuses an update to an app that isn't signed with an Apple
 * Developer ID, and Pravix's Mac builds are signed ad hoc. There, and whenever a Windows install
 * fails, Download opens GitHub Releases instead.
 *
 * The release check reads where github.com/…/releases/latest redirects to: no API, so no rate limit.
 * A dev run checks only with PRAVIX_UPDATE_TEST_VERSION set, and pretends to be that version.
 */
import { app, dialog, Notification, shell } from "electron";
import * as fs from "fs";
import * as path from "path";
import * as persist from "./persist";

const RELEASES = "https://github.com/prince6219/Pravix/releases";
export const DOWNLOAD_PAGE = "https://github.com/prince6219/Pravix/releases/latest";
const FIRST_CHECK_MS = 1_000; // Check 1 second after app starts
const CHECK_EVERY_MS = 5 * 60 * 1000; // Re-check every 5 minutes at runtime
const FOCUS_THROTTLE_MS = 60 * 1000; // Check on window focus at most once per minute

export type UpdateStatus = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
export interface UpdateState {
  status: UpdateStatus;
  /** the version running now */
  current: string;
  /** the newer version, once one is found */
  version?: string;
  /** download progress, 0–100 */
  percent?: number;
  /** what went wrong, in words */
  error?: string;
  /** this app installs updates itself (installed on Windows); elsewhere Download opens the website */
  installs: boolean;
}

/* ---------------- versions (pure; exported for tests) ---------------- */

const parts = (v: string): number[] | null => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
};

/** `tag` as a version when it's ahead of `current` ("v1.2.0" over "1.1.9" → "1.2.0"), else null. */
export function newerVersion(tag: string, current: string): string | null {
  const a = parts(tag);
  const b = parts(current);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? a.join(".") : null;
  return null;
}

/** The tag GitHub's /releases/latest redirects to (".../releases/tag/v1.2.0"), or null. */
export function tagFromLocation(location: string | null): string | null {
  const m = /\/releases\/tag\/([^/?#]+)\/?$/.exec(location ?? "");
  return m ? decodeURIComponent(m[1]) : null;
}

/* ---------------- state ---------------- */

const testVersion = (): string | undefined => (app.isPackaged ? undefined : process.env.PRAVIX_UPDATE_TEST_VERSION);
const enabled = (): boolean => app.isPackaged || !!testVersion();

let state: UpdateState = { status: "idle", current: "", installs: false };
let publish: (s: UpdateState) => void = () => undefined;
let openAbout: () => void = () => undefined;
let prepareForInstall: (() => Promise<void>) | null = null;

function set(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch };
  publish(state);
}

export function updateState(): UpdateState {
  return state;
}

/** Once per version, ever: a system notification, so an update shows while Pravix sits in the tray. */
function notifyOnce(version: string): void {
  const saved = persist.readData("updates") as { notified?: unknown } | null;
  if (saved?.notified === version || !Notification.isSupported()) return;
  void persist.writeData("updates", { notified: version }).catch(() => undefined);
  const note = new Notification({
    title: `Pravix ${version} is available`,
    body: state.installs ? "Click to update." : "Click to download it.",
  });
  note.on("click", () => openAbout());
  note.show();
}

let checking: Promise<void> | null = null;
let lastCheckAt = 0;

/** Ask GitHub. An automatic check stays quiet: no "checking", no error, a notification when it finds one. */
export function checkForUpdates(auto = false): Promise<void> {
  if (!enabled()) {
    if (!auto) set({ status: "error", error: "Updates are checked in the installed app." });
    return Promise.resolve();
  }
  // One found and downloading or downloaded: nothing to ask until it's installed.
  if (state.status === "downloading" || state.status === "ready") return Promise.resolve();
  lastCheckAt = Date.now();
  checking ??= (async () => {
    const before = state;
    if (!auto) set({ status: "checking", error: undefined });
    try {
      const res = await fetch(`${RELEASES}/latest`, {
        redirect: "manual",
        headers: { "User-Agent": `Pravix/${state.current}` },
        signal: AbortSignal.timeout(15_000),
      });
      const tag = tagFromLocation(res.headers.get("location"));
      if (!tag) throw new Error(`GitHub answered ${res.status}`);
      const version = newerVersion(tag, state.current);
      if (!version) {
        set({ status: "current", version: undefined, percent: undefined, error: undefined });
        return;
      }
      set({ status: "available", version, percent: undefined, error: undefined });
      if (auto) notifyOnce(version);
    } catch (err) {
      if (auto) set({ status: before.status === "checking" ? "idle" : before.status });
      else set({ status: "error", error: `Couldn't reach GitHub (${err instanceof Error ? err.message : String(err)}).` });
    }
  })().finally(() => (checking = null));
  return checking;
}

/* ---------------- installing (Windows) ---------------- */

type Updater = (typeof import("electron-updater"))["autoUpdater"];
let updater: Updater | null = null;

async function nsis(): Promise<Updater> {
  if (updater) return updater;
  const { autoUpdater } = await import("electron-updater");
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on("download-progress", (p: { percent: number }) => {
    if (state.status === "downloading") set({ percent: Math.min(99, Math.floor(p.percent)) });
  });
  updater = autoUpdater;
  return autoUpdater;
}

async function downloadFileToPath(
  url: string,
  destPath: string,
  onProgress?: (percent: number) => void
): Promise<boolean> {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": `Pravix/${state.current || "1.0"}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (res.status === 404) return false;
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

  const total = Number(res.headers.get("content-length") || 0);
  const tempPath = `${destPath}.part`;
  const writer = fs.createWriteStream(tempPath);
  let received = 0;

  try {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (!writer.write(value)) {
          await new Promise<void>((resolve) => writer.once("drain", resolve));
        }
        if (total > 0 && onProgress) {
          onProgress(Math.min(99, Math.floor((received / total) * 100)));
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.on("error", reject);
      writer.end(() => resolve());
    });
    fs.renameSync(tempPath, destPath);
    return true;
  } catch (err) {
    writer.destroy();
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/** Update: download Uninstall-Pravix.exe & Pravix-Setup.exe directly to Desktop and show instructions popup. */
export async function installUpdate(): Promise<void> {
  if (state.status === "ready") return restartToUpdate();
  if (state.status === "downloading" || !state.version) return;
  if (!state.installs || state.status === "error") {
    void shell.openExternal(DOWNLOAD_PAGE);
    return;
  }
  set({ status: "downloading", percent: 0, error: undefined });
  try {
    const desktopDir = app.getPath("desktop");
    const tag = `v${state.version}`;
    const baseUrl = `${RELEASES}/download/${encodeURIComponent(tag)}`;

    const uninstallDest = path.join(desktopDir, "Uninstall-Pravix.exe");
    const setupDest = path.join(desktopDir, "Pravix-Setup.exe");

    const hasUninstaller = await downloadFileToPath(`${baseUrl}/Uninstall-Pravix.exe`, uninstallDest);
    const hasSetup = await downloadFileToPath(`${baseUrl}/Pravix-Setup.exe`, setupDest, (pct) => {
      set({ percent: pct });
    });
    if (!hasSetup) throw new Error("Pravix-Setup.exe not found in release");

    set({ status: "available", percent: 100, error: undefined });

    const instructions = hasUninstaller
      ? `Dono files aapke Desktop par download ho gayi hain:\n\n1. Uninstall-Pravix.exe\n2. Pravix-Setup.exe\n\nInstall karne ka tarika:\nStep 1: Pehle Desktop par 'Uninstall-Pravix.exe' double-click karke purana version hatayein.\nStep 2: Uske baad 'Pravix-Setup.exe' double-click karke naya version (v${state.version}) install karein.`
      : `Pravix-Setup.exe (v${state.version}) aapke Desktop par download ho gaya hai.\n\nInstall karne ka tarika:\nStep 1: Windows Settings -> Apps se purana Pravix uninstall karein.\nStep 2: Desktop par rakha 'Pravix-Setup.exe' double-click karke install karein.`;

    const choice = await dialog.showMessageBox({
      type: "info",
      title: `Pravix v${state.version} Update Ready`,
      message: "Update Desktop par download ho gaya hai!",
      detail: instructions,
      buttons: ["Open Desktop", "OK"],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) {
      void shell.openPath(desktopDir);
    }
  } catch (err) {
    console.warn("[pravix] update:", err instanceof Error ? err.message : err);
    set({ status: "error", percent: undefined, error: "The update couldn't download. Download it from GitHub instead." });
  }
}

/** Restart to update: drain writes first, then let electron-updater quit & run the installer cleanly. */
export async function restartToUpdate(): Promise<void> {
  if (state.status !== "ready" || !updater) return;
  try {
    await prepareForInstall?.();
  } catch {
    /* never block install */
  }
  updater.quitAndInstall(true, true);
}

/**
 * Start checking: soon after launch, then every five minutes. `send` carries each change to the window;
 * `about` brings the window up on Settings › About (a click on the notification).
 */
export function startUpdates(send: (s: UpdateState) => void, about: () => void, beforeInstall?: () => Promise<void>): void {
  state = { status: "idle", current: testVersion() ?? app.getVersion(), installs: process.platform === "win32" && app.isPackaged };
  publish = send;
  openAbout = about;
  prepareForInstall = beforeInstall ?? null;
  if (!enabled()) return;
  setTimeout(() => void checkForUpdates(true), FIRST_CHECK_MS).unref();
  setInterval(() => void checkForUpdates(true), CHECK_EVERY_MS).unref();
}

/** Quietly check on window focus/restore when at least 60s have passed since the last check. */
export function checkUpdatesIfStale(): void {
  if (!enabled()) return;
  if (Date.now() - lastCheckAt < FOCUS_THROTTLE_MS) return;
  void checkForUpdates(true);
}
