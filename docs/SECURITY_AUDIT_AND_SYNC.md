# Pravix Security, Device Audit & Live Google Sheets Sync

This document details the security tracking, hardware fingerprinting, device blacklisting, and Google Sheets integration in **Pravix Desktop Music Player**.

---

## 1. System Overview

Pravix includes an enterprise-grade hardware auditing and security engine designed to:
1. Capture real-time device identification (Windows PC username, hostname, OS, and hardware fingerprint).
2. Detect unauthorized account sharing or suspicious activity.
3. Stream all login/logout and live song play events to a connected Google Sheet in real time.
4. Allow administrators to ban or blacklist devices, Windows usernames, or Gmail accounts with a single click.

```mermaid
flowchart TD
    subgraph Client["Pravix Desktop Client"]
        AuthEvent["Login / Logout Event"] --> AuditEngine["electron/audit-logger.ts"]
        SongEvent["Song Playback Started"] --> AuditEngine
        AuditEngine --> DevFingerprint["Hardware SHA-256 Fingerprint & PC Username"]
        DevFingerprint --> BlacklistCheck{"Is Blacklisted?"}
    end

    BlacklistCheck -->|Yes| Block["Block Access & Display Red Alert"]
    BlacklistCheck -->|No| Allow["Allow Playback / Session"]

    subgraph Streaming["Real-Time Dispatch Pipeline"]
        Allow --> LocalLog["Local Audit History (persist.ts)"]
        Allow --> SupabaseLogs["Supabase device_logs Table"]
        Allow --> GoogleWebhook["Google Sheets Web App Webhook"]
    end

    subgraph AdminUI["Admin Launch Dashboard (Prince Kumar)"]
        Dashboard["Admin Security Tab"] <--> LocalLog
        Dashboard --> 1ClickBan["1-Click Ban (PC / Device / Email)"]
        1ClickBan --> BlacklistStore["Supabase device_blacklist & Local Store"]
    end
```

---

## 2. Hardware Fingerprinting & PC Username Detection

Pravix generates a deterministic, persistent hardware fingerprint across application updates without collecting personal files:

```ts
// Hardware components hashed into a unique SHA-256 identifier
const raw = [
  os.hostname(),
  os.userInfo().username,
  os.platform(),
  os.arch(),
  os.cpus()[0]?.model ?? "cpu",
  os.totalmem().toString(),
].join("::");

const deviceId = crypto.createHash("sha256").update(raw).digest("hex");
```

### Captured Audit Fields

Every authenticated session and playback event captures:
* **`pcUsername`:** The native Windows user account name (e.g., `King`, `Prince`).
* **`hostname`:** The computer's machine name (e.g., `DESKTOP-DVIIKDU`).
* **`email`:** Authenticated Google account email (or `Guest`).
* **`platform`:** Operating system architecture (e.g., `win32 x64`).
* **`deviceId`:** Deterministic 64-character SHA-256 hardware identifier.
* **`eventType`:** `LOGIN`, `LOGOUT`, `BOOT_CHECK`, or `SONG_PLAY`.
* **`timestamp`:** Precise ISO timestamp synchronized with Asia/Kolkata (IST).

---

## 3. Blacklist & Banning Enforcement

The blacklist protects the application from unauthorized redistribution or malicious usage:

1. **Interception at Boot & Login:**
   Before granting access, `electron/audit-logger.ts` intercepts requests:
   ```ts
   const isBanned = await isDeviceBlacklisted();
   if (isBanned.banned) {
     throw new Error("Access Denied: Your device or account is blacklisted.");
   }
   ```
2. **Three-Tier Ban Granularity:**
   * **`pc_username`:** Blocks a specific Windows account username on that machine.
   * **`device_id`:** Blocks the entire physical machine by hardware fingerprint.
   * **`email`:** Blocks the user's Gmail/account identity across all devices.
