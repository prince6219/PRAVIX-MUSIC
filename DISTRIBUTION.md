# Pravix Desktop — Packaging & Distribution Guide

This document details the build pipelines, installer configurations, update distribution mechanics, and packaging targets for **Pravix Desktop**.

---

## 1. Supported Platforms & Target Artifacts

| Platform | Target Type | Artifact Name | Output Directory |
|---|---|---|---|
| **Windows 10/11 (64-bit)** | NSIS Installer (.exe) | `Pravix-Setup.exe` | `release/` |
| **Windows 10/11 (Metadata)**| Differential Update Info | `latest.yml`, `*.blockmap` | `release/` |
| **Windows (Unpacked)** | Portable Directory | `release/win-unpacked/` | `release/win-unpacked/` |
| **macOS Apple Silicon** | DMG & ZIP (.dmg, .zip) | `Pravix-<version>-arm64.dmg` | `release/` |
| **macOS Intel (x64)** | DMG & ZIP (.dmg, .zip) | `Pravix-<version>-x64.dmg` | `release/` |

---

## 2. Windows Packaging & Differential Auto-Update

Windows builds use **NSIS** (`electron-builder`) configured in `package.json`.

### Building Windows Artifacts
```bash
# Clean, typecheck, build renderer & electron main, then package NSIS installer
npm run dist:win
```

### Critical Auto-Updater Mechanism
Pravix uses `electron-updater` configured with GitHub Releases provider:
- **Repository:** `prince6219/Pravix`
- **Owner:** `prince6219`

#### The `latest.yml` Requirement:
Windows auto-updater **strictly requires** `latest.yml` to be uploaded to GitHub Releases along with `Pravix-Setup.exe`.
Without `latest.yml`, `electron-updater` fails with error:
`"Couldn't update - The update couldn't download. Download it from pravix.gt.tc instead."`

#### Sample `latest.yml` Structure:
```yaml
version: 1.1.2
files:
  - url: Pravix-Setup.exe
    sha512: <base64-sha512-checksum>
    size: 140509184
path: Pravix-Setup.exe
sha512: <base64-sha512-checksum>
releaseDate: '2026-11-22T16:15:00.000Z'
```

---

## 3. macOS Packaging & Code Signing

macOS artifacts are generated via `npm run dist:mac` on macOS hosts:
- **Bundle ID:** `com.pravix.music`
- **Minimum OS Version:** macOS 13.0 (Ventura)
- **Deep Link Protocol:** `pravix://` (registered in `Info.plist`)
- **Hardened Runtime:** Enabled with `build/entitlements.mac.plist`:
  - `com.apple.security.cs.allow-jit` (V8 JIT compilation)
  - `com.apple.security.cs.allow-unsigned-executable-memory` (Intel V8 compatibility)
- **Ad-Hoc Signing:** An `afterPack` hook (`scripts/after-pack.cjs`) runs `codesign --deep` for local testing without an Apple Developer ID.

---

## 4. GitHub Release Publication Runbook

To publish an official update:

1. **Update Version:**
   Bump `"version"` in `package.json` (e.g. `1.1.2`).
2. **Build Distribution Files:**
   ```powershell
   npm run dist:win
   ```
3. **Verify Output in `release/`:**
   - `Pravix-Setup.exe` (~134 MB)
   - `latest.yml` (~400 bytes)
   - `Pravix-Setup.exe.blockmap` (~140 KB)
4. **Draft GitHub Release:**
   - Navigate to `https://github.com/prince6219/Pravix/releases/new`
   - Tag version: `v1.1.2`
   - Release Title: `Pravix Desktop v1.1.2`
   - Attach all 3 files: `Pravix-Setup.exe`, `latest.yml`, and blockmap.
   - Publish Release!
5. **App Auto-Update Verification:**
   Installed instances of Pravix will check for updates on startup (1-second delay) and automatically prompt to download and install.
