# PRAVIX — Desktop Music Player

<div align="center">

**Next-generation desktop music player for Windows built with Electron, React 18, Vite, and TypeScript.**  
*Seamless audio streaming, studio-grade crossfading, intelligent screen-edge docking, real-time telemetry, and hardware security.*

[![License: Proprietary](https://img.shields.io/badge/License-Proprietary-gold.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%7C%2011-blue.svg)](https://github.com/prince6219/Pravix)
[![Author](https://img.shields.io/badge/Author-Prince%20Kumar-emerald.svg)](mailto:prince.kumar.dev.in@gmail.com)
[![GitHub Releases](https://img.shields.io/badge/Release-v1.1.2-brightgreen.svg)](https://github.com/prince6219/Pravix/releases)

</div>

---

## 🌟 Core Highlights

### 1. 🎵 Dual-Deck Studio Audio Engine
* **Seamless Crossfading & Automix:** Dual independent `HTMLAudioElement` decks (`primary` and `standby`) perform studio-grade gapless blends (0 to 12s) with automated BPM and beat-drop alignment.
* **Silence Skipping (`silenceEdges`):** Detects digital silence padding in tracks and automatically trims intro dead air and long outro pauses.
* **Volume Leveling:** Integrated EBU R128 loudness normalization balances perceived audio loudness (-14 LUFS) across all genres.
* **Windows SMTC Integration:** Native C# background bridge synchronizes album artwork, song metadata, and controls with Windows Taskbar thumbnails and keyboard media keys.

### 2. 🪟 Intelligent Screen-Edge Docking & Floating PiP
* **4-Edge Snap Physics:** Freely drag the floating overlay across any monitor; on release, it detects the closest screen boundary (**LEFT**, **RIGHT**, **TOP**, or **BOTTOM**) and snaps flush against the workArea.
* **Auto-Collapse into a Pill:** Automatically collapses into a compact rounded glassmorphic tab containing album art, GPU-accelerated equalizer bars, and directional expand indicator.
* **Hover-to-Expand (Zero Click):** Hovering the visible tab smoothly slides the full player into view. Moving the mouse away triggers a smooth 1.5-second collapse delay.
* **GPU-Composited Equalizer:** 4-bar equalizer composited with CSS `transform: scaleY()` anchored to the baseline—guaranteed never to vanish or drop rendering frames.
* **Zero Focus Stealing:** Window geometry actively resizes without stealing keyboard focus from fullscreen games or work applications.

### 3. 📊 Real-Time Live Song Listening Tracker
* **Google Sheets Real-Time Sync:** Whenever any user starts playing a track, Pravix streams a row directly to the administrator's Google Sheet Webhook (`[Timestamp, SONG_PLAY, PC Username, Hostname, Email, Song Title - Artist]`).
* **Admin Activity Stream:** Real-time live feed inside the Admin Launch Dashboard displays songs currently playing across all devices.

### 4. 🏆 Listening Competition Leaderboard
* **Real Accounts Only (Strict Anti-Bot Filtering):** Automatically filters out test and dummy accounts (`qaphase*`, `seed*`, `test*`, `bot*`), displaying strictly genuine registered users.
* **XP Scoring & Streaks:** 10 XP per completed track + 1 XP per 60 seconds listened. **Lifetime VIP members enjoy a 1.5x XP multiplier!**
* **Ranked Top 50:** Dynamically calculated and synced via Supabase cloud and local fallback storage.

### 5. 🛡️ Security, Device Audit & Hardware Blacklist
* **PC Username Detection:** Automatically captures native Windows user account name (`os.userInfo().username`), machine hostname, and operating system details.
* **SHA-256 Hardware Fingerprinting:** Deterministic 64-character machine fingerprint identifies physical devices.
* **1-Click Ban System:** Instantly blacklist any unauthorized user by Windows PC username, hardware device ID, or Gmail account directly from the Admin Dashboard.
* **Interception at Boot:** Blacklisted devices or accounts are immediately blocked on startup with an access denial alert.

### 6. 💎 Lifetime Premium & Payment Gateway
* **Launch Offer Countdown:** Server-authoritative clock (Asia/Kolkata) enforces dynamic launch pricing (₹149 launch discount vs ₹199 regular).
* **Automated Gateway:** Complete in-app checkout supporting **Razorpay** (HMAC-SHA256 signature verification) for Cards, NetBanking, and UPI.
* **Direct UPI & Manual UTR Review:** Users can pay via official UPI QR (`prince6219@axl`) and submit their 12-digit bank UTR for 1-click admin approval.

### 7. 🚀 Windows Startup & System Tray
* **Launch on Startup:** Setting in **Settings › Playback** toggles automated background startup when Windows turns on (`app.setLoginItemSettings`).
* **Close to Tray:** Minimizes playback to the notification area tray so music continues uninterrupted.

### 8. 🔄 Background Auto-Updater
* **Instant Startup Check:** Automatically queries GitHub Releases (`https://github.com/prince6219/Pravix/releases`) within 1 second of opening.
* **TopBar Update Chip:** Renders a non-intrusive `Update` button and desktop notification when a new version is detected.
* **Differential NSIS Installer:** Downloads the update in the background with progress percentage and installs silently on restart.

---

## 📚 Complete Technical Documentation

For in-depth architectural details, refer to the dedicated guides in the [`docs/`](docs/) directory:

| Document | Content |
|---|---|
| [**Architecture & Process Model**](docs/ARCHITECTURE.md) | Multi-process design, IPC bridge (`window.pravix`), Zustand stores, and storage layers |
| [**Audio Engine Deep Dive**](docs/AUDIO_ENGINE.md) | Stream resolving, local audio proxy, dual-deck crossfading, silence trimming, and SMTC |
| [**Edge Docking & PiP**](docs/PIP_EDGE_DOCKING.md) | 4-edge snap physics, multi-monitor clamping, auto-collapse, and GPU equalizer |
| [**Security, Audit & Sync**](docs/SECURITY_AUDIT_AND_SYNC.md) | Windows PC username detection, hardware fingerprinting, blacklist, and Google Sheets |
| [**Payments & Premium**](docs/PAYMENTS_AND_PREMIUM.md) | Pricing engine, Razorpay cryptographic verification, and UPI approval workflow |
| [**Auto-Updater & Releases**](docs/UPDATER_AND_DISTRIBUTION.md) | Auto-updater mechanics, `latest.yml` verification, and GitHub release publication runbook |
| [**Developer & AI Agent Guide**](docs/DEVELOPER_GUIDE.md) | NPM scripts reference, test suite breakdown, directory map, and safe coding rules |

---

## 🛠️ Quick Start & Developer Runbook

### Prerequisites
* Windows 10/11 (64-bit)
* Node.js v20.x or v22.x LTS
* npm v10+

### Setup & Development
```powershell
# 1. Clone repository
git clone https://github.com/prince6219/Pravix.git
cd Pravix

# 2. Install dependencies
npm install

# 3. Start development server (Vite + Electron)
npm run dev
```

### Type Checking & Automated Testing
```powershell
# Typecheck TypeScript across renderer and Electron
npm run typecheck

# Run unit tests across all subsystems
npm run test

# Run premium launch pricing & gateway tests
npm run test:premium
```

### Compiling Production Binaries
```powershell
# Compile Electron bundles and build Vite UI
npm run build

# Package production Windows NSIS setup installer
npm run dist:win
```
The compiled installer is written to `release/Pravix-Setup.exe` along with `release/latest.yml`.

---

## 👤 Author & Maintainer

* **Author:** Prince Kumar
* **Email:** [prince.kumar.dev.in@gmail.com](mailto:prince.kumar.dev.in@gmail.com)
* **GitHub:** [@prince6219](https://github.com/prince6219)
* **Official Repository:** [https://github.com/prince6219/Pravix](https://github.com/prince6219/Pravix)
