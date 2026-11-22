// @vitest-environment jsdom
//
// Settings ▸ Appearance ▸ Workspace ▸ UI scale offers no step that would shrink the main window's
// working area under the 1366×768 comfort floor (useScale.ts `scaleCeiling`): such chips stay in
// the row, disabled, with a short reason. The hook side (clamp on load and resize, the stored
// value kept) is useScale.ceiling.test.ts.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { SettingsPanel } from "./SettingsPanel";
import defaultSettings from "./__fixtures__/defaultSettings.json";
import type { FeaturesApi } from "../useFeatures";
import type { Scale, ScaleMode } from "../useScale";
import { EN } from "../i18n";

// THE BUDGET: the house 15 s, as in SettingsPanel.textsize.test.tsx (a loaded full suite on
// this box has run SettingsPanel cases up to 20 times slower than one core, past vitest's 5 s).
vi.setConfig({ testTimeout: 15_000 });

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {};
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null));
    return spies[name];
  };
  return { spies, get };
});

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const mod: Record<string, unknown> = {};
  for (const name of Object.keys(actual)) {
    mod[name] =
      typeof actual[name] === "function" ? api.get(name) : actual[name];
  }
  return mod;
});
vi.mock("../toast", () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}));

const features = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: "full",
  setProfile: vi.fn(),
} as unknown as FeaturesApi;

function renderPanel(
  scaleMode: ScaleMode,
  scale: Scale,
  scaleCap: Scale = 100,
) {
  return render(
    <SettingsPanel
      target="workspace"
      activeRadioId={0}
      scale={scale}
      scaleMode={scaleMode}
      scaleCap={scaleCap}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density="standard"
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />,
  );
}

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

beforeEach(() => {
  api.get("getRigModels").mockImplementation(() => Promise.resolve([]));
  api.get("getAllRigModels").mockImplementation(() => Promise.resolve([]));
  api
    .get("getSerialPortsDetailed")
    .mockImplementation(() => Promise.resolve([]));
  api.get("getBandPlan").mockImplementation(() => Promise.resolve([]));
  api
    .get("getAudioDevices")
    .mockImplementation(() => Promise.resolve({ input: [], output: [] }));
  api.get("getCredentialsStatus").mockImplementation(() => Promise.resolve([]));
  api.get("getConnectionLog").mockImplementation(() => Promise.resolve([]));
  api.get("detectRigs").mockImplementation(() => Promise.resolve([]));
  api.get("appVersion").mockImplementation(() => Promise.resolve("1.2.6"));
  api
    .get("getSettings")
    .mockImplementation(() =>
      Promise.resolve({
        ...defaultSettings,
        mycall: "KD9TAW",
        mygrid: "EN52",
      } as never),
    );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  setWin(1024, 768);
  cleanup();
  vi.clearAllMocks();
});

const OVER = (max: number) =>
  EN["settings.workspace.scale.overFloor"].replace("{{max}}", String(max));
const chips = (g: HTMLElement) =>
  within(g)
    .getAllByRole("button")
    .map(
      (b) =>
        [
          b.textContent,
          (b as HTMLButtonElement).disabled,
          b.getAttribute("title"),
        ] as const,
    );

describe("Settings ▸ Workspace ▸ UI scale: nothing above the comfort-floor ceiling is offered", () => {
  // [window, the highest Manual step offered]
  const SIZES: Array<[number, number, Scale]> = [
    [1366, 768, 100],
    [1920, 1080, 125],
    [2560, 1440, 175],
    [1280, 720, 100], // under the floor: 100 stays offered
  ];
  for (const [w, h, max] of SIZES) {
    it(`Manual at ${w}×${h} offers up to ${max}%, the rest disabled with the reason`, async () => {
      setWin(w, h);
      renderPanel(100, 100);
      const g = await screen.findByRole("group", {
        name: EN["settings.workspace.scale.aria"],
      });
      for (const [label, disabled, title] of chips(g)) {
        const s = parseInt(label ?? "", 10);
        if (s > max) {
          expect(disabled, `${label} at ${w}×${h}`).toBe(true);
          expect(title, `${label} at ${w}×${h}`).toBe(OVER(max));
        } else {
          expect(disabled, `${label} at ${w}×${h}`).toBe(false);
          expect(title, `${label} at ${w}×${h}`).toBeNull();
        }
      }
    });
  }

  it("Auto cap chips above the ceiling are disabled with the floor reason, even where the fit reaches them", async () => {
    setWin(1366, 1500); // the content fit reaches 110 here; the floor does not
    renderPanel("auto", 100);
    const g = await screen.findByRole("group", {
      name: EN["settings.workspace.scale.cap.aria"],
    });
    const byLabel = new Map(chips(g).map(([l, d, t]) => [l, { d, t }]));
    expect(byLabel.get("100%")).toEqual({ d: false, t: null });
    expect(byLabel.get("110%")).toEqual({ d: true, t: OVER(100) });
    expect(byLabel.get("175%")?.d).toBe(true);
  });

  it("a stored pin above the ceiling shows the applied step pressed", async () => {
    setWin(1366, 768);
    renderPanel(175, 100); // useScale applied 100; the stored pin stays 175
    const g = await screen.findByRole("group", {
      name: EN["settings.workspace.scale.aria"],
    });
    const pressed = within(g)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => b.textContent);
    expect(pressed).toEqual(["100%"]);
  });
});
