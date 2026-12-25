# Pravix Desktop — Feature Parity & Capability Matrix

Comprehensive audit matrix for **Pravix Desktop v1.1.2**.
Status Indicators: **IMPLEMENTED** (Production ready) · **PARTIAL** (Partially active or mock mode) · **PLANNED** (Roadmapped for future releases).

---

## 1. Playback & Audio Engine

| Feature | Status | Implementation Details |
|---|---|---|
| **YouTube Music Streams** | IMPLEMENTED | InnerTube stream resolution + cipher decryption + local stream proxy (`127.0.0.1:4545`). |
| **Dual-Deck Crossfade** | IMPLEMENTED | Equal-power sinusoidal gain transition between decks (0–12s setting, armed 4s early). |
| **Automix (Beat Matching)** | IMPLEMENTED | Peak & tempo onset analysis (`src/lib/analysis.ts`), phase-aligned intro/outro transitions. |
| **Silence Trimming** | IMPLEMENTED | Auto-detects audio start/end at −42 dBFS threshold to trim leading/trailing dead air. |
| **Loudness Normalization** | IMPLEMENTED | ITU-R BS.1770 / EBU R128 loudness scanning and replay gain leveling. |
| **Playback Speed** | IMPLEMENTED | Pitch-preserving speed adjustment (0.5× to 2.0×) synchronized across audio elements. |
| **Queue Management** | IMPLEMENTED | Drag-and-drop reordering, Up Next suggestions, history tracking, clear queue. |
| **Windows SMTC & Media Keys**| IMPLEMENTED | System Media Transport Controls with track metadata, artwork thumbnail, and play/pause/skip. |

---

## 2. Mini Player (Picture-in-Picture) & Docking

| Feature | Status | Implementation Details |
|---|---|---|
| **Separate Window Overlay** | IMPLEMENTED | Frameless, always-on-top transparent BrowserWindow (`electron/pip.ts`). |
| **4-Edge Magnetic Docking** | IMPLEMENTED | Snaps to Left, Right, Top, or Bottom screen edges when dragged within 32px. |
| **Auto-Collapse Pill** | IMPLEMENTED | Auto-minimizes into slim edge pill when cursor moves away; expands on hover. |
| **Live Equalizer Towers** | IMPLEMENTED | 4 emerald bars (`#22c55e`) pulsing to tempo; minimum scale 0.25 prevents disappearing. |
| **Double-Click Restore** | IMPLEMENTED | Double-clicking the mini player or docked pill restores and focuses the main window. |

---

## 3. Security Audit, Device Blacklist & Sheets Sync

| Feature | Status | Implementation Details |
|---|---|---|
| **Windows Username Detection**| IMPLEMENTED | Fetches real OS username via `os.userInfo().username` and machine hostname. |
| **Hardware Fingerprinting** | IMPLEMENTED | Stable SHA-256 hash generated from CPU ID, motherboard serial, and machine GUID. |
| **Google Sheets Real-Time Sync**| IMPLEMENTED | Webhook POST triggers on Login, Logout, Heartbeat, and Now Playing track change. |
| **Live Song Play Tracking** | IMPLEMENTED | Streams song title, artist, user email, PC username, and timestamp to Sheet & Admin panel. |
| **Hardware Blacklist / Ban** | IMPLEMENTED | 1-click ban by PC username, email, or device ID. Immediate session termination upon violation. |

---

## 4. Leaderboard & User Accounts

| Feature | Status | Implementation Details |
|---|---|---|
| **Account Creation & Login** | IMPLEMENTED | Supabase Auth supporting Email/Password and Google OAuth with local offline fallback. |
| **Real Accounts Filter** | IMPLEMENTED | Filters out dummy test bots; displays Top 50 real active registered listeners. |
| **Listening Streak & Points** | IMPLEMENTED | Real-time score calculation based on total listening time and consecutive daily sessions. |

---

## 5. Monetization, Gateways & Admin Panel

| Feature | Status | Implementation Details |
|---|---|---|
| **Launch Offer Countdown** | IMPLEMENTED | Dynamic pricing (₹149 vs regular ₹199) governed by Asia/Kolkata server time. |
| **Razorpay Gateway** | IMPLEMENTED | Automatic order creation and timing-safe HMAC-SHA256 signature verification. |
| **Direct UPI & 12-Digit UTR** | IMPLEMENTED | Manual UPI transfer to `prince6219@axl` with admin approval dashboard. |
| **Admin Control Dashboard** | IMPLEMENTED | Tabbed interface for Launch Offer, UPI Approvals, Device Blacklist, and Gateway config. |

---

## 6. System & Distribution

| Feature | Status | Implementation Details |
|---|---|---|
| **Startup Auto-Launch** | IMPLEMENTED | Windows toggle in Settings (`app.setLoginItemSettings`) for launch on boot. |
| **Background Auto-Updater** | IMPLEMENTED | Checks for new releases 1 second after boot using `electron-updater` and `latest.yml`. |
| **Differential Updates** | IMPLEMENTED | NSIS blockmap downloads only delta patches rather than full re-installs. |
