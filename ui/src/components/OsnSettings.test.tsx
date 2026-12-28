// @vitest-environment jsdom
//
// SETTINGS ▸ SPOTS AND ALERTS ▸ OPEN SPOTTING NETWORK (components/OsnSettings.tsx): two switches, each on its
// own; the outbox is the file, byte for byte, as the station reads it, but for a score the operator
// was not shown, drawn as ••• (src-tauri osn.rs tests that the
// station's read IS the file); "Delete unsent records" removes it; the status line (in both clocks), the count and
// the credit line come from the station.
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EN } from '../i18n'
import { zonePair } from '../features/zoneTime'
import type { OsnSettings, OsnView } from '../types'

// Two records as the outbox holds them: one JSON line each, with a trailing newline, characters a
// careless renderer would change (quotes, a slash, an accented letter, two spaces) and a blank-free end.
const FILE =
  '{"v":1,"kind":"call","call":"Q0TEST","dx":"K1ABC/P","t":1796400000,"note":"a  b é"}\n' +
  '{"v":1,"kind":"qsy","call":"Q0TEST","dx":"JA1XYZ","surface":"needed","rule":"nearRx","t":1796400060}\n'
// 1796392920 is 14:02 UTC.
let view: OsnView = {
  status: 'Last sent 14:02 UTC',
  statusAt: 1796392920,
  countedSent: 1234,
  outbox: FILE,
  heardSent: { periods: 1200, messages: 34567 },
  heardWaiting: { periods: 3, messages: 41 },
}
const deleted = vi.fn(async () => (view = { ...view, outbox: '' }))
const deletedHeard = vi.fn(async () => (view = { ...view, heardWaiting: { periods: 0, messages: 0 } }))
vi.mock('../api', () => ({
  getOsnView: vi.fn(async () => view),
  getOsnScores: vi.fn(async () => ({ scores: [], attribution: 'Data from PSK Reporter.' })),
  deleteOsnUnsent: () => deleted(),
  deleteOsnUnsentHeard: () => deletedHeard(),
  getOsnStationPreview: vi.fn(async () => station),
}))
let station: string | null = null

import { OsnSettingsSection } from './OsnSettings'

/** The section as Settings holds it: the answer on the decodes switch kept beside the form, across re-renders. */
function Section(props: Omit<ComponentProps<typeof OsnSettingsSection>, 'heardChoice' | 'onHeardChoice'>) {
  const [choice, setChoice] = useState<boolean | null>(null)
  return <OsnSettingsSection {...props} heardChoice={choice} onHeardChoice={setChoice} />
}

afterEach(cleanup)

async function mount(value: OsnSettings | undefined = undefined, onChange = vi.fn(), locked = false) {
  const out = render(<Section value={value} saved={value} onChange={onChange} locked={locked} />)
  await act(async () => {})
  return { ...out, onChange }
}
const sw = (name: string) => screen.getByRole('switch', { name })

