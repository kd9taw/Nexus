// @vitest-environment jsdom
//
// THE COMFORT FLOOR'S CEILING. Nexus's own UI scale (`--ui-zoom`) never shrinks the main window's
// effective working area below 1366×768: the highest scale offered or applied is
// min(windowW / 1366, windowH / 768), snapped DOWN to a ladder step and never below 100. A stored
// pin, a raised cap or an Auto result above it is clamped on load and on every resize, and the
// stored value is kept, so a bigger window gets it back.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { scaleCeiling, useScale, SCALE_STEPS, COMFORT_FLOOR } from "./useScale";

const MODE_KEY = "nexus-ui-scale-mode";
const CAP_KEY = "nexus-ui-scale-cap";

function setWin(w: number, h: number) {
  Object.defineProperty(window, "innerWidth", {
    value: w,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: h,
    configurable: true,
    writable: true,
  });
}

async function resizeTo(w: number, h: number) {
  setWin(w, h);
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  setWin(1024, 768);
});

describe("scaleCeiling", () => {
  it("is 100 on the floor screen, the step under the ratio above it, and never below 100", () => {
    expect(scaleCeiling(1366, 768)).toBe(100);
    expect(scaleCeiling(1440, 900)).toBe(100); // 1.05 × 1.17: no step between 100 and 110
    expect(scaleCeiling(1600, 900)).toBe(110); // 1.17
    expect(scaleCeiling(1920, 1080)).toBe(125); // 1.405 → the 125 step (the ladder has no 140)
    expect(scaleCeiling(2560, 1440)).toBe(175); // 1.87 → 175
    expect(scaleCeiling(3840, 2160)).toBe(175); // the ladder's top
    expect(scaleCeiling(1280, 720)).toBe(100); // under the floor: best effort, 100 stays offered
    expect(scaleCeiling(780, 438)).toBe(100);
  });

  it("never lets a step it allows shrink the working area under the floor (window at or over it)", () => {
    for (let w = COMFORT_FLOOR.w; w <= 4000; w += 37) {
      for (let h = COMFORT_FLOOR.h; h <= 2400; h += 29) {
        const c = scaleCeiling(w, h);
        expect(SCALE_STEPS).toContain(c);
        expect(w / (c / 100), `${w}×${h} @${c}`).toBeGreaterThanOrEqual(
          COMFORT_FLOOR.w,
        );
        expect(h / (c / 100), `${w}×${h} @${c}`).toBeGreaterThanOrEqual(
          COMFORT_FLOOR.h,
        );
      }
    }
  });
});

describe("useScale under the comfort-floor ceiling (main window)", () => {
  it("clamps a stored pin on load and keeps the stored value", () => {
    localStorage.setItem(MODE_KEY, "175");
    setWin(1366, 768);
    const { result } = renderHook(() => useScale());
    expect(result.current.scale).toBe(100);
    expect(result.current.mode).toBe(175);
    expect(localStorage.getItem(MODE_KEY)).toBe("175");
  });

  it("re-clamps a pin on resize, and a bigger window gets the stored pin back", async () => {
    localStorage.setItem(MODE_KEY, "175");
    setWin(1920, 1080);
    const { result } = renderHook(() => useScale());
    expect(result.current.scale).toBe(125);
    await resizeTo(1366, 768);
    expect(result.current.scale).toBe(100);
    await resizeTo(2560, 1440);
    expect(result.current.scale).toBe(175);
    expect(localStorage.getItem(MODE_KEY)).toBe("175");
  });

  it("a pin under the ceiling applies as pinned", () => {
    localStorage.setItem(MODE_KEY, "110");
    setWin(1920, 1080);
    const { result } = renderHook(() => useScale());
    expect(result.current.scale).toBe(110);
  });

  it("Auto never exceeds the ceiling, even under a raised cap on a tall window, on load or resize", async () => {
    localStorage.setItem(CAP_KEY, "175");
    setWin(1366, 1500); // fits 1200×900 at 110, but 110 leaves 1242 px of width
    const { result } = renderHook(() => useScale());
    expect(result.current.scale).toBe(100);
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(result.current.scale).toBe(100);
    expect(result.current.cap).toBe(175);
    await resizeTo(2560, 2000);
    expect(result.current.scale).toBeLessThanOrEqual(scaleCeiling(2560, 2000));
    expect(localStorage.getItem(CAP_KEY)).toBe("175");
  });

  it("Auto in field mode never exceeds the ceiling either", async () => {
    setWin(1400, 1080); // field fit alone would give 125, leaving 1120 px of width
    const { result } = renderHook(() => useScale(true));
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(result.current.scale).toBe(100);
  });

  it("a pop-out keeps its own fit ceiling (the floor is the main working area)", () => {
    window.history.replaceState(null, "", "/?panel=bandmapCw");
    localStorage.setItem(MODE_KEY, "150");
    setWin(760, 780);
    const { result } = renderHook(() => useScale());
    expect(result.current.scale).toBe(150);
  });
});
