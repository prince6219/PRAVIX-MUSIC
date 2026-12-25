# Pravix Desktop — Synchronized Music Videos (Roadmap & Architecture)

This document specifies the technical design, stream parsing, video-audio clock synchronization, and playback pipeline for **Synchronized 720p Music Video Playback** in Pravix Desktop.

---

## 1. Feature Vision

- When listening to a song with an official music video, listeners can switch Now Playing from album art to an official, high-definition 720p video backdrop.
- Video audio is muted while the primary high-bitrate Opus audio stream plays continuously, ensuring zero gaps, pitch artifacts, or audio degradation.
- A smart still-picture detector distinguishes real music videos from static cover image uploads.

---

## 2. Technical Architecture & Stream Parsing

### 1. Stream Picker (`electron/audio-format.ts`)
- Queries InnerTube for video-only formats (`mimeType: video/webm` or `video/mp4`).
- Filters candidates: resolution up to 720p, preferred VP9 over H.264 over AV1, maximum 30 fps.
- Still-cover detection algorithm: Compares bitrate to pixel count. Still-image videos measure 0.2–0.4 bits/sec per pixel; real motion videos exceed 1.2 bits/sec. Any stream below 0.6 bits/sec is rejected as static artwork.

### 2. Clock Synchronization Engine (`src/lib/videoSync.ts`)
- The primary audio element (`<audio>`) serves as the master clock.
- The secondary video element (`<video muted>`) slave-syncs via `followStep`:
  - Offset < 50ms: Drift ignored (smooth playback).
  - Offset 50ms–300ms: Smooth rate adjustment (eases playback rate by ±5%).
  - Offset > 300ms: Immediate video seek to snap back in step with audio.

### 3. IPC & UI Integration
- IPC channel `music:videoVersion` resolves matching music videos for current catalog tracks.
- Fullscreen Now Playing displays a floating **"Watch Music Video"** toggle pill next to "Add to Library".
