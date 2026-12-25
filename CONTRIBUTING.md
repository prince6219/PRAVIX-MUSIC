# Contributing to Pravix Desktop

Welcome to the Pravix development community! This document provides comprehensive setup instructions, development practices, testing standards, and contribution guidelines for the **Pravix Desktop Music Player**.

---

## 1. Project & Repository Information

- **Repository:** `https://github.com/prince6219/Pravix`
- **Owner & Maintainer:** Prince Kumar (`prince.kumar.dev.in@gmail.com`)
- **License:** GNU General Public License v3 (GPL-3.0)
- **Primary Platform:** Windows 10/11 (64-bit) & macOS 13+ (Universal arm64/x64)

---

## 2. Prerequisites & Environment Setup

Before working on the codebase, ensure you have:
- **Node.js:** v20.x or v22.x LTS
- **npm:** v10.x+
- **Git:** Latest version
- **Platform Compilers:**
  - On Windows: Visual Studio Build Tools (C++ runtime for native modules if required)
  - On macOS: Xcode Command Line Tools (`xcode-select --install`)

### Clone & Install
```bash
git clone https://github.com/prince6219/Pravix.git
cd Pravix
npm install
```

### Running Locally
```bash
# Starts Vite renderer server and Electron main process in hot-reload mode
npm run dev
```

---

## 3. Essential npm Scripts

| Command | Action |
|---|---|
| `npm run dev` | Launch app in development mode with live HMR |
| `npm run build` | Full production build (tsc + Vite bundle + electron esbuild) |
| `npm run typecheck` | Type check entire repository (`tsc --noEmit`) |
| `npm test` | Run complete unit and integration test suite (`node --test`) |
| `npm run dist:win` | Package Windows NSIS installer and `latest.yml` into `release/` |
| `npm run dist:mac` | Package macOS DMG and ZIP archives into `release/` |
| `npm run icon` | Regenerate app icons for all platforms from master SVG |

---

## 4. Key Subsystems & Architecture Guidelines

When adding or modifying code, adhere strictly to these subsystem principles:

1. **Audio Core & YouTube Decryption (`electron/stream-proxy.ts`, `src/lib/audio.ts`):**
   - Playback must never be broken or interrupted unexpectedly.
   - Dual-deck crossfading relies on media-clock synchronization, never wall-clock timers.
   - Silence trimming (−42 dBFS threshold) and EBU R128 loudness leveling must remain non-blocking.

2. **Screen-Edge Docking Mini Player (`src/pip/PipApp.tsx`, `electron/pip.ts`):**
   - Snapping triggers within 32px of any screen boundary (Left, Right, Top, Bottom).
   - Auto-collapses into a floating edge pill when idle, smoothly expands on hover.
   - Green equalizer towers must always maintain a baseline height (`scaleY >= 0.25`) so they never disappear or flash.

3. **Security Audit & Hardware Blacklist (`electron/security-audit.ts`):**
   - Captures Windows PC username (`os.userInfo().username`), machine hostname, and SHA-256 hardware identifier.
   - Real-time event streaming to Google Sheets via Webhook URL.
   - Blacklist check executes synchronously at startup and upon account login.

4. **Payments & Premium Flow (`electron/premium.ts`, `src/components/AdminPanel.tsx`):**
   - Supports Razorpay HMAC-SHA256 and manual UPI UTR verification.
   - Admin verification approves or rejects payments with automated VIP badge assignment.

5. **Auto-Updater (`electron/updater.ts`):**
   - Windows differential auto-updates require `latest.yml` alongside `Pravix-Setup.exe` in GitHub releases.
   - 1-second startup background check for seamless silently staged updates.

---

## 5. Pull Request & Commit Workflow

1. Fork the repo and branch from `main`:
   ```bash
   git checkout -b feature/your-feature-name
   ```
2. Make clean, atomic changes.
3. Verify tests and typecheck before committing:
   ```bash
   npm run typecheck
   npm test
   ```
4. Write descriptive, conventional commit messages:
   - `feat: add screen-edge docking auto-collapse`
   - `fix: prevent equalizer bars from vanishing during playback`
   - `docs: update security audit webhook format`
5. Submit PR to `prince6219/Pravix` with detailed context and screenshots if UI is changed.
