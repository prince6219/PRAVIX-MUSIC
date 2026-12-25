# Spotify Integration Test Fixtures

This directory contains sanitized, anonymous test fixtures utilized by `tests/spotify-web.test.mjs` to verify playlist migration and Spotify Web Player scraping resilience.

---

## Fixture Descriptions

- **`embed-playlist.html` & `fetch-playlist.json`:**
  Captured from a public Spotify playlist without authentication. Tracks have been trimmed to three sample items with tokens replaced by placeholders.
- **`library.json`, `liked.json`, `profile.json`:**
  Mock response payloads structured to validate `libraryV3`, `fetchLibraryTracks`, and `profileAttributes` parser functions without requiring live authenticated Spotify credentials during automated testing runs.
