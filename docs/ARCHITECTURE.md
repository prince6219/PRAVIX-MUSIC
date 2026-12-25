# Pravix Architecture & System Design

This document details the complete technical architecture of **Pravix Desktop Music Player**, including process boundaries, IPC bridge contracts, state management, storage layers, and data flow.

---

## 1. High-Level Architecture Overview

Pravix is built on **Electron**, **React 18**, **TypeScript**, and **Vite**, using a multi-process model designed for ultra-low latency audio playback, native Windows integration, and intelligent screen-edge docking.

```mermaid
flowchart TD
    subgraph Host["Host Operating System (Windows 10/11)"]
        OS_Audio["WASAPI / Windows Audio Engine"]
        OS_SMTC["Windows System Media Transport Controls (SMTC)"]
        OS_Tray["Windows Taskbar & Notification Area (Tray)"]
        OS_Screen["Display WorkAreas & DPI Scaling"]
    end

    subgraph MainProcess["Electron Main Process (Node.js)"]
        Main["main.ts (Window Manager & App Lifecycle)"]
        PipManager["pip.ts (Docking Overlay & Coordinate Physics)"]
        AudioStream["stream-proxy.ts & ytm.ts (Audio Resolver & Rotation)"]
        SecurityAudit["audit-logger.ts (PC Username, Hardware Fingerprint, Webhook)"]
        LeaderboardEngine["leaderboard.ts (XP, Ranking & Anti-Bot Filtering)"]
        PremiumEngine["premium.ts (Pricing, Razorpay, Entitlements)"]
        UpdaterEngine["updater.ts (electron-updater & GitHub Releases)"]
        LocalStore["persist.ts (Atomic JSON Disk Storage)"]
    end

    subgraph Preload["Preload Bridge (Isolated Context)"]
        Bridge["preload.ts (contextBridge.exposeInMainWorld)"]
    end

    subgraph RendererProcess["Electron Renderer Process (Chromium Web & UI)"]
        App["App.tsx (Main Application Root)"]
        ZustandStores["Zustand Stores (Player, Settings, Library, Premium, UI)"]
        AudioEngine["lib/audio.ts (Dual-Deck HTML5 Audio & Crossfade Engine)"]
        Views["Views (Explore, Search, Library, Settings, Admin Dashboard)"]
    end

    subgraph PipWindow["Floating PiP Overlay Window (Chromium)"]
        PipApp["src/pip/PipApp.tsx (Docked Tab & Expanded Overlay UI)"]
    end

    subgraph CloudServices["Cloud & External Integrations"]
        Supabase["Supabase (PostgreSQL, Auth, Profiles, Payments)"]
        GoogleSheets["Google Sheets Apps Script Webhook (Live Streaming)"]
        GitHubReleases["GitHub Releases API (Auto-Updates)"]
        RazorpayGateway["Razorpay Payment Gateway (In-App Checkout)"]
    end

    MainProcess <-->|contextBridge / IPC| Preload
    Preload <-->|window.pravix| RendererProcess
    MainProcess <-->|IPC pip:*| PipWindow
    AudioEngine -->|Web Audio API / HTMLAudioElement| OS_Audio
    MainProcess --> OS_SMTC
    MainProcess --> OS_Tray
    PipManager <--> OS_Screen
    SecurityAudit -->|HTTP POST| GoogleSheets
    SecurityAudit <--> Supabase
    LeaderboardEngine <--> Supabase
    PremiumEngine <--> RazorpayGateway
    UpdaterEngine <--> GitHubReleases
```

---

## 2. Process Model & Separation of Concerns

