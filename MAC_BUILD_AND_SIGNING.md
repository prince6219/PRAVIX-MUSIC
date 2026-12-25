# Pravix Desktop — macOS Build & Signing Specification

This document details the configuration, build procedures, and signing architecture for distributing **Pravix Desktop** on macOS (Apple Silicon and Intel architectures).

---

## 1. Supported macOS Architectures

| Architecture | CPU Type | Packaging Targets | Minimum OS |
|---|---|---|---|
| **Apple Silicon (arm64)** | M1 / M2 / M3 / M4 | DMG & ZIP (`release/Pravix-<version>-arm64.dmg`) | macOS 13.0 (Ventura) |
| **Intel (x64)** | 64-bit Intel Core | DMG & ZIP (`release/Pravix-<version>-x64.dmg`) | macOS 13.0 (Ventura) |

---

## 2. macOS Build Workflow

```bash
# 1. Clean installation
npm ci

# 2. Run test suites
npm test

# 3. Package macOS DMG and ZIP artifacts
npm run dist:mac
```

### Artifact Inspection:
- **arm64 binary verification:**
  ```bash
  lipo -archs release/mac-arm64/Pravix.app/Contents/MacOS/Pravix
  # Output: arm64
  ```
- **x64 binary verification:**
  ```bash
  lipo -archs release/mac/Pravix.app/Contents/MacOS/Pravix
  # Output: x86_64
  ```

---

## 3. Entitlements & Hardened Runtime

Hardened Runtime is configured via `build/entitlements.mac.plist` to guarantee V8 execution security:
- `com.apple.security.cs.allow-jit`: Required for V8 JIT compilation in Chromium/Electron.
- `com.apple.security.cs.allow-unsigned-executable-memory`: Required for Intel V8 compatibility.
- Library validation is maintained. Pravix requests no mic/camera or unnecessary entitlements.

---

## 4. Production Signing & Notarization Credentials

When building on an Apple Developer authorized machine, supply the following environment variables:

```bash
export CSC_LINK=/path/to/DeveloperIDApplication.p12
export CSC_NAME="Developer ID Application: Prince Kumar (TEAMID)"
export APPLE_API_KEY_ID=XXXXXXXXXX
export APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
export APPLE_API_KEY_PATH=/path/to/AuthKey_XXXXXXXXXX.p8

npm run dist:mac
```

### Verification Commands:
```bash
# Check gatekeeper assessment
spctl -a -t exec -vv release/mac-arm64/Pravix.app

# Verify notarization ticket
xcrun stapler validate release/Pravix-*.dmg

# Deep code signature audit
codesign --verify --deep --strict release/mac-arm64/Pravix.app
```
