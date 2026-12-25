# Pravix Desktop — macOS Known Limitations & Platform Differences

This document lists the architectural differences and specific platform limitations when running **Pravix Desktop** on macOS compared to Windows 10/11.

---

## 1. System Media Integration

- **Windows:** Integrates with native **Windows SMTC (System Media Transport Controls)** with system volume popups and lock screen playback thumbnails.
- **macOS:** Relies on the Chromium/WebKit **MediaSession API** and Now Playing widget in macOS Control Center. Global hardware media keys (F7, F8, F9) are handled via Chromium's media key interception.

---

## 2. Window Framing & PiP Screen-Edge Docking

- **macOS Traffic Light Buttons:** The main window uses `titleBarStyle: 'hiddenInset'` on macOS with an 84px top-left margin reserve to accommodate native close/minimize/maximize traffic lights.
- **PiP Docking across Spaces:** On macOS, the floating PiP window (`alwaysOnTop: true`) must be set to `visibleOnAllWorkspaces: true` so it remains visible when users switch between desktop Spaces or Mission Control views.

---

## 3. Auto-Updater & Gatekeeper

- **Windows:** Seamless silent in-app differential auto-updating via `electron-updater` and `latest.yml`.
- **macOS:** Without an active Apple Developer ID certificate and notarization ticket, macOS Gatekeeper blocks automatic background binary replacement. Users on ad-hoc builds are directed to download DMG updates directly from `https://github.com/prince6219/Pravix/releases`.

---

## 4. Hardware Fingerprinting & PC Username

- **Windows:** Extracts real Windows account username via `os.userInfo().username` and Windows Machine GUID from registry.
- **macOS:** Extracts POSIX account username and macOS IOPlatformSerialNumber via `ioreg` commands for hardware audit and Google Sheets sync.
