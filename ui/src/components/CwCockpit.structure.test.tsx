// @vitest-environment jsdom
//
// CW COCKPIT SHELL STRUCTURE (2026-07-30 layout assessment, design3 §3/§5).
//
// The twin of PhoneCockpit.structure.test.tsx, pinning the same contract on the cockpit
// that has the MOST content blocks (eight ids in the ⊞ vocabulary): header chrome, the
// scope, ONE pane region and the pinned TX dock.
//
// The CW-specific clauses:
//   - DECODE is the wide pane — it leads the region, and at three columns it gets the
//     leading (1.6fr) track, exactly where Phone puts Band Activity.
//   - The F-key MACROS and the type-ahead send bar are TX chrome, so they render in
//     .cockpit-txdock, never in a pane. A macro is a one-click transmit; a pane scrolls.
//     (design3 §4 proposed "macros become a pane" and then, three words later, moved the
//     send bar to the dock "because key/abort must obey the same reachability rule as
//     PTT" — the two halves contradict each other and the reachability rule wins.)
//   - TX meters render in the dock beside the send controls (they self-null between
//     overs, so a frame around them would be a titled empty box every time you stop
//     keying — the "empty black box" complaint rebuilt).
//
// Heavy children are stubbed: this asserts the SHELL's structure, not pane behaviour.
// jsdom has no layout, so widths are stubbed the way useRegionCols.test.tsx does.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
import { installRecentLog, recentRows, resetRecentLog } from './RecentQsosPane.testkit'
import { CwCockpit } from './CwCockpit'
import type { AppSnapshot } from '../types'
import type { CwPanelId, PanelLayoutApi } from '../features/panelState'
import { CW_PANELS, panelStorageKey, usePanelLayout } from '../features/panelState'
import { publishFeedBoards } from '../features/selfFed/feeds'

const decodeState = {
  text: 'CQ CQ DE KD9TAW',
  wpm: 22,
  sent: [] as string[],
  keyerError: null as string | null,
  paddleTookOver: false,
  leftOut: '',
  candidates: [] as { call: string; best: boolean }[],
  state: 'listening',
  headline: '',
  prompt: '',
  recommended: null as string | null,
  workedCall: null as string | null,
  rst: null as string | null,
  name: null as string | null,
}

/** What the mount-time `getSettings` resolves with. Mutable per test, like `decodeState` —
 *  the cockpit reads `rigModel` from here to decide whether the CAT-keying caution applies. */
const settingsState = {
  macros: { cwProfiles: [] as unknown[], activeCwProfile: 0 },
  rigModel: 0,
}
/** The backend's "CAT CW keying is unproven on this model" list. Empty = rule unread. */
let unprovenModels: number[] = []

vi.mock('../api', () => ({
  getSettings: vi.fn(async () => settingsState),
  getCatCwUnprovenRigModels: vi.fn(async () => unprovenModels),
  setSettings: vi.fn(async () => ({})),
  sendCw: vi.fn(async () => {}),
  setCwKeyer: vi.fn(async () => null),
  setCwWpm: vi.fn(async () => {}),
  stopCw: vi.fn(async () => {}),
  cwDecode: vi.fn(async () => decodeState),
  cwClear: vi.fn(async () => {}),
  setAiCw: vi.fn(async () => {}),
  selectPeer: vi.fn(async () => null),
  previewCw: vi.fn(async (t: string) => t),
  pointRotatorAtCall: vi.fn(async () => 0),
  setRigFunc: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  setNrLevel: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
  setTune: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  getCallStats: vi.fn(async () => null),
}))

vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
// The stub reports `titled` so this suite can see the ONE prop that is a placement decision
// rather than log behaviour: whether the strip draws its own heading under a frame head that
// already says LOG. The strip's own half is in LogEntry.density.test.tsx.
vi.mock('./LogEntry', () => ({
  // A click stands in for a call settling in the strip (LogEntry `onEntryCall`): the Stats pane's source.
  LogEntry: (p: { titled?: boolean; onEntryCall?: (call: string) => void }) => (
    <div data-testid="log-stub" data-titled={String(p.titled ?? true)} onClick={() => p.onEntryCall?.('W1AW')} />
  ),
}))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

/** The observed element's callback, so a test can fire a resize the way the browser does. */
let fire: (() => void) | null = null
beforeEach(() => {
  fire = null
  decodeState.sent = []
  decodeState.keyerError = null
  decodeState.paddleTookOver = false
  decodeState.leftOut = ''
  settingsState.rigModel = 0
  unprovenModels = []
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      fire = cb
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

/** jsdom has no layout: clientWidth is 0 unless stubbed. */
function stubWidth(el: Element, w: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => w })
}

/** Flush the hook's rAF debounce. */
async function frame() {
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  })
}

/** Snapshot of a CAT rig that reports NB/NR + NR-level/AGC, so the DSP and RX-DSP-levels
 *  aux panes render. (scopeCtl needs a live native scope feed, which the stubbed PhoneScope
 *  never reports — deliberately out of scope here, exactly as in the Phone twin.) */
function makeSnap(over: Record<string, unknown> = {}): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    radio: {
      dialMhz: 14.05,
      band: '20m',
      catOk: true,
      sideband: 'USB',
      rigMode: 'CW',
      transmitting: false,
      txEnabled: true,
      txAllowed: true,
      cwWpm: 22,
      cwKeyer: 'cat',
      nrLevel: 0.3,
      agc: 'fast',
      nb: true,
      nr: true,
      notch: null,
      filterWidthHz: 500,
      splitTxMhz: null,
      smeterDb: null,
      ...over,
    },
  } as unknown as AppSnapshot
}

function fakePanels(removed: CwPanelId[] = []): PanelLayoutApi<CwPanelId> {
  return {
    layout: { v: 1, state: {}, share: {} },
    // The large TX meters pane ships hidden, in this fake as in the record.
    stateOf: (id) => (removed.includes(id) || id === 'txMetersPane' ? 'removed' : 'docked'),
    setPanelState: () => {},
    shareOf: () => 1,
    setShare: () => {},
    setShares: () => {},
    undo: () => {},
    canUndo: false,
    undoRemoves: [],
    reset: () => {},
  }
}

