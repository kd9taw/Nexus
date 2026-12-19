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
// WHAT IT ASSERTS (the operator, 2026-11-22: a digital cockpit has NO analog element, with no exception):
//   1. No analog face (analogFaces.ts `ANALOG_FACE_SELECTOR`) anywhere in any of those screens.
//   2. Under every setting too: with Settings ▸ Workspace ▸ TX meters at Needle (Phone's and CW's look, stored
//      app-wide), no digital cockpit draws a face, and the large TX Meters pane of FT and SSTV, ticked on, draws its
//      bars and numbers. Every TX meter a digital cockpit draws is marked digital in its source.
//   3. The one dial allowed is the rotator's compass (`ROTATOR_DIAL_SELECTOR`): it draws, and the rule's selector
//      does not see it.
//   4. The look's switch stays Phone's and CW's: it reads Bars with nothing stored and with anything stored that is
//      not exactly "needle"; a backup restore yields Needle only from a file that says Needle; and its storage key is
//      written by its own setter alone, whose only callers are the operator's Needle chip and that restore.
//   5. The detector can fail: the needle faces, rendered for real in a Phone/CW strip and pane, and the CW zero-beat
//      needle with a tone heard, are found by the selector, and a face planted in FT's strip is caught.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { ANALOG_FACE_SELECTOR, ROTATOR_DIAL_SELECTOR, analogOffences, type DigitalView } from '../analogFaces'
import { CompassDial } from '../features/widgets/radio/CompassDial'
import { ALL_PANEL_VOCABULARIES, panelStateIn, type PanelLayout, type PanelLayoutApi, type PanelVocabulary } from '../features/panelState'
import { TX_METER_STYLE_KEY, readTxMeterStyle } from '../txMeterStyle'
import { appearanceIn } from '../features/appearanceBackup'
import { SKINS } from '../features/skins'
import { TxMeters, TxMetersPane } from './TxMeters'
import { TempoHeader } from './TempoHeader'
import { ZeroBeat } from './ZeroBeat'
import { OperateCockpit } from './OperateCockpit'
import { CASE_SNAPS, boxSource, js8, js8Framed, jtty, jttyFramed, panelsWith, psk, pskFramed, rtty, rttyFramed, settle, snap, sstv, sstvFramed, type Case } from './stop-line.testkit'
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
  // …and the board frames each digital screen stands in (strip, dock and frame panes): every one has its own case.
  keyed(rttyFramed),
  keyed(pskFramed),
  keyed(jttyFramed),
  keyed(js8Framed),
  keyed(psk),
  keyed(jtty),
  keyed(js8),
  keyed(sstv),
  keyed(sstvFramed),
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
  it.each(COCKPITS)('%s: no needle, dial or segment face at any tier and theme, with every meter reporting', async (_name, _view, draw) => {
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
        for (const o of analogOffences(document.body)) seen.push(`${tier}/${theme.skin ?? theme.theme}: ${o.face} in ${o.where}`)
        cleanup()
      }
    }
    expect(seen).toEqual([])
  })
})

/** The digital cockpits with the large TX Meters pane. */
const PANE_VIEWS = ['operate', 'sstv']