describe('Settings ▸ Open Spotting Network', () => {
  it('says, in the operator\'s language, why nothing is sent under a callsign the network does not take', async () => {
    const before = view
    view = { ...view, status: 'Nothing is sent: the station\'s own words', stoppedFor: 'W9XYZ1' }
    try {
      const { container } = await mount({ takePart: true, showScores: true, consented: true })
      expect(container.querySelector('.osn-status')?.textContent).toBe(
        'No score is asked for, and no record, station details or decodes are sent: the Open Spotting Network takes only an amateur radio callsign, and it does not take W9XYZ1. Band figures (they send the first two letters of your locator and, for one of them, the band) and report cards (a callsign when you press) are not affected. Sending starts again once you change your callsign in Settings ▸ You.',
      )
    } finally {
      view = before
    }
  })

  it('says the count and the file waiting are this radio window\'s own; from afar, the window driven', async () => {
    const { container } = await mount()
    expect(container.querySelector('.osn-sent')?.textContent).toBe('Records sent from this window: 1,234')
    expect(container.querySelector('.osn-outbox-hint')?.textContent).toBe('This window’s file, exactly as it will be sent.')
    cleanup()
    const far = await mount(undefined, vi.fn(), true)
    expect(far.container.querySelector('.osn-sent')?.textContent).toBe('Records sent from the radio window you drive: 1,234')
    expect(far.container.querySelector('.osn-outbox-hint')?.textContent).toBe(EN['osn.settings.outbox.hint.remote'])
  })

  it('shows the outbox exactly as the file is', async () => {
    const { container } = await mount()
    const box = container.querySelector('pre.osn-outbox') as HTMLElement
    expect(box.textContent).toBe(FILE)
    expect(box.innerHTML).not.toMatch(/<(?!\/?pre)/) // text only, no markup inside
  })

  it('hides on screen a score the operator was not shown, and only that, with a note saying why', async () => {
    const before = view
    const hidden =
      '{"kind":"call","v":1,"call":"W9XYZ","t":1000,"dx":"K1ABC","snr":-12,"p":0.62,"shown":false,"ok":true}'
    const shown =
      '{"kind":"call","v":1,"call":"W9XYZ","t":1010,"dx":"JA1XYZ","snr":-3,"p":0.41,"shown":true,"ok":true}'
    const none = '{"kind":"qsy","v":1,"call":"W9XYZ","t":1020,"dx":"VK2ABC","p":null,"shown":null}'
    const bad = '{"p":0.9,"shown":false'
    view = { ...view, outbox: [hidden, shown, none, bad].join('\n') + '\n' }
    try {
      const { container } = await mount()
      const box = container.querySelector('pre.osn-outbox') as HTMLElement
      expect(box.textContent).toBe(
        [hidden.replace('"p":0.62', '"p":•••'), shown, none, bad].join('\n') + '\n',
      )
      expect(box.textContent).not.toContain('0.62')
      expect(screen.getByText(EN['osn.settings.outbox.masked'])).toBeTruthy()
    } finally {
      view = before
    }
  })

  it('the two switches are separate, both off when absent, and each changes only itself', async () => {
    const { onChange } = await mount(undefined)
    const take = sw(EN['osn.settings.takePart.label'])
    const show = sw(EN['osn.settings.showScores.label'])
    expect([take.getAttribute('aria-checked'), show.getAttribute('aria-checked')]).toEqual(['false', 'false'])
    fireEvent.click(take)
    expect(onChange).toHaveBeenLastCalledWith({ takePart: true, showScores: false, consented: true, figures: true, sendHeard: true })
    cleanup()
    const again = await mount({ takePart: true, showScores: false, consented: true })
    fireEvent.click(sw(EN['osn.settings.showScores.label']))
    expect(again.onChange).toHaveBeenLastCalledWith({ takePart: true, showScores: true, consented: true })
  })

  it('shows the points of what is sent above the switches, never folded, and turning one on records that', async () => {
    const { container, onChange } = await mount({ takePart: false, showScores: false })
    const block = container.querySelector('.osn-consent') as HTMLElement
    expect(block, 'the points are drawn').not.toBeNull()
    expect(block.closest('details'), 'never folded away').toBeNull()
    const points = [...block.querySelectorAll('li')].map((li) => li.textContent)
    expect(points).toEqual([
      EN['osn.consent.records'],
      EN['osn.consent.published'],
      EN['osn.consent.linkable'],
      EN['osn.consent.scores'],
      EN['osn.consent.figures'] + ' ' + EN['osn.consent.notices'],
      EN['osn.consent.heard'],
      EN['osn.consent.address'],
      EN['osn.consent.notSent'],
      EN['osn.consent.stop.settings.figures'] + ' ' + EN['osn.consent.stop.heard.settings'],
      EN['osn.consent.full'] + ' openspotting.org/your-data',
      EN['osn.consent.removal'],
    ])
    expect(EN['osn.consent.address']).toMatch(/internet address/)
    expect(EN['osn.consent.removal']).toMatch(/hello@openspotting\.org/)
    const link = block.querySelector('a') as HTMLAnchorElement
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['https://openspotting.org/your-data', '_blank'])
    // Above the switches: what is sent is read before a switch is reached.
    const take = sw(EN['osn.settings.takePart.label'])
    expect(block.compareDocumentPosition(take) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Turning a switch on here is the answer; turning it off takes nothing back.
    fireEvent.click(sw(EN['osn.settings.showScores.label']))
    expect(onChange).toHaveBeenLastCalledWith({ takePart: false, showScores: true, consented: true, figures: true, sendHeard: false })
    cleanup()
    const on = await mount({ takePart: true, showScores: true, consented: true })
    fireEvent.click(sw(EN['osn.settings.takePart.label']))
    expect(on.onChange).toHaveBeenLastCalledWith({ takePart: false, showScores: true, consented: true })
  })

  it('says the status line in both clocks, how many records are sent, and the reply’s credit line', async () => {
    await mount()
    // The time in both clocks, as the rest of Nexus gives one.
    expect(screen.getByRole('status').textContent).toBe(`Last sent ${zonePair(1796392920)}`)
    expect(screen.getByRole('status').textContent).toMatch(/^Last sent 14:02 UTC · \d\d:\d\d local/)
    // A plain running count: there is no limit.
    expect(screen.getByText('Records sent from this window: 1,234')).toBeTruthy()
    expect(screen.getByText('Data from PSK Reporter.')).toBeTruthy()
  })

  it('station details are shown read-only from the Station settings, with the way there, and no field to type in', async () => {
    const open = vi.fn()
    station = '{"v":1,"call":"Q0TEST","power":100}'
    const { container } = render(<Section value={undefined} saved={undefined} onChange={() => {}} onOpenStation={open} />)
    await act(async () => {})
    expect(screen.getByText(station)).toBeTruthy()
    expect(container.querySelectorAll('input, textarea, select')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: EN['osn.settings.station.open'] }))
    expect(open).toHaveBeenCalledTimes(1)
    cleanup()
    station = null
    await mount()
    expect(screen.getByText(EN['osn.settings.station.none'])).toBeTruthy()
  })

  it('Delete unsent records removes the file, and the box says nothing is waiting', async () => {
    const { container } = await mount()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: EN['osn.settings.delete'] })))
    expect(deleted).toHaveBeenCalledTimes(1)
    expect(container.querySelector('pre.osn-outbox')).toBeNull()
    expect(screen.getByText(EN['osn.settings.outbox.empty'])).toBeTruthy()
    expect((screen.getByRole('button', { name: EN['osn.settings.delete'] }) as HTMLButtonElement).disabled).toBe(true)
  })

  describe('what the radio decodes', () => {
    const YES = { takePart: true, showScores: true, consented: true, figures: true }
    const heard = () => sw(EN['osn.settings.heard.label'])

    it('its switch needs "Share how my calls end": without it there is no switch, only a line that says so', async () => {
      await mount({ ...YES, takePart: false, sendHeard: true })
      expect(screen.queryByRole('switch', { name: EN['osn.settings.heard.label'] })).toBeNull()
      expect(screen.getByText(`${EN['osn.settings.heard.short']} ${EN['osn.settings.heard.needsTakePart']}`)).toBeTruthy()
      expect(screen.getByText(EN['osn.settings.heard.label'])).toBeTruthy()
      cleanup()
      const { onChange } = await mount(YES)
      expect([heard().getAttribute('aria-checked'), (heard() as HTMLButtonElement).disabled]).toEqual(['false', false])
      fireEvent.click(heard())
      expect(onChange.mock.calls).toEqual([[{ ...YES, sendHeard: true }]])
      cleanup()
      const on = await mount({ ...YES, sendHeard: true })
      expect(heard().getAttribute('aria-checked')).toBe('true')
      fireEvent.click(heard())
      expect(on.onChange.mock.calls).toEqual([[{ ...YES, sendHeard: false }]])
    })

    it('a fresh start follows "Share how my calls end", in either order; a switch turned on beside the other leaves it', async () => {
      for (const [first, then] of [['takePart', 'showScores'], ['showScores', 'takePart']] as const) {
        let form: OsnSettings = { takePart: false, showScores: false, consented: false }
        const onChange = vi.fn((next: OsnSettings) => (form = next))
        const out = render(<Section value={form} saved={form} onChange={onChange} />)
        await act(async () => {})
        fireEvent.click(sw(EN[`osn.settings.${first}.label`]))
        expect(form.sendHeard, first).toBe(first === 'takePart')
        out.rerender(<Section value={form} saved={{ takePart: false, showScores: false, consented: false }} onChange={onChange} />)
        fireEvent.click(sw(EN[`osn.settings.${then}.label`]))
        expect(form.sendHeard, `${first} then ${then}`).toBe(true)
        cleanup()
      }
      // Not a fresh start: the operator said no to the decodes and turns "Share how my calls end" on beside "Show scores".
      const { onChange } = await mount({ ...YES, takePart: false, sendHeard: false })
      fireEvent.click(sw(EN['osn.settings.takePart.label']))
      expect(onChange.mock.calls).toEqual([[{ ...YES, sendHeard: false }]])
    })

    // Only the operator's own act on the decodes switch answers it: a no given there is never turned back
    // into a yes by another switch, whatever the order of the clicks before Save.
    it('a no on the decodes switch survives every other switch, in a fresh start and not', async () => {
      const run = async (saved: OsnSettings, clicks: ('takePart' | 'showScores' | 'heard')[]) => {
        let form: OsnSettings = saved
        const onChange = vi.fn((next: OsnSettings) => (form = next))
        const out = render(<Section value={form} saved={saved} onChange={onChange} />)
        await act(async () => {})
        const seen: (boolean | undefined)[] = []
        for (const key of clicks) {
          fireEvent.click(sw(EN[`osn.settings.${key}.label`]))
          seen.push(form.sendHeard)
          out.rerender(<Section value={form} saved={saved} onChange={onChange} />)
        }
        cleanup()
        return seen
      }
      const FRESH: OsnSettings = { takePart: false, showScores: false, consented: false }
      // The reviewer's case: "Show scores" turned on after the no.
      expect(await run(FRESH, ['takePart', 'heard', 'showScores'])).toEqual([true, false, false])
      // "Share how my calls end" off beside "Show scores", then on again.
      expect(await run(FRESH, ['takePart', 'showScores', 'heard', 'takePart', 'takePart'])).toEqual([true, true, false, false, false])
      // Both off, then on again, in a fresh start and from a saved yes.
      expect(await run(FRESH, ['takePart', 'heard', 'takePart', 'takePart'])).toEqual([true, false, undefined, false])
      const SAVED = { ...YES, showScores: false, sendHeard: true }
      expect(await run(SAVED, ['heard', 'takePart', 'takePart'])).toEqual([false, false, false])
      // CONTROLS: untouched, the decodes still follow as ruled; a yes on the switch is ended by both off.
      expect(await run(FRESH, ['showScores', 'takePart'])).toEqual([false, true])
      expect(await run(FRESH, ['takePart', 'takePart', 'showScores'])).toEqual([true, undefined, false])
      expect(await run(SAVED, ['takePart', 'takePart'])).toEqual([false, true])
    })

    it('"Share how my calls end" turned off, saved, then on again later resumes the decodes, with or without Show scores', async () => {
      for (const showScores of [true, false]) {
        let form: OsnSettings = { ...YES, showScores, sendHeard: true }
        // Each visit is a form of its own over what the one before it saved: no answer is carried between them.
        for (const on of [false, true]) {
          const saved = form
          const onChange = vi.fn((next: OsnSettings) => (form = next))
          render(<Section value={saved} saved={saved} onChange={onChange} />)
          await act(async () => {})
          fireEvent.click(sw(EN['osn.settings.takePart.label']))
          expect(form.takePart).toBe(on)
          cleanup()
        }
        expect(form.sendHeard, `Show scores ${showScores}`).toBe(true)
      }
    })

    it('an unticked decodes switch is not re-ticked by turning on Show scores (fresh start)', async () => {
      const saved: OsnSettings = { takePart: false, showScores: false, consented: false }
      let form: OsnSettings = saved
      const onChange = vi.fn((next: OsnSettings) => (form = next))
      const out = render(<Section value={form} saved={saved} onChange={onChange} />)
      await act(async () => {})
      fireEvent.click(sw(EN['osn.settings.takePart.label']))
      expect(form.sendHeard).toBe(true) // control: the fresh-start default
      out.rerender(<Section value={form} saved={saved} onChange={onChange} />)
      fireEvent.click(heard())
      expect(form.sendHeard).toBe(false) // the operator says no
      out.rerender(<Section value={form} saved={saved} onChange={onChange} />)
      fireEvent.click(sw(EN['osn.settings.showScores.label']))
      expect(form.sendHeard, 'turning Show scores on re-ticked the decodes').toBe(false)
    })

    it('both switches off ends the yes, as for the band figures', async () => {
      const { onChange, rerender } = await mount({ ...YES, showScores: false, sendHeard: true })
      fireEvent.click(sw(EN['osn.settings.takePart.label']))
      expect(onChange.mock.calls[0][0]).toMatchObject({ takePart: false, showScores: false, sendHeard: false })
      // CONTROL: one switch off beside the other leaves it.
      rerender(<Section value={{ ...YES, sendHeard: true }} saved={{ ...YES, sendHeard: true }} onChange={onChange} />)
      fireEvent.click(sw(EN['osn.settings.showScores.label']))
      expect(onChange.mock.calls[1][0]).toMatchObject({ takePart: true, showScores: false, sendHeard: true })
    })

    it('counts periods and messages sent and waiting, and "Delete unsent decodes" empties what waits, the records untouched', async () => {
      const before = view
      view = { ...view, outbox: FILE, heardSent: { periods: 1200, messages: 34567 }, heardWaiting: { periods: 3, messages: 41 } }
      const records = deleted.mock.calls.length
      try {
        const { container } = await mount({ ...YES, sendHeard: true })
        expect(container.querySelector('.osn-heard-sent')?.textContent).toBe('Sent: 1,200 periods, 34,567 messages')
        expect(container.querySelector('.osn-heard-waiting')?.textContent).toBe('Waiting to be sent: 3 periods, 41 messages')
        const del = () => screen.getByRole('button', { name: EN['osn.settings.heard.delete'] }) as HTMLButtonElement
        expect(del().disabled).toBe(false)
        await act(async () => fireEvent.click(del()))
        expect(deletedHeard).toHaveBeenCalledTimes(1)
        expect(deleted.mock.calls.length).toBe(records)
        expect(container.querySelector('.osn-heard-waiting')?.textContent).toBe('Waiting to be sent: 0 periods, 0 messages')
        expect(container.querySelector('.osn-heard-sent')?.textContent).toBe('Sent: 1,200 periods, 34,567 messages')
        expect(container.querySelector('pre.osn-outbox')?.textContent).toBe(FILE)
        expect(del().disabled).toBe(true)
      } finally {
        view = before
      }
    })

    it('an older station that sends no counts reads as none, and nothing can be deleted', async () => {
      const before = view
      view = { status: '', countedSent: 0, outbox: '' }
      try {
        const { container } = await mount(YES)
        expect(container.querySelector('.osn-heard-sent')?.textContent).toBe('Sent: 0 periods, 0 messages')
        expect((screen.getByRole('button', { name: EN['osn.settings.heard.delete'] }) as HTMLButtonElement).disabled).toBe(true)
      } finally {
        view = before
      }
    })
  })

  describe('the band figures', () => {
    const YES = { takePart: true, showScores: true, consented: true }
    const use = () => screen.queryByRole('button', { name: EN['osn.settings.figures.use'] })
    const stop = () => screen.queryByRole('button', { name: EN['osn.settings.figures.stop'] })
    const notices = () => screen.queryByRole('switch', { name: EN['osn.settings.notices.label'] })

    it('a switch turned on while both were off starts with them; one turned on beside the other does not', async () => {
      for (const key of ['takePart', 'showScores'] as const) {
        const { onChange } = await mount({ takePart: false, showScores: false, consented: true, figures: false })
        fireEvent.click(sw(EN[`osn.settings.${key}.label`]))
        expect(onChange.mock.calls[0][0].figures, key).toBe(true)
        cleanup()
        const other = await mount({ ...YES, [key]: false, figures: false })
        fireEvent.click(sw(EN[`osn.settings.${key}.label`]))
        expect(other.onChange.mock.calls).toEqual([[{ ...YES, figures: false }]])
        cleanup()
      }
    })

    // The form as Settings holds it: the edits are its own until Save makes them the saved value.
    function Form({ stored }: { stored: OsnSettings }) {
      const [saved, setSaved] = useState(stored)
      const [value, setValue] = useState(stored)
      form = value
      return (
        <>
          <Section value={value} saved={saved} onChange={setValue} />
          <button type="button" onClick={() => setSaved(value)}>
            save the form
          </button>
        </>
      )
    }
    let form: OsnSettings | undefined
    const edit = async (stored: OsnSettings) => {
      render(<Form stored={stored} />)
      await act(async () => {})
    }
    const flip = (key: 'takePart' | 'showScores') => fireEvent.click(sw(EN[`osn.settings.${key}.label`]))

    it('someone who said "not now" is not opted in by a switch turned off and on before Save', async () => {
      const ONE = { takePart: false, showScores: true, consented: true, figures: false }
      await edit(ONE)
      flip('showScores')
      flip('showScores')
      expect(form).toEqual(ONE)
      cleanup()
      // Both off, then each on again, in either order: still nothing that was not there.
      for (const [a, b] of [['takePart', 'showScores'], ['showScores', 'takePart']] as const) {
        const BOTH = { ...YES, figures: false }
        await edit(BOTH)
        flip(a)
        flip(b)
        flip(b)
        expect(form?.figures, b).toBe(false)
        flip(a)
        expect(form).toEqual(BOTH)
        cleanup()
      }
    })

    it('turned off, SAVED, and turned on later is a fresh start', async () => {
      await edit({ ...YES, showScores: false, figures: false })
      flip('takePart')
      fireEvent.click(screen.getByRole('button', { name: 'save the form' }))
      flip('takePart')
      expect(form).toEqual({ ...YES, showScores: false, figures: true, sendHeard: true })
    })

    it('without the network’s consent no switch reads on, nothing is in use, and a click starts that switch alone', async () => {
      for (const key of ['takePart', 'showScores'] as const) {
        const { onChange } = await mount({ takePart: true, showScores: true, consented: false, figures: true })
        expect(screen.getAllByRole('switch').map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'false'])
        expect(screen.getByText(EN['osn.settings.figures.needsSwitch'])).toBeTruthy()
        expect([screen.queryByText(EN['osn.settings.figures.on']), use(), notices()]).toEqual([null, null, null])
        fireEvent.click(sw(EN[`osn.settings.${key}.label`]))
        expect(onChange.mock.calls).toEqual([[{ takePart: false, showScores: false, [key]: true, consented: true, figures: true, sendHeard: key === 'takePart' }]])
        cleanup()
      }
    })

    it('turning a switch off leaves them as they are', async () => {
      const { onChange } = await mount({ ...YES, figures: false })
      fireEvent.click(sw(EN['osn.settings.takePart.label']))
      expect(onChange.mock.calls).toEqual([[{ ...YES, takePart: false, figures: false }]])
    })

    it('not in use: says so and what using them sends, and the button sets them and nothing else', async () => {
      const { onChange } = await mount(YES)
      expect(screen.getByText(EN['osn.settings.figures.off'])).toBeTruthy()
      expect(notices()).toBeNull()
      fireEvent.click(use() as HTMLElement)
      expect(onChange.mock.calls).toEqual([[{ ...YES, figures: true }]])
    })

    it('in use: the button stops them and nothing else, and the second switch does not start them again', async () => {
      const USED = { ...YES, showScores: false, figures: true, notices: false, watchFields: ['JO'] }
      await edit(USED)
      expect(use()).toBeNull()
      fireEvent.click(stop() as HTMLElement)
      expect(form).toEqual({ ...USED, figures: false })
      expect(screen.getByText(EN['osn.settings.figures.off'])).toBeTruthy()
      expect([stop(), notices()]).toEqual([null, null])
      const save = () => fireEvent.click(screen.getByRole('button', { name: 'save the form' }))
      save()
      flip('showScores')
      save()
      expect(form).toEqual({ ...USED, showScores: true, figures: false })
      cleanup()
      // Not before the Save either, where the saved yes still stands.
      await edit(USED)
      fireEvent.click(stop() as HTMLElement)
      flip('showScores')
      expect(form).toEqual({ ...USED, showScores: true, figures: false })
    })

    it('both switches off ends the yes; either one turned on later gives it again', async () => {
      for (const key of ['takePart', 'showScores'] as const) {
        await edit({ ...YES, figures: true })
        flip('takePart')
        expect(form?.figures, 'one is still on').toBe(true)
        flip('showScores')
        expect(form).toEqual({ takePart: false, showScores: false, consented: true, figures: false })
        fireEvent.click(screen.getByRole('button', { name: 'save the form' }))
        flip(key)
        expect(form).toEqual({ takePart: false, showScores: false, consented: true, figures: true, [key]: true, sendHeard: key === 'takePart' })
        cleanup()
      }
    })

    it('after "Use" and after "Stop" the keyboard is on the button that undoes it', async () => {
      await edit(YES)
      const first = use() as HTMLElement
      first.focus()
      fireEvent.click(first)
      expect(document.activeElement).toBe(stop())
      fireEvent.click(stop() as HTMLElement)
      expect(document.activeElement).toBe(use())
    })

    it('the second click of a double click is not a second answer', async () => {
      for (const figures of [false, true]) {
        await edit({ ...YES, figures })
        fireEvent.click((figures ? stop() : use()) as HTMLElement, { detail: 1 })
        fireEvent.click((figures ? use() : stop()) as HTMLElement, { detail: 2 })
        expect(form?.figures).toBe(!figures)
        cleanup()
      }
    })

    // EVERY SAVED STATE, EVERY ORDER of up to four presses of what is on screen (the two switches, the figures'
    // button, Save), then Save.
    const b = [false, true]
    const STATES: (OsnSettings | undefined)[] = [
      undefined,
      ...b.flatMap((takePart) => b.flatMap((showScores) => b.flatMap((consented) => [undefined, false, true].map((figures) => ({ takePart, showScores, consented, ...(figures === undefined ? {} : { figures }) }))))),
    ]
    const PRESS = ['takePart', 'showScores', 'figures', 'save'] as const
    const orders = (n: number): (typeof PRESS)[number][][] => (n === 0 ? [[]] : [[], ...orders(n - 1).flatMap((o) => PRESS.map((k) => [k, ...o]))])
    const ORDERS = [...new Map(orders(4).map((o) => [o.join(), o])).values()]
    const isOn = (o: OsnSettings | undefined) => o?.consented === true && (o.takePart || o.showScores)

    it('on and off again, then Save, leaves the saved table as it was; off and on again keeps a saved yes', async () => {
      for (const state of STATES)
        for (const key of ['takePart', 'showScores'] as const) {
          render(<Form stored={state as OsnSettings} />)
          flip(key)
          flip(key)
          const was = JSON.stringify(state)
          // One thing may differ: a yes left over from before with no switch on ends.
          const want = !isOn(state) && state?.figures ? { ...state, figures: false } : (state ?? { takePart: false, showScores: false, consented: false })
          expect(JSON.parse(JSON.stringify(form)), `${key} twice on ${was}`).toEqual(JSON.parse(JSON.stringify(want)))
          cleanup()
        }
    })

    it('no order of presses stores a yes that is not on screen as in use, nor one that was not given', () => {
      let saves = 0
      let yes = 0
      for (const state of STATES)
        for (const order of ORDERS) {
          // Read off the page itself: a search by role for each press would take minutes over this many.
          const { container } = render(<Form stored={state as OsnSettings} />)
          const button = (name: string) => [...container.querySelectorAll('button')].find((el) => el.textContent === name)
          const [take, show] = container.querySelectorAll<HTMLElement>('[role=switch]')
          const where = `${order.join(', ')} on ${JSON.stringify(state)}`
          let stored = state
          let touched = false
          let given = false // since the last Save: the button, or a switch turned on where both were off as saved
          let stopped = false // the last answer was Stop, and a switch has been on ever since
          const save = () => {
            const seen = container.textContent!.includes(EN['osn.settings.figures.on'])
            const now = form
            if (touched) {
              expect(now?.figures === true, `${where}: the yes stored is the one on screen`).toBe(seen)
              if (now?.figures) expect(given || (isOn(stored) && stored?.figures), `${where}: the yes was given`).toBeTruthy()
              if (stopped) expect(now?.figures === true, `${where}: stopped is stopped`).toBe(false)
              if (now?.consented && !stored?.consented) expect(isOn(now), `${where}: consent comes with a switch on`).toBe(true)
            }
            fireEvent.click(button('save the form')!)
            stored = now
            touched = given = false
            saves++
            if (now?.figures) yes++
          }
          for (const press of order) {
            if (press === 'save') save()
            else if (press === 'figures') {
              const start = button(EN['osn.settings.figures.use'])
              const either = start ?? button(EN['osn.settings.figures.stop'])
              if (!either) continue
              if (start) given = true
              stopped = !start
              fireEvent.click(either)
              touched = true
            } else {
              if (!isOn(form)) stopped = false
              fireEvent.click(press === 'takePart' ? take : show)
              if (!isOn(stored) && isOn(form)) given = true
              touched = true
            }
          }
          save()
          cleanup()
        }
      // It looked at something: every order was saved, some with the yes and some without.
      expect(saves).toBeGreaterThan(STATES.length * ORDERS.length)
      expect(yes).toBeGreaterThan(0)
      expect(yes).toBeLessThan(saves)
    }, 120_000)

    it('in use: says so, with the button that stops them and the notices switch, on until turned off', async () => {
      const { onChange } = await mount({ ...YES, figures: true, watchFields: ['JO'] })
      expect(screen.getByText(EN['osn.settings.figures.on'])).toBeTruthy()
      expect(use()).toBeNull()
      expect(notices()?.getAttribute('aria-checked')).toBe('true')
      // The hint says that a yes starts them, in the consent page's own sentence.
      expect(screen.getByText(EN['osn.settings.notices.hint'] + ' ' + EN['osn.consent.notices'])).toBeTruthy()
      fireEvent.click(notices() as HTMLElement)
      expect(onChange.mock.calls).toEqual([[{ ...YES, figures: true, watchFields: ['JO'], notices: false }]])
      cleanup()
      const off = await mount({ ...YES, figures: true, notices: false })
      expect(notices()?.getAttribute('aria-checked')).toBe('false')
      fireEvent.click(notices() as HTMLElement)
      expect(off.onChange.mock.calls).toEqual([[{ ...YES, figures: true, notices: true }]])
    })

    it('with both switches off, says a switch is needed and offers nothing to press, whatever was chosen before', async () => {
      await mount({ takePart: false, showScores: false, consented: true, figures: true })
      expect(screen.getByText(EN['osn.settings.figures.needsSwitch'])).toBeTruthy()
      expect(screen.queryByText(EN['osn.settings.figures.on'])).toBeNull()
      expect([use(), notices()]).toEqual([null, null])
    })

    it('what they send is in the full account', async () => {
      const { container } = await mount(YES)
      expect(container.querySelector('.osn-details')?.textContent).toContain(EN['osn.settings.figures.hint'])
    })

    it('set at the station only: from another computer neither can be pressed', async () => {
      render(<Section value={YES} saved={YES} onChange={() => {}} locked setAtStation={<i>at the station</i>} />)
      await act(async () => {})
      expect((use() as HTMLButtonElement).disabled).toBe(true)
      cleanup()
      render(<Section value={{ ...YES, figures: true }} saved={{ ...YES, figures: true }} onChange={() => {}} locked setAtStation={<i>at the station</i>} />)
      await act(async () => {})
      expect((notices() as HTMLButtonElement).disabled).toBe(true)
      // The three switches, the figures' line and the notices each say so.
      expect(screen.getAllByText('at the station')).toHaveLength(5)
    })
  })
})