async function renderCockpit(props: Partial<Parameters<typeof CwCockpit>[0]> = {}) {
  const r = render(<CwCockpit snap={makeSnap()} theme="dark" onWorkSpot={() => {}} spots={[]} {...props} />)
  // Let the mount-time getSettings / cwDecode / previewCw promises land.
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return r
}

describe('CwCockpit pane-grid shell', () => {
  it('the shell holds no child kinds beyond the contract (design3 §5 rule 1)', async () => {
    // Same census as the Phone twin. CW's extra sanctioned kind is the keyer-error
    // banner (.cw-keyer-warn) — alert chrome, in-flow above the scope. SpotDialog
    // (.logconfirm-backdrop when open) is mocked null here.
    decodeState.keyerError = 'no keying port'
    await renderCockpit()
    const shell = document.querySelector('main.layout.single.cw-cockpit')!
    const ALLOWED = [
      '.cockpit-header',
      '.cw-keyer-warn',
      '.ph-scope-panel',
      '.pane-splitter',
      '.cockpit-txstrip',
      '.cockpit-panes',
      '.cockpit-txdock',
      '.logconfirm-backdrop',
    ]
    for (const el of Array.from(shell.children)) {
      expect(
        ALLOWED.some((s) => el.matches(s)),
        `unexpected shell-level child <${el.tagName.toLowerCase()} class="${el.className}">`,
      ).toBe(true)
    }
    expect(shell.querySelectorAll(':scope > .cockpit-panes').length).toBe(1)
    expect(shell.querySelectorAll(':scope > .cockpit-txdock').length).toBe(1)
    // THE TX STRIP (2026-10-01): exactly one, a shell child directly under the scope (after
    // its divider), holding the stop controls the header used to hold — and the header none.
    const strips = shell.querySelectorAll(':scope > .cockpit-txstrip')
    expect(strips.length, 'no TX strip in the shell').toBe(1)
    expect(strips[0].previousElementSibling?.matches('.pane-splitter'), 'the TX strip is not directly under the scope').toBe(true)
    const named = (root: Element, re: RegExp) => [...root.querySelectorAll('button')].filter((b) => re.test(b.textContent!.trim()))
    expect(named(strips[0], /^stop tx$/i).length, 'Stop TX is not in the TX strip').toBe(1)
    expect(named(strips[0], /^tune$/i).length, 'Tune is not in the TX strip').toBe(1)
    expect(named(shell.querySelector('.cockpit-header')!, /^stop tx$|^tune$|^tuning…$|^atu$|tx (on|off)$/i), 'the header still draws a transmit control').toEqual([])
    expect(document.querySelector('.cw-keyer-warn'), 'warn banner did not render — census untested').not.toBeNull()
  })

  it('renders exactly one .cockpit-panes region, tier-stamped by useRegionCols', async () => {
    await renderCockpit()
    const regions = document.querySelectorAll('.cockpit-panes')
    expect(regions.length).toBe(1)
    // jsdom width 0 → the hook keeps its initial tier 1, stamped before first paint.
    expect(regions[0].getAttribute('data-cols')).toBe('1')
    // Tier 1 renders the two-column grouping (it stacks — the region is the scroller).
    expect(regions[0].querySelectorAll(':scope > .cockpit-col').length).toBe(2)
  })

  it('every operator-content block renders through a CockpitPaneFrame inside the region', async () => {
    decodeState.sent = ['CQ CQ DE KD9TAW K']
    await renderCockpit()
    // `rigctl` is the MERGED rig-control frame (2026-08-04 density pass): scopeCtl, dsp and
    // rxdsp are still three ⊞ ids with three menu entries, but they are three GROUPS inside
    // one frame now, so the frame they render through is `rigctl`.
    for (const id of ['decode', 'sent', 'bandActivity', 'copilot', 'rigctl', 'log']) {
      const pane = document.querySelector(`[data-pane="${id}"]`)
      expect(pane, `pane "${id}" missing`).not.toBeNull()
      expect(pane!.classList.contains('pane-frame'), `"${id}" is not a .pane-frame`).toBe(true)
      expect(pane!.closest('.cockpit-panes'), `"${id}" renders outside the region`).not.toBeNull()
    }
    // The frames actually contain their content (not empty shells beside it).
    expect(document.querySelector('[data-pane="decode"] .cw-decode-text')).not.toBeNull()
    expect(document.querySelector('[data-pane="log"] [data-testid="log-stub"]')).not.toBeNull()
    expect(
      document.querySelector('[data-pane="bandActivity"] [data-testid="bandstrip-stub"]'),
    ).not.toBeNull()
  })

  it('the log pane tells the strip the frame already titles it', async () => {
    // The frame head reads LOG and is the pane's accessible name; the strip's own
    // "Log this QSO" said it again ~30px above a Log button that was already below the
    // fold at the default window. `titled` defaults TRUE, so a host that stops passing it
    // silently gets the duplicate back — hence the assertion here and not in the strip.
    await renderCockpit()
    const stub = document.querySelector('[data-pane="log"] [data-testid="log-stub"]')!
    expect(stub.getAttribute('data-titled')).toBe('false')
  })

  // ── THE MERGE MUST NOT COST THE OPERATOR A SWITCH (2026-08-04 density pass) ──────────
  // Three frames became one, and the whole defence of that is that the ⊞ VOCABULARY did not
  // change: scopeCtl / dsp / rxdsp are still three ids, three menu entries and three reason
  // notes, each still gating exactly the group it names. A merge that quietly made them one
  // switch would be taking a capability away, not deleting chrome — so the gating is driven
  // one id at a time here rather than trusted.
  it('the three ⊞ ids still gate their own groups independently inside the merged frame', async () => {
    await renderCockpit()
    const all = document.querySelector('[data-pane="rigctl"]')!
    expect(all.querySelector('[aria-label="Rig DSP functions"]')).not.toBeNull()
    expect(all.querySelector('[aria-label="RX DSP levels"]')).not.toBeNull()
    cleanup()

    // Untick DSP alone: its group goes, the RX DSP levels beside it stay.
    await renderCockpit({ panels: fakePanels(['dsp']) })
    const noDsp = document.querySelector('[data-pane="rigctl"]')!
    expect(noDsp, 'the merged frame vanished when one of its three groups was hidden').not.toBeNull()
    expect(noDsp.querySelector('[aria-label="Rig DSP functions"]')).toBeNull()
    expect(noDsp.querySelector('[aria-label="RX DSP levels"]')).not.toBeNull()
    cleanup()

    // Untick RX DSP levels alone: the mirror.
    await renderCockpit({ panels: fakePanels(['rxdsp']) })
    const noLevels = document.querySelector('[data-pane="rigctl"]')!
    expect(noLevels.querySelector('[aria-label="Rig DSP functions"]')).not.toBeNull()
    expect(noLevels.querySelector('[aria-label="RX DSP levels"]')).toBeNull()
    cleanup()

    // Untick both (and the rig has no native scope in this fixture): the frame itself goes,
    // rather than leaving a titled empty box — the "empty black box" complaint rebuilt.
    await renderCockpit({ panels: fakePanels(['dsp', 'rxdsp']) })
    expect(document.querySelector('[data-pane="rigctl"]')).toBeNull()
  })

  it('macros, the send bar and the TX meters live in the pinned dock — never in a pane', async () => {
    await renderCockpit({ snap: makeSnap({ transmitting: true, swr: 1.2 }) })
    const dock = document.querySelector('.cockpit-txdock')
    expect(dock, 'no .cockpit-txdock').not.toBeNull()
    for (const sel of ['.cw-macros', '.cw-send', '.cw-type', '.cw-send-btn', '.cw-macro']) {
      const el = document.querySelector(sel)
      expect(el, `${sel} missing`).not.toBeNull()
      expect(el!.closest('.cockpit-txdock'), `${sel} is not in the TX dock`).not.toBeNull()
      expect(
        el!.closest('.pane-frame'),
        `${sel} is inside a pane frame — a pane scrolls, transmit controls must not`,
      ).toBeNull()
      expect(el!.closest('.cockpit-panes'), `${sel} is inside the pane region`).toBeNull()
    }
    // The dock holds no pane frames at all. Not because "TX chrome has no id" — the dock also
    // renders TxMeters, and `txmeters` IS in CW_PANEL_IDS (CwCockpit.tsx says so) — but because
    // nothing in the dock renders THROUGH CockpitPaneFrame, so no pane scroller can carry the
    // macros or the send bar out of reach.
    expect(dock!.querySelector('.pane-frame')).toBeNull()
    // And the dock comes AFTER the region in the DOM (pinned at the bottom).
    const region = document.querySelector('.cockpit-panes')!
    expect(region.compareDocumentPosition(dock!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('the dock’s keep row is one direct dock child holding Send', async () => {
    // THE KEEP ROW (2026-11-05): the one dock row that stays parked when the dock folds on a small window at a
    // large zoom (cockpit-panes.css `.cockpit-txdock[data-fold='on']`, CockpitTxStrip decideFold). Exactly one,
    // a DIRECT dock child (a sticky box never leaves its containing block), and it holds Send and the text it sends
    // (CW's stop controls are the strip's Stop TX and the Esc key).
    await renderCockpit()
    const dock = document.querySelector('.cockpit-txdock')!
    const keeps = dock.querySelectorAll('.cockpit-txdock-keep')
    expect(keeps.length, 'not exactly one keep row').toBe(1)
    expect(keeps[0].parentElement, 'the keep row is not a direct dock child').toBe(dock)
    expect(keeps[0].querySelector('.cw-send-btn'), 'Send is not in the keep row: folded, it would scroll away').not.toBeNull()
    expect(keeps[0].querySelector('.cw-type')).not.toBeNull()
    expect(keeps[0].querySelector('.cw-macro'), 'a macro key parks with the keep row').toBeNull()
  })

  it("⊞ Panels 'removed' still hides exactly the pane it names", async () => {
    await renderCockpit({ panels: fakePanels(['decode']) })
    expect(document.querySelector('[data-pane="decode"]')).toBeNull()
    expect(document.querySelector('[data-pane="copilot"]')).not.toBeNull()
    expect(document.querySelector('[data-pane="log"]')).not.toBeNull()
    // The macros and the send bar are not gated by the menu — they have no id to gate. (That
    // is this cockpit's own choice, not the stop line: they are SENDERS, and the rule is
    // indifferent to senders — CwCockpit.tsx's region comment says the same.)
    expect(document.querySelector('.cockpit-txdock .cw-send-btn')).not.toBeNull()
    expect(document.querySelector('.cockpit-txdock .cw-macro')).not.toBeNull()
  })

  // ── THE SCOPE STRIP IS A PANEL NOW (operator, 2026-08-16) — the Phone twin of this pair.
  it('the scope strip is SHOWN by default — the ⊞ entry is an option, not a new default', async () => {
    await renderCockpit()
    expect(document.querySelector('.ph-scope-panel'), 'the scope went missing on a stock layout').not.toBeNull()
  })

  it("⊞ 'Scope' unticked takes the strip AND its splitter, and the region takes the height", async () => {
    await renderCockpit({ panels: fakePanels(['scope']) })
    expect(document.querySelector('.ph-scope-panel'), 'the strip survived its own hide').toBeNull()
    expect(
      document.querySelector('.pane-splitter'),
      'the scope splitter is still in the shell with no scope to size',
    ).toBeNull()
    const region = document.querySelector('.cockpit-panes')
    expect(region, 'hiding the scope took the pane region with it').not.toBeNull()
    expect(document.querySelector('[data-pane="log"]')).not.toBeNull()
    // `scopeCtl` is a DIFFERENT entry — the controls that command the rig's own panadapter,
    // in the region below — and hiding the display must not reach it. (It needs a live native
    // scope feed to mount at all, which this fixture's stubbed PhoneScope never reports, so
    // what is asserted here is that the two ids are not wired to each other.)
    expect(document.querySelector('[data-pane="scope"]'), 'the strip is a shell child, never a frame').toBeNull()
  })

  it('three columns group decode+sent | aux | log (decode leads the wide track)', async () => {
    decodeState.sent = ['CQ CQ DE KD9TAW K']
    await renderCockpit()
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('3')
    const cols = region.querySelectorAll(':scope > .cockpit-col')
    expect(cols.length).toBe(3)
    expect(cols[0].querySelector('[data-pane="decode"]')).not.toBeNull()
    expect(cols[0].querySelector('[data-pane="sent"]')).not.toBeNull()
    expect(cols[0].querySelectorAll('.pane-frame').length).toBe(2)
    // ONE frame for the three rig-control groups, and both groups the fixture rig can feed
    // are inside it — the merge must not have dropped one on the way in.
    const rig = cols[1].querySelector('[data-pane="rigctl"]')!
    expect(rig).not.toBeNull()
    expect(rig.querySelector('[aria-label="Rig DSP functions"]')).not.toBeNull()
    expect(rig.querySelector('[aria-label="RX DSP levels"]')).not.toBeNull()
    expect(cols[1].querySelector('[data-pane="bandActivity"]')).not.toBeNull()
    expect(cols[1].querySelector('[data-pane="copilot"]')).not.toBeNull()
    expect(cols[2].querySelector('[data-pane="log"]')).not.toBeNull()
    // The log column is the log form and nothing else — an exact census, so a stray pane
    // landing here still fails. (The contest-category footer was removed at the operator's
    // request, 2026-08-04: it is a Settings concern, not something a CW operator needs
    // occupying a pane on every QSO.)
    expect(cols[2].querySelectorAll('.pane-frame').length).toBe(1)
    // Panes are ROLE-typed: DECODE is the fill feed (weight 3 — its text genuinely uses
    // height); SENT and every control strip are content-fit so they can never hoard a
    // column (fix round 2, 2026-07-31).
    // so equal minmax(0,1fr) rows cannot starve the transcript the operator reads.
    const cwDecode = document.querySelector('[data-pane="decode"]') as HTMLElement
    expect(cwDecode.dataset.fit).toBe('fill')
    expect(cwDecode.style.flex).toContain('3 1 0')
    expect((document.querySelector('[data-pane="sent"]') as HTMLElement).dataset.fit).toBe('content')
    expect((document.querySelector('[data-pane="rigctl"]') as HTMLElement).dataset.fit).toBe('content')
  })

  // ── THE CONTEST-CATEGORY FOOTER IS GONE (operator, 2026-08-04) ──
  // It used to render as an always-present frame in the log column. Removed as unnecessary:
  // the assistance rules live in Settings ▸ Contesting, and a one-line note does not earn a
  // pane on a screen the operator works every QSO from. This guard is the inverse of the one
  // it replaces — it fails if the pane comes back.
  it('renders no contest-category pane', async () => {
    await renderCockpit({})
    expect(document.querySelector('[data-pane="assist"]')).toBeNull()
    expect(document.querySelector('.assist-note')).toBeNull()
  })

  // ── TIER FLIPS MUST NOT REMOUNT THE LOG FORM (fix-round D1, 2026-07-31) ────────────
  // LogEntry keeps every in-progress QSO field in plain useState; a remount wipes them
  // mid-QSO, and the click-to-work prefill cannot come back (pendingWork was consumed).
  // The columns are keyed so React reconciles them by identity across the cols ternary.
  // Node identity is the proxy for fiber survival — see the Phone twin. Run RED against
  // the unkeyed ternary before the fix.
  it('a 2↔3 tier flip keeps the log form (and the transcripts) mounted', async () => {
    decodeState.sent = ['CQ CQ DE KD9TAW K']
    await renderCockpit()
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1200)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('2')
    const log0 = document.querySelector('[data-testid="log-stub"]')!
    const decode0 = document.querySelector('[data-pane="decode"]')!
    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('3')
    expect(document.querySelector('[data-testid="log-stub"]')!.isSameNode(log0), 'log form remounted on 2→3').toBe(true)
    expect(document.querySelector('[data-pane="decode"]')!.isSameNode(decode0), 'decode transcript remounted on 2→3').toBe(true)
    stubWidth(region, 1200)
    act(() => fire!())
    await frame()
    expect(document.querySelector('[data-testid="log-stub"]')!.isSameNode(log0), 'log form remounted on 3→2').toBe(true)
    expect(document.querySelector('[data-pane="decode"]')!.isSameNode(decode0), 'decode transcript remounted on 3→2').toBe(true)
  })

  // ── THE MERGED FRAME STILL CHANGES COLUMNS ON A TIER FLIP, AND THAT MUST STAY COSMETIC ──
  // Aux panes move between the `aux` and `main` column divs on a 2↔3 flip, so React unmounts
  // and remounts them — documented and accepted since the rebuild, on the grounds that their
  // state lives in CwCockpit rather than in the pane. The 2026-08-04 merge put three control
  // groups (a range input among them) into ONE frame that moves, so that grounds is worth
  // holding to a test rather than a comment: drag NR, flip the tier, the value is still there.
  // (Fewer frames move than before — two became one — but the guard is about the value, not
  // the count.)
  it('a 2↔3 flip does not lose a rig-control value out of the merged frame', async () => {
    await renderCockpit()
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1200)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('2')
    const nr = () => document.querySelector('[aria-label="Noise-reduction level"]') as HTMLInputElement
    fireEvent.change(nr(), { target: { value: '72' } })
    expect(nr().value).toBe('72')

    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('3')
    expect(nr(), 'the merged rig frame did not survive the flip').not.toBeNull()
    expect(nr().value, 'the NR level was wiped by the tier flip — its state left the cockpit').toBe('72')
    // …and the AGC choice with it (a pressed chip, not an input).
    expect(
      document.querySelector('[aria-label="AGC speed"] [aria-pressed="true"]'),
      'the AGC selection was wiped by the tier flip',
    ).not.toBeNull()
  })

  it('emptying the leading column from ⊞ Panels does not remount the log form', async () => {
    // The column-count gate below is a NEW way for a `.cockpit-col` to disappear, and every
    // such path is a chance to wipe a half-typed QSO: LogEntry keeps its fields in plain
    // useState. This pins the ⊞ path the way the test above pins the resize path.
    //
    // HONEST SCOPE — measured, not assumed (mutation 2026-08-04). The two columns are
    // STATIC JSX SLOTS of one fragment, so slot 1 stays slot 1 whether or not slot 0
    // renders: dropping `key="log"` does NOT fail this test (it fails the 2↔3 tier flip
    // above, where the ternary swaps whole branches — that is where the keys are
    // load-bearing). What this catches is the gate being written so it REORDERS the
    // region's children — the array/filter spelling someone reaches for when tidying a
    // conditional — which is the way this path could start remounting the form.
    const snap = makeSnap({ nb: null, nr: null, notch: null, nrLevel: null, agc: null })
    const { rerender } = await renderCockpit({
      snap,
      onWorkSpot: undefined,
      panels: fakePanels(['sent', 'copilot', 'bandActivity']),
    })
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.querySelectorAll(':scope > .cockpit-col').length).toBe(2)
    const log0 = document.querySelector('[data-testid="log-stub"]')!

    // The operator unticks DECODE — the last pane the leading column had.
    await act(async () => {
      rerender(
        <CwCockpit
          snap={snap}
          theme="dark"
          onWorkSpot={undefined}
          spots={[]}
          panels={fakePanels(['decode', 'sent', 'copilot', 'bandActivity'])}
        />,
      )
    })
    await frame()
    expect(region.querySelectorAll(':scope > .cockpit-col').length).toBe(1)
    expect(
      document.querySelector('[data-testid="log-stub"]')!.isSameNode(log0),
      'log form remounted when the leading column unmounted',
    ).toBe(true)
  })

  it('collapses to ONE column when only the log can render (no empty 1fr band)', async () => {
    // Every CW pane except the log is ⊞-removable; with all of them hidden and no rig
    // capability, a 2-col template renders an EMPTY leading minmax(0,1fr) track beside
    // the log — the full-height "band of empty black" the model claims is
    // unrepresentable. The tier must collapse to 1 track…
    await renderCockpit({
      snap: makeSnap({ nb: null, nr: null, notch: null, nrLevel: null, agc: null }),
      onWorkSpot: undefined,
      panels: fakePanels(['decode', 'sent', 'copilot', 'bandActivity']),
    })
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('1')
    // …and the empty leading COLUMN must not render either. The region is wide, so its
    // flow is 'fill' and its rows are minmax(0,1fr): an empty `.cockpit-col` there is a
    // grid ROW of dead space — the same band of black, one level down. (It was merely
    // cheap before, when one track meant auto rows; the track count is a content budget,
    // not a width claim, so this state is now genuinely bounded.) Phone already gates its
    // leading column on `leadPresent`; this is CW's twin.
    expect(region.getAttribute('data-flow')).toBe('fill')
    const cols = region.querySelectorAll(':scope > .cockpit-col')
    expect(cols.length, 'an empty leading column rendered beside the log').toBe(1)
    expect(cols[0].querySelector('[data-pane="log"]'), 'the one column is not the log column').not.toBeNull()
  })

  it('maxCols caps the tier at 2 when a column would sit empty', async () => {
    // No aux pane can render: the rig reports no DSP capability, no spots wire, and the
    // copilot is hidden from the ⊞ menu. A 3-track template with an empty middle is the
    // "band of empty black" rebuilt.
    await renderCockpit({
      snap: makeSnap({ nb: null, nr: null, notch: null, nrLevel: null, agc: null }),
      onWorkSpot: undefined,
      panels: fakePanels(['copilot', 'bandActivity']),
    })
    const region = document.querySelector('.cockpit-panes')!
    stubWidth(region, 1800)
    act(() => fire!())
    await frame()
    expect(region.getAttribute('data-cols')).toBe('2')
    expect(region.querySelectorAll(':scope > .cockpit-col').length).toBe(2)
    cleanup()

    // Mirror case: the main column is empty (DECODE hidden, nothing sent yet) while aux
    // panes exist — the leading track would be the empty one, so the tier caps likewise.
    await renderCockpit({ panels: fakePanels(['decode', 'sent']) })
    const region2 = document.querySelector('.cockpit-panes')!
    stubWidth(region2, 1800)
    act(() => fire!())
    await frame()
    expect(region2.getAttribute('data-cols')).toBe('2')
  })
})

/**
 * ⭐ THE CAT-KEYING CAUTION, ON THE SURFACE WHERE THE FAULT IS ACTUALLY MET.
 *
 * Field report 2026-08-28 (Yaesu FTX-1, via KR4FQG): "Try send a cw, never went to tx." The
 * rig's own Hamlib backend returns `RPRT 0` whether or not it keyed, so Nexus has no second
 * source of truth and the cockpit's `.cw-keyer-warn` ERROR banner can never light for this
 * fault. Settings ▸ CW gained a caution first; this is the other half, and it is the half that
 * matters — the header keyer switch is where an operator changes backend WITHOUT ever opening
 * Settings, so it is where the silent failure gets hit.
 *
 * The rule is the backend's (`rigmodels::cat_cw_unproven_rig_models`), fetched rather than
 * copied, and the sentence is the SAME catalog string Settings renders. Two sources of truth
 * for one fact is how the two surfaces would come to disagree about a radio.
 */
describe('the cockpit says when CAT keying is unproven on this radio', () => {
  const caution = () => document.querySelector('.cw-keyer-warn.caution')

  it('warns when the CAT keyer is selected on a flagged model', async () => {
    settingsState.rigModel = 1051
    unprovenModels = [1051]
    await renderCockpit()
    const el = caution()
    expect(el, 'no caution on the model the field report names').not.toBeNull()
    expect(el!.textContent).toMatch(/unproven on this radio/i)
    // It must ROUTE him, not merely worry him — the keyers that do work, by name.
    expect(el!.textContent).toMatch(/WinKeyer/i)
  })

  it('is a NOTICE, not the error banner — the two must not read alike', async () => {
    // The keyer stays selectable and keeps working if it works. `.settings-warn` versus
    // `.settings-error` draws this same line one screen away: "this stopped you" and "this is
    // worth knowing" are different facts and must not look identical.
    settingsState.rigModel = 1051
    unprovenModels = [1051]
    await renderCockpit()
    expect(caution()!.getAttribute('role')).toBe('status')
    expect(caution()!.getAttribute('role'), 'a standing notice is not an alert').not.toBe('alert')
  })

  it('stays silent on a rig whose CAT keyer works — no crying wolf', async () => {
    settingsState.rigModel = 1042 // FTDX10: the newcat two-command form, proven
    unprovenModels = [1051]
    await renderCockpit()
    expect(caution()).toBeNull()
  })

  it('stays silent when the operator is keying with something else', async () => {
    // An FTX-1 owner on a WinKeyer must not be nagged about a backend he is not using.
    settingsState.rigModel = 1051
    unprovenModels = [1051]
    await renderCockpit({ snap: makeSnap({ cwKeyer: 'winkeyer' }) })
    expect(caution()).toBeNull()
  })

  it('stays silent when the rule could not be read', async () => {
    // Built without the radio feature / the command failed. A rule that cannot be read must
    // never be the reason an operator is warned off a keyer that works for him.
    settingsState.rigModel = 1051
    unprovenModels = []
    await renderCockpit()
    expect(caution()).toBeNull()
  })

  it('adds no new shell-child kind — it IS the sanctioned keyer-warn banner', async () => {
    // The shell's four-child contract (design3 §5 rule 1) admits `.cw-keyer-warn` as CW's one
    // extra alert kind. The caution reuses that kind rather than inventing a fifth, so the
    // census test above still covers it with BOTH banners on screen at once.
    decodeState.keyerError = 'no keying port'
    settingsState.rigModel = 1051
    unprovenModels = [1051]
    await renderCockpit()
    const shell = document.querySelector('main.layout.single.cw-cockpit')!
    const warns = Array.from(shell.children).filter((el) => el.matches('.cw-keyer-warn'))
    expect(warns.length, 'expected the error banner AND the caution, as siblings').toBe(2)
    expect(warns.filter((el) => el.matches('.caution')).length, 'exactly one is the caution').toBe(1)
    // The error outranks the standing notice, so it reads first.
    expect(warns[0].matches('.caution'), 'the caution jumped ahead of a live error').toBe(false)
  })
})

/**
 * ⭐ THE PADDLE TOOK OVER (operator ruling, 2026-10-12: the paddle wins). On Nexus's Flex client,
 * once a tester's bench has named what the radio reports for a paddle, the operator's paddle during
 * Nexus's CW stops the message, and the CW screen says so. It is information, not a fault: it must
 * read as neither the error banner nor the standing caution, and it adds no shell-child kind.
 */
describe('the cockpit says when the paddle took over', () => {
  const info = () => document.querySelector('.cw-keyer-warn.info')

  it('says so as a notice, in the catalog words, as a shell child of the sanctioned kind', async () => {
    decodeState.paddleTookOver = true
    await renderCockpit()
    const el = info()
    expect(el, 'no line when the paddle took over').not.toBeNull()
    expect(el!.textContent).toBe('Your paddle took over: Nexus stopped its message.')
    expect(el!.getAttribute('role')).toBe('status')
    expect(el!.matches('.caution'), 'it is not the caution').toBe(false)
    expect(document.querySelector('.cw-keyer-warn[role="alert"]'), 'it is not the error banner').toBeNull()
    const shell = document.querySelector('main.layout.single.cw-cockpit')!
    expect(Array.from(shell.children).filter((c) => c === el).length, 'not a shell child').toBe(1)
  })

  it('is absent when the paddle did not take over', async () => {
    await renderCockpit()
    expect(info()).toBeNull()
  })
})

/** Nothing typed is left out in silence: the characters the keyer does not send are named. */
describe('the cockpit names the characters the keyer left out', () => {
  it('as a notice in the catalog words, a shell child of the sanctioned kind; none when none were', async () => {
    decodeState.leftOut = '&É'
    await renderCockpit()
    const el = document.querySelector('.cw-keyer-warn')!
    expect(el.textContent).toBe('Left out of your message: & É — Nexus does not send that with this CW keyer.')
    expect(el.getAttribute('role')).toBe('status')
    expect(el.parentElement!.matches('main.layout.single.cw-cockpit'), 'not a shell child').toBe(true)
    cleanup()
    decodeState.leftOut = ''
    await renderCockpit()
    expect(document.querySelector('.cw-keyer-warn')).toBeNull()
  })
})

// ── the twin of PhoneCockpit.structure.test.tsx's pinned-meters test ──────────────────
//
// CW keys in short bursts, so the flash-in was even shorter here than on Phone: the panel
// appeared for the length of a send and was gone before the operator could read it. Same
// prop, same reason — the readings are how you learn what your rig is doing, and they have
// to survive the release to be readable at all.
describe('CwCockpit TX meters are pinned, not flashed', () => {
  const meters = () => document.querySelector('.cockpit-txdock .ph-txmeters')
  const at = (over: Record<string, unknown>) => (
    <CwCockpit snap={makeSnap(over)} theme="dark" onWorkSpot={() => {}} spots={[]} />
  )

  it('keeps the last send on screen after the key is released', async () => {
    const r = await renderCockpit()
    expect(meters(), 'no TX meters panel while receiving').not.toBeNull()
    expect(meters()!.textContent).toContain('readings appear on transmit')

    await act(async () => { r.rerender(at({ transmitting: true, txPoW: 45 })) })
    expect(meters()!.textContent).toContain('45 W')
    expect(meters()!.classList.contains('idle')).toBe(false)

    // The rig stops reporting once the key is up, so a retained reading is the ONLY way
    // 45 W can still be on screen — see the Phone twin for why that is the assertion.
    await act(async () => { r.rerender(at({ txPoW: null })) })
    expect(meters()!.textContent).toContain('45 W')
    expect(meters()!.classList.contains('idle')).toBe(true)
    expect(meters()!.textContent).not.toContain('readings appear on transmit')
  })
})

// ── THE SCOPE DIVIDER (layout L1, PaneSeam) ─────────────────────────────────────────────────
// The CW twin of Phone's: keyboard-reachable, announced, and a stored height restored clamped.
// jsdom: the shell gets a size; 16 px font → 8em = 128 px; no --vh-eff → 0.45 · 768 = 345.6 px.
describe('the scope divider answers the keyboard (PaneSeam)', () => {
  function layOut(boxes: Record<string, { top?: number; left?: number; width?: number; height?: number }>) {
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      for (const [sel, b] of Object.entries(boxes)) {
        if (!this.matches(sel)) continue
        const { top = 0, left = 0, width = 800, height = 0 } = b
        return { top, left, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
      }
      return real.call(this)
    })
  }
  const shell = () => document.querySelector<HTMLElement>('main.cw-cockpit')!
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.style.removeProperty('--vh-eff')
    document.documentElement.style.removeProperty('--ui-zoom')
  })
  afterEach(() => vi.restoreAllMocks())

  // 25 % of the shell, every cockpit's waterfall default (2026-10-26: "width and height to be
  // consistent"); CW's was 13 % from 0.17.11's decode-first cockpit.
  it('focusable, announces its height, and steps, jumps and resets to the common 25 % default', async () => {
    layOut({ 'main.cw-cockpit': { height: 1000 } })
    await renderCockpit()
    const sep = screen.getByRole('separator', { name: 'scope height' })
    expect(sep.tabIndex, 'a divider only a mouse can reach').toBe(0)
    expect(['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((a) => sep.getAttribute(a))).toEqual(['250', '128', '346'])
    fireEvent.keyDown(sep, { key: 'ArrowDown' })
    expect(shell().style.getPropertyValue('--cw-scope-h')).toBe(`${(266 / 1000) * 100}%`)
    expect(localStorage.getItem('nexus.split.cw.scope')).toBe(String((266 / 1000) * 100))
    fireEvent.keyDown(sep, { key: 'End' })
    expect(sep.getAttribute('aria-valuenow')).toBe('346')
    fireEvent.keyDown(sep, { key: 'Backspace' })
    expect(shell().style.getPropertyValue('--cw-scope-h')).toBe('25%')
    // Reset forgets the stored height rather than storing 25: CW's default depends on the radio (40 %
    // once its own scope is seen), so a stored default would be read as a chosen height (`resetClears`).
    expect(localStorage.getItem('nexus.split.cw.scope')).toBe('')
  })

  it('a height dragged under the old 13 % default is the operator’s and is kept exactly — the new default never replaces it', async () => {
    localStorage.setItem('nexus.split.cw.scope', '13')
    layOut({ 'main.cw-cockpit': { height: 1000 } })
    await renderCockpit()
    expect(screen.getByRole('separator', { name: 'scope height' }).getAttribute('aria-valuenow')).toBe('130')
    expect(shell().style.getPropertyValue('--cw-scope-h')).toBe('13%')
    expect(localStorage.getItem('nexus.split.cw.scope')).toBe('13')
  })

  it('a height stored by an earlier build is restored, clamped against this window, and kept', async () => {
    localStorage.setItem('nexus.split.cw.scope', '75')
    layOut({ 'main.cw-cockpit': { height: 1000 } })
    await renderCockpit()
    expect(screen.getByRole('separator', { name: 'scope height' }).getAttribute('aria-valuenow')).toBe('346')
    expect(localStorage.getItem('nexus.split.cw.scope'), 'the clamp is apply-side only').toBe('75')
  })
})

