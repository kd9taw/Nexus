// @vitest-environment jsdom
//
// HIDE WORKED — the Spots panel's second default-on filter (operator decisions, 2026-09-17).
//
// A station the operator already logged inside the chosen window drops out of the firehose, on
// any band or mode — unless the Needed board still has a need for it on THIS spot's band and
// mode, which always shows. The count of what it hides rides on the chip, and one click brings
// every row back with a badge saying when it was worked.
//
// The rows only carry flags (`workedAgoSecs`, `workedTodayUtc`, computed at the station); every
// decision below is the panel's, which is what keeps "where did my spots go" answerable on
// screen.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { SpotsPanel, WORKED_WINDOWS, neededHere, workedWithin, type SpotsPanelProps } from './SpotsPanel'
import type { FieldDayStatus, NeedAlert, SpotRow } from '../types'
import { saveWatchlist } from '../watchlist'
import { t } from '../i18n'

const spot = (call: string, over: Partial<SpotRow> = {}): SpotRow =>
  ({
    call,
    entity: 'United States',
    zone: 5,
    state: null,
    band: '20m',
    freqMhz: 14.025,
    mode: 'CW',
    submode: 'CW',
    spotter: 'W3LPL',
    corroborators: [],
    ageSecs: 60,
    comment: '',
    licensed: true,
    spotterLocal: true,
    ...over,
  }) as SpotRow

const need = (call: string, band: string, mode: string, tags: NeedAlert['tags']): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags, priority: 50, headline: '', mode, freqMhz: null }) as NeedAlert

const panel = (spots: SpotRow[], needAlerts?: NeedAlert[]) =>
  render(
    <SpotsPanel
      spots={spots}
      bandPlan={[]}
      selectedCall={null}
      onSelect={() => {}}
      onWork={() => {}}
      needAlerts={needAlerts}
    />,
  )

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
})

describe('the worked window', () => {
  it('4 h hides a station worked 14,399 s ago and not one worked 14,400 s ago', () => {
    expect(workedWithin(spot('W6A', { workedAgoSecs: 14_399 }), 14_400)).toBe(true)
    expect(workedWithin(spot('W6A', { workedAgoSecs: 14_400 }), 14_400)).toBe(false)
  })

  it('"until 0000Z" follows the station clock, not the age', () => {
    // Twenty hours ago but yesterday: not worked today. A minute ago: worked today.
    expect(workedWithin(spot('W6A', { workedAgoSecs: 72_000, workedTodayUtc: false }), 'utcDay')).toBe(false)
    expect(workedWithin(spot('W6A', { workedAgoSecs: 60, workedTodayUtc: true }), 'utcDay')).toBe(true)
  })

  it('a row with no flags (an older station) is worked in no window', () => {
    for (const w of WORKED_WINDOWS) expect(workedWithin(spot('W6A'), w), String(w)).toBe(false)
  })
})

describe('still needed here', () => {
  it('a NewBand need on the spot’s own band keeps it; the same need on another band does not', () => {
    expect(neededHere([need('W6A', '20m', 'CW', ['NewBand'])], '20m', 'CW')).toBe(true)
    expect(neededHere([need('W6A', '40m', 'CW', ['NewBand'])], '20m', 'CW')).toBe(false)
  })

  it('an activity label is not a need', () => {
    expect(neededHere([need('W6A', '20m', 'CW', ['Dxped'])], '20m', 'CW')).toBe(false)
  })
})