describe("the TX meters' look is Phone's and CW's, and nothing puts a face in a digital cockpit", () => {
  it('the large TX Meters pane ships hidden in FT and SSTV', () => {
    for (const view of PANE_VIEWS) {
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
    expect(holders.sort()).toEqual([...PANE_VIEWS].sort())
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
      "components/SettingsAppearanceTab.tsx: 'bars'",
      "components/SettingsAppearanceTab.tsx: 'needle'",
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

  it('a face planted in FT\'s strip is caught', async () => {
    renderFt('roster', 'FT8')
    await settle()
    const strip = document.querySelector('.cockpit-qso, .cq-telemetry')
    expect(strip).not.toBeNull()
    expect(analogOffences(document.body), 'nothing before the plant').toEqual([])
    const planted = document.createElement('div')
    planted.className = 'ph-txneedle-face'
    strip!.appendChild(planted)
    expect(analogOffences(document.body).length).toBe(1)
  })
})

describe('under every setting: Needle stored, the large pane ticked on, still no face (no exception)', () => {
  it.each(COCKPITS)('%s: with the TX meters look at Needle, no face', async (_name, _view, draw) => {
    stamp('lg', THEMES[0])
    localStorage.setItem(TX_METER_STYLE_KEY, 'needle')
    draw()
    await settle()
    expect(analogOffences(document.body)).toEqual([])
  })

  it('FT (Roster and Classic) and SSTV with the large pane ticked on and Needle stored: the pane draws bars and numbers', async () => {
    stamp('lg', THEMES[0])
    localStorage.setItem(TX_METER_STYLE_KEY, 'needle')
    const unticked = (view: string) => {
      const v = vocab(view)
      return v.panelIds.filter((id) => id !== 'txMetersPane' && panelStateIn(v, { v: 1, state: {}, share: {} }, id) === 'removed')
    }
    const draws: Array<[string, () => void]> = [
      ['FT Roster', () => void renderFt('roster', 'FT8', panelsWith<string>(unticked('operate'), undefined, undefined, 'roster', ['txMetersPane']))],
      ['FT Classic', () => void renderFt('classic', 'FT8', panelsWith<string>(unticked('operate'), undefined, undefined, 'classic', ['txMetersPane']))],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ['SSTV', () => void sstv.render(panelsWith<string>(unticked('sstv')) as any)],
    ]
    for (const [name, draw] of draws) {
      draw()
      await settle()
      const pane = document.querySelector('[data-pane="txMetersPane"]')
      expect(pane, `${name}: the pane is on screen`).not.toBeNull()
      expect(pane!.querySelector('.ph-txmeters'), `${name}: its bars`).not.toBeNull()
      expect(analogOffences(document.body), name).toEqual([])
      cleanup()
    }
  })

  it('the large pane drawn for a digital cockpit is bars whatever is stored; for Phone and CW it keeps its faces', async () => {
    localStorage.setItem(TX_METER_STYLE_KEY, 'needle')
    render(<TxMetersPane radio={snap.radio} weight={1} digital />)
    await settle()
    expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length).toBe(0)
    expect(document.querySelector('.ph-txmeters')).not.toBeNull()
    cleanup()
    render(<TxMetersPane radio={snap.radio} weight={1} />)
    await settle()
    expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length, 'the control: Phone/CW faces').toBeGreaterThanOrEqual(3)
  })

  it('every TX meter a digital cockpit draws is marked digital in its source', () => {
    const SRC = resolve(process.cwd(), 'src')
    const files = ['components/OperateCockpit.tsx', 'components/SstvView.tsx', 'components/TempoHeader.tsx', 'features/widgets/ft/FtWidgets.tsx', 'components/RttyCockpit.tsx', 'components/PskCockpit.tsx', 'components/JttyCockpit.tsx', 'components/Js8Cockpit.tsx']
    const unmarked: string[] = []
    for (const f of files) {
      const src = readFileSync(join(SRC, f), 'utf8')
      for (const m of src.matchAll(/<TxMeters(?:Pane)?\b[^>]*?\/>/gs)) if (!/\bdigital\b/.test(m[0])) unmarked.push(`${f}: ${m[0].replace(/\s+/g, ' ').slice(0, 80)}`)
    }
    // FT's cell (TxMeters.tsx `TxMetersCell`) marks its own two.
    const cell = readFileSync(join(SRC, 'components/TxMeters.tsx'), 'utf8')
    const cellBody = cell.slice(cell.indexOf('export function TxMetersCell'), cell.indexOf('/** The way to the large pane'))
    for (const m of cellBody.matchAll(/<TxMeters\b[^>]*?\/>/gs)) if (!/\bdigital\b/.test(m[0])) unmarked.push(`TxMetersCell: ${m[0]}`)
    expect(unmarked).toEqual([])
  })

  it('THE ONE DIAL ALLOWED is the rotator\'s compass: it draws, and the rule does not see it', () => {
    for (const size of ['compact', undefined] as const) {
      render(<CompassDial size={size} azDeg={42} targetDeg={120} />)
      expect(document.querySelector(ROTATOR_DIAL_SELECTOR), String(size)).not.toBeNull()
      expect(document.querySelectorAll(ANALOG_FACE_SELECTOR).length, String(size)).toBe(0)
      cleanup()
    }
  })
})

describe('THE BOARDS STEP MUST ENABLE: every stock board', () => {
  // No board ships yet (the board engine renders nothing a user sees). When the stock boards of the digital
  // frames exist, each is rendered here with every meter on the air, at every tier and theme, and must draw no face.
  it.skip('every stock board of every digital frame draws no needle, dial or segment face', () => {})
})