// ── THE COLUMN DIVIDERS (layout L2) ──────────────────────────────────────────────────────────
// CW's wiring of panes/RegionColumnSeams (the divider's own behaviour is tested there): which
// divider sits over which of its columns at each tier, the stored widths on its region, and a
// commit that remounts nothing.
describe('CwCockpit column dividers', () => {
  let live: Set<() => void>
  const resize = () => act(() => [...live].forEach((cb) => cb()))
  beforeEach(() => {
    live = new Set()
    localStorage.clear()
    globalThis.ResizeObserver = class {
      cb: () => void
      constructor(cb: () => void) {
        this.cb = cb
        live.add(cb)
      }
      observe() {}
      disconnect() {
        live.delete(this.cb)
      }
      unobserve() {}
    } as unknown as typeof ResizeObserver
  })
  function Live() {
    const panels = usePanelLayout(CW_PANELS)
    return <CwCockpit snap={makeSnap()} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} />
  }
  const dividers = (region: Element) =>
    [...region.querySelectorAll(':scope > [role="separator"]')].map((s) => [
      s.getAttribute('aria-label'),
      [...s.classList].filter((c) => c.startsWith('cockpit-colseam-')).join(' '),
    ])
  async function tier(region: Element, width: number) {
    stubWidth(region, width)
    resize()
    await frame()
  }

  it('none in the stacking tier; at two columns the log width; at three the split between the feed columns as well', async () => {
    render(<Live />)
    await act(async () => {
      await Promise.resolve()
    })
    const region = document.querySelector('.cockpit-panes')!
    expect(dividers(region)).toEqual([])
    await tier(region, 1200)
    expect(region.getAttribute('data-cols')).toBe('2')
    expect(dividers(region)).toEqual([['log column width', 'cockpit-colseam-2']])
    await tier(region, 1800)
    expect(region.getAttribute('data-cols')).toBe('3')
    expect(dividers(region)).toEqual([
      ['Decode column / Rig controls column', 'cockpit-colseam-2'],
      ['log column width', 'cockpit-colseam-3'],
    ])
    const kinds = [...region.children].map((c) => (c.getAttribute('role') === 'separator' ? 'sep' : 'col'))
    expect(kinds).toEqual(['col', 'col', 'col', 'sep', 'sep'])
    await tier(region, 900)
    expect(dividers(region)).toEqual([])
  })

  it('the widths stored in the CW record ride the region', async () => {
    localStorage.setItem(panelStorageKey('cw'), JSON.stringify({ v: 2, state: {}, share: {}, cols: { a: 1.5, b: 0.5, log: 520 } }))
    render(<Live />)
    await act(async () => {
      await Promise.resolve()
    })
    const region = document.querySelector<HTMLElement>('.cockpit-panes')!
    expect(region.style.getPropertyValue('--cockpit-col-a')).toBe('1.5fr')
    expect(region.style.getPropertyValue('--cockpit-col-b')).toBe('0.5fr')
    expect(region.style.getPropertyValue('--cockpit-col-log')).toBe('min(520px, 50%)')
  })

  it('moving the log divider remounts neither the log form nor the decode transcript', async () => {
    render(<Live />)
    await act(async () => {
      await Promise.resolve()
    })
    const region = document.querySelector('.cockpit-panes')!
    await tier(region, 1200)
    const logCol = [...region.querySelectorAll<HTMLElement>(':scope > .cockpit-col')].slice(-1)[0]
    logCol.getBoundingClientRect = () => ({ left: 712, right: 1200, width: 488, top: 0, bottom: 400, height: 400, x: 712, y: 0, toJSON: () => ({}) }) as DOMRect
    resize()
    const log0 = document.querySelector('[data-testid="log-stub"]')!
    const decode0 = document.querySelector('[data-pane="decode"]')!
    fireEvent.keyDown(screen.getByRole('separator', { name: 'log column width' }), { key: 'ArrowLeft' })
    expect(JSON.parse(localStorage.getItem(panelStorageKey('cw'))!).cols).toEqual({ log: 504 })
    expect(document.querySelector('[data-testid="log-stub"]')!.isSameNode(log0), 'the log form remounted').toBe(true)
    expect(document.querySelector('[data-pane="decode"]')!.isSameNode(decode0), 'the decode transcript remounted').toBe(true)
  })
})

