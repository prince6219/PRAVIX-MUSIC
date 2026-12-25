# Pravix Audio Playback Engine

This document details the audio architecture of **Pravix Desktop Music Player**, covering stream resolution, dual-deck crossfading, Automix beat matching, silence skipping, and Windows media integration.

---

## 1. Playback Architecture & Audio Pipeline

The playback pipeline is split between the Node.js Main Process (which resolves and decrypts audio streams) and the Renderer Process (which handles decoding, playback, and Web Audio API signal processing).

```mermaid
flowchart LR
    TrackRequest["User Selects Track"] --> StreamResolver["electron/ytm.ts & spotify-web.ts"]
    StreamResolver --> ProxyServer["electron/stream-proxy.ts (Local HTTP Audio Proxy)"]
    ProxyServer --> DeckA["Audio Deck A (HTMLAudioElement)"]
    ProxyServer --> DeckB["Audio Deck B (HTMLAudioElement - Standby)"]
    DeckA & DeckB --> GainNode["Web Audio API GainNode (Crossfader)"]
    GainNode --> LoudnessFilter["EBU R128 Loudness Normalizer"]
    LoudnessFilter --> AudioOutput["Speakers / Headphones (WASAPI)"]
    GainNode --> SilenceDetector["Silence Trimming & Tail Sentinel"]
    TrackRequest --> SMTC["Windows SMTC & Media Session"]
```

---

## 2. Stream Resolution & Proxy Pipeline

### A. YouTube Music & Web Audio Resolvers (`electron/ytm.ts`)
* Resolves high-bitrate audio streams (`m4a`, `webm`, `opus`, `aac`) using adaptive player parameters.
* **Token Rotation & Anti-Throttling:** Implements client rotation (`WEB_REMIX`, `ANDROID_MUSIC`, `IOS`) and automated signature cipher unscrambling to prevent 403 Forbidden errors.
* **Format Quality Tiering:**
  * `lossless` / `high`: Prefers 256kbps AAC or high-bitrate Opus.
  * `medium`: 128kbps AAC / Opus.
  * `low`: 64kbps Opus (bandwidth saving).

### B. Local Stream Proxy (`electron/stream-proxy.ts`)
* Runs a local HTTP proxy server inside Electron on a loopback port.
* Rewrites upstream request headers (`User-Agent`, `Referer: https://music.youtube.com/`, range headers).
* Caches chunks to allow smooth seeking and prevents network drops from interrupting audio.

---

## 3. Dual-Deck Audio Architecture (`src/lib/audio.ts`)

Pravix uses two independent `HTMLAudioElement` instances (`primary` and `standby`) running in parallel to achieve studio-grade seamless playback:

### A. Seamless Crossfade & Automix
1. **Dynamic Deck Swapping:**
   * When Track 1 reaches its transition window, Deck B (`standby`) pre-buffers Track 2 and begins playback silently (`volume: 0`).
   * Over a configurable duration (0 to 12 seconds), Deck A’s volume fades out along an equal-power curve while Deck B fades in.
   * Once the blend completes, Deck B is promoted to `primary`, and Deck A is recycled as `standby`.
2. **Automix Beat-Matching:**
   * When Automix is enabled (`smartFade: true`), Pravix inspects track tempo (BPM) and structural outro/intro markers.
   * If beats align, it locks playback rates and executes an automated beat-matched crossfade at the exact musical drop.

### B. Silence Edge Trimming (`silenceEdges`)
* Detects digital silence (head and tail padding) in tracks before playback.
* Automatically seeks forward if intro silence exceeds 50 milliseconds (`trim.head > 0.05`).
* Arms a tail sentinel timer to trigger the next track before long dead air occurs at the outro.

### C. EBU R128 Volume Leveling
* Analyzes integrated loudness metadata (LUFS).
* Dynamically normalizes perceived loudness to standard -14 LUFS across different source materials, eliminating jarring volume spikes between tracks.

---

## 4. Windows SMTC & Hardware Integration

1. **System Media Transport Controls (SMTC):**
   * Synchronizes track title, artist, album art thumbnail, and play/pause state with Windows taskbar preview, lock screen, and volume flyout.
   * Uses native C# media helper (`electron/media-helper.cs`) on Windows for instant response times.
2. **Hardware Media Keys:**
   * Intercepts `MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`, and `MediaStop` globally, allowing control even when Pravix is minimized to the system tray.
3. **Thumbnail Toolbars:**
   * Embeds Prev, Play/Pause, and Next buttons directly into the Windows taskbar hover thumbnail preview.