Pravix strictly adheres to Chromium process isolation and Electron security standards (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` for preload).

### A. Main Process (`electron/`)
The Main Process executes in a trusted Node.js environment and manages:
1. **Window Management:**
   * Primary Application Window: Frameless window with custom titlebar, close-to-tray logic, and hardware acceleration.
   * Floating PiP Window: Always-on-top, transparent, frameless window used for screen-edge docking and hover expansion.
2. **Native Windows Features:**
   * Native C# background helper (`electron/media-helper.cs`) and SMTC bridge for Windows taskbar thumbnail toolbars and hardware media keys.
   * Windows Startup auto-launch registry management (`app.setLoginItemSettings`).
   * Tray icon with context menu (Play/Pause, Next, Previous, Open, Quit).
3. **Audio Resolvers & Stream Proxy:**
   * YouTube Music player API (`ytm.ts`, `spotify-web.ts`), client stream rotation, token refresh, and local HTTP audio streaming proxy (`stream-proxy.ts`).
4. **Security, Audit & Admin Engine:**
   * Hardware machine fingerprinting (SHA-256), Windows PC username capture (`os.userInfo().username`), hardware blacklisting, and Google Sheets real-time webhook dispatch (`audit-logger.ts`).
5. **Billing & Entitlements Engine:**
   * Authoritative server time clock (Asia/Kolkata), dynamic pricing countdowns, Razorpay checkout verification, and offline-resilient lifetime VIP storage (`premium.ts`).
6. **Auto-Updater:**
   * GitHub Releases inspection (`prince6219/Pravix`), differential binary downloading, and NSIS silent installation (`updater.ts`).

### B. Preload Bridge (`electron/preload.ts`)
Exposes safe, typed methods to `window.pravix` via `contextBridge.exposeInMainWorld("pravix", pravixApi)`.  
No raw `ipcRenderer` or Node.js primitives are exposed to the DOM.

### C. Primary Renderer Process (`src/`)
A single-page application built with React 18, Vite, and Tailwind CSS:
* **Audio Engine (`src/lib/audio.ts`):** Runs dual HTML5 audio elements (`primary` and `standby`) for seamless crossfading, Automix beat synchronization, and EBU R128 loudness normalization.
* **Reactive State (`src/stores/`):** Zustand stores holding player state, playlist collections, settings, user sessions, premium statuses, and the live leaderboard.
* **Views & Components (`src/views/`, `src/components/`):** Full Spotify-scale UI including Home feed, Search, Library, Lyrics display with karaoke timing, Settings, and Admin Launch Dashboard.

### D. PiP Overlay Process (`src/pip/`)
An ultra-lightweight React root (`src/pip/index.html` -> `src/pip/PipApp.tsx`) running inside the dedicated PiP BrowserWindow:
* Renders either the **Docked Tab** (44×116 vertical or 140×42 horizontal pill) or the **Expanded Card** (340×348 full player).
* Uses hardware-accelerated CSS `transform: scaleY()` for animated equalizer bars.
* Communicates directly with the Main Process via `window.pravix.pip*` IPC channels.

---

## 3. Typed IPC API Surface (`window.pravix`)

All renderer-to-main communication occurs through typed IPC methods declared in `electron/preload.ts`:

| IPC Channel / Method | Direction | Description |
|---|---|---|
| `window.pravix.getStreamUrl(id, rotate, quality)` | Renderer -> Main | Resolves direct streaming audio URL for track |
| `window.pravix.pipShow()` / `pipHide()` | Renderer -> Main | Shows or hides the floating docking overlay |
| `window.pravix.pipSetDock(state)` | Renderer -> Main | Updates dock edge, position ratio, or monitor |
| `window.pravix.pipCollapseDone()` | PiP -> Main | Notifies Main that collapse animation has completed |
| `window.pravix.pipShowMain()` | PiP -> Main | Restores and brings the main window to the front |
| `window.pravix.getDeviceLogsAdmin()` | Renderer -> Main | Fetches device login and song listening audit logs |
| `window.pravix.getBlacklistAdmin()` | Renderer -> Main | Fetches current hardware and user blacklist |
| `window.pravix.banTargetAdmin(target, type, reason)` | Renderer -> Main | Blacklists a PC username, email, or device ID |
| `window.pravix.unbanTargetAdmin(target)` | Renderer -> Main | Removes a target from the blacklist |
| `window.pravix.setAuditWebhookUrl(url)` | Renderer -> Main | Saves Google Sheets Apps Script Webhook URL |
| `window.pravix.testAuditWebhook(url)` | Renderer -> Main | Sends a test ping to the Google Sheets Webhook |
| `window.pravix.logSongPlay(track)` | Renderer -> Main | Streams real-time song play event to Google Sheets & DB |
| `window.pravix.getOpenAtLogin()` | Renderer -> Main | Checks if Pravix launches on Windows startup |
| `window.pravix.setOpenAtLogin(enable)` | Renderer -> Main | Toggles Windows startup registry entry |
| `window.pravix.checkForUpdates()` | Renderer -> Main | Triggers immediate check against GitHub Releases |
| `window.pravix.installUpdate()` | Renderer -> Main | Downloads update from GitHub and prepares installation |
| `window.pravix.restartToUpdate()` | Renderer -> Main | Silently executes installer and restarts Pravix |

---

## 4. State Management Architecture

Pravix uses **Zustand** stores designed around immutability and minimal re-render cascades:

```
src/stores/
├── player.ts        # Active track, queue, playback state, volume, position, repeat/shuffle
├── settings.ts      # Audio quality, crossfade length, close-to-tray, automix, theme
├── library.ts       # Saved tracks, albums, artists, playlists, local scan results
├── premium.ts       # Lifetime launch offer state, Admin modal state, order creation
├── leaderboard.ts   # Top 50 real accounts, listener ranking, XP points, streaks
├── ui.ts            # Active view navigation, toasts, modals, right-rail context
└── artistMeta.ts    # Artist biographies, verified discography metadata, header banners
```

### Storage & Persistence Layers

```mermaid
flowchart LR
    subgraph ClientData["Client Storage"]
        LocalStorage["localStorage / IndexedDB (Zustand persist)"]
        AtomicJSON["electron/persist.ts (Atomic JSON Files on Disk)"]
        PGliteDB["PGlite (In-Memory / Local PostgreSQL Engine)"]
    end

    subgraph RemoteData["Cloud Infrastructure"]
        SupabaseDB["Supabase Cloud Database"]
        SupabaseAuth["Supabase GoTrue Auth (Google OAuth & Email)"]
        Webhook["Google Sheets Webhook"]
    end

    ZustandStore --> LocalStorage
    MainProcess --> AtomicJSON
    MainProcess --> PGliteDB
    MainProcess <--> SupabaseDB
    MainProcess <--> SupabaseAuth
    MainProcess --> Webhook
```

1. **Local Atomic JSON (`electron/persist.ts`):**  
   Critical main process settings (window bounds, dock coordinates, auth tokens, entitlements, blacklist) are written atomically via temp files to prevent file corruption during sudden power losses or OS crashes.
2. **PGlite (`@electric-sql/pglite`):**  
   Provides an embedded WebAssembly PostgreSQL database running directly within Node.js / Electron, allowing Pravix to execute the exact same SQL queries and RPC logic offline as in Supabase.
3. **Supabase Cloud (`electron/supabase.ts`):**  
   Manages user profiles, cross-device playlist syncing, real-time leaderboard statistics, pending UPI payments, and device audit logs.