// THE STATS PANE (2026-10-14): Phone's, in CW — over the log form, its own height, on from the start, asking for
// the call the strip reports on the radio's band in CW.
describe('the Stats pane beside the log form', () => {
  it('stands under the log form in the log column, its own height, and follows the strip’s call', async () => {
    const { getCallStats } = await import('../api')
    vi.mocked(getCallStats).mockClear()
    await renderCockpit({ panels: fakePanels() })
    const stats = document.querySelector('[data-pane="stats"]')!
    expect(stats, 'the Stats pane is not on a stock CW screen').not.toBeNull()
    expect(stats.getAttribute('data-fit')).toBe('content')
    expect(stats.previousElementSibling?.getAttribute('data-pane'), 'not directly under the log form').toBe('log')
    expect(getCallStats).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('log-stub'))
    await act(async () => {})
    expect(getCallStats).toHaveBeenCalledWith('W1AW', '20m', 'CW')
  })

  it('is one ⊞ tick', async () => {
    await renderCockpit({ panels: fakePanels(['stats']) })
    expect(document.querySelector('[data-pane="stats"]')).toBeNull()
    expect(document.querySelector('[data-pane="log"]')).not.toBeNull()
  })
})

// THE RECENT CONTACTS PANE (2026-10-18): inside the log pane under the form, above the Stats pane, its own height; a row
// click opens that contact in the Logbook's editor (the cockpit's `onOpenLogbook`, with the contact's id).
describe('the Recent contacts pane under the log form', () => {
  afterEach(resetRecentLog)

  it('ticked, stands inside the log pane under the form, its own height, and a row opens THAT contact', async () => {
    installRecentLog()
    const onOpenLogbook = vi.fn()
    await renderCockpit({ panels: fakePanels(), onOpenLogbook })
    const recent = document.querySelector('[data-pane="recent"]')
    expect(recent, 'ticked, the Recent contacts pane is not on screen').not.toBeNull()
    expect(recent!.getAttribute('data-fit')).toBe('content')
    // INSIDE THE LOG PANE, under the form, in the pane's own scrolling body: all it can take is what the
    // form leaves, so showing it never moves the form or its Log button (measured in Chrome).
    const logPane = recent!.closest('[data-pane="log"]')
    expect(logPane, 'not inside the log pane').not.toBeNull()
    expect(recent!.parentElement, 'not in the log pane’s scrolling body').toBe(logPane!.querySelector(':scope > .pane-body'))
    expect(recent!.previousElementSibling?.getAttribute('data-testid'), 'not directly under the log form').toBe('log-stub')
    expect(recent!.nextElementSibling, 'something stands under it inside the log pane').toBeNull()
    expect(logPane!.nextElementSibling?.getAttribute('data-pane'), 'the Stats pane is not under the log pane').toBe('stats')
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve()
    })
    const rows = recentRows()
    expect(rows, 'the newest contacts, newest first').toHaveLength(2)
    fireEvent.click(rows[1])
    expect(onOpenLogbook.mock.calls).toEqual([['W1AW', 'id-older']])
  })

  it('is one ⊞ tick: hidden, it is gone and the log form stays', async () => {
    await renderCockpit({ panels: fakePanels(['recent']) })
    expect(document.querySelector('[data-pane="recent"]')).toBeNull()
    expect(document.querySelector('[data-pane="log"]'), 'control: the log rendered').not.toBeNull()
  })
})

