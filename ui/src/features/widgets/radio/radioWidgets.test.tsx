// @vitest-environment jsdom
//
// THE PHONE/CW RADIO WIDGETS IN THE REGISTRY (features/widgets/radio/radioWidgets, RadioWidgets):
//   · each is registered, never transmits, stands where its data is (the radio readouts in the Phone and
//     CW frames, the compass anywhere) and is its content's height;
//   · each draws alone, handed its instance and nothing else, from the stores: the live station's radio,
//     the rotator's heading, the selected station's bearing;
//   · the band plan is the operator's station's own: the US plan for a call in the US, IARU Region 1 for
//     any other call, for one nothing places and for no call at all;
//   · before a radio is staged a radio widget draws nothing, never a made-up radio;
//   · none draws a control.
vi.mock('../../../api', async (importOriginal) =>
  (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { WIDGET_CATALOG, excludedWidgetIds, widgetById } from '../registry'
import { isFramePane } from './radioFrame'
import { widgetAllowed } from '../../boards/boardSchema'
import { selectStation } from '../selectionBus'
import { EMPTY_LENT, FULL_LENT, FULL_RADIO, renderWidgetAlone, resetWidgetStores } from '../widgets.testkit'
import { RADIO_WIDGETS } from './radioWidgets'
import { PLAN_RETRY_MS } from './RadioWidgets'
import { NeedleMeter } from './NeedleMeter'
import { CompassDial } from './CompassDial'
import { BODY_PX, fontPxOn, valueOn } from './radioCascade.testkit'
import { MeterBars } from './MeterBars'
import { BandPlanBar, planTicks } from './BandPlanBar'
import { BAND_PLANS } from './bandPlan'
import { publishRadio } from '../../selfFed/radio'
import { setSwrCutoffMirror } from '../../../swrCutoff'
import { publishShellChrome, type ShellChrome } from '../../selfFed/shell'
import * as api from '../../../api'

afterEach(() => {
  cleanup()
  publishShellChrome(undefined)
})

const RADIO_IDS = ['meterNeedle', 'meterBars', 'filterShape', 'bandPlan', 'bandGrid']
const CONTROLS = 'button, input, select, textarea, a[href], [role="button"], [role="slider"], [tabindex]'

describe('the radio widgets are registered', () => {
  it('all six, none left out, none a sender, each its content’s height', () => {
    // The readouts; the frame panes beside them in the list are radioFrame.test's.
    const readouts = RADIO_WIDGETS.filter((w) => !isFramePane(w.id))
    expect(readouts.map((w) => w.id)).toEqual([...RADIO_IDS, 'compass'])
    expect(excludedWidgetIds()).toEqual([])
    for (const w of readouts) {
      const e = widgetById(w.id)!
      expect(e, w.id).toBeDefined()
      expect(e.transmits).toBe('never')
      expect(e.role).toBe('content')
      expect(e.title.length, `${w.id} has a title`).toBeGreaterThan(0)
    }
  })

  it('stand the radio readouts in the Phone and CW frames only, and the compass anywhere', () => {
    for (const id of RADIO_IDS) {
      const spec = WIDGET_CATALOG.get(id)!
      expect(widgetAllowed(spec, 'phone'), `${id} in phone`).toBe(true)
      expect(widgetAllowed(spec, 'cw'), `${id} in cw`).toBe(true)
      expect(widgetAllowed(spec, 'ft'), `${id} in ft`).toBe(false)
    }
    for (const f of ['phone', 'ft', 'free'] as const) expect(widgetAllowed(WIDGET_CATALOG.get('compass')!, f), f).toBe(true)
  })
})

describe('the radio widgets draw alone, from the stores', () => {
  it('over a live station each draws its face, and none draws a control', async () => {
    resetWidgetStores(FULL_LENT)
    for (const id of [...RADIO_IDS, 'compass']) {
      const { container, unmount } = await renderWidgetAlone(id)
      const body = container.querySelector(`.pane-frame[data-widget="${id}"] > .pane-body`)
      expect(body, `${id} drew no frame`).not.toBeNull()
      expect(body!.innerHTML, `${id} drew nothing`).not.toBe('')
      expect(container.querySelectorAll(CONTROLS).length, `${id} drew a control`).toBe(0)
      unmount()
    }
  })

  it('reads the live radio: the bars and the needle its meters, the plan its dial and split, the grid its band', async () => {
    resetWidgetStores(FULL_LENT)
    const bars = (await renderWidgetAlone('meterBars')).container
    expect(bars.querySelector('.rw-bar-row[data-meter="s"]')!.getAttribute('data-zone')).toBe('warn')
    cleanup()
    const plan = (await renderWidgetAlone('bandPlan')).container
    expect(plan.querySelectorAll('.rw-plan-caret').length).toBe(2)
    expect(plan.querySelector('.rw-plan-caret[data-tx]')).not.toBeNull()
    cleanup()
    const grid = (await renderWidgetAlone('bandGrid')).container
    expect(grid.querySelector('[aria-current="true"]')!.getAttribute('data-band')).toBe('20m')
    cleanup()
    const filter = (await renderWidgetAlone('filterShape')).container
    expect(filter.querySelector('svg')!.getAttribute('aria-label')).toBe('Passband 2.4 kHz, notch at 1640 Hz')
  })

  it('judges SWR by the operator’s real cutoff and the radio’s own scale verdict', async () => {
    resetWidgetStores(FULL_LENT)
    const swrZoneAt = async (swr: number, cutoff: number | null, verified: boolean) => {
      setSwrCutoffMirror(cutoff == null ? { swrStopEnabled: false, swrStopThreshold: 2.5 } : { swrStopEnabled: true, swrStopThreshold: cutoff })
      publishRadio({ ...FULL_RADIO, txSwr: swr, swrScaleVerified: verified })
      const c = (await renderWidgetAlone('meterBars')).container
      const zone = c.querySelector('.rw-bar-row[data-meter="swr"]')!.getAttribute('data-zone')
      cleanup()
      return zone
    }
    try {
      expect(await swrZoneAt(2.1, 2.0, true), 'the operator’s 2.0 cutoff').toBe('hot')
      expect(await swrZoneAt(2.1, null, true), 'cutoff off: red from 2.5').toBe('warn')
      expect(await swrZoneAt(2.1, 3.0, true), 'the operator’s 3.0 cutoff').toBe('warn')
      expect(await swrZoneAt(2.1, 2.0, false), 'an unverified scale').toBe('none')
    } finally {
      setSwrCutoffMirror(null)
    }
  })

  it('draws the band plan the operator’s station is read by: the US plan for a US call, Region 1 for any other', async () => {
    resetWidgetStores(FULL_LENT)
    const planFor = async (mycall: string | null, entity: string | null | Error) => {
      vi.mocked(api.resolveEntity).mockReset()
      if (entity instanceof Error) vi.mocked(api.resolveEntity).mockRejectedValue(entity)
      else vi.mocked(api.resolveEntity).mockResolvedValue(entity)
      publishShellChrome(mycall == null ? undefined : ({ mycall } as unknown as ShellChrome))
      const c = (await renderWidgetAlone('bandPlan')).container
      const title = c.querySelector('.rw-plan')!.getAttribute('title')!
      const asked = vi.mocked(api.resolveEntity).mock.calls.map((x) => x[0])
      cleanup()
      return { title, asked }
    }
    const us = await planFor('k1abc', 'United States')
    expect(us.asked).toEqual(['K1ABC'])
    expect(us.title).toMatch(/FCC/)
    expect((await planFor('KL7XX', 'Alaska')).title).toMatch(/FCC/)
    expect((await planFor('DL1ABC', 'Germany')).title).toMatch(/IARU Region 1/)
    expect((await planFor('KP4XX', 'Puerto Rico')).title).toMatch(/IARU Region 1/)
    expect((await planFor('XX0XX', null)).title).toMatch(/IARU Region 1/)
    expect((await planFor('K1ABC', new Error('no bridge'))).title).toMatch(/IARU Region 1/)
    const none = await planFor(null, 'United States')
    expect(none.asked).toEqual([])
    expect(none.title).toMatch(/IARU Region 1/)
  })

  it('draws no plan at all while the call’s entity is still being resolved, never Region 1 in the meantime', async () => {
    resetWidgetStores(FULL_LENT)
    vi.mocked(api.resolveEntity).mockReset()
    vi.mocked(api.resolveEntity).mockReturnValue(new Promise<string | null>(() => {}))
    publishShellChrome({ mycall: 'K1ABC' } as unknown as ShellChrome)
    const c = (await renderWidgetAlone('bandPlan')).container
    expect(vi.mocked(api.resolveEntity)).toHaveBeenCalledWith('K1ABC')
    expect(c.querySelector('.pane-frame[data-widget="bandPlan"] > .pane-body')!.innerHTML).toBe('')
  })

  it('asks again on the next poll after a failed read, and stops asking once the call is placed', async () => {
    vi.useFakeTimers()
    try {
      resetWidgetStores(FULL_LENT)
      vi.mocked(api.resolveEntity).mockReset()
      vi.mocked(api.resolveEntity).mockRejectedValueOnce(new Error('bridge busy')).mockResolvedValue('United States')
      publishShellChrome({ mycall: 'K1ABC' } as unknown as ShellChrome)
      const c = (await renderWidgetAlone('bandPlan')).container
      const title = () => c.querySelector('.rw-plan')?.getAttribute('title') ?? ''
      // A failed read draws what the engine draws for a station it cannot place, for now.
      expect(title()).toMatch(/IARU Region 1/)
      expect(vi.mocked(api.resolveEntity)).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PLAN_RETRY_MS)
      })
      expect(vi.mocked(api.resolveEntity)).toHaveBeenCalledTimes(2)
      expect(title()).toMatch(/FCC/)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PLAN_RETRY_MS * 3)
      })
      expect(vi.mocked(api.resolveEntity), 'an answer is final for its call').toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the compass reads the rotator’s heading, and the selected station’s bearing as its target', async () => {
    resetWidgetStores(FULL_LENT)
    const plain = (await renderWidgetAlone('compass')).container
    expect(plain.querySelector('.rw-compass')!.getAttribute('data-variant')).toBe('live')
    expect(plain.querySelector('.rw-compass-az')!.textContent).toBe('180.0°')
    expect(plain.querySelector('.rw-compass-target')).toBeNull()
    cleanup()
    await act(async () => selectStation('DL1ABC'))
    const aimed = (await renderWidgetAlone('compass')).container
    expect(aimed.querySelector('.rw-compass-target')!.getAttribute('data-deg')).toBe('45')
    cleanup()
    // No rotator answering: the bearing-only form, with the grid the bearing was taken to.
    vi.mocked(api.readRotator).mockRejectedValueOnce(new Error('no rotator'))
    const bearingOnly = (await renderWidgetAlone('compass')).container
    expect(bearingOnly.querySelector('.rw-compass')!.getAttribute('data-variant')).toBe('bearing')
    const grid = [...bearingOnly.querySelectorAll('.rw-compass-read')].find((r) => r.querySelector('dt')!.textContent === 'Grid')
    expect(grid?.querySelector('dd')!.textContent).toBe('JO40')
  })

  it('before a radio is staged, a radio widget draws nothing (never a made-up radio)', async () => {
    resetWidgetStores(EMPTY_LENT)
    for (const id of RADIO_IDS) {
      const { container, unmount } = await renderWidgetAlone(id)
      expect(container.querySelector(`.pane-frame[data-widget="${id}"] > .pane-body`)!.innerHTML, id).toBe('')
      unmount()
    }
  })
})

