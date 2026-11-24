// @vitest-environment jsdom
//
// THE CONDITIONS SCREEN'S ONE TOP BAR, ITS GUTTER AND ITS BOXES — and the side stage's compact column —
// as the sheets decide them. Computed with the app's own resolver (cssCascade.ts) on the real controls
// (the map style, the Layers menu and its pinned chips, a Space Wx box), each standing where the screen
// draws it: jsdom lays nothing out, so the widths the fit level is taken from are measured in Chrome
// (the screen's shots and probes), and what each level DOES is held here.
//
//   · THE BAR GIVES WAY IN ORDER (ConditionsScreen BAR_FIT): the two leads, then the pinned layer chips,
//     then the map style; the views, the Layers menu and every board never leave it.
//   · THE SCREEN'S TIGHT GUTTER: 4 px between the boxes and round them, handed to the frame's one rule as
//     two inputs; a cockpit's frame, which is handed none, keeps its own.
//   · A BOX ON A BOARD reads as in Connect's layouts: the Space Wx gauges are a grid (three to a row),
//     not the panel's single column.
//   · THE COMPACT COLUMN (`data-compact`): a box's picker is its arrow alone and its head is one line;
//     a wider rail keeps the worded picker.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chainOf, parseRules, winnerAt } from '../cssCascade'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSolarIndices: vi.fn(() => new Promise(() => {})),
}))

import { PaneFrame } from './connect/PaneFrame'
import type { PaneContext } from './connect/paneContext'
import { MapLayersMenu } from './connect/MapLayersMenu'
import { MapStylePick } from './MapStylePick'
import { BAR_FIT } from './ConditionsScreen'

const sheet = (name: string) =>
  readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
// In the order the app loads them: the base sheet, the pane contract, then the components' own sheets.
const RULES = parseRules(
  [sheet('styles.css'), sheet('cockpit-panes.css'), sheet('components/connect/conditions.css'), sheet('components/DashRail.css')].join('\n'),
)
const won = (el: Element, prop: string) => winnerAt(RULES, 'dark', chainOf(el), prop)?.value

afterEach(cleanup)

/** The bar at a fit level, with the map's controls in its slot as ConditionsMap draws them. */
function bar(fit: number) {
  const { container } = render(
    <div className="conditions-screen">
      <div className="conditions-boardbar" data-fit={fit}>
        <span className="conditions-boardbar-lead">I'm here to</span>
        <div className="conditions-boards">
          <button type="button" className="conditions-board active">
            DX chase
          </button>
        </div>
        <div className="conditions-mapbar">
          <span className="map-bar-lead">Map</span>
          <div className="map-proj map-picker">
            <button type="button">Flat</button>
          </div>
          <MapStylePick pick={null} onPick={() => {}} theme="dark" segments />
          <MapLayersMenu intent="prop" on3d={false} pins={['daynight', 'mufBands']} onChanged={() => {}} />
        </div>
      </div>
    </div>,
  )
  const q = (sel: string) => {
    const el = container.querySelector(sel)
    expect(el, `control: ${sel} is drawn`).not.toBeNull()
    return el!
  }
  return {
    lead: q('.conditions-boardbar-lead'),
    mapLead: q('.map-bar-lead'),
    pin: q('.map-bar-pin'),
    style: q('.map-style-segments'),
    views: q('.map-picker'),
    layers: q('.map-bar-layers-btn'),
    board: q('.conditions-board'),
    pins: container.querySelectorAll('.map-bar-pin').length,
    styles: container.querySelectorAll('.map-style-segments button').length,
  }
}
const gone = (el: Element) => won(el, 'display') === 'none'

describe('the Conditions bar gives way in order, and never loses a view, the Layers menu or a board', () => {
  it('draws every pinned layer and every map style as a button of the bar', () => {
    const b = bar(0)
    expect(b.pins).toBe(2)
    expect(b.styles).toBeGreaterThanOrEqual(3)
  })

  it.each([0, 1, 2, 3, 4])('level %i', (fit) => {
    const b = bar(fit)
    expect([gone(b.lead), gone(b.mapLead)], 'the two leads').toEqual([fit >= BAR_FIT.noLeads, fit >= BAR_FIT.noLeads])
    expect(gone(b.pin), 'the pinned layer chips').toBe(fit >= BAR_FIT.noPins)
    expect(gone(b.style), 'the map style').toBe(fit >= BAR_FIT.noStyle)
    for (const [name, el] of [['the views', b.views], ['the Layers menu', b.layers], ['a board', b.board]] as const) expect(gone(el), name).toBe(false)
  })

  it('wraps only at the last level: the bar is one line until nothing more can give way', () => {
    const line = (fit: number) => {
      const { container } = render(<div className="conditions-boardbar" data-fit={fit} />)
      return won(container.firstElementChild!, 'flex-wrap') ?? 'nowrap'
    }
    expect([0, 1, 2, 3].map(line)).toEqual(['nowrap', 'nowrap', 'nowrap', 'nowrap'])
    expect(line(BAR_FIT.tight)).toBe('wrap')
  })
})