describe('the Hide worked chip', () => {
  const worked = spot('W6A', { workedAgoSecs: 600, workedTodayUtc: true })
  const fresh = spot('K1ABC')

  it('is on by default: the worked station is hidden and counted on the chip', () => {
    panel([worked, fresh])
    expect(screen.queryByText('W6A')).toBeNull()
    expect(screen.getByText('K1ABC')).toBeTruthy()
    expect(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) })).toBeTruthy()
  })

  it('off hides nothing, and the worked row says when it was worked', () => {
    panel([worked, fresh])
    fireEvent.click(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) }))
    expect(screen.getByText('W6A')).toBeTruthy()
    expect(screen.getByText(t('spots.row.worked', { age: '10m' }))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('spots.filter.worked.label') }).getAttribute('aria-pressed')).toBe('false')
  })

  it('never hides a station still needed on this band and mode — and a need elsewhere does not rescue it', () => {
    panel([worked], [need('W6A', '20m', 'CW', ['NewBand'])])
    expect(screen.getByText('W6A'), 'needed on 20 m CW, where it is spotted').toBeTruthy()
    cleanup()
    panel([worked], [need('W6A', '40m', 'CW', ['NewBand'])])
    expect(screen.queryByText('W6A'), 'a 40 m need says nothing about this 20 m spot').toBeNull()
  })

  it('the window decides: 1 h keeps a station worked 2 h ago, 4 h hides it', () => {
    const twoHours = spot('W6A', { workedAgoSecs: 7_200, workedTodayUtc: true })
    panel([twoHours, fresh])
    const picker = screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') })
    fireEvent.change(picker, { target: { value: '3600' } })
    expect(screen.getByText('W6A')).toBeTruthy()
    fireEvent.change(picker, { target: { value: '14400' } })
    expect(screen.queryByText('W6A')).toBeNull()
  })

  it('points at the chip when it is what empties the list', () => {
    panel([worked])
    expect(screen.getByText(t('spots.empty.worked', { count: 1 }))).toBeTruthy()
  })
})

// "Until 0000Z" read as "hidden until then": a station worked the evening before came back and looked like a fault (#752).
describe('the UTC day says what it is', () => {
  it('is "Today (UTC)" in the list, and a station worked yesterday shows with it picked', () => {
    panel([spot('W2L', { workedAgoSecs: 72_000, workedTodayUtc: false })])
    const list = screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }) as HTMLSelectElement
    expect(list.selectedOptions[0].text).toBe('Today (UTC)')
    expect(screen.getByText('W2L')).toBeTruthy()
    fireEvent.change(list, { target: { value: '86400' } })
    expect(screen.queryByText('W2L')).toBeNull()
  })

  it.each(['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant'])('its help names the entry as the list does, and 0000Z (%s)', async (lang) => {
    const catalog = Object.values(await import(`../i18n/${lang}.ts`)).find((v) => typeof v === 'object' && v !== null && 'spots.filter.worked.title' in v) as Record<string, string>
    const entry = catalog['spots.filter.workedWindow.utcDay']
    expect(entry).toMatch(/\(UTC\)$/)
    expect(catalog['spots.filter.worked.title']).toContain(entry)
    expect(catalog['spots.filter.worked.title']).toContain('0000Z')
    expect(catalog['spots.filter.workedWindow.always']).toBeTruthy()
    expect(catalog['spots.filter.worked.title']).toContain(catalog['spots.filter.workedWindow.always'])
    // While a contest runs only its dupes count, and the help says so.
    expect(catalog['spots.filter.worked.title']).toMatch(/contest|concurso|concours|コンテスト|соревнован|比赛|比賽/i)
    // And that it hides nothing where the contest counts a station again from another county or grid (nine of them).
    expect(catalog['spots.filter.worked.title']).toMatch(/county|condado|comté|contea|カウンティ|округ|县|縣/i)
  }, 15_000) // a catalogue is a big file: 5 s was not enough to load one on a busy PC
})