describe('the drawn faces stay readable at their floor', () => {
  // A face's labels are drawn in its own units and scale with its width, so the widget's floor
  // (minWidthEm, which the board never squeezes a cell under) is what keeps them readable. At Normal text
  // size an em on the board is the body's 14 px; the face's box is the floor less the pane body's padding
  // (2 × 8 px), the frame's border and the face's own border (2 × 1 px each).
  const EM_PX = BODY_PX
  const INSET_PX = 20
  const FLOOR_PX = 12
  const faces: [string, () => ReturnType<typeof render>][] = [
    ['meterNeedle', () => render(<NeedleMeter sDb={5} poW={null} onAir={false} ratedW={100} setW={80} />)],
    ['meterNeedle', () => render(<NeedleMeter sDb={null} poW={78} onAir ratedW={100} setW={80} />)],
    ['compass', () => render(<CompassDial azDeg={118.4} targetDeg={135} targetCall="JA1XYZ" />)],
    ['compass', () => render(<CompassDial azDeg={null} targetDeg={78} targetCall="VK2ABC" km={15870} targetGrid="QF56" />)],
  ]
  for (const [id, draw] of faces)
    it(`${id}: every label renders at ${FLOOR_PX} px or more at the widget’s floor`, () => {
      const min = RADIO_WIDGETS.find((w) => w.id === id)!.minWidthEm
      const svg = draw().container.querySelector('svg')!
      const viewW = Number(svg.getAttribute('viewBox')!.split(' ')[2])
      const scale = (min * EM_PX - INSET_PX) / viewW
      const labels = [...svg.querySelectorAll('text')]
      expect(labels.length).toBeGreaterThan(0)
      for (const tx of labels) {
        const size = parseFloat(valueOn(tx, 'dark', 'font-size') ?? 'NaN')
        expect(size * scale, `${tx.getAttribute('class')} "${tx.textContent}"`).toBeGreaterThanOrEqual(FLOOR_PX)
      }
      cleanup()
    })
})

