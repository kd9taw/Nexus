// @vitest-environment jsdom
//
// THE DATE FORMAT SETTING (#554): one choice, display only, and Automatic changes nothing.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react'
import {
  DATE_FORMAT_KEY,
  asDateFormat,
  displayDate,
  displayLocalDateTime,
  displayUtcDay,
  getDateFormat,
  setDateFormatMirror,
  useDateFormat,
} from './dateFormat'
import { adifDate, addedColumnText } from './logColumns'
import { whenLabel } from '../settings/connHealth'
import { SettingsDateFormat } from '../components/SettingsDateFormat'
import { SETTINGS_SECTIONS } from '../settings/registry'
import type { LoggedQso } from '../types'
import { t } from '../i18n'

afterEach(() => {
  cleanup()
  localStorage.removeItem(DATE_FORMAT_KEY)
})

// 2026-03-04 23:30 UTC — a day whose day and month differ, so every order is told apart, and late
// enough in the UTC day that a local zone west of Greenwich is still on the 4th as well.
const WHEN = new Date(Date.UTC(2026, 2, 4, 23, 30))

describe('the choice', () => {
  it('reads only the four tokens; anything else (empty, an unknown word) is Automatic', () => {
    expect(['auto', 'iso', 'dmy', 'mdy'].map(asDateFormat)).toEqual(['auto', 'iso', 'dmy', 'mdy'])
    expect(['', 'ymd', null, undefined, 3].map(asDateFormat)).toEqual(['auto', 'auto', 'auto', 'auto', 'auto'])
  })

  it('draws each fixed format from the date’s UTC fields, digits and hyphens only', () => {
    expect(displayDate(WHEN, 'utc', () => 'X', 'iso')).toBe('2026-03-04')
    expect(displayDate(WHEN, 'utc', () => 'X', 'dmy')).toBe('04-03-2026')
    expect(displayDate(WHEN, 'utc', () => 'X', 'mdy')).toBe('03-04-2026')
  })

  it('reads a local date in the local zone', () => {
    const local = new Date(2026, 2, 4, 12, 0)
    expect(displayDate(local, 'local', () => 'X', 'dmy')).toBe('04-03-2026')
  })

  it('Automatic returns exactly what the call site showed before, and so does a bad timestamp', () => {
    expect(displayDate(WHEN, 'utc', () => 'as before', 'auto')).toBe('as before')
    expect(displayDate(new Date(Number.NaN), 'utc', () => 'as before', 'dmy')).toBe('as before')
    expect(displayUtcDay(WHEN, 'auto')).toBe('2026-03-04')
    expect(displayLocalDateTime(WHEN, 'auto')).toBe(WHEN.toLocaleString())
    expect(displayLocalDateTime(WHEN, 'mdy').startsWith(displayDate(WHEN, 'local', () => '', 'mdy') + ' ')).toBe(true)
  })
})

describe('the mirror the display helpers read', () => {
  function Probe() {
    return <span data-testid="fmt">{useDateFormat()}</span>
  }

  it('is Automatic until a choice is mirrored, and re-renders a subscriber when it changes', () => {
    expect(getDateFormat()).toBe('auto')
    render(<Probe />)
    expect(screen.getByTestId('fmt').textContent).toBe('auto')
    act(() => setDateFormatMirror('dmy'))
    expect(screen.getByTestId('fmt').textContent).toBe('dmy')
    expect(getDateFormat()).toBe('dmy')
    act(() => setDateFormatMirror(''))
    expect(screen.getByTestId('fmt').textContent).toBe('auto')
  })
})

describe('where dates are shown', () => {
  it('the log’s ADIF dates and QSL-sent date follow the choice; a day that does not exist is shown as stored', () => {
    expect(adifDate('20260304')).toBe('2026-03-04')
    setDateFormatMirror('dmy')
    expect(adifDate('20260304')).toBe('04-03-2026')
    expect(adifDate('20261302')).toBe('2026-13-02')
    const q = { qslSent: { dateUnix: WHEN.getTime() / 1000 } } as unknown as LoggedQso
    expect(addedColumnText(q, 'qslSentDate')).toBe('04-03-2026')
  })

  it('a connector’s “last worked” date past two days follows the choice', () => {
    const unix = WHEN.getTime() / 1000
    const now = (unix + 5 * 86400) * 1000
    expect(whenLabel(unix, now)).toBe(new Date(unix * 1000).toLocaleDateString())
    setDateFormatMirror('mdy')
    expect(whenLabel(unix, now)).toBe(displayDate(new Date(unix * 1000), 'local', () => '', 'mdy'))
  })
})

describe('the setting', () => {
  it('reads Automatic by default, lists the four choices, and writes the token picked', () => {
    const picked: string[] = []
    render(<SettingsDateFormat value={undefined} onChange={(v) => picked.push(v)} />)
    const select = screen.getByLabelText(t('settings.dateFormat.label')) as HTMLSelectElement
    expect(select.value).toBe('auto')
    expect([...select.options].map((o) => o.value)).toEqual(['auto', 'iso', 'dmy', 'mdy'])
    expect([...select.options].map((o) => o.textContent)).toEqual([
      t('settings.dateFormat.auto'),
      t('settings.dateFormat.iso', { pattern: 'YYYY-MM-DD' }),
      'DD-MM-YYYY',
      'MM-DD-YYYY',
    ])
    fireEvent.change(select, { target: { value: 'dmy' } })
    expect(picked).toEqual(['dmy'])
  })

  it('is found in Appearance ▸ Workspace by the words an operator types', () => {
    const ws = SETTINGS_SECTIONS.find((s) => s.id === 'workspace')!
    expect(ws.tab).toBe('appearance')
    expect(ws.keywords).toEqual(expect.arrayContaining(['date format', 'dd-mm-yyyy', 'mm-dd-yyyy']))
  })
})