3. **Instant 1-Click Ban from Admin Dashboard:**
   Administrators have instant action buttons on every entry in the live audit log:
   * `[Ban PC]`
   * `[Ban Device]`
   * `[Ban Email]`
   * `[Unban]` restores access immediately.

---

## 4. Google Sheets Real-Time Sync Pipeline

Pravix streams live telemetry directly into the administrator's Google Sheet via Google Apps Script webhooks.

### A. Webhook Payload Formats

**Login / Logout Payload:**
```json
{
  "id": "log_1732456789_abcd",
  "eventType": "LOGIN",
  "timestamp": "2026-11-24T10:30:00.000Z",
  "pcUsername": "King",
  "hostname": "DESKTOP-DVIIKDU",
  "email": "user@gmail.com",
  "deviceId": "e7d222c0461bc08584cf075fb17fb..."
}
```

**Real-Time Song Listening Payload:**
```json
{
  "eventType": "SONG_PLAY",
  "timestamp": "2026-11-24T10:32:15.000Z",
  "pcUsername": "King",
  "hostname": "DESKTOP-DVIIKDU",
  "email": "user@gmail.com",
  "song": "Tum Hi Ho - Arijit Singh",
  "deviceId": "e7d222c0461bc08584cf075fb17fb..."
}
```

### B. Google Apps Script Web App Template

To connect a Google Sheet:
1. Open Google Sheet -> **Extensions** -> **Apps Script**.
2. Paste the following script into `Code.gs`:

```javascript
function doPost(e) {
  return handleSync(e, "Pravix App");
}

function doGet(e) {
  return handleSync(e, "Browser Ping");
}

function testAddRow() {
  handleSync({
    parameter: {
      eventType: "TEST_PING",
      pcUsername: "Prince (Admin)",
      hostname: "PC-DESKTOP",
      email: "prince.kumar.dev.in@gmail.com",
      deviceId: "DEV_VERIFIED_OK"
    }
  }, "Manual Editor Test");
}

function handleSync(e, source) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss ? ss.getActiveSheet() : SpreadsheetApp.getSheets()[0];
    
    // Auto-create styled headers
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(["Timestamp (IST)", "Event Type", "Windows PC Username", "PC Hostname", "User Email / Info", "Song / Details", "Device ID"]);
      sheet.getRange(1, 1, 1, 7).setFontWeight("bold").setBackground("#1ed760").setFontColor("#000000");
    }
    
    var data = {};
    if (e && e.postData && e.postData.contents) {
      try { data = JSON.parse(e.postData.contents); } catch (err) { data = e.parameter || {}; }
    } else if (e && e.parameter) {
      data = e.parameter;
    }
    
    var timestamp = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
    
    sheet.appendRow([
      timestamp,
      data.eventType || "LOGIN",
      data.pcUsername || "Unknown PC",
      data.hostname || "Unknown Host",
      data.email || "Guest",
      data.song || (data.eventType === "LOGIN" ? "User Logged In" : ""),
      data.deviceId || ""
    ]);
    
    return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Row added successfully" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
```

3. Click **Deploy** -> **New deployment** -> Select **Web app**.
4. Set **Who has access** to **Anyone**.
5. Copy the generated Web App URL (`https://script.google.com/macros/s/.../exec`).
6. Paste the URL into the **Device Audit & Blacklist** tab in the Pravix Admin Dashboard and click **Save URL**.
7. Click **Send Test Ping** to verify connectivity.

---

## 5. Admin Authorization & Security Boundaries

Access to the Admin Dashboard is strictly gated by `electron/premium.ts` and `src/lib/session.ts`:
* Restricted to: `prince.kumar.dev.in@gmail.com`, username `prince`, and user ID `cde9bed1-9a36-4744-9c20-68126d92eddf`.
* Non-admin users attempting to invoke admin IPC channels receive a rejected promise: `Unauthorized: Admin dashboard controls are restricted`.
