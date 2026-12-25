import fs from "fs";
import path from "path";
import { app, type BrowserWindow } from "electron";

/**
 * Resolve the Pravix app icon path on disk.
 * Prefers the unpacked `app.asar.unpacked/build/` path in packaged builds so
 * Windows native Tray/BrowserWindow APIs always read a real `.ico` file.
 */
export function appIconPath(): string | undefined {
  const name = process.platform === "win32" ? "icon.ico" : "icon.png";
  const candidates = [
    typeof process.resourcesPath === "string"
      ? path.join(process.resourcesPath, "app.asar.unpacked", "build", name)
      : "",
    path.join(__dirname, "..", "build", name),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/**
 * Force Windows taskbar identity ("Pravix" + icon.ico) on any BrowserWindow
 * so even dev runs (`electron .`) or child windows never show "Electron".
 */
export function applyPravixWindowIdentity(win: BrowserWindow): void {
  const icon = appIconPath();
  if (icon) {
    try {
      win.setIcon(icon);
    } catch {
      /* ignore */
    }
  }
  if (process.platform === "win32" && !app.isPackaged) {
    try {
      win.setAppDetails({
        appId: "com.pravix.music",
        relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
        relaunchDisplayName: "Pravix",
        ...(icon ? { appIconPath: icon } : {}),
      });
    } catch {
      /* ignore */
    }
  }
}
