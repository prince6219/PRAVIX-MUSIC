import { test } from "node:test";
import assert from "node:assert/strict";

// Re-implement the pure geometry functions matching electron/pip.ts
// to test them under simulated displays and monitor topologies
const TAB_V_W = 44;
const TAB_V_H = 116;
const TAB_H_W = 140;
const TAB_H_H = 42;
const PIP_BAR_W = 320;
const PIP_BAR_H = 76;
const PIP_DEFAULT_W = 360;
const PIP_DEFAULT_H = 148;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function resolveDisplay(displayId, displays, primary) {
  if (typeof displayId === "number" && displayId !== 0) {
    const found = displays.find((d) => d.id === displayId);
    if (found) return found;
  }
  return primary;
}

function getExpandedRect(state, displays, primary, customW = PIP_DEFAULT_W, customH = PIP_DEFAULT_H) {
  const d = resolveDisplay(state.displayId, displays, primary);
  const wa = d.workArea;
  const width = state.compact ? PIP_BAR_W : clamp(customW, 260, 580);
  const height = state.compact ? PIP_BAR_H : clamp(customH, 110, 580);
  const ratio = clamp(state.offsetRatio, 0, 1);

  let x = wa.x;
  let y = wa.y;

  switch (state.edge) {
    case "left":
      x = wa.x;
      y = Math.round(wa.y + ratio * Math.max(0, wa.height - height));
      break;
    case "right":
      x = wa.x + wa.width - width;
      y = Math.round(wa.y + ratio * Math.max(0, wa.height - height));
      break;
    case "top":
      x = Math.round(wa.x + ratio * Math.max(0, wa.width - width));
      y = wa.y;
      break;
    case "bottom":
      x = Math.round(wa.x + ratio * Math.max(0, wa.width - width));
      y = wa.y + wa.height - height;
      break;
  }

  return {
    x: clamp(x, wa.x, Math.max(wa.x, wa.x + wa.width - width)),
    y: clamp(y, wa.y, Math.max(wa.y, wa.y + wa.height - height)),
    w: width,
    h: height,
  };
}

function getTabRect(state, displays, primary, expRect) {
  const d = resolveDisplay(state.displayId, displays, primary);
  const wa = d.workArea;
  const exp = expRect ?? getExpandedRect(state, displays, primary);

  switch (state.edge) {
    case "left": {
      const tabY = clamp(
        Math.round(exp.y + (exp.h - TAB_V_H) / 2),
        wa.y,
        Math.max(wa.y, wa.y + wa.height - TAB_V_H)
      );
      return { x: wa.x, y: tabY, w: TAB_V_W, h: TAB_V_H };
    }
    case "right": {
      const tabY = clamp(
        Math.round(exp.y + (exp.h - TAB_V_H) / 2),
        wa.y,
        Math.max(wa.y, wa.y + wa.height - TAB_V_H)
      );
      return { x: wa.x + wa.width - TAB_V_W, y: tabY, w: TAB_V_W, h: TAB_V_H };
    }
    case "top": {
      const tabX = clamp(
        Math.round(exp.x + (exp.w - TAB_H_W) / 2),
        wa.x,
        Math.max(wa.x, wa.x + wa.width - TAB_H_W)
      );
      return { x: tabX, y: wa.y, w: TAB_H_W, h: TAB_H_H };
    }
    case "bottom": {
      const tabX = clamp(
        Math.round(exp.x + (exp.w - TAB_H_W) / 2),
        wa.x,
        Math.max(wa.x, wa.x + wa.width - TAB_H_W)
      );
      return { x: tabX, y: wa.y + wa.height - TAB_H_H, w: TAB_H_W, h: TAB_H_H };
    }
  }
}

function detectNearestEdge(bounds, wa) {
  const distLeft = Math.abs(bounds.x - wa.x);
  const distRight = Math.abs((wa.x + wa.width) - (bounds.x + bounds.w));
  const distTop = Math.abs(bounds.y - wa.y);
  const distBottom = Math.abs((wa.y + wa.height) - (bounds.y + bounds.h));

  const min = Math.min(distLeft, distRight, distTop, distBottom);
  let edge = "right";
  let offsetRatio = 0.35;

  if (min === distLeft) {
    edge = "left";
    const maxSpanY = Math.max(1, wa.height - bounds.h);
    offsetRatio = clamp((bounds.y - wa.y) / maxSpanY, 0, 1);
  } else if (min === distRight) {
    edge = "right";
    const maxSpanY = Math.max(1, wa.height - bounds.h);
    offsetRatio = clamp((bounds.y - wa.y) / maxSpanY, 0, 1);
  } else if (min === distTop) {
    edge = "top";
    const maxSpanX = Math.max(1, wa.width - bounds.w);
    offsetRatio = clamp((bounds.x - wa.x) / maxSpanX, 0, 1);
  } else {
    edge = "bottom";
    const maxSpanX = Math.max(1, wa.width - bounds.w);
    offsetRatio = clamp((bounds.x - wa.x) / maxSpanX, 0, 1);
  }

  return { edge, offsetRatio };
}