describe('the Conditions screen’s tight gutter', () => {
  /** A frame's gap and inset as its one rule resolves them under `host`: the frame's own declaration, with
   *  the host's input where it hands one, else the declaration's fallback. */
  const gutter = (host: string) => {
    const { container } = render(
      <div className={host}>
        <div className="board-frame" />
      </div>,
    )
    const screen = container.firstElementChild!
    const frame = screen.firstElementChild!
    return ['gap', 'inset'].map((k) => {
      const decl = won(frame, `--board-${k}`) ?? ''
      const m = /^var\((--[\w-]+),\s*([^)]+)\)$/.exec(decl)
      expect(m, `the frame reads --board-${k} from an input with a fallback (got "${decl}")`).not.toBeNull()
      return won(screen, m![1]) ?? m![2]
    })
  }
  it('is 4 px between the boxes and round them', () => {
    expect(gutter('conditions-screen')).toEqual(['4px', '4px'])
  })
  it('control: a cockpit’s frame keeps its 6 px gap and 8 px inset (the operator’s one inset for every cockpit, 2026-11-24)', () => {
    expect(gutter('cw-cockpit')).toEqual(['6px', '8px'])
  })
})

const LIVE = {
  myGrid: 'EN52',
  prop: {
    source: 'live',
    asOf: Math.floor(Date.now() / 1000),
    spaceWx: { sfi: 142, kp: 2.33, aIndex: 7, xrayClass: 'B3.1-class', flare: false, solarWind: { bzNt: -3.4, btNt: 6.1, speedKms: 487, density: 5.2 } },
  },
  scales: null,
  alerts: [],
} as unknown as PaneContext

describe('a Space Wx box on a board', () => {
  const strip = (host: string) => {
    const { container } = render(
      <div className={host}>
        <PaneFrame slotId="spacewx" paneId="spacewx" ctx={LIVE} onAssign={() => {}} />
      </div>,
    )
    const el = container.querySelector('.swx-strip')
    expect(el, 'control: the gauges are drawn').not.toBeNull()
    return el!
  }
  it('stands its gauges three to a row, not one per row', () => {
    const s = strip('conditions-cell')
    expect(won(s, 'display')).toBe('grid')
    expect(won(s, 'grid-template-columns')).toBe('repeat(3, minmax(0, 1fr))')
  })
  it('control: outside a board cell the panel’s column wins', () => {
    expect(won(strip('elsewhere'), 'display')).toBe('flex')
  })
})

describe('the dashboard column near its floor', () => {
  const head = (compact: boolean) => {
    const { container } = render(
      <section className="dash-rail" data-compact={compact ? '' : undefined}>
        <div className="dash-rail-col dash-boxes">
          <PaneFrame slotId="rail1" paneId="spacewx" ctx={LIVE} onAssign={() => {}} />
        </div>
      </section>,
    )
    const pick = container.querySelector('.pane-acts > .pane-pick')
    const paneHead = container.querySelector('.pane-frame > .pane-head')
    expect([pick, paneHead], 'control: the head and its picker are drawn').not.toContain(null)
    return { pick: pick!, paneHead: paneHead! }
  }
  it('draws a box’s picker as its arrow alone, on the head’s one line', () => {
    const h = head(true)
    expect(won(h.pick, 'width')).toBe('22px')
    expect(won(h.paneHead, 'flex-wrap')).toBe('nowrap')
  })
  it('control: a wider column keeps the worded picker and the wrapping head', () => {
    const h = head(false)
    expect(won(h.pick, 'width')).toBeUndefined()
    expect(won(h.paneHead, 'flex-wrap')).toBe('wrap')
  })
})
