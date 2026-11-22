// @vitest-environment jsdom
//
// THE PHONE/CW RADIO WIDGETS IN THE REGISTRY (features/widgets/radio/radioWidgets, RadioWidgets):
//   · each is registered, never transmits, stands where its data is (the radio readouts in the Phone and
//     CW frames, the compass anywhere) and is its content's height;
//   · each draws alone, handed its instance and nothing else, from the stores: the live station's radio,
//     the rotator's heading, the selected station's bearing;
//   · before a radio is staged a radio widget draws nothing, never a made-up radio;
//   · none draws a control.
vi.mock('../../../api', async (importOriginal) =>
  (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import { WIDGET_CATALOG, excludedWidgetIds, widgetById } from '../registry'
import { widgetAllowed } from '../../boards/boardSchema'
import { selectStation } from '../selectionBus'
import { EMPTY_LENT, FULL_LENT, renderWidgetAlone, resetWidgetStores } from '../widgets.testkit'
import { RADIO_WIDGETS } from './radioWidgets'

afterEach(cleanup)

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
