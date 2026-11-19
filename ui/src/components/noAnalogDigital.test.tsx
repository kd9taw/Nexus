// @vitest-environment jsdom
//
// NO ANALOG FACE IN A DIGITAL COCKPIT, AS SHIPPED — the jsdom half of the rule in src/analogFaces.ts (the probe half,
// in real Chrome at the redesign's screens, is ui/probe/analog-probe.mjs).
//
// WHAT IT RENDERS: every digital cockpit this suite can mount on its own — FT (Classic and Roster, at every FT tier),
// RTTY, PSK, JTTY, JS8, SSTV and Tempo's header — with the props App gives it (components/stop-line.testkit.tsx), its
// panes at the vocabulary's STOCK defaults (`defaultRemoved`, read as panelState reads an absent entry), and a radio
// that is transmitting and reports EVERY meter (power, ALC with its zone, SWR on a verified scale, compression, the PA
// temperature, the S-meter): the state in which every meter that can draw a face is drawn. Each at every size tier
// (`data-viewport` xs to xl, which is what the cockpits read) and every theme (Dark, Light and each built-in theme on
// its base). APRS's strip is App's, so APRS is the probe's to hold.
//
// WHAT IT ASSERTS:
//   1. No analog face (analogFaces.ts `ANALOG_FACE_SELECTOR`) anywhere in any of those screens.
//   2. The one exception's switch is OFF by default: the large TX Meters pane ships hidden in FT and SSTV, and the TX
//      meters' look reads Bars with nothing stored and with anything stored that is not exactly "needle".
//   3. No migration or preset turns it on: a stored panel record with no entry for the pane (every record written
//      before the pane existed) and ⊞ Reset both read it hidden; a backup restore yields Needle only from a file that
//      says Needle; and the look's storage key is written by its own setter alone, whose only callers are the
//      operator's Needle chip and that restore.
//   4. The exception exists nowhere else among the digital cockpits: no other digital vocabulary has the pane.
//   5. The detector can fail: the needle faces, rendered for real in the strip and in the large pane, and the CW
//      zero-beat needle with a tone heard, are found by the selector, and FT's large pane ticked on draws faces the rule sees and the named exception admits.
//
// WHAT IS NOT TRUE YET, and is a named, skipped placeholder that the FT step of the redesign must enable: today the
// TX meters' look is ONE app-global setting (txMeterStyle.ts), so Needle draws needles in every digital cockpit's TX
// strip, and the large pane draws needles whenever it is shown. The spec's target is a needle-face setting OF THE
// LARGE PANE, off by default, and no setting that can put a face anywhere else in a digital cockpit.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { ANALOG_FACE_SELECTOR, NEEDLE_PANE_VIEWS, analogOffences, type DigitalView } from '../analogFaces'
import { ALL_PANEL_VOCABULARIES, panelStateIn, type PanelLayout, type PanelLayoutApi, type PanelVocabulary } from '../features/panelState'
import { TX_METER_STYLE_KEY, readTxMeterStyle } from '../txMeterStyle'
import { appearanceIn } from '../features/appearanceBackup'
import { SKINS } from '../features/skins'
import { TxMeters } from './TxMeters'
import { TempoHeader } from './TempoHeader'
import { ZeroBeat } from './ZeroBeat'
import { OperateCockpit } from './OperateCockpit'
import { CASE_SNAPS, boxSource, js8, jtty, panelsWith, psk, rtty, settle, snap, sstv, type Case } from './stop-line.testkit'
import type { AppSnapshot, Tier } from '../types'

vi.setConfig({ testTimeout: 30_000 })

