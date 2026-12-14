// @vitest-environment jsdom
//
// A SATELLITE CONTACT SHOWS BOTH ITS BANDS. The log keeps a cross-band contact on the band it was
// RECEIVED on (the downlink, the band worked-before and the awards read), while its FREQ is the
// uplink. On QO-100 that put "3cm" beside "2400.0417" in the Logbook and on the contact card, and
// an operator "corrected" the band to 13cm, which moved the contact onto the wrong band for
// worked-before. Pinned here, through the Logbook as it mounts the card:
//   · the Logbook's band cell and the card's history name both legs, "13cm ↑ / 3cm ↓";
//   · the card's and the edit form's Band box say they hold the RECEIVE band, and the card shows
//     both legs under it;
//   · CONTROLS: a one-band row reads as before, and a row already moved to its uplink band reads
//     as the single band it is stored (and exported) on;
//   · nothing the operator did not touch is sent on Save — the display is display only.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, cleanup, screen, within } from '@testing-library/react'
import { Logbook } from './Logbook'
import { ConfirmHost } from '../confirm'
import * as api from '../api'
import { t } from '../i18n'
import type { LogQuestion } from '../features/logAnswers'
import type { LoggedQso } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const engine = vi.hoisted(() => ({ log: [] as unknown[], revision: 1 }))
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) =>
      (await import('../features/logAnswers.testkit')).answerAs(q, engine.log as LoggedQso[], engine.revision),
    ),
    deleteQsoById: noop(),
    editQsoById: vi.fn(async (target: api.RowRef) => ({
      kind: 'applied',
      current: { row: (engine.log as LoggedQso[]).find((r) => r.id === target.id), editKey: 'k2' },
    })),
    exportGeneralLog: noop(), importAdif: noop(),
    logOperators: vi.fn(async () => [] as string[]), exportLogForOperator: noop(),
    logActivations: vi.fn(async () => []), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    saveTextToDownloads: noop(), logQso: noop(), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(), syncLotwReport: noop(), uploadLotwReport: noop(),
    qrzPushQso: noop(), clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    qsoHistory: vi.fn(async () => []), undoQsoChange: noop(), openQrzPage: noop(),
    getSettings: noop(), downloadLotwReport: noop(), downloadEqslReport: noop(), syncQrz: noop(),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (run: () => Promise<unknown>) => {
    try {
      return await run()
    } catch {
      return null
    }
  }),
  failureText: (f: string) => f,
}))

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})
afterEach(cleanup)

const BASE: LoggedQso = {
  id: 'id-sat', call: 'SP9XYZ', grid: 'KN09', band: '3cm', freqMhz: 2400.0417, freqRxMhz: 10489.5417, mode: 'SSB',
  rstSent: '59', rstRcvd: '59', name: null, qth: null, comment: null, notes: null, state: null, txPower: 10,
  country: 'Poland', whenUnix: 1_700_000_000, timeOffUnix: null, confirmed: false, awardConfirmed: false,
  qslRcvd: { card: false, lotw: false, eqsl: false, qrz: false }, qslSent: { sent: false, via: null, dateUnix: null },
  ota: { theirProgram: null, theirRef: null, myProgram: null, myRef: null, iota: null },
  propMode: 'SAT', satName: 'QO-100', extra: [],
}
/** The same station worked earlier on QO-100, a row moved to its uplink band, and a plain HF row. */
const EARLIER: LoggedQso = { ...BASE, id: 'id-sat-0', whenUnix: 1_699_990_000 }
const MOVED: LoggedQso = { ...BASE, id: 'id-sat-moved', band: '13cm', whenUnix: 1_699_980_000 }
const HF: LoggedQso = { ...BASE, id: 'id-hf', call: 'DL1ABC', band: '20m', freqMhz: 14.074, freqRxMhz: null, propMode: null, satName: null }

const LEGS = t('logbook.band.legs', { tx: '13cm', rx: '3cm' })

async function mounted(log: LoggedQso[] = [BASE, EARLIER, MOVED, HF]) {
  engine.log = log
  engine.revision += 1
  vi.mocked(api.editQsoById).mockClear()
  render(
    <>
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />
      <ConfirmHost />
    </>,
  )
  await waitFor(() => expect(rowById('id-hf')).not.toBeNull())
}
const rows = () => [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head)')]
const rowById = (id: string) => rows().find((r) => r.textContent?.includes(id === 'id-hf' ? 'DL1ABC' : 'SP9XYZ')) ?? null
const bandCells = () => rows().map((r) => r.querySelectorAll('.log-cell')).flatMap((cells) => [...cells].map((c) => c.textContent ?? ''))
const cardEl = () => document.querySelector<HTMLElement>('.contact-card-dialog')