describe('the large TX meters pane', () => {
  // Ticked: the same fake with this one id docked, as the ⊞ tick writes it.
  const ticked = () => {
    const base = fakePanels()
    return { ...base, stateOf: () => 'docked' as const }
  }
  const pane = () => document.querySelector('[data-pane="txMetersPane"]')

  it('is not on a stock screen', async () => {
    await renderCockpit()
    expect(pane()).toBeNull()
  })

  it('ticked, a FILL pane in the middle column, with no control in its body and the TX chrome outside it', async () => {
    await renderCockpit({ panels: ticked() })
    const frame = pane()!
    expect(frame.getAttribute('data-fit'), 'a fill pane, sized by its column').toBe('fill')
    expect(frame.closest('.cockpit-col'), 'it stands in a region column').not.toBeNull()
    const body = frame.querySelector('.pane-body')!
    expect(body.querySelector('button, input, select, a, [role="slider"]')).toBeNull()
    expect(body.querySelectorAll('.ph-txneedle-needle')).toHaveLength(3)
    // Nothing that keys or stops moved in with it.
    const dock = document.querySelector('.cockpit-txdock')!
    expect(frame.contains(dock)).toBe(false)
    expect(dock.closest('[data-pane]')).toBeNull()
    const stop = document.querySelector('.cockpit-txstrip')!
    expect(stop.closest('[data-pane]')).toBeNull()
  })

  it('with a feed directly under it, shares a divider with that feed', async () => {
    publishFeedBoards({ neededBoard: { alerts: [], bandPlan: [], selectedCall: null, onQsy: () => {}, onSelect: () => {} } })
    await renderCockpit({ panels: ticked() })
    stubWidth(document.querySelector('.cockpit-panes')!, 1800)
    act(() => fire!())
    await frame()
    const el = pane()!
    expect(el.nextElementSibling?.getAttribute('role')).toBe('separator')
    expect(el.nextElementSibling?.nextElementSibling?.getAttribute('data-pane')).toBe('needed')
  })
})
