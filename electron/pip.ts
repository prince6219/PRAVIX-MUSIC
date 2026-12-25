/**
 * Native desktop-level miniplayer (PiP) window with intelligent screen-edge
 * docking, auto-collapse and hover-to-expand.
 *
 * Sizing:
 *   - Expanded overlay: Spotify-scale player (340×348) or compact bar (320×110).
 *   - Docked tab: Small rounded glassmorphism tab (44×116 vertical, 140×42 horizontal)
 *     attached to the screen edge.
 *
 * Mechanics:
 *   - Freely draggable when expanded. On release, snaps to the nearest edge
 *     (LEFT, RIGHT, TOP, BOTTOM) preserving relative position along that edge.
 *   - After docking, auto-collapses after a 1.5-second delay when the mouse leaves.
 *   - On mouse enter over the visible tab, smoothly expands into full view.
 *   - Supports all 4 edges, multiple monitors, and display disconnection fallbacks.
 *   - Electron window bounds physically match the collapsed tab when collapsed,
 *     ensuring zero click-blocking on the rest of the desktop.
 */
import { BrowserWindow, ipcMain, screen, type Display, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { pathToFileURL } from "url";
import * as path from "path";
import * as persist from "./persist";
import { appIconPath, applyPravixWindowIdentity } from "./app-icon";
import type { DockEdge, PipDockState } from "../src/pip/types";

export type { DockEdge, PipDockState };

const isDev = !!process.env.VITE_DEV_SERVER_URL;

type SenderEvent = IpcMainEvent | IpcMainInvokeEvent;
export function rendererUrl(isPip = false): string {
  const url = new URL(isDev && process.env.VITE_DEV_SERVER_URL
    ? process.env.VITE_DEV_SERVER_URL
    : pathToFileURL(path.join(__dirname, "../dist/index.html")).href);
  if (isPip) {
    if (isDev && !url.pathname.endsWith("/")) url.pathname += "/";
    url.search = "?window=pip";
  }
  return url.href;
}

export function isRendererUrl(candidate: string, isPip = false): boolean {
  try {
    const url = new URL(candidate);
    const expected = new URL(rendererUrl(isPip));
    url.hash = "";
    expected.hash = "";
    return url.href === expected.href;
  } catch { return false; }
}

export function isTrustedSender(event: SenderEvent, win: BrowserWindow | null, isPip = false): boolean {
  return !!event && !!win && !win.isDestroyed() && event.sender === win.webContents
    && !!event.senderFrame && event.senderFrame === win.webContents.mainFrame
    && isRendererUrl(event.senderFrame.url, isPip);
}

/** Installed before load; never let a privileged document become a remote page. */
export function restrictNavigation(win: BrowserWindow, isPip = false): void {
  win.webContents.on("will-navigate", (event, url) => {
    if (!isRendererUrl(url, isPip)) event.preventDefault();
  });
  win.webContents.on("will-redirect", (event, url) => {
    if (!isRendererUrl(url, isPip)) event.preventDefault();
  });
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame || !isRendererUrl(event.url, isPip)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}

export const PIP_DEFAULT_W = 340;
export const PIP_DEFAULT_H = 348;
export const PIP_BAR_W = 320;
export const PIP_BAR_H = 110;

/** Visible collapsed tab dimensions */
export const TAB_V_W = 44;   // Vertical tab width (left/right edges)
export const TAB_V_H = 116;  // Vertical tab height (left/right edges)
export const TAB_H_W = 140;  // Horizontal tab width (top/bottom edges)
export const TAB_H_H = 42;   // Horizontal tab height (top/bottom edges)

/** Collapse delay when mouse leaves the overlay (snappy 150ms auto-collapse) */
export const COLLAPSE_DELAY_MS = 150;
/** Native cursor polling interval (ms) */
const CURSOR_WATCH_MS = 80;
/** Debounce delay after drag before snapping to nearest edge (ms) */
const DRAG_SNAP_DEBOUNCE_MS = 220;

export interface PipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let pipWindow: BrowserWindow | null = null;
let getMainWindow: () => BrowserWindow | null = () => null;
let showMainWindow: () => void = () => undefined;

/** Current docking and collapse state */
let dockState: PipDockState = {
  edge: "right",
  offsetRatio: 0.35,
  displayId: 0,
  collapsed: true,
  compact: false,
};

let userCustomW = PIP_DEFAULT_W;
let userCustomH = PIP_DEFAULT_H;
let isUserInteracting = false;
let collapseTimer: ReturnType<typeof setTimeout> | null = null;
let moveSnapTimer: ReturnType<typeof setTimeout> | null = null;
let collapseSettleTimer: ReturnType<typeof setTimeout> | null = null;

let cursorWatch: ReturnType<typeof setInterval> | null = null;
let cursorInsideLast: boolean | null = null;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function bindMainWindowGetter(get: () => BrowserWindow | null, show: () => void): void {
  getMainWindow = get;
  showMainWindow = show;
}

function notifyMain(channel: string, payload?: unknown): void {
  const win = getMainWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function notifyPip(channel: string, payload?: unknown): void {
  if (pipWindow && !pipWindow.isDestroyed()) {
    pipWindow.webContents.send(channel, payload);
  }
}

/** Resolves display by ID, falling back to primary display if disconnected. */
function resolveDisplay(displayId?: number): Display {
  const all = screen.getAllDisplays();
  if (typeof displayId === "number" && displayId !== 0) {
    const found = all.find((d) => d.id === displayId);
    if (found) return found;
  }
  return screen.getPrimaryDisplay();
}

/** Calculates the expanded window rect snapped to the current edge. */
export function getExpandedRect(state: PipDockState, w?: number, h?: number): PipRect {
  const d = resolveDisplay(state.displayId);
  const wa = d.workArea;
  const width = state.compact ? PIP_BAR_W : clamp(w ?? userCustomW, 260, 580);
  const height = state.compact ? PIP_BAR_H : clamp(h ?? userCustomH, 110, 580);
  const ratio = clamp(state.offsetRatio, 0, 1);

  let x = wa.x;
  let y = wa.y;

  switch (state.edge) {
    case "left":
      x = wa.x;
      y = Math.round(wa.y + ratio * Math.max(0, wa.height - height));
      break;
    case "right":
      x = wa.x + wa.width - width;
      y = Math.round(wa.y + ratio * Math.max(0, wa.height - height));
      break;
    case "top":
      x = Math.round(wa.x + ratio * Math.max(0, wa.width - width));
      y = wa.y;
      break;
    case "bottom":
      x = Math.round(wa.x + ratio * Math.max(0, wa.width - width));
      y = wa.y + wa.height - height;
      break;
  }

  return {
    x: clamp(x, wa.x, Math.max(wa.x, wa.x + wa.width - width)),
    y: clamp(y, wa.y, Math.max(wa.y, wa.y + wa.height - height)),
    w: width,
    h: height,
  };
}

/** Calculates the collapsed tab rect attached to the current edge. */
export function getTabRect(state: PipDockState, expRect?: PipRect): PipRect {
  const d = resolveDisplay(state.displayId);
  const wa = d.workArea;
  const exp = expRect ?? getExpandedRect(state);

  switch (state.edge) {
    case "left": {
      const tabY = clamp(
        Math.round(exp.y + (exp.h - TAB_V_H) / 2),
        wa.y,
        Math.max(wa.y, wa.y + wa.height - TAB_V_H)
      );
      return { x: wa.x, y: tabY, w: TAB_V_W, h: TAB_V_H };
    }
    case "right": {
      const tabY = clamp(
        Math.round(exp.y + (exp.h - TAB_V_H) / 2),
        wa.y,
        Math.max(wa.y, wa.y + wa.height - TAB_V_H)
      );
      return { x: wa.x + wa.width - TAB_V_W, y: tabY, w: TAB_V_W, h: TAB_V_H };
    }
    case "top": {
      const tabX = clamp(
        Math.round(exp.x + (exp.w - TAB_H_W) / 2),
        wa.x,
        Math.max(wa.x, wa.x + wa.width - TAB_H_W)
      );
      return { x: tabX, y: wa.y, w: TAB_H_W, h: TAB_H_H };
    }
    case "bottom": {
      const tabX = clamp(
        Math.round(exp.x + (exp.w - TAB_H_W) / 2),
        wa.x,
        Math.max(wa.x, wa.x + wa.width - TAB_H_W)
      );
      return { x: tabX, y: wa.y + wa.height - TAB_H_H, w: TAB_H_W, h: TAB_H_H };
    }
  }
}

/** Read persisted dock state or initialize sane defaults. */
function readSavedDock(): PipDockState {
  const saved = persist.readData("pip-dock") as Partial<PipDockState> & { width?: number; height?: number } | null;
  const edge: DockEdge =
    saved?.edge === "left" || saved?.edge === "top" || saved?.edge === "bottom" || saved?.edge === "right"
      ? saved.edge
      : "right";
  const offsetRatio = typeof saved?.offsetRatio === "number" && Number.isFinite(saved.offsetRatio)
    ? clamp(saved.offsetRatio, 0, 1)
    : 0.35;
  const allDisplays = screen.getAllDisplays();
  const validDisplay = typeof saved?.displayId === "number" && allDisplays.some((d) => d.id === saved.displayId);
  const displayId = validDisplay ? (saved.displayId as number) : screen.getPrimaryDisplay().id;
  const compact = saved?.compact === true;
  if (typeof saved?.width === "number" && saved.width >= 260) userCustomW = saved.width;
  if (typeof saved?.height === "number" && saved.height >= 110) userCustomH = saved.height;

  return {
    edge,
    offsetRatio,
    displayId,
    collapsed: saved?.collapsed !== false, // default to collapsed
    compact,
  };
}

export function savePipRect(): void {
  try {
    persist.writeDataSync("pip-dock", {
      ...dockState,
      width: userCustomW,
      height: userCustomH,
    });
  } catch (err) {
    console.warn("[pravix] pip-dock save failed:", err);
  }
}

/** Snaps the window to the nearest edge of its current display. */
function snapToNearestEdge(bounds: PipRect): void {
  if (!pipWindow || pipWindow.isDestroyed()) return;

  const currentDisplay = screen.getDisplayMatching({
    x: bounds.x,
    y: bounds.y,
    width: bounds.w,
    height: bounds.h,
  });
  const wa = currentDisplay.workArea;

  // Calculate distances from bounds to each of the 4 edges of workArea
  const distLeft = Math.abs(bounds.x - wa.x);
  const distRight = Math.abs((wa.x + wa.width) - (bounds.x + bounds.w));
  const distTop = Math.abs(bounds.y - wa.y);
  const distBottom = Math.abs((wa.y + wa.height) - (bounds.y + bounds.h));

  const min = Math.min(distLeft, distRight, distTop, distBottom);
  let edge: DockEdge = "right";
  let offsetRatio = 0.35;

  if (min === distLeft) {
    edge = "left";
    const maxSpanY = Math.max(1, wa.height - bounds.h);
    offsetRatio = clamp((bounds.y - wa.y) / maxSpanY, 0, 1);
  } else if (min === distRight) {
    edge = "right";
    const maxSpanY = Math.max(1, wa.height - bounds.h);
    offsetRatio = clamp((bounds.y - wa.y) / maxSpanY, 0, 1);
  } else if (min === distTop) {
    edge = "top";
    const maxSpanX = Math.max(1, wa.width - bounds.w);
    offsetRatio = clamp((bounds.x - wa.x) / maxSpanX, 0, 1);
  } else {
    edge = "bottom";
    const maxSpanX = Math.max(1, wa.width - bounds.w);
    offsetRatio = clamp((bounds.x - wa.x) / maxSpanX, 0, 1);
  }

  dockState = {
    ...dockState,
    edge,
    offsetRatio,
    displayId: currentDisplay.id,
    collapsed: false, // snaps in expanded state first
  };

  const expRect = getExpandedRect(dockState, bounds.w, bounds.h);
  pipWindow.setBounds({
    x: expRect.x,
    y: expRect.y,
    width: expRect.w,
    height: expRect.h,
  });

  notifyPip("pip:dock-state", dockState);
  savePipRect();

  // If the mouse is already outside after releasing the drag, start auto-collapse
  const p = screen.getCursorScreenPoint();
  const inside = p.x >= expRect.x && p.x < expRect.x + expRect.w && p.y >= expRect.y && p.y < expRect.y + expRect.h;
  if (!inside && !isUserInteracting) {
    scheduleCollapse(COLLAPSE_DELAY_MS);
  }
}

/** Cancel any pending collapse timer. */
export function cancelCollapseTimer(): void {
  if (collapseTimer) {
    clearTimeout(collapseTimer);
    collapseTimer = null;
  }
}

/** Smoothly expand the overlay into view. */
export function expandOverlay(): void {
  cancelCollapseTimer();
  if (collapseSettleTimer) {
    clearTimeout(collapseSettleTimer);
    collapseSettleTimer = null;
  }
  if (!pipWindow || pipWindow.isDestroyed()) return;

  const wasCollapsed = dockState.collapsed;
  dockState.collapsed = false;

  const expRect = getExpandedRect(dockState);
  // Expand window bounds immediately so the HTML canvas has room to slide in
  pipWindow.setBounds({
    x: expRect.x,
    y: expRect.y,
    width: expRect.w,
    height: expRect.h,
  });

  notifyPip("pip:dock-state", dockState);
  if (wasCollapsed) {
    savePipRect();
  }
}

/** Schedule auto-collapse after delayMs (defaults to 1.5s). */
export function scheduleCollapse(delayMs = COLLAPSE_DELAY_MS): void {
  cancelCollapseTimer();
  if (!pipWindow || pipWindow.isDestroyed() || dockState.collapsed || isUserInteracting) return;

  collapseTimer = setTimeout(() => {
    collapseTimer = null;
    if (!pipWindow || pipWindow.isDestroyed() || dockState.collapsed || isUserInteracting) return;

    // Double check cursor position
    const p = screen.getCursorScreenPoint();
    const b = pipWindow.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (inside) return; // Cursor came back, do not collapse

    // Signal renderer to slide out
    dockState.collapsed = true;
    notifyPip("pip:dock-state", dockState);

    // Fallback timer to physically resize window if renderer event is delayed
    if (collapseSettleTimer) clearTimeout(collapseSettleTimer);
    collapseSettleTimer = setTimeout(() => {
      collapseSettleTimer = null;
      applyCollapsedTabBounds();
    }, 280);
  }, delayMs);
}

/** Resize the native BrowserWindow to only the small docked tab. */
export function applyCollapsedTabBounds(): void {
  if (collapseSettleTimer) {
    clearTimeout(collapseSettleTimer);
    collapseSettleTimer = null;
  }
  if (!pipWindow || pipWindow.isDestroyed() || !dockState.collapsed) return;
  const tabRect = getTabRect(dockState);
  pipWindow.setBounds({
    x: tabRect.x,
    y: tabRect.y,
    width: tabRect.w,
    height: tabRect.h,
  });
  savePipRect();
}

function stopCursorWatch(): void {
  if (cursorWatch) {
    clearInterval(cursorWatch);
    cursorWatch = null;
  }
  cursorInsideLast = null;
}

function startCursorWatch(): void {
  stopCursorWatch();
  cursorWatch = setInterval(() => {
    if (!pipWindow || pipWindow.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = pipWindow.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;

    if (inside !== cursorInsideLast) {
      cursorInsideLast = inside;
      notifyPip("pip:cursor-inside", inside);

      if (inside) {
        // Hover-to-expand: if collapsed, expand immediately on hover
        if (dockState.collapsed) {
          expandOverlay();
        } else {
          cancelCollapseTimer();
        }
      } else {
        // Mouse left overlay: start 1.5-second collapse delay
        if (!dockState.collapsed && !isUserInteracting) {
          scheduleCollapse(COLLAPSE_DELAY_MS);
        }
      }
    }
  }, CURSOR_WATCH_MS);
}

function loadInto(win: BrowserWindow): void {
  const fail = (err: unknown): void => {
    console.warn("[pravix] miniplayer failed to load:", err instanceof Error ? err.message : err);
    if (pipWindow === win) closePip();
  };
  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    const base = process.env.VITE_DEV_SERVER_URL;
    win.loadURL(`${base.endsWith("/") ? base : `${base}/`}?window=pip`).catch(fail);
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"), { query: { window: "pip" } }).catch(fail);
  }
}

export function isPipOpen(): boolean {
  return !!pipWindow && !pipWindow.isDestroyed();
}

function isPipShown(): boolean {
  return isPipOpen() && !pipWindow?.isMinimized();
}

let displayListenersAttached = false;
function attachDisplayListeners(): void {
  if (displayListenersAttached) return;
  displayListenersAttached = true;

  screen.on("display-removed", (_event, oldDisplay) => {
    if (dockState.displayId === oldDisplay.id) {
      dockState.displayId = screen.getPrimaryDisplay().id;
      if (pipWindow && !pipWindow.isDestroyed()) {
        const rect = dockState.collapsed ? getTabRect(dockState) : getExpandedRect(dockState);
        pipWindow.setBounds(rect);
        notifyPip("pip:dock-state", dockState);
        savePipRect();
      }
    }
  });

  screen.on("display-metrics-changed", () => {
    if (pipWindow && !pipWindow.isDestroyed()) {
      const rect = dockState.collapsed ? getTabRect(dockState) : getExpandedRect(dockState);
      pipWindow.setBounds(rect);
      notifyPip("pip:dock-state", dockState);
    }
  });
}

export function openPip(): void {
  if (isPipOpen()) {
    if (pipWindow?.isMinimized()) pipWindow.restore();
    pipWindow?.showInactive();
    return;
  }

  attachDisplayListeners();
  dockState = readSavedDock();
  const initRect = dockState.collapsed ? getTabRect(dockState) : getExpandedRect(dockState);

  pipWindow = new BrowserWindow({
    width: initRect.w,
    height: initRect.h,
    x: initRect.x,
    y: initRect.y,
    minWidth: 32,
    minHeight: 32,
    maxWidth: 600,
    maxHeight: 600,
    frame: false,
    show: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: true,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    alwaysOnTop: true,
    icon: appIconPath(),
    hasShadow: false,
    title: "Pravix Music Overlay",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  applyPravixWindowIdentity(pipWindow);

  pipWindow.setAlwaysOnTop(true, "floating");
  restrictNavigation(pipWindow, true);
  loadInto(pipWindow);

  pipWindow.once("ready-to-show", () => {
    if (!pipWindow || pipWindow.isDestroyed()) return;
    pipWindow.showInactive();
    startCursorWatch();
    notifyMain("pip:open-changed", true);
    notifyMain("pip:need-state");
    notifyPip("pip:dock-state", dockState);

    setTimeout(() => {
      if (pipWindow && !pipWindow.isDestroyed()) {
        notifyMain("pip:need-state");
        notifyPip("pip:dock-state", dockState);
      }
    }, 450);
  });

  // Track window moves to detect edge-docking release
  pipWindow.on("moved", () => {
    if (!pipWindow || pipWindow.isDestroyed() || dockState.collapsed) return;
    if (moveSnapTimer) clearTimeout(moveSnapTimer);
    moveSnapTimer = setTimeout(() => {
      moveSnapTimer = null;
      if (!pipWindow || pipWindow.isDestroyed() || dockState.collapsed) return;
      const b = pipWindow.getBounds();
      userCustomW = b.width;
      userCustomH = b.height;
      snapToNearestEdge({ x: b.x, y: b.y, w: b.width, h: b.height });
    }, DRAG_SNAP_DEBOUNCE_MS);
  });

  pipWindow.on("resized", () => {
    if (!pipWindow || pipWindow.isDestroyed() || dockState.collapsed) return;
    const b = pipWindow.getBounds();
    if (!dockState.compact) {
      userCustomW = b.width;
      userCustomH = b.height;
    }
  });

  pipWindow.on("close", savePipRect);
  pipWindow.on("page-title-updated", (event) => event.preventDefault());
  pipWindow.on("minimize", () => notifyMain("pip:open-changed", false));
  pipWindow.on("restore", () => notifyMain("pip:open-changed", true));
  pipWindow.on("focus", () => {
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.webContents.focus();
  });
  pipWindow.on("closed", () => {
    stopCursorWatch();
    cancelCollapseTimer();
    savePipRect();
    pipWindow = null;
    notifyMain("pip:open-changed", false);
  });
}

export function closePip(): void {
  savePipRect();
  if (!isPipOpen()) return;
  const win = pipWindow;
  pipWindow = null;
  stopCursorWatch();
  cancelCollapseTimer();
  win?.destroy();
  notifyMain("pip:open-changed", false);
}

export function setPipCompact(on: boolean): void {
  if (!pipWindow || pipWindow.isDestroyed() || on === dockState.compact) return;
  dockState.compact = on;

  if (!dockState.collapsed) {
    const expRect = getExpandedRect(dockState);
    pipWindow.setBounds({
      x: expRect.x,
      y: expRect.y,
      width: expRect.w,
      height: expRect.h,
    });
  }
  notifyPip("pip:dock-state", dockState);
  savePipRect();
}

export function togglePip(): boolean {
  if (isPipShown()) closePip();
  else openPip();
  return isPipShown();
}

export function registerPipIpc(): void {
  const fromPip = (event: SenderEvent): boolean => isTrustedSender(event, pipWindow, true);
  const fromEither = (event: SenderEvent): boolean => fromPip(event) || isTrustedSender(event, getMainWindow());

  ipcMain.handle("pip:toggle", (event) => { if (fromEither(event)) return togglePip(); });
  ipcMain.handle("pip:isOpen", (event) => (fromEither(event) ? isPipShown() : false));
  ipcMain.on("pip:close", (event) => { if (fromPip(event)) closePip(); });
  ipcMain.on("pip:minimize", (event) => {
    if (!fromPip(event)) return;
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.minimize();
  });
  ipcMain.on("pip:show-main", (event) => {
    if (fromPip(event)) showMainWindow();
  });
  ipcMain.on("pip:compact", (event, on: unknown) => {
    if (fromPip(event)) setPipCompact(on === true);
  });
  ipcMain.on("pip:state", (event, snapshot: unknown) => {
    if (!isTrustedSender(event, getMainWindow())) return;
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.webContents.send("pip:state", snapshot);
  });
  ipcMain.on("pip:command", (event, command: unknown) => {
    if (!fromPip(event)) return;
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send("pip:command", command);
  });

  // Edge docking and auto-collapse handlers
  ipcMain.on("pip:expand", (event) => {
    if (fromPip(event)) expandOverlay();
  });
  ipcMain.on("pip:collapse", (event, delayMs: unknown) => {
    if (fromPip(event)) {
      const ms = typeof delayMs === "number" && delayMs >= 0 ? delayMs : COLLAPSE_DELAY_MS;
      scheduleCollapse(ms);
    }
  });
  ipcMain.on("pip:collapse-done", (event) => {
    if (fromPip(event)) applyCollapsedTabBounds();
  });
  ipcMain.on("pip:interacting", (event, interacting: unknown) => {
    if (!fromPip(event)) return;
    isUserInteracting = interacting === true;
    if (isUserInteracting) {
      cancelCollapseTimer();
    } else if (cursorInsideLast === false && !dockState.collapsed) {
      scheduleCollapse(COLLAPSE_DELAY_MS);
    }
  });
  ipcMain.on("pip:set-dock-edge", (event, edge: unknown) => {
    if (!fromPip(event)) return;
    if (edge === "left" || edge === "right" || edge === "top" || edge === "bottom") {
      dockState.edge = edge;
      const rect = dockState.collapsed ? getTabRect(dockState) : getExpandedRect(dockState);
      pipWindow?.setBounds(rect);
      notifyPip("pip:dock-state", dockState);
      savePipRect();
    }
  });
}