// The stop-line sweeps' api answers, with the live meters' CW tone settable (`cwTone`): null for every cockpit, a
// heard tone for the zero-beat control, so its needle is really drawn.
const meterBus = vi.hoisted(() => ({ cwTone: null as number | null }))
vi.mock('../api', async (importOriginal) => ({
  ...(await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
  getMeters: vi.fn(async () => ({ rxLevel: 0.1, smeterDb: null, cwToneHz: meterBus.cwTone })),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

/** A radio on the air that reports every meter Nexus reads. */
const EVERY_METER = {
  transmitting: true,
  rigKeyed: true,
  txEnabled: true,
  smeterDb: -73,
  txPoW: 80,
  ratedWatts: 100,
  txAlc: 0.3,
  txAlcZone: 0.5,
  txSwr: 1.3,
  swrScaleVerified: true,
  txCompDb: 6,
  compLevel: 40,
  comp: true,
  paTempC: 41,
  amp: {
    family: 'acom',
    model: 'ACOM 1200S',
    linked: true,
    reason: '',
    operate: true,
    transmitting: true,
    outputWatts: 600,
    bandLabel: '20m',
    swr: 1.2,
    swrAtu: null,
    volts: 48,
    amps: 12,
    temp: 52,
    tempCelsius: true,
    alarm: '',
    alarmRaised: false,
    warning: '',
    warningRaised: false,
  },
}
for (const s of CASE_SNAPS) Object.assign(s.radio, EVERY_METER)
/** FT's snapshot as the stop-line cases give it (the third of CASE_SNAPS), now on the air. */
const ftSnap = CASE_SNAPS[2]

const TIERS = ['xs', 'sm', 'md', 'lg', 'xl'] as const
const TIER_WIDTH: Record<(typeof TIERS)[number], number> = { xs: 700, sm: 1000, md: 1400, lg: 1920, xl: 2560 }
/** Every theme: the two standard ones and each built-in theme on its own base. */
const THEMES: Array<{ theme: 'dark' | 'light'; skin: string | null }> = [
  { theme: 'dark', skin: null },
  { theme: 'light', skin: null },
  ...SKINS.map((s) => ({ theme: s.base, skin: s.id })),
]
const FT_TIERS: Tier[] = ['FT8', 'FT4', 'FT2']

function vocab(view: string): PanelVocabulary<string> {
  const v = ALL_PANEL_VOCABULARIES.find((x) => x.view === view)
  if (!v) throw new Error(`no panel vocabulary for ${view}`)
  return v
}
/** The vocabulary's stock record: nothing stored, so each pane reads as panelState reads an absent entry. */
function stock(view: string) {
  const v = vocab(view)
  return panelsWith<string>(v.panelIds.filter((id) => panelStateIn(v, { v: 1, state: {}, share: {} }, id) === 'removed'))
}

function stamp(tier: (typeof TIERS)[number], theme: { theme: string; skin: string | null }) {
  const d = document.documentElement
  d.setAttribute('data-viewport', tier)
  d.style.setProperty('--vw-eff', `${TIER_WIDTH[tier]}px`)
  d.style.setProperty('--vh-eff', '1000px')
  d.setAttribute('data-theme', theme.theme)
  if (theme.skin) d.setAttribute('data-skin', theme.skin)
  else d.removeAttribute('data-skin')
  localStorage.setItem('tempo-theme', theme.theme)
  if (theme.skin) localStorage.setItem('nexus-skin', theme.skin)
}

function renderFt(layout: 'classic' | 'roster', tier: Tier, panels: PanelLayoutApi<string> = stock('operate')) {
  return render(
    <OperateCockpit
      snap={{ ...ftSnap, link: { tier, periodSecs: 15 } } as unknown as AppSnapshot}
      theme="dark"
      tier={tier}
      onTierChange={() => {}}
      bandPlan={[]}
      onSetFrequency={() => {}}
      onSourceChange={() => {}}
      onTune={() => {}}
      onCall={() => {}}
      onSetTxLevel={() => {}}
      onSetMode={() => {}}
      onSetTxEven={() => {}}
      onSetTxCycleAuto={() => {}}
      onResend={() => {}}
      onFreetext={() => {}}
      onLog={() => {}}
      onOverrideTx={() => {}}
      onHaltTx={() => {}}
      onSetTxEnabled={() => {}}
      onSetTune={() => {}}
      onSetHoldTxFreq={() => {}}
      roster={<div data-testid="stations-roster" />}
      needByCall={new Map()}
      selectedCall="W1ABC"
      onSelect={() => {}}
      layoutMode={layout}
      onLayoutMode={() => {}}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      panels={panels as PanelLayoutApi<any>}
      boxes={boxSource}
    />,
  )
}
function renderTempo() {
  return render(
    <TempoHeader
      snap={{ ...snap, chatCq: 'off' } as never}
      tier="TempoFast"
      onTierChange={() => {}}
      bandPlan={[]}
      onSetFrequency={() => {}}
      onSetTxLevel={() => {}}
      onToggleCqRun={() => {}}
      onResumeCqRun={() => {}}
      onSetTxEnabled={() => {}}
      onSetTune={() => {}}
      onAtuTune={() => {}}
      onHaltTx={() => {}}
      onSetHoldTxFreq={() => {}}
    />,
  )
}

/** Each digital cockpit this suite mounts: [name, view, render at the stock defaults]. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const keyed = (c: Case<any>): [string, DigitalView, () => void] => [c.cockpit, c.view as DigitalView, () => c.render(stock(c.view))]
const COCKPITS: Array<[string, DigitalView, () => void]> = [
  ...FT_TIERS.flatMap((tier): Array<[string, DigitalView, () => void]> => [
    [`FT ${tier}, Classic`, 'operate', () => void renderFt('classic', tier)],
    [`FT ${tier}, Roster`, 'operate', () => void renderFt('roster', tier)],
  ]),
  keyed(rtty),
  keyed(psk),
  keyed(jtty),
  keyed(js8),
  keyed(sstv),
  ['Tempo', 'chat', () => void renderTempo()],
]

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  const d = document.documentElement
  for (const a of ['data-viewport', 'data-theme', 'data-skin']) d.removeAttribute(a)
  d.removeAttribute('style')
})

describe('no analog face in a digital cockpit, as shipped', () => {
  it.each(COCKPITS)('%s: no needle, dial or segment face at any tier and theme, with every meter reporting', async (_name, view, draw) => {
    const seen: string[] = []
    for (const tier of TIERS) {
      for (const theme of THEMES) {
        stamp(tier, theme)
        draw()
        await settle()
        // The radio really is on the air in this render: the TX meters are drawn (as bars).
        if (tier === 'lg' && theme.skin == null && theme.theme === 'dark') {
          expect(document.querySelector('.ph-txmeters, .txmeters-pane, .cq-telemetry'), `${_name}: the TX meters are on screen`).not.toBeNull()
        }
        for (const o of analogOffences(document.body, view, false)) seen.push(`${tier}/${theme.skin ?? theme.theme}: ${o.face} in ${o.where}`)
        cleanup()
      }
    }
    expect(seen).toEqual([])
  })
})

describe("the one exception's switch: off by default, and nothing but the operator turns it on", () => {
  it('the large TX Meters pane ships hidden in FT and SSTV', () => {
    for (const view of NEEDLE_PANE_VIEWS) {
      const v = vocab(view)
      expect(v.panelIds, `${view} offers the large pane`).toContain('txMetersPane')
      expect(panelStateIn(v, { v: 1, state: {}, share: {} }, 'txMetersPane'), `${view}: nothing stored`).toBe('removed')
      // A record written before the pane existed carries entries for every other pane, and none for it.
      const older: PanelLayout<string> = { v: 1, state: Object.fromEntries(v.panelIds.filter((id) => id !== 'txMetersPane').map((id) => [id, 'docked'])), share: {} }
      expect(panelStateIn(v, older, 'txMetersPane'), `${view}: an older record`).toBe('removed')
    }
  })

  it('no other digital cockpit has the large pane at all', () => {
    const digitalViews = ['operate', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'chat']
    const holders = ALL_PANEL_VOCABULARIES.filter((v) => digitalViews.includes(v.view) && (v.panelIds as readonly string[]).includes('txMetersPane')).map((v) => v.view)
    expect(holders.sort()).toEqual([...NEEDLE_PANE_VIEWS].sort())
  })

  it("the TX meters' look reads Bars with nothing stored, and with anything stored but exactly \"needle\"", () => {
    expect(readTxMeterStyle()).toBe('bars')
    for (const v of ['', 'Needle', 'needles', 'analog', 'true', '1', 'bars']) {
      localStorage.setItem(TX_METER_STYLE_KEY, v)
      expect(readTxMeterStyle(), JSON.stringify(v)).toBe('bars')
    }
  })

  it('a backup restore yields Needle only from a file that says Needle', () => {
    const bundle = (a: unknown) => JSON.stringify({ kind: 'nexus-settings', schema: 1, settings: {}, uiState: {}, ...(a === undefined ? {} : { appearance: a }) })
    expect(appearanceIn(bundle(undefined))?.txMeterStyle).toBeUndefined()
    expect(appearanceIn(bundle({ theme: 'dark' }))?.txMeterStyle).toBeUndefined()
    expect(appearanceIn(bundle({ txMeterStyle: 'bars' }))?.txMeterStyle).toBe('bars')
    expect(appearanceIn(bundle({ txMeterStyle: 'analog' }))?.txMeterStyle).toBeUndefined()
    expect(appearanceIn(bundle({ txMeterStyle: 'needle' }))?.txMeterStyle).toBe('needle')
  })

  it("the look's storage key is written by its own setter alone, called only by the Needle chip and the restore", () => {
    // A code-structure guard (the way probe/sizes.test.mjs holds every probe to one screen list): a migration, a
    // preset or a reset that wrote the key, or called the setter, would appear here.
    const SRC = resolve(process.cwd(), 'src')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(f) && !/\.test\.|\.testkit\.|\/probe\//.test(p)) files.push(p)
      }
    }
    walk(SRC)
    const writers: string[] = []
    const callers: string[] = []
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      const rel = relative(SRC, f)
      if (rel === 'txMeterStyle.ts') continue
      if (/nexus-txmeter-style|TX_METER_STYLE_KEY/.test(src)) writers.push(rel)
      for (const m of src.matchAll(/setTxMeterStyle\(([^)]*)\)/g)) callers.push(`${rel}: ${m[1]}`)
    }
    expect(writers, 'files outside txMeterStyle.ts that name the storage key').toEqual([])
    expect(callers.sort()).toEqual([
      "components/SettingsPanel.tsx: 'bars'",
      "components/SettingsPanel.tsx: 'needle'",
      'components/SettingsPanel.tsx: a.txMeterStyle',
    ])
  })
})

describe('the detector can fail (controls)', () => {
  it('finds the zero-beat needle with a tone heard', async () => {
    meterBus.cwTone = 620
    try {
      render(<ZeroBeat targetHz={600} filterHz={500} />)
      // The needle is drawn once a tone has been read (ZeroBeat polls the live meters).
      await waitFor(() => expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length, 'the zero-beat needle').toBe(1), { timeout: 3000 })
    } finally {
      meterBus.cwTone = null
    }
  })

  it('finds the needle TX meters in the strip and in the large pane', async () => {
    localStorage.setItem(TX_METER_STYLE_KEY, 'needle')
    render(<TxMeters radio={snap.radio} strip />)
    await settle()
    expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length, 'strip needles').toBeGreaterThanOrEqual(3)
    cleanup()
    localStorage.clear()
    render(<TxMeters radio={snap.radio} pane />)
    await settle()
    expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length, 'large-pane faces').toBeGreaterThanOrEqual(3)
  })

  it('a face planted in FT\'s strip is caught, and the large pane ticked on is the named exception', async () => {
    renderFt('roster', 'FT8')
    await settle()
    const strip = document.querySelector('.cockpit-qso, .cq-telemetry')
    expect(strip).not.toBeNull()
    const planted = document.createElement('div')
    planted.className = 'ph-txneedle-face'
    strip!.appendChild(planted)
    expect(analogOffences(document.body, 'operate', true).length).toBe(1)
    cleanup()
    const v = vocab('operate')
    // Ticked on as ⊞ Panels does it in Roster, where the pane is one of the layout's extras.
    const removed = v.panelIds.filter((id) => id !== 'txMetersPane' && panelStateIn(v, { v: 1, state: {}, share: {} }, id) === 'removed')
    renderFt('roster', 'FT8', panelsWith<string>(removed, undefined, undefined, 'roster', ['txMetersPane']))
    await settle()
    expect(document.querySelector('[data-pane="txMetersPane"]'), 'the pane is on screen').not.toBeNull()
    expect(analogOffences(document.body, 'operate', false).length, 'the rule sees its faces').toBeGreaterThanOrEqual(3)
    expect(analogOffences(document.body, 'operate', true), 'the exception admits them').toEqual([])
    // The exception is FT's and SSTV's only: the same faces in RTTY are not admitted.
    expect(analogOffences(document.body, 'rtty', true).length).toBeGreaterThanOrEqual(3)
  })
})

describe('STEP 2 MUST ENABLE (the FT step of the redesign): the needle faces become a setting of the large pane alone', () => {
  // Today Settings ▸ Workspace ▸ TX meters ▸ Needle is app-global: it draws needles in the TX strip of FT, Tempo,
  // RTTY, PSK, JTTY, JS8 and SSTV, and the large pane draws needles whenever it is shown. Both are the target's
  // violations, so these stay skipped until the pane has its own needle-face setting.
  it.skip('with every other setting at every value, including the TX meters look at Needle, no digital cockpit draws a face outside the large pane', () => {})
  it.skip("the large pane, ticked on with its needle-face setting off (the default), draws bars", () => {})
  it.skip('the needle-face setting is offered by the large pane of FT and SSTV only, and no migration or preset turns it on', () => {})
})

describe('THE BOARDS STEP MUST ENABLE: every stock board', () => {
  // No board ships yet (the board engine renders nothing a user sees). When the stock boards of the digital
  // frames exist, each is rendered here with every meter on the air, at every tier and theme, and must draw no face.
  it.skip('every stock board of every digital frame draws no needle, dial or segment face', () => {})
})
