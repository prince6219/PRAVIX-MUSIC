# Pravix Screen-Edge Docking & Floating PiP System

This document explains the technical implementation of Pravix's **Screen-Edge Docked Floating Overlay**, including edge-detection physics, multi-monitor geometry, auto-collapse behavior, hover-to-expand transitions, and GPU equalizer rendering.

---

## 1. Overview & Interaction Goals

The Pravix Floating Overlay is an intelligent desktop music widget designed as an alternative to bulky, permanently visible floating mini-players:

* **Freedom of Movement:** Users can freely drag the overlay anywhere across all displays.
* **Intelligent Edge Docking:** On mouse release, the overlay detects the nearest screen edge (**LEFT**, **RIGHT**, **TOP**, or **BOTTOM**) and snaps flush against that edge.
* **Auto-Collapse into a Tab:** Immediately after docking, the overlay collapses, leaving only a compact, rounded glassmorphic pill/tab visible at the screen edge.
* **Hover-to-Expand:** Moving the mouse over the visible docked tab slides the full Spotify-grade player into view without requiring a click.
* **Auto-Collapse Delay (1.5s):** When the mouse leaves the expanded overlay, a 1.5-second timer starts before smoothly sliding back into collapsed mode.
* **Zero Focus Stealing:** The overlay window never steals keyboard focus from active games, code editors, or browser tabs (`focusable: false`, `skipTaskbar: true`).

---

## 2. Geometry & Docking Physics (`electron/pip.ts`)

```mermaid
stateDiagram-v2
    [*] --> CollapsedDocked: App Start / Dock Snap
    CollapsedDocked --> Expanding: Mouse Enters Tab
    Expanding --> Expanded: Slide Animation (240ms)
    Expanded --> Collapsing: Mouse Leaves Overlay (1.5s delay)
    Collapsing --> CollapsedDocked: Slide Out & Shrink Window
    Expanded --> Dragging: User Drags Overlay
    Dragging --> CollapsedDocked: Mouse Release Snap to Nearest Edge
```

### A. Dimensions & Bounds Management

The Electron `BrowserWindow` physically resizes between two modes to prevent transparent, invisible window regions from blocking mouse clicks on underlying desktop applications:

| State | Dock Edge | Window Size | UI Component |
|---|---|---|---|
| **Collapsed** | `left` / `right` | 44 × 116 px | Vertical pill with album art, equalizer, chevron |
| **Collapsed** | `top` / `bottom` | 140 × 42 px | Horizontal bar with album art, title, equalizer, chevron |
| **Expanded** | Any edge | 340 × 348 px (Full) / 320 × 110 px (Compact) | Full player with track details, timeline slider, volume |

### B. Nearest Edge Snapping Algorithm
When dragging ends, `electron/pip.ts` calculates the drop coordinate against the display's `workArea` (excluding taskbar):

```ts
// Calculate distance from center to all 4 edges of the monitor workArea
const dLeft   = Math.abs(centerX - workArea.x);
const dRight  = Math.abs(workArea.x + workArea.width - centerX);
const dTop    = Math.abs(centerY - workArea.y);
const dBottom = Math.abs(workArea.y + workArea.height - centerY);

const min = Math.min(dLeft, dRight, dTop, dBottom);
const edge = min === dLeft ? "left" : min === dRight ? "right" : min === dTop ? "top" : "bottom";
```

### C. Multi-Monitor Coordinate Clamping & DPI Scaling
* Electron’s `screen.getDisplayMatching(bounds)` identifies the target display, including secondary monitors with negative virtual desktop coordinates (e.g., monitor to the left of primary display).
* Coordinates are strictly clamped inside `workArea` bounds to ensure the tab is never placed off-screen or covered by the Windows taskbar.
* Saved state (`dockState`) persists across application restarts. If a previously saved monitor is disconnected, Pravix gracefully re-anchors the overlay to the primary display.

---

## 3. UI Implementation & Transitions (`src/pip/PipApp.tsx`)

### A. Animation Phases & State Synchronization
The UI coordinates with the Main Process across four discrete phases:
1. `"collapsed"`: Only the glassmorphism docked tab is rendered.
2. `"expanding"`: Electron window bounds expand to full size first, and CSS transforms slide the player smoothly inward.
3. `"expanded"`: Full controls are interactive (seek slider, volume, like burst, track links).
4. `"collapsing"`: CSS transforms slide the player outward. Once the 240ms transition finishes, `window.pravix.pipCollapseDone()` instructs Electron to shrink the window back to the tab size.

### B. Anti-Flicker & Interaction Protection
* **Slider Interaction Lock:** When a user is seeking a track or adjusting volume, `interactingRef.current = true` cancels any collapse timers.
* **Double Click to Restore:** Double-clicking either the collapsed tab or the expanded overlay invokes `window.pravix.pipShowMain()` to bring the primary Pravix window to the front.

---

## 4. GPU-Accelerated Equalizer Animation

The 4-bar green equalizer (`AnimatedEqualizer`) indicates live audio playback without CPU overhead:

* **Fixed Layout Geometry:** Built with physical HTML `<span>` elements (`w-[2.5px]`, `h-[14px]`, `rounded-full`, `bg-[#1ed760]`).
* **Hardware Compositing:** Animated using CSS `transform: scaleY()` with `transform-origin: bottom` and `will-change: transform`.
* **Zero Vanishing Guarantee:** Because `scaleY` scales between `0.35` (5px) and `1.0` (14px) anchored to the baseline, the bars bounce at 60 FPS and **can never vanish or glitch** regardless of SVG rendering bugs or state re-renders.
* **Resting State:** When music is paused, keyframe animation stops (`animation: none`), resting stably at staggered heights (45%, 90%, 60%, 75%).