// #752: W1AW/1VT, worked three minutes before, stayed on the board with 7 days picked. A contact is unconfirmed until
// its QSL comes, so the needs the station sends name the station just worked, for the confirmation alone.
describe('a confirmation still to come does not keep a station worked on this band', () => {
  const vt = (over: Partial<SpotRow> = {}) =>
    spot('W1AW/1VT', { freqMhz: 14.225, mode: 'Phone', submode: null, state: 'VT', workedAgoSecs: 180, workedTodayUtc: true, workedBand: true, ...over })
  const confirm = (tags: NeedAlert['tags'] = ['Confirm']) => [need('W1AW/1VT', '20m', 'Phone', tags)]
  const pick = (value: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }), { target: { value } })

  it.each(['utcDay', '3600', '14400', '86400', '604800', 'always'])('hidden and counted with %s picked', (w) => {
    panel([vt(), spot('K1ABC')], confirm())
    pick(w)
    expect(screen.queryByText('W1AW/1VT')).toBeNull()
    expect(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) })).toBeTruthy()
  })

  it('worked on another band only, or by a station that does not say, it still shows', () => {
    panel([vt({ workedBand: false })], confirm())
    expect(screen.getByText('W1AW/1VT')).toBeTruthy()
    cleanup()
    panel([vt({ workedBand: undefined })], confirm())
    expect(screen.getByText('W1AW/1VT')).toBeTruthy()
  })

  it('a real need beside the confirmation keeps it, and the row names that need', () => {
    panel([vt()], confirm(['NewState', 'Confirm']))
    const row = screen.getByText('W1AW/1VT').closest('[role="row"]')!
    expect(row.querySelector('.sp-need')?.textContent).toBe(t('need.chip.newState.label'))
    expect(row.querySelector('.sp-need')?.getAttribute('title')).toBe(t('need.chip.newState.title'))
  })

  // Spotted on FT8 and on FT4, both new to you, after a CW contact on the band: the other mode's confirmation comes
  // first in the station's needs, but each row is kept for its own new mode and says that.
  it('names the new mode, not the confirmation another alert of the station brings first', () => {
    panel(
      [vt({ freqMhz: 14.08, mode: 'Digital', submode: 'FT4' })],
      [need('W1AW/1VT', '20m', 'FT8', ['Confirm']), need('W1AW/1VT', '20m', 'FT4', ['NewMode', 'Confirm'])],
    )
    const row = screen.getByText('W1AW/1VT').closest('[role="row"]')!
    expect(row.querySelector('.sp-need')?.textContent).toBe(t('need.chip.newMode.label'))
  })

  // An island counts by its group, so another spot of the station can name it where this row's comment does not.
  it('kept for a new IOTA island, the row says so: in its own IOTA mark, or as the need when its comment names none', () => {
    const island = [{ ...confirm(['NewIota', 'Confirm'])[0], iota: 'NA-046' } as NeedAlert]
    panel([vt({ iota: 'NA-046' })], island)
    let row = screen.getByText('W1AW/1VT').closest('[role="row"]')!
    expect(row.querySelector('.sp-iota.need-iota')?.textContent).toBe('NA-046')
    expect(row.querySelector('.sp-need'), 'said once').toBeNull()
    cleanup()
    panel([vt()], island)
    row = screen.getByText('W1AW/1VT').closest('[role="row"]')!
    expect(row.querySelector('.sp-need.need-iota')?.textContent).toBe(t('need.chip.newIota.label'))
  })

  it('a row Hide worked has nothing to say about names no need', () => {
    panel([spot('K1ABC')], [need('K1ABC', '20m', 'CW', ['NewBand'])])
    expect(document.querySelector('.sp-need')).toBeNull()
  })
})

describe('Always', () => {
  const pick = (value: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }), { target: { value } })
  const old = (over: Partial<SpotRow> = {}) => spot('W2T', { workedAgoSecs: 3 * 365 * 86_400, workedTodayUtc: false, workedBand: true, ...over })

  it('is the last choice, and hides a station worked three years ago that 7 days shows', () => {
    panel([old(), spot('K1ABC')])
    const list = screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }) as HTMLSelectElement
    expect(list.options[list.options.length - 1].text).toBe('Always')
    pick('604800')
    expect(screen.getByText('W2T')).toBeTruthy()
    pick('always')
    expect(screen.queryByText('W2T')).toBeNull()
    expect(screen.getByText('K1ABC'), 'never worked').toBeTruthy()
  })

  it('keeps what is still needed here, as every other choice does', () => {
    panel([old()], [need('W2T', '20m', 'CW', ['NewBand'])])
    pick('always')
    expect(screen.getByText('W2T')).toBeTruthy()
    expect(screen.getByText(t('spots.row.worked', { age: '3y' }))).toBeTruthy()
  })

  it('is kept when the view is left and opened again', () => {
    panel([old()])
    pick('always')
    cleanup()
    panel([old()])
    expect((screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }) as HTMLSelectElement).value).toBe('always')
    expect(screen.queryByText('W2T')).toBeNull()
  })
})