// Simulated displays
const PRIMARY_DISPLAY = {
  id: 1,
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const SECONDARY_DISPLAY = {
  id: 2,
  workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
};
const LEFT_DISPLAY = {
  id: 3,
  workArea: { x: -1920, y: 0, width: 1920, height: 1080 },
};

const ALL_DISPLAYS = [PRIMARY_DISPLAY, SECONDARY_DISPLAY, LEFT_DISPLAY];

test("docking to left edge positions overlay flush against the left boundary", () => {
  const state = { edge: "left", offsetRatio: 0.5, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.x, 0);
  assert.equal(exp.w, 360);
  assert.equal(exp.h, 150);
  assert.equal(exp.y, Math.round(0.5 * (1040 - 150)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.x, 0);
  assert.equal(tab.w, TAB_V_W);
  assert.equal(tab.h, TAB_V_H);
  // Vertically centered with the expanded overlay
  assert.equal(tab.y, Math.round(exp.y + (exp.h - TAB_V_H) / 2));
});

test("docking to right edge positions overlay flush against the right boundary", () => {
  const state = { edge: "right", offsetRatio: 0.25, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.x, 1920 - 360);
  assert.equal(exp.w, 360);
  assert.equal(exp.h, 150);
  assert.equal(exp.y, Math.round(0.25 * (1040 - 150)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.x, 1920 - TAB_V_W);
  assert.equal(tab.w, TAB_V_W);
  assert.equal(tab.h, TAB_V_H);
});

test("docking to top edge positions overlay flush against top work area", () => {
  const state = { edge: "top", offsetRatio: 0.4, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.y, 0);
  assert.equal(exp.x, Math.round(0.4 * (1920 - 360)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.y, 0);
  assert.equal(tab.w, TAB_H_W);
  assert.equal(tab.h, TAB_H_H);
  assert.equal(tab.x, Math.round(exp.x + (exp.w - TAB_H_W) / 2));
});

test("docking to bottom edge positions overlay flush against bottom taskbar", () => {
  const state = { edge: "bottom", offsetRatio: 0.6, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.y, 1040 - 150);
  assert.equal(exp.x, Math.round(0.6 * (1920 - 360)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.y, 1040 - TAB_H_H);
  assert.equal(tab.w, TAB_H_W);
  assert.equal(tab.h, TAB_H_H);
});

test("multi-monitor: secondary monitor coordinates correctly offset", () => {
  const state = { edge: "right", offsetRatio: 0.5, displayId: 2, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.x, 1920 + 2560 - 360);
  assert.equal(exp.y, Math.round(0.5 * (1400 - 150)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.x, 1920 + 2560 - TAB_V_W);
});

test("multi-monitor: left monitor with negative coordinates", () => {
  const state = { edge: "left", offsetRatio: 0.1, displayId: 3, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.x, -1920);
  assert.equal(exp.y, Math.round(0.1 * (1080 - 150)));

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.equal(tab.x, -1920);
});

test("fallback: disconnected monitor gracefully reverts to primary display", () => {
  const state = { edge: "right", offsetRatio: 0.35, displayId: 999, collapsed: false, compact: false };
  // Only primary display available now
  const exp = getExpandedRect(state, [PRIMARY_DISPLAY], PRIMARY_DISPLAY, 360, 150);
  assert.equal(exp.x, 1920 - 360);
  assert.equal(exp.y, Math.round(0.35 * (1040 - 150)));
});

test("nearest edge detection correctly identifies each screen edge on drop", () => {
  const wa = PRIMARY_DISPLAY.workArea;

  // Dropped near left edge
  const leftDrop = detectNearestEdge({ x: 20, y: 300, w: 360, h: 150 }, wa);
  assert.equal(leftDrop.edge, "left");

  // Dropped near right edge
  const rightDrop = detectNearestEdge({ x: 1700, y: 300, w: 360, h: 150 }, wa);
  assert.equal(rightDrop.edge, "right");

  // Dropped near top edge
  const topDrop = detectNearestEdge({ x: 500, y: 15, w: 360, h: 150 }, wa);
  assert.equal(topDrop.edge, "top");

  // Dropped near bottom edge
  const bottomDrop = detectNearestEdge({ x: 500, y: 950, w: 360, h: 150 }, wa);
  assert.equal(bottomDrop.edge, "bottom");
});

test("all four corners: top-left corner drop snaps safely without inaccessibility", () => {
  const wa = PRIMARY_DISPLAY.workArea;
  const drop = detectNearestEdge({ x: 5, y: 5, w: 340, h: 348 }, wa);
  // Clamped within bounds
  const state = { edge: drop.edge, offsetRatio: drop.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.ok(exp.x >= wa.x);
  assert.ok(exp.y >= wa.y);
  assert.ok(exp.x + exp.w <= wa.x + wa.width);
  assert.ok(exp.y + exp.h <= wa.y + wa.height);

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.ok(tab.x >= wa.x);
  assert.ok(tab.y >= wa.y);
  assert.ok(tab.x + tab.w <= wa.x + wa.width);
  assert.ok(tab.y + tab.h <= wa.y + wa.height);
});

test("all four corners: top-right corner drop snaps safely without inaccessibility", () => {
  const wa = PRIMARY_DISPLAY.workArea;
  const drop = detectNearestEdge({ x: 1910 - 340, y: 5, w: 340, h: 348 }, wa);
  const state = { edge: drop.edge, offsetRatio: drop.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.ok(exp.x >= wa.x);
  assert.ok(exp.y >= wa.y);
  assert.ok(exp.x + exp.w <= wa.x + wa.width);
  assert.ok(exp.y + exp.h <= wa.y + wa.height);

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.ok(tab.x >= wa.x);
  assert.ok(tab.y >= wa.y);
  assert.ok(tab.x + tab.w <= wa.x + wa.width);
  assert.ok(tab.y + tab.h <= wa.y + wa.height);
});

test("all four corners: bottom-left corner drop snaps safely without inaccessibility", () => {
  const wa = PRIMARY_DISPLAY.workArea;
  const drop = detectNearestEdge({ x: 5, y: 1035 - 348, w: 340, h: 348 }, wa);
  const state = { edge: drop.edge, offsetRatio: drop.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.ok(exp.x >= wa.x);
  assert.ok(exp.y >= wa.y);
  assert.ok(exp.x + exp.w <= wa.x + wa.width);
  assert.ok(exp.y + exp.h <= wa.y + wa.height);

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.ok(tab.x >= wa.x);
  assert.ok(tab.y >= wa.y);
  assert.ok(tab.x + tab.w <= wa.x + wa.width);
  assert.ok(tab.y + tab.h <= wa.y + wa.height);
});

test("all four corners: bottom-right corner drop snaps safely without inaccessibility", () => {
  const wa = PRIMARY_DISPLAY.workArea;
  const drop = detectNearestEdge({ x: 1910 - 340, y: 1035 - 348, w: 340, h: 348 }, wa);
  const state = { edge: drop.edge, offsetRatio: drop.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const exp = getExpandedRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.ok(exp.x >= wa.x);
  assert.ok(exp.y >= wa.y);
  assert.ok(exp.x + exp.w <= wa.x + wa.width);
  assert.ok(exp.y + exp.h <= wa.y + wa.height);

  const tab = getTabRect(state, ALL_DISPLAYS, PRIMARY_DISPLAY, exp);
  assert.ok(tab.x >= wa.x);
  assert.ok(tab.y >= wa.y);
  assert.ok(tab.x + tab.w <= wa.x + wa.width);
  assert.ok(tab.y + tab.h <= wa.y + wa.height);
});

test("out-of-bounds drag: extreme coordinates are clamped strictly inside workArea", () => {
  const wa = PRIMARY_DISPLAY.workArea;
  // Dragged way negative
  const dropNeg = detectNearestEdge({ x: -10000, y: -5000, w: 340, h: 348 }, wa);
  const stateNeg = { edge: dropNeg.edge, offsetRatio: dropNeg.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const expNeg = getExpandedRect(stateNeg, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.equal(expNeg.x, wa.x);
  assert.equal(expNeg.y, wa.y);

  // Dragged way positive
  const dropPos = detectNearestEdge({ x: 99999, y: 99999, w: 340, h: 348 }, wa);
  const statePos = { edge: dropPos.edge, offsetRatio: dropPos.offsetRatio, displayId: 1, collapsed: false, compact: false };
  const expPos = getExpandedRect(statePos, ALL_DISPLAYS, PRIMARY_DISPLAY, 340, 348);
  assert.equal(expPos.x + expPos.w, wa.x + wa.width);
  assert.equal(expPos.y + expPos.h, wa.y + wa.height);
});

test("persistence: dock state serialization and fallback roundtrip", () => {
  const stateToSave = {
    edge: "left",
    offsetRatio: 0.42,
    displayId: 2,
    collapsed: true,
    compact: false,
    width: 350,
    height: 360,
  };

  const serialized = JSON.stringify(stateToSave);
  const deserialized = JSON.parse(serialized);

  // Simulate readSavedDock validation
  const validEdge = ["left", "right", "top", "bottom"].includes(deserialized.edge) ? deserialized.edge : "right";
  const offsetRatio = clamp(deserialized.offsetRatio, 0, 1);
  const allDisplays = ALL_DISPLAYS;
  const validDisplay = allDisplays.some((d) => d.id === deserialized.displayId);
  const displayId = validDisplay ? deserialized.displayId : PRIMARY_DISPLAY.id;

  assert.equal(validEdge, "left");
  assert.equal(offsetRatio, 0.42);
  assert.equal(displayId, 2);
  assert.equal(deserialized.collapsed, true);

  // Test with disconnected display (id: 888)
  const disconnectedSaved = { ...deserialized, displayId: 888 };
  const fallbackDisplayId = allDisplays.some((d) => d.id === disconnectedSaved.displayId)
    ? disconnectedSaved.displayId
    : PRIMARY_DISPLAY.id;
  assert.equal(fallbackDisplayId, PRIMARY_DISPLAY.id);
});
