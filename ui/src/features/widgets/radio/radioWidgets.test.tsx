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
import { act, cleanup } from '@testing-library/react'
import { WIDGET_CATALOG, excludedWidgetIds, widgetById } from '../registry'
import { widgetAllowed } from '../../boards/boardSchema'
import { selectStation } from '../selectionBus'
import { EMPTY_LENT, FULL_LENT, FULL_RADIO, renderWidgetAlone, resetWidgetStores } from '../widgets.testkit'
import { RADIO_WIDGETS } from './radioWidgets'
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
    expect(RADIO_WIDGETS.map((w) => w.id)).toEqual([...RADIO_IDS, 'compass'])
    expect(excludedWidgetIds()).toEqual([])
    for (const w of RADIO_WIDGETS) {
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
