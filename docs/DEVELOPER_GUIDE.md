# Pravix Developer Guide & Contributor Runbook

This document serves as the primary technical guide for human developers and **AI agents** maintaining or extending the Pravix codebase.

---

## 1. Prerequisites & Environment Setup

* **Operating System:** Windows 10 or 11 (64-bit recommended).
* **Node.js:** v20.x or v22.x LTS.
* **Package Manager:** `npm` (v10+).
* **Build Tools:** Visual Studio C++ Build Tools or Windows SDK (required for compiling native Electron modules like `@electric-sql/pglite` and `@resvg/resvg-js`).

### Installation
Clone the repository and install dependencies:
```powershell
git clone https://github.com/prince6219/Pravix.git
cd Pravix
npm install
```

---

## 2. NPM Scripts Reference

| Command | Purpose | When to Use |
|---|---|---|
| `npm run dev` | Starts Vite dev server + Electron main process concurrently | Active local development |
| `npm run typecheck` | Runs `tsc --noEmit` across `src/` and `electron/` | Pre-commit / verification step |
| `npm run build` | Runs typecheck, compiles Electron bundles (`esbuild`), and builds Vite UI (`vite build`) | Pre-packaging build step |
| `npm run dist:win` | Builds full production Windows NSIS installer (`release/Pravix-Setup.exe`) | Producing client release binaries |
| `npm run test` | Runs the full Node.js test suite across all subsystems in `tests/` | Verifying unit logic |
| `npm run test:premium` | Tests Launch offer pricing, Razorpay verification, and PGlite migrations | Testing payments & billing |
| `npm run icons:thumbar` | Generates Windows taskbar thumbnail control icons | Updating media control assets |

---

## 3. Directory Layout & Module Ownership

```
E:\Music app\
├── electron/                  # Electron Main Process & Native Bridges
│   ├── main.ts                # Application lifecycle, IPC router, window creation
│   ├── preload.ts             # contextBridge typed IPC boundary
│   ├── pip.ts                 # Floating overlay geometry, screen-edge snap physics
│   ├── audio-format.ts        # Codec detection, m4a/opus/aac tag parsers
│   ├── audit-logger.ts        # PC username detection, hardware fingerprinting, blacklist, webhooks
│   ├── leaderboard.ts         # Listening competition XP engine & anti-bot filtering
│   ├── premium.ts             # Lifetime VIP pricing, launch offer timers, order review
│   ├── razorpay.ts            # Razorpay HMAC-SHA256 checkout window & verification
│   ├── stream-proxy.ts        # Loopback audio chunking proxy
│   ├── updater.ts             # GitHub releases auto-updater integration
│   └── persist.ts             # Safe atomic JSON disk storage
│
├── src/                       # React 18 Renderer Process
│   ├── App.tsx                # Main UI root layout & routing
│   ├── pip/PipApp.tsx         # Dedicated PiP overlay window UI (Docked Tab & Player)
│   ├── components/            # Reusable UI components (TopBar, PlayerBar, AdminLaunchDashboard)
│   ├── lib/                   # Core client logic (audio.ts dual-deck engine, format, session)
│   ├── stores/                # Zustand state stores (player, settings, library, premium, ui)
│   └── views/                 # Top-level views (Explore, Search, Library, Lyrics, Settings)
│
├── docs/                      # Architectural & System Documentation
├── tests/                     # Automated test suites (*.test.mjs)
├── supabase/migrations/       # Cloud database schemas & RPC procedures
└── release/                   # Compiled Windows installers and latest.yml
```

---

## 4. Critical Guidelines for AI Agents

When modifying or extending Pravix, any AI agent **must adhere strictly to the following architectural rules**:

1. **Audio Playback Invariance:**
   * Never modify audio deck logic (`src/lib/audio.ts`) in a way that introduces audible stutter, pauses, or race conditions during track changes.
   * Crossfade timers must cleanly resolve without leaking active Web Audio `GainNode` instances.
2. **Strict Typed IPC Contract:**
   * Whenever adding an IPC handler in `electron/main.ts`, always add the corresponding typed method in `electron/preload.ts` under `pravixApi`.
   * Never expose raw `ipcRenderer` or Node primitives directly to renderer files.
3. **Floating Overlay Bounds & WorkArea Safety:**
   * When editing `electron/pip.ts` or `src/pip/PipApp.tsx`, always clamp coordinates within `display.workArea`.
   * Never create transparent, invisible BrowserWindow areas that block mouse clicks on underlying OS windows.
   * Animated equalizer bars must always use CSS `transform: scaleY()` with `transform-origin: bottom` on solid HTML elements to prevent SVG height rendering drops.
4. **Handling Windows File Locking (`EPERM`):**
   * If `electron-builder` fails with `Access is denied` or `EPERM: remove chrome_100_percent.pak`, it indicates an instance of `Pravix.exe` is currently running.
   * Stop the running process (`Stop-Process -Name Pravix* -Force`) before rebuilding.
5. **Admin Access Restrictions:**
   * Admin actions (updating launch pricing, approving UPI payments, blacklisting devices) must remain strictly restricted to authorized administrator identities (`prince.kumar.dev.in@gmail.com`).
