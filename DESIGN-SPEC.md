# Pravix Desktop — Design Specification

**Pravix Desktop** marries an **Apple Music-inspired visual language** (sleek glass, artwork-derived ambient glows, tight typography) with **Spotify's proven desktop shell** (three-pane hierarchy, top navigation, bottom sticky player).

---

## 1. Design Principles

1. **Artwork is the Sole Source of Saturated Color:**
   The base canvas is absolute OLED pitch black (`#000000`). Vibrancy and color accents are extracted dynamically from the playing track's album art using Canvas Color Thief algorithms, capped at ~10% opacity for ambient gradients.
2. **Apple-Grade Glass & Depth:**
   Subtle translucent acrylic backdrops with backdrop blur (`backdrop-filter: blur(20px)`), 1px translucent borders (`rgba(255, 255, 255, 0.08)`), and soft drop shadows.
3. **Physical & Unobtrusive Docking:**
   The Picture-in-Picture (PiP) mini player docks gracefully against all four display edges, collapsing into an ultra-clean floating pill that expands smoothly on hover.
4. **Permanent Visualizer Animation:**
   The green equalizer bars (`#22c55e`) pulse responsively to audio tempo and playback state, always retaining a 25% minimum scale so they never vanish or glitch.

---

## 2. Global Color System & Design Tokens

### Core Neutral Palette

| Token | CSS / Hex Value | Semantic Role |
|---|---|---|
| `bg-base` | `#000000` | Absolute root background canvas |
| `bg-surface` | `#0D0D0F` | Main content container & page background |
| `bg-panel` | `#18181B` | Sidebar, queue panel, settings cards, PiP window |
| `bg-elevated` | `#27272A` | Context menus, modal dialogs, toasts, hover states |
| `border-subtle` | `rgba(255, 255, 255, 0.08)` | 1px border dividers & card outlines |
| `border-active` | `rgba(255, 255, 255, 0.20)` | Focused inputs and active card rings |

### Typography & Text Inks

| Token | CSS Value | Visual Treatment |
|---|---|---|
| `text-primary` | `#FFFFFF` | Headlines, active track titles, primary navigation |
| `text-body` | `rgba(255, 255, 255, 0.90)` | General body text, descriptions, lyrics |
| `text-secondary` | `#A1A1AA` | Artist names, album subtitles, table headers |
| `text-muted` | `#71717A` | Timestamps, durations, technical metadata |
| `text-ghost` | `rgba(255, 255, 255, 0.30)` | Disabled controls, empty state hints |

### Brand Accents & Special Status Colors

| Tone | Hex Code | Purpose |
|---|---|---|
| **Pravix Emerald** | `#22C55E` | Real-time audio visualizer towers, playing indicators, active status |
| **Pravix Violet** | `#8B5CF6` | Primary brand accent, progress bars, active tabs, focus rings |
| **Amber Gold** | `#F59E0B` | VIP Gold badge, launch offer highlights, Admin Dashboard badges |
| **Danger Crimson** | `#EF4444` | Device blacklist / ban buttons, rejection warnings, destructive actions |

---

## 3. Typography & Hierarchy

The application standardizes on **Segoe UI Variable** (Windows) and **SF Pro Display / Text** (macOS) with tight letter-tracking:

- **Hero / Display Titles:** 28px–32px, Bold (Weight 700), Tracking `-0.02em`
- **Section Headers:** 20px–24px, Semi-Bold (Weight 600), Tracking `-0.015em`
- **Track & Item Titles:** 14px–16px, Medium (Weight 500), Line Height `1.3`
- **Metadata & Subtext:** 12px–13px, Regular (Weight 400), Muted color
- **Badges & Tiny Tags:** 10px–11px, Semi-Bold (Weight 600), Tracking `+0.04em`, Uppercase

---

## 4. Layout Architecture & Geometry

### Desktop Main Shell
```
+-----------------------------------------------------------------------------+
| Top Bar: Window Controls, Back/Forward, Search Bar, Account / VIP Pill      |
+-------------------+-------------------------------------+-------------------+
|                   |                                     |                   |
| Sidebar           | Main Scrollable Viewport            | Now Playing /     |
| (240px Fixed)     | (Dynamic Flex)                      | Queue Panel       |
| - Home            | - Home Feed / Discovery             | (320px Toggle)    |
| - Search          | - Album / Artist Views              | - Up Next Queue   |
| - Your Library    | - Lyrics Screen (Word-Synced)       | - Lyrics Pane     |
| - Playlists       | - Leaderboard (Top 50 Real Accounts)| - Audio Details   |
|                   | - Admin Panel (Device Audit & UPI)  |                   |
+-------------------+-------------------------------------+-------------------+
| Sticky Player Bar (88px Height): Track Info, Audio Controls, Volume, PiP    |
+-----------------------------------------------------------------------------+
```

### PiP Mini Player & Screen-Edge Docking Geometry
- **Expanded Dimension:** 280px width × 100px height.
- **Docked State:** Snaps within 32px of Left, Right, Top, or Bottom screen edges.
- **Collapsed Pill Dimension:**
  - Left / Right Dock: 52px width × 96px height.
  - Top / Bottom Dock: 96px width × 52px height.
- **Visualizer Tower Spec:** 4 vertical rounded pillars (`width: 3px`, `border-radius: 9999px`), green `#22c55e`, CSS GPU transform `scaleY(0.25 to 1.0)`.

---

## 5. Micro-Interactions & Transitions

- **Hover States:** Seamless 150ms ease-out transitions (`transition: all 150ms cubic-bezier(0.16, 1, 0.3, 1)`).
- **Dock Pill Expansion:** Smooth 250ms spring animation when moving mouse over collapsed screen edge.
- **Double-Click Restore:** Double-clicking the PiP player window or collapsed pill immediately focuses and unminimizes the main Pravix window.
