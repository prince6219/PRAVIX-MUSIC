/** Typed access to the preload bridge, with a friendly error in plain-browser dev. */
import type { PravixApi, ByTuneApi } from "../../electron/preload";
import { ensureMobileBridge } from "./mobileBridge";

declare global {
  interface Window {
    pravix?: PravixApi;
    bytune?: PravixApi;
  }
}

export function hasBridge(): boolean {
  if (typeof window === "undefined") return false;
  if (!(window.pravix || window.bytune)) {
    ensureMobileBridge();
  }
  return !!(window.pravix || window.bytune);
}

export function requireBridge(): PravixApi {
  if (typeof window !== "undefined" && !(window.pravix || window.bytune)) {
    ensureMobileBridge();
  }
  const b = typeof window !== "undefined" ? (window.pravix || window.bytune) : undefined;
  if (!b) {
    throw new Error("Not running inside the Pravix desktop shell.");
  }
  return b;
}
