# Pravix Desktop — Release & Quality Audit Checklist

Audit checklist for verifying production readiness before tagging and publishing a new release of **Pravix Desktop**.

---

## 1. Automated Verification & Code Quality

- [ ] **Typecheck Clean:** `npm run typecheck` passes with 0 errors across main, preload, and renderer.
- [ ] **Test Suites:** `npm test` runs with 100% passing suites (`tests/format-pick.test.mjs`, `tests/radio.test.mjs`, `tests/playback-reliability.test.mjs`, `tests/leaderboard-and-access.test.mjs`).
- [ ] **No Unused Dependencies:** `npm audit` shows 0 high/critical vulnerabilities.

---

## 2. Audio Engine & Subsystems

- [ ] **YouTube Decryption:** Stream proxy (`127.0.0.1:4545`) reliably decodes audio streams without 403 throttling.
- [ ] **Dual-Deck Crossfade:** Audio transitions smoothly between outgoing and incoming tracks without volume dips.
- [ ] **Automix Beat-Matching:** Intro and outro phase offsets align accurately on tempo-matched tracks.
- [ ] **Silence Trimming:** Dead air before sound onset is trimmed cleanly at −42 dBFS.

---

## 3. Screen-Edge Docking & Mini Player

- [ ] **4-Edge Snapping:** PiP window snaps smoothly to Left, Right, Top, and Bottom display edges.
- [ ] **Auto-Collapse Pill:** Mini player shrinks to vertical/horizontal pill on idle mouse exit.
- [ ] **Hover Expansion:** Hovering over the edge pill smoothly restores the player surface.
- [ ] **Equalizer Towers:** Emerald bars (`#22c55e`) bounce actively during playback and never disappear.
- [ ] **Double-Click Restore:** Double-clicking PiP brings the main application window to the foreground.

---

## 4. Security Audit & Cloud Integration

- [ ] **PC Username Detection:** Windows username (`os.userInfo().username`) correctly identified.
- [ ] **Hardware Blacklist:** Banning a test user/device immediately rejects login and terminates session.
- [ ] **Google Sheets Live Sync:** Login, logout, and track play events post JSON payloads to Webhook.
- [ ] **Leaderboard Real Filter:** Leaderboard displays verified user accounts, excluding test bots.

---

## 5. Build Packaging & Release Assets

- [ ] Bump `"version"` in `package.json` (e.g. `1.1.2`).
- [ ] Execute `npm run dist:win` to generate Windows installer and update manifests.
- [ ] Verify that `latest.yml` exists in `release/` alongside `Pravix-Setup.exe` and blockmap.
- [ ] Upload all three files (`Pravix-Setup.exe`, `latest.yml`, `Pravix-Setup.exe.blockmap`) to the corresponding GitHub tag.