describe('the printed words are readable', () => {
  // Words set in the page's own text (not drawn in a face's units) keep their size at any width: each
  // must compute to 12 px or more at Normal text size, in both themes.
  const FLOOR_PX = 12
  const views: [string, () => ReturnType<typeof render>, string][] = [
    ['the bar stack', () => render(<MeterBars readings={{ sDb: 5, poW: 50, swr: 1.3, alc: 0.4, compDb: 13 }} limits={{ ratedW: 100, setW: 80, swrCutoff: null, swrVerified: true }} />), '.rw-bar-mark, .rw-bar-name, .rw-bar-value'],
    ['the band-plan bar', () => render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={null} />), '.rw-plan-name, .rw-plan-tick'],
    ['the band-plan bar, no plan', () => render(<BandPlanBar band="60m" lines="fcc" dialMhz={5.35} privileges={null} />), '.rw-plan-none'],
    ['the compass', () => render(<CompassDial azDeg={null} targetDeg={78} targetCall="VK2ABC" km={15870} targetGrid="QF56" />), '.rw-compass-caption, .rw-compass-read dt, .rw-compass-read dd'],
  ]
  for (const mode of ['dark', 'light'] as const)
    for (const [what, draw, sel] of views)
      it(`${what}: every printed word at ${FLOOR_PX} px or more (${mode})`, () => {
        const els = [...draw().container.querySelectorAll(sel)]
        expect(els.length, sel).toBeGreaterThan(0)
        for (const el of els) expect(fontPxOn(el, mode), `${el.className || el.tagName} "${el.textContent}"`).toBeGreaterThanOrEqual(FLOOR_PX)
        cleanup()
      })

  it('the band-plan bar’s frequencies never overlap at the widget’s floor, on any band, in either plan', () => {
    // Monospaced digits: each glyph advances 0.6 em. The first tick hangs right of its mark, the last
    // left of it, the rest are centred (radio.css .rw-plan-tick).
    const c = render(<BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={null} />).container
    const tickPx = fontPxOn(c.querySelector('.rw-plan-tick')!, 'dark')
    cleanup()
    const floor = RADIO_WIDGETS.find((w) => w.id === 'bandPlan')!.minWidthEm
    const width = floor * BODY_PX - 18
    for (const lines of ['fcc', 'iaru'] as const)
      for (const b of BAND_PLANS[lines]) {
        const ticks = planTicks(b.lo, b.hi)
        const boxes = ticks.map((f, i) => {
          const w = f.toFixed(3).length * 0.6 * tickPx
          const x = ((f - b.lo) / (b.hi - b.lo)) * width
          return i === 0 ? [x, x + w] : i === ticks.length - 1 ? [x - w, x] : [x - w / 2, x + w / 2]
        })
        for (let i = 1; i < boxes.length; i++) expect(boxes[i][0] - boxes[i - 1][1], `${lines} ${b.band}: ${ticks[i - 1]} and ${ticks[i]}`).toBeGreaterThanOrEqual(4)
      }
  })
})