describe('the Logbook band column', () => {
  it('names both legs of a satellite row, and the band alone of every other row', async () => {
    await mounted()
    const cells = bandCells()
    expect(cells.filter((c) => c === LEGS), 'the two QO-100 rows on their downlink').toHaveLength(2)
    expect(cells, 'the HF row as before').toContain('20m')
    expect(cells, 'the row moved to its uplink band: the one band it is stored on').toContain('13cm')
    const legsCell = [...document.querySelectorAll<HTMLElement>('.logbook-row:not(.head) .log-cell')].find((c) => c.textContent === LEGS)!
    expect(legsCell.title, 'the words behind the arrows').toBe(t('logbook.band.legsTitle', { tx: '13cm', rx: '3cm' }))
  })

  // The two legs need more than the "20m" share; the room is given only while the list shows them.
  const bandTrack = () => {
    const cols = document.querySelector<HTMLElement>('.logbook-table')!.style.getPropertyValue('--log-cols')
    return cols.split(/ (?![^(]*\))/)[2]
  }
  it('widens the band column for a list that shows a cross-band contact', async () => {
    await mounted()
    await waitFor(() => expect(bandTrack()).toBe('minmax(10em, 0.7fr)'))
  })
  it('CONTROL: a list with none keeps the band column it always had', async () => {
    await mounted([HF, MOVED])
    expect(bandTrack()).toBe('0.7fr')
  })
})

describe('the contact card', () => {
  async function openSat() {
    await mounted()
    fireEvent.doubleClick(rows().find((r) => r.textContent?.includes(LEGS))!)
    await waitFor(() => expect(cardEl()).not.toBeNull())
    return cardEl()!
  }

  it('its Band box says it holds the receive band, with both legs under it', async () => {
    const card = await openSat()
    const label = within(card).getByText(t('contactCard.band.rx'), { selector: '.logbook-field > span' })
    const input = label.parentElement!.querySelector('input')!
    expect(input.value, 'the stored band, unchanged').toBe('3cm')
    expect(input.title).toBe(t('contactCard.band.rxTitle', { tx: '13cm', rx: '3cm' }))
    const described = document.getElementById(input.getAttribute('aria-describedby') ?? '')
    expect(described?.textContent, 'the legs, read as the box’s description').toBe(LEGS)
    expect(within(card).queryByText(t('logbook.field.band.label'), { selector: '.logbook-field > span' }), 'no plain Band box').toBeNull()
  })

  it('its history names both legs', async () => {
    const card = await openSat()
    await waitFor(() => expect(card.querySelectorAll('.contact-card-recent tbody tr').length).toBe(3))
    const bands = [...card.querySelectorAll('.contact-card-recent tbody tr')].map((r) => r.children[1].textContent)
    expect(bands).toEqual([LEGS, LEGS, '13cm'])
  })

  it('Save of another box sends the band exactly as stored', async () => {
    const card = await openSat()
    const name = within(card).getByText(t('logbook.field.name.label'), { selector: '.logbook-field > span' }).parentElement!.querySelector('input')!
    fireEvent.change(name, { target: { value: 'Jan' } })
    fireEvent.click(within(card).getByRole('button', { name: t('logbook.form.save') }))
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalledTimes(1))
    const [, edit] = vi.mocked(api.editQsoById).mock.calls[0]
    expect(edit.band).toBe('3cm')
    expect(edit.freqMhz).toBe(2400.0417)
  })

  it('CONTROL: a one-band contact keeps the plain Band box', async () => {
    await mounted()
    fireEvent.doubleClick(rowById('id-hf')!)
    await waitFor(() => expect(cardEl()).not.toBeNull())
    const label = within(cardEl()!).getByText(t('logbook.field.band.label'), { selector: '.logbook-field > span' })
    expect(label.parentElement!.querySelector('input')!.value).toBe('20m')
    expect(within(cardEl()!).queryByText(t('contactCard.band.rx'))).toBeNull()
  })
})

describe('the edit form', () => {
  it('names its Band box the receive band on a satellite row, and plainly on any other', async () => {
    await mounted()
    const edits = screen.getAllByRole('button', { name: t('logbook.row.edit', { call: 'SP9XYZ' }) })
    fireEvent.click(edits[0])
    const label = await screen.findByText(t('contactCard.band.rx'), { selector: '.logbook-field > span' })
    const input = label.parentElement!.querySelector('input')!
    expect(input.value).toBe('3cm')
    expect(input.title).toBe(t('contactCard.band.rxTitle', { tx: '13cm', rx: '3cm' }))
  })

  it('CONTROL: a one-band row', async () => {
    await mounted()
    fireEvent.click(screen.getByRole('button', { name: t('logbook.row.edit', { call: 'DL1ABC' }) }))
    const label = await screen.findByText(t('logbook.field.band.label'), { selector: '.logbook-field > span' })
    expect(label.parentElement!.querySelector('input')!.value).toBe('20m')
    expect(screen.queryByText(t('contactCard.band.rx'))).toBeNull()
  })
})