// In a contest "worked" is worked in THAT contest (#752, the operator's decision of 2026-12-27). The station says it on
// each row, by the contest log's own dupe rule (`contestDupe`; absent = no contest runs).
describe('while a contest runs', () => {
  const pick = (value: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: t('spots.filter.workedWindow.aria') }), { target: { value } })
  const WINDOWS = ['utcDay', '3600', '14400', '86400', '604800', 'always']
  /** Worked an hour before the contest, so the ordinary rule hides it in every window but the shortest. */
  const before = (over: Partial<SpotRow> = {}) =>
    spot('K1OLD', { workedAgoSecs: 3_000, workedTodayUtc: true, workedBand: true, contestDupe: false, ...over })
  /** Worked in it, and not in the logbook: contest contacts go there when the contest is merged. */
  const inIt = (over: Partial<SpotRow> = {}) =>
    spot('K1IN', { contestDupe: true, contestWorkedHere: true, workedBand: true, ...over })

  it.each(WINDOWS)('a station worked before it shows, and one worked in it is hidden and counted (%s)', (w) => {
    panel([before(), inIt(), spot('K1NEW', { contestDupe: false })])
    pick(w)
    expect(screen.getByText('K1OLD')).toBeTruthy()
    expect(screen.getByText('K1NEW')).toBeTruthy()
    expect(screen.queryByText('K1IN')).toBeNull()
    expect(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) })).toBeTruthy()
  })

  it('a multiplier shows, worked before the contest or not, with a confirmation still to come', () => {
    panel([before({ contestMults: [{ id: 'county', value: 'COOK' }] })], [need('K1OLD', '20m', 'CW', ['Confirm'])])
    pick('always')
    expect(screen.getByText('K1OLD')).toBeTruthy()
  })

  it('on the band and mode of the contact a dupe is hidden whatever the Needed board says, which does not know it', () => {
    panel([inIt()], [need('K1IN', '20m', 'CW', ['NewBand'])])
    expect(screen.queryByText('K1IN')).toBeNull()
  })

  // The two cases of the review, as the station sends them (`a_contest_dupe_says_whether_its_contact_was_on_this_very_
  // band_and_mode` in src-tauri). A contest that counts a station once in all, or once per band, calls it a dupe where
  // the logbook has nothing of it.
  const HAWAII = spot('KH6LC', { band: '40m', freqMhz: 7.025, contestDupe: true, workedBand: false })
  const GERMAN = spot('DL1ABC', { freqMhz: 14.25, mode: 'Phone', submode: null, contestDupe: true, workedBand: true })
  const NEEDS = [need('KH6LC', '40m', 'CW', ['NewZone', 'NewState', 'NewBand']), need('DL1ABC', '20m', 'Phone', ['NewMode', 'Confirm'])]
  const rowOf = (call: string) => screen.queryByText(call)?.closest('[role="row"]') ?? null
  const tags = (call: string) => [...(rowOf(call)?.querySelectorAll('.spot-contest-tag, .sp-need, .need-watch') ?? [])].map((e) => e.textContent)
  // The CW and Phone screens hand their pane the contest log as well.
  const fieldDay = {
    running: true,
    dupeRule: { byCall: true, byBand: false, byModeClass: false, byFields: [], bySentFields: [] },
    log: [{ call: 'KH6LC', band: '20m', mode: 'CW' }, { call: 'DL1ABC', band: '20m', mode: 'CW' }],
  } as unknown as FieldDayStatus
  const BOARDS: [string, Partial<SpotsPanelProps>][] = [
    ['the Spots view', {}],
    ['its Pop out', { poppedOut: true }],
    ["Connect's box", { pane: { scope: 'connect' } }],
    ['the CW screen', { pane: { scope: 'cw', modes: ['CW', 'Phone'] }, fieldDay }],
    ['the Phone screen', { pane: { scope: 'phone', modes: ['CW', 'Phone'] }, fieldDay }],
  ]
  it.each(BOARDS)('a dupe the Needed board still wants stays, marked DUPE and with what it gives: %s', (_, host) => {
    const board = (needAlerts: NeedAlert[]) => (
      <SpotsPanel
        spots={[HAWAII, GERMAN]}
        bandPlan={[]}
        selectedCall={null}
        onSelect={() => {}}
        onWork={() => {}}
        needAlerts={needAlerts}
        {...host}
      />
    )
    const r = render(board(NEEDS))
    expect(tags('KH6LC')).toEqual(['DUPE', 'ZONE'])
    expect(tags('DL1ABC')).toEqual(['DUPE', 'MODE'])
    // Nothing to gain any more: the same two rows go.
    r.rerender(board([need('DL1ABC', '20m', 'Phone', ['Confirm'])]))
    expect(rowOf('KH6LC')).toBeNull()
    expect(rowOf('DL1ABC'), 'a confirmation alone, worked on this band').toBeNull()
  })

  it.each([
    ['country', 'NewEntity'],
    ['zone', 'NewZone'],
    ['state', 'NewState'],
    ['band', 'NewBand'],
    ['mode', 'NewMode'],
  ] as const)('a new %s keeps a dupe worked on another band or mode, and not one worked right here', (_, tag) => {
    panel(
      [spot('K1FAR', { contestDupe: true }), inIt(), spot('K1NONE', { contestDupe: true })],
      [need('K1FAR', '20m', 'CW', [tag]), need('K1IN', '20m', 'CW', [tag])],
    )
    expect(rowOf('K1FAR')).not.toBeNull()
    expect(rowOf('K1IN')).toBeNull()
    expect(rowOf('K1NONE'), 'nothing needed').toBeNull()
  })

  it('a station on the watch list stays, a dupe or not', () => {
    saveWatchlist([{ id: 'w-k1in', kind: 'call', value: 'K1IN' }])
    panel([inIt(), spot('K1OTHER', { contestDupe: true, contestWorkedHere: true })])
    expect(tags('K1IN')).toEqual(['WATCH', 'DUPE'])
    expect(rowOf('K1OTHER'), 'the unwatched control').toBeNull()
  })

  it('with Hide worked off, a dupe worked right here names no need: it is out of date', () => {
    panel([inIt()], [need('K1IN', '20m', 'CW', ['NewBand'])])
    fireEvent.click(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) }))
    expect(tags('K1IN')).toEqual(['DUPE'])
  })

  it('with Hide worked off a dupe says DUPE, and a station worked before the contest carries no worked mark', () => {
    panel([before(), inIt()])
    fireEvent.click(screen.getByRole('button', { name: t('spots.filter.worked.hidden', { count: 1 }) }))
    const row = (call: string) => screen.getByText(call).closest('[role="row"]')!
    expect(row('K1IN').querySelector('.spot-contest-tag')?.textContent).toBe(t('contestSpot.tag.dupe'))
    expect(row('K1OLD').querySelector('.spot-contest-tag')).toBeNull()
    expect(row('K1OLD').querySelector('.sp-worked'), 'the mark is for what Hide worked would drop').toBeNull()
  })

  it('when it ends the ordinary rule is back: the same two stations change places', () => {
    const r = panel([before(), inIt()])
    expect(screen.queryByText('K1IN')).toBeNull()
    r.rerender(
      <SpotsPanel
        spots={[before({ contestDupe: undefined }), inIt({ contestDupe: undefined })]}
        bandPlan={[]}
        selectedCall={null}
        onSelect={() => {}}
        onWork={() => {}}
      />,
    )
    expect(screen.queryByText('K1OLD')).toBeNull()
    expect(screen.getByText('K1IN')).toBeTruthy()
  })
})
