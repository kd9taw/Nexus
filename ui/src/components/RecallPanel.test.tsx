// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { RecallPanel } from './RecallPanel'
import { openQrzPage } from '../api'
import { subscribeToasts } from '../toast'
import type { CallHistory } from '../features/callHistory'
import type { CallBearing, LoggedQso } from '../types'

const api = vi.hoisted(() => ({
  openQrzPage: vi.fn(async () => {}),
  rotatorBearingToCall: vi.fn((_call: string): Promise<CallBearing> => Promise.reject(new Error('unset'))),
}))
vi.mock('../api', () => api)

/** EC1DD from JO21EV, as the station answers it: its own grid IN52TK, 227.35° and 1422.5 km away. */
const EC1DD: CallBearing = { pointed: { bearing: 227.35, to: 'grid', grid: 'IN52TK', country: null }, km: 1422.5 }
/** The same call when the station knows nothing of it: the centre of Spain, 207.95° and 1418.9 km. Nearly
 *  the same distance, 19° apart: the bearing is what says which one the card drew. */
const SPAIN: CallBearing = { pointed: { bearing: 207.95, to: 'country', grid: null, country: 'Spain' }, km: 1418.9 }
let answers: Record<string, CallBearing> = {}

beforeEach(() => {
  answers = { EC1DD }
  api.rotatorBearingToCall.mockImplementation((call: string) =>
    answers[call] ? Promise.resolve(answers[call]) : Promise.reject(new Error('unknownStation')),
  )
  // Metric, so a distance is the station's kilometres as they are (jsdom's en-US would read miles).
  localStorage.setItem('nexus.units', 'metric')
})
afterEach(() => {
  cleanup()
  api.rotatorBearingToCall.mockClear()
  localStorage.removeItem('nexus.units')
})

function qso(over: Partial<LoggedQso> = {}): LoggedQso {
  return {
    call: 'W1ABC',
    grid: 'FN31',
    band: '20m',
    freqMhz: 14.25,
    mode: 'SSB',
    rstSent: '59',
    rstRcvd: '57',
    whenUnix: Date.UTC(2026, 2, 14) / 1000, // 14 Mar 26
    ...(over as object),
  } as LoggedQso
}

function hist(over: Partial<CallHistory> = {}): CallHistory {
  const qsos = over.qsos ?? [qso()]
  return {
    qsos,
    count: qsos.length,
    workedBefore: qsos.length > 0,
    dupeThisBand: false,
    lastUnix: qsos.length ? qsos[0].whenUnix : null,
    confirmedCount: 0,
    bands: ['20m'],
    modes: ['SSB'],
    ...over,
    // keep the derived fields consistent with whatever qsos we were handed
    ...(over.qsos ? { count: over.qsos.length } : {}),
  }
}

// The FULL card is the only variant since 2026-07-31: the pane grid made the cockpit log pane's
// .pane-body the scroller, so the card can no longer crush the cockpit and `compact` (0.18.0's
// height-crush mitigation) lost its reason to exist. These tests pin the full card's inventory —
// the operator asked for exactly what 0.18.0 dropped: photo, QTH, distance/bearing, note, history.
describe('RecallPanel — the full card', () => {
  // REGRESSION KEPT FROM COMPACT (operator, 2026-07-26): "the log this qso on Voice is no longer
  // showing previous contacts for a CS entered and resolved." A bare "worked 3×" count answers
  // "have I worked them?" but NOT the question actually being asked mid-contact: when, on what
  // band, and what did we exchange. The full card must keep the real list.
  // #237: the operator's own report with a screenshot — the card showed "KEKAHA (BL01dx) ·
  // United States" for a Hawaii station and never named the state, while the Needed board and
  // WAS already knew it. Both directions: a station outside the US/Canada must gain nothing.
  it('names the state beside the town, and adds nothing when there is none', () => {
    const us = render(
      <RecallPanel call="WH6S" band="20m" qth="KEKAHA" state="HI" grid="BL01dx" country="United States" hist={hist()} />,
    )
    expect(us.container.textContent).toContain('KEKAHA, HI (BL01dx)')
    us.unmount()

    // The control: without a state the line is exactly what it was before this change.
    const dx = render(
      <RecallPanel call="DL1ABC" band="20m" qth="Munich" grid="JN58td" country="Germany" hist={hist()} />,
    )
    expect(dx.container.textContent).toContain('Munich (JN58td)')
    expect(dx.container.textContent).not.toContain(',')
  })

  // FT's card starts about 120 px tall, so what it answers first stands first: when, on what band and in what mode.
  describe('the last contact straight under the name (`lastFirst`, FT’s card)', () => {
    const LOG = hist({ qsos: [qso({ band: '40m', mode: 'CW', whenUnix: Date.UTC(2025, 10, 2) / 1000 }), qso({ band: '20m', mode: 'FT8' })] })
    const draw = (over: object) => {
      const { container } = render(<RecallPanel call="W1ABC" band="20m" name="Ann" qth="Boston" country="United States" hist={LOG} bounded board lastFirst {...over} />)
      return container.querySelectorAll('.recall-last')
    }

    it('says the date, band and mode of the newest contact, between the name and the place', () => {
      const [last, ...more] = draw({})
      expect(more).toEqual([])
      expect([...last.children].map((e) => e.textContent)).toEqual(['14 Mar 26', '20m FT8'])
      expect(last.previousElementSibling?.className).toBe('recall-name-row')
      expect(last.nextElementSibling?.className).toBe('recall-where')
      // The list under it is as it was: every contact, the newest among them.
      expect(screen.getAllByRole('listitem')).toHaveLength(2)
    })

    it('without an earlier contact there is no such line, not even an empty one', () => {
      expect(draw({ hist: hist({ qsos: [] }) })).toHaveLength(0)
    })

    it('no other card has it: not the one that does not ask, not the whole card behind the ⤢', () => {
      expect(draw({ lastFirst: false })).toHaveLength(0)
      cleanup()
      draw({})
      fireEvent.click(screen.getByRole('button', { name: 'Open W1ABC\'s whole card' }))
      expect(document.querySelector('.recall-card-full')).not.toBeNull()
      expect(document.querySelectorAll('.recall-last')).toHaveLength(1)
    })
  })

  it('lists previous contacts with date / band+mode / report readable', () => {
    render(
      <RecallPanel
        call="W1ABC"
        band="40m"
        hist={hist({
          qsos: [
            qso({ band: '20m', mode: 'SSB', whenUnix: Date.UTC(2026, 2, 14) / 1000 }),
            qso({ band: '15m', mode: 'CW', rstSent: '599', rstRcvd: '579', whenUnix: Date.UTC(2025, 10, 2) / 1000 }),
          ],
        })}
      />,
    )
    expect(screen.getByText('14 Mar 26')).toBeTruthy()
    expect(screen.getByText('20m SSB')).toBeTruthy()
    expect(screen.getByText('59/57')).toBeTruthy()
    expect(screen.getByText('02 Nov 25')).toBeTruthy()
    expect(screen.getByText('15m CW')).toBeTruthy()
    expect(screen.getByText('599/579')).toBeTruthy()
  })

  it('shows the callbook photo over the initials, and a broken URL falls back to them', () => {
    const url = 'https://cdn-xfer.qrz.com/x/w1abc/photo.jpg'
    const { container } = render(<RecallPanel call="W1ABC" band="20m" image={url} hist={hist()} />)
    const img = container.querySelector('.recall-avatar-img') as HTMLImageElement
    expect(img, 'no callbook photo <img>').not.toBeNull()
    expect(img.src).toBe(url)
    // The box is reserved by .recall-avatar (fixed circle; the img is absolutely positioned
    // inside it) so loading causes no layout shift — the initials sit underneath throughout.
    expect(container.querySelector('.recall-avatar .recall-avatar-initials')?.textContent).toBe('W1')
    // Hotlink-blocked / dead URL: the img hides itself and the initials show through.
    fireEvent.error(img)
    expect(img.style.display).toBe('none')
    expect(container.querySelector('.recall-avatar .recall-avatar-initials')).not.toBeNull()
  })

  it('renders no <img> at all when the callbook returned no photo URL', () => {
    const { container } = render(<RecallPanel call="W1ABC" band="20m" image={null} hist={hist()} />)
    expect(container.querySelector('.recall-avatar-img')).toBeNull()
    expect(container.querySelector('.recall-avatar-initials')).not.toBeNull()
  })

  // THE DISTANCE AND BEARING ARE THE STATION'S ANSWER for where a point at the call turns the antenna
  // (`rotatorBearingToCall`, the point's own resolver read only; that it equals what the point turns to
  // is proven by value in src-tauri), never one worked out from what the card was handed. EC1DD from
  // JO21EV is the tester's case: its own grid IN52TK is at 227°, the centre of Spain at 208°.
  it('shows name, QTH · grid · country, and the station\'s distance + bearing for the call', async () => {
    const { container } = render(
      <RecallPanel call="EC1DD" band="20m" name="Alice" qth="Ferrol" grid="IN52TK" country="Spain" myGrid="JO21EV" hist={hist()} />,
    )
    expect(screen.getByText('Alice')).toBeTruthy()
    expect(container.querySelector('.recall-where')?.textContent).toBe('Ferrol (IN52TK) · Spain')
    await waitFor(() => expect(container.querySelector('.recall-geo')?.textContent).toBe('1423 km · 227°'))
    expect(container.querySelector('.recall-geo')!.getAttribute('title')).toBe(
      'Great-circle distance · true bearing from your QTH (their grid IN52TK)',
    )
    expect(api.rotatorBearingToCall).toHaveBeenCalledWith('EC1DD')
  })

  it('draws the station\'s bearing to the grid it heard, where the card was handed only the country', async () => {
    const { container } = render(<RecallPanel call="EC1DD" band="20m" country="Spain" myGrid="JO21EV" hist={hist()} />)
    await waitFor(() => expect(container.querySelector('.recall-geo')?.textContent).toBe('1423 km · 227°'))
  })

  it('says so when the station knows only the centre of the country', async () => {
    answers.EC1DD = SPAIN
    const { container } = render(<RecallPanel call="EC1DD" band="20m" country="Spain" myGrid="JO21EV" hist={hist()} />)
    await waitFor(() => expect(container.querySelector('.recall-geo')?.textContent).toBe('1419 km · 208°'))
    expect(container.querySelector('.recall-geo')!.getAttribute('title')).toBe(
      'Great-circle distance · true bearing from your QTH (the center of Spain: no grid known for them)',
    )
  })

  it('draws the station\'s answer, not the centre of the square the card was handed', async () => {
    // The typed IN52 sharpened by the callbook's position inside it (42.45° N, 8.36° W): 1420.7 km at
    // 227.35°. The square's own centre is 1449 km at 229°, so the card must not have drawn that.
    answers.EC1DD = { pointed: { bearing: 227.35, to: 'position', grid: null, country: null }, km: 1420.7 }
    const { container } = render(<RecallPanel call="EC1DD" band="20m" grid="IN52" myGrid="JO21EV" hist={hist()} />)
    await waitFor(() => expect(container.querySelector('.recall-geo')?.textContent).toBe('1421 km · 227°'))
    // A position is a point, so only a square on the operator's side would be named; JO21EV is not one.
    expect(container.querySelector('.recall-geo')!.getAttribute('title')).toBe(
      'Great-circle distance · true bearing from your QTH (their callbook position)',
    )
  })

  // A 4-character square is ±1° of longitude — up to ~29° of bearing on a close-in
  // station. Saying which side is still a square is what keeps that visible rather
  // than silently disagreeing with QRZ.
  it('says so when a side is still a grid square, and stays quiet when neither is', async () => {
    answers.W1ABC = { pointed: { bearing: 89.4, to: 'grid', grid: 'FN31', country: null }, km: 1324.8 }
    const coarse = render(<RecallPanel call="W1ABC" band="20m" grid="FN31" myGrid="EN52" hist={hist()} />)
    await waitFor(() => expect(coarse.container.querySelector('.recall-geo')).not.toBeNull())
    const t = coarse.container.querySelector('.recall-geo')!.getAttribute('title')!
    expect(t).toContain('(their grid FN31)')
    expect(t).toContain('approximate')
    expect(t).toContain('your EN52 square')
    expect(t).toContain('their FN31 square')
    expect(t).toContain('6-character grid in Settings')
    cleanup()
    // Operator on a 6-char grid, the station's position exact (41.7147, -72.7272): nothing to apologise for.
    answers.W1ABC = { pointed: { bearing: 85.76, to: 'position', grid: null, country: null }, km: 1424.5 }
    const sharp = render(<RecallPanel call="W1ABC" band="20m" grid="FN31pr" myGrid="EN52ab" hist={hist()} />)
    await waitFor(() => expect(sharp.container.querySelector('.recall-geo')?.textContent).toBe('1425 km · 86°'))
    expect(sharp.container.querySelector('.recall-geo')!.getAttribute('title')).toBe(
      'Great-circle distance · true bearing from your QTH (their callbook position)',
    )
  })

  it('says in words that there is no bearing, never a number nobody resolved', async () => {
    const unknown = render(<RecallPanel call="QQ1QQ" band="20m" myGrid="JO21EV" hist={hist()} />)
    await waitFor(() => expect(unknown.container.querySelector('.recall-geo')?.textContent).toBe('location unknown'))
    cleanup()
    api.rotatorBearingToCall.mockImplementation(() => Promise.reject(new Error('noGrid')))
    const noMine = render(<RecallPanel call="EC1DD" band="20m" grid="IN52TK" hist={hist()} />)
    await waitFor(() =>
      expect(noMine.container.querySelector('.recall-geo')?.textContent).toBe('set your grid in Settings for a bearing'),
    )
    expect(noMine.container.textContent).not.toMatch(/NaN|\b0°/)
  })

  it('surfaces the most recent operator note', () => {
    render(
      <RecallPanel
        call="W1ABC"
        band="20m"
        hist={hist({ qsos: [qso({ notes: 'Runs a KX3 at 5W from a sailboat' })] })}
      />,
    )
    expect(screen.getByText(/Runs a KX3 at 5W from a sailboat/)).toBeTruthy()
  })

  it('still leads with the call and the decide-now flags', () => {
    render(<RecallPanel call="w1abc" band="20m" hist={hist({ dupeThisBand: true })} />)
    expect(screen.getByText('W1ABC')).toBeTruthy() // upper-cased for readback
    expect(screen.getByText(/Dupe 20m/)).toBeTruthy()
  })

  it('shows no history block on a never-worked call', () => {
    const { container } = render(<RecallPanel call="W9XYZ" band="20m" hist={hist({ qsos: [] })} />)
    expect(container.querySelector('.recall-log')).toBeNull()
  })

  // The history is a BOUNDED internal scroller — a sanctioned bounded log widget. Since the pane
  // grid, the log pane's .pane-body is the real scroller; a full-length nested list (or the old
  // 0.38·--vh-eff viewport-share cap) fights it for the same surplus. All rows stay in the DOM
  // and reachable; CSS scrolls them inside a fixed em ceiling.
  it('keeps a long history bounded rather than growing the card', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      qso({ whenUnix: Date.UTC(2026, 0, 1) / 1000 - i * 86_400 }),
    )
    const { container } = render(<RecallPanel call="W1ABC" band="20m" hist={hist({ qsos: many })} />)
    const list = container.querySelector('.recall-log-list')
    expect(list).toBeTruthy()
    expect(list?.querySelectorAll('.recall-log-row').length).toBe(40) // all present…
    expect(list?.getAttribute('role')).toBe('list') // …and reachable as a list, scrolled by CSS
  })

  // #192 (kr4fqg): "click a previous contact and land in the Logbook filtered to that call."
  // The rows were entirely inert — the avatar was the only interactive element in the file.
  //
  // SEARCH, not "open that exact QSO", and deliberately: a `LoggedQso` carries no stable id and
  // the edit/delete API addresses rows by INDEX, so an index handed across a view switch is
  // stale the moment anything is logged or imported. Every row on this card is the same
  // callsign anyway, so the call IS the whole payload.
  it('hands the callsign up when a previous contact is clicked', () => {
    const onOpenLog = vi.fn()
    const { container } = render(
      <RecallPanel call="w1abc" band="20m" hist={hist()} onOpenLog={onOpenLog} />,
    )
    const row = container.querySelector('.recall-log-row') as HTMLElement
    expect(row).toBeTruthy()
    fireEvent.click(row)
    // Normalised, because the log strip's field is whatever the operator typed.
    expect(onOpenLog).toHaveBeenCalledWith('W1ABC')
  })

  // A clickable row that does not SAY it is clickable is the same defect one layer on, so the
  // affordance is pinned with the behaviour: a pointer cursor + hover (CSS, keyed off
  // `.clickable`) and a real keyboard path. One Tab stop for the whole list via the shared
  // roving-tabindex hook — 40 prior contacts must not become 40 tab stops on a list where
  // every row does the identical thing.
  it('makes the clickable rows say so, and reaches them from the keyboard', () => {
    const onOpenLog = vi.fn()
    const many = Array.from({ length: 4 }, (_, i) =>
      qso({ whenUnix: Date.UTC(2026, 0, 1) / 1000 - i * 86_400 }),
    )
    const { container } = render(
      <RecallPanel call="W1ABC" band="20m" hist={hist({ qsos: many })} onOpenLog={onOpenLog} />,
    )
    const rows = [...container.querySelectorAll('.recall-log-row')] as HTMLElement[]
    expect(rows).toHaveLength(4)
    for (const r of rows) {
      expect(r.classList.contains('clickable')).toBe(true)
      expect(r.getAttribute('title')).toContain('W1ABC')
    }
    // Exactly ONE tab stop; the rest are arrow-reachable (tabIndex -1).
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1)
    expect(rows.filter((r) => r.tabIndex === -1)).toHaveLength(3)
    // Arrow down to the second row, then activate it with the keyboard alone.
    const list = container.querySelector('.recall-log-list') as HTMLElement
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    expect(onOpenLog).toHaveBeenCalledWith('W1ABC')
  })

  // The handoff is gated on the host wiring it, and App wires it only when the Logbook section
  // is enabled in this build. A row that would navigate nowhere must not advertise that it can —
  // no pointer, no tooltip, and out of the tab order entirely.
  it('leaves the rows inert when no host handles the handoff', () => {
    const { container } = render(<RecallPanel call="W1ABC" band="20m" hist={hist()} />)
    const row = container.querySelector('.recall-log-row') as HTMLElement
    expect(row.classList.contains('clickable')).toBe(false)
    expect(row.getAttribute('title')).toBeNull()
    expect(row.hasAttribute('tabindex')).toBe(false)
  })

  it('renders nothing until enough of a call is typed', () => {
    const { container } = render(<RecallPanel call="W1" band="20m" hist={hist()} />)
    expect(container.firstChild).toBeNull()
  })
})

// ── The avatar as a QRZ.com link ───────────────────────────────────────────────────────────
// FEATURE (operator, 2026-07-31): "Add a clickable link to the callsign's QRZ page (launch a
// browser window) to the QRZ picture in CS resolution to let you look at the page while you're
// working them." The circle avatar becomes a real <button> riding the existing open_qrz_page
// command (the URL — https://www.qrz.com/db/<uppercased base call> — is that Rust command's
// sanitized contract, same path as the roster/logbook ↗ buttons). Clickable with OR without a
// photo; an UNRESOLVED call (no name/QTH/photo yet) keeps the plain inert avatar.
describe('RecallPanel — the avatar opens the QRZ page', () => {
  const PHOTO = 'https://cdn-xfer.qrz.com/x/w1abc/photo.jpg'

  beforeEach(() => vi.mocked(openQrzPage).mockClear())

  it('clicking the photo avatar opens QRZ for the resolved call (uppercased)', () => {
    render(
      <RecallPanel call="w1abc" band="20m" name="Alice" qth="Hartford, CT" image={PHOTO} hist={hist()} />,
    )
    const btn = screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' })
    expect(btn.getAttribute('title')).toBe('Open W1ABC on QRZ (browser)')
    fireEvent.click(btn)
    expect(openQrzPage).toHaveBeenCalledWith('W1ABC')
  })

  it('the initials avatar (callbook resolved but no photo) is equally clickable', () => {
    const { container } = render(<RecallPanel call="W1ABC" band="20m" name="Alice" hist={hist()} />)
    const btn = screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' })
    // The whole circle is the target — the initials render INSIDE the button.
    expect(btn.querySelector('.recall-avatar-initials')).not.toBeNull()
    expect(container.querySelector('.recall-avatar-img')).toBeNull()
    fireEvent.click(btn)
    expect(openQrzPage).toHaveBeenCalledWith('W1ABC')
  })

  it('opens QRZ for an UNRESOLVED call — that is when the browser is most needed', () => {
    // ⭐ THIS INVERTS THE ORIGINAL GATE, ON AN OPERATOR REPORT ("the lookup button for qrz is
    // not popping open a webpage"). Gating the link on `nm || where || image` meant the card
    // offered no way to reach QRZ in exactly the cases an operator reaches for it: no QRZ
    // subscription (grid/state are subscriber-only), no credentials configured, a lookup that
    // failed, or a call the callbook does not know. The in-app lookup coming back empty is a
    // REASON to open the web page, not a reason to withhold it — and the URL never needed the
    // lookup anyway: qrz_url() builds and sanitizes it from the callsign alone.
    render(<RecallPanel call="W1ABC" band="20m" hist={hist()} />)
    const btn = screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' })
    fireEvent.click(btn)
    expect(openQrzPage).toHaveBeenCalledWith('W1ABC')
  })

  it('still shows the "press Lookup" prompt when unresolved — the link is not a resolution', () => {
    // The link ungating must not read as "we know this station". The name/QTH line keeps
    // saying there is nothing yet.
    const { container } = render(<RecallPanel call="W1ABC" band="20m" hist={hist()} />)
    expect(container.querySelector('.recall-where-empty')).not.toBeNull()
  })

  it('surfaces a failed browser launch instead of swallowing it', async () => {
    // The failure the operator actually sees is "nothing happened". There is no global
    // unhandledrejection handler in this app, and this call site used to end in
    // `.catch(() => {})`, so a browser that refused to open said nothing at all.
    // Asserted against the REAL toast bus, not a mocked pushToast: withErrorToast calls
    // pushToast module-internally, so mocking the export would not intercept it and the
    // test would pass on a helper that never fired.
    const seen: string[] = []
    const stop = subscribeToasts((ts) => seen.push(...ts.map((t) => t.message)))
    vi.mocked(openQrzPage).mockRejectedValueOnce(new Error('no opener'))
    render(<RecallPanel call="W1ABC" band="20m" name="Alice" hist={hist()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' }))
    await waitFor(() => expect(seen.some((m) => /QRZ/i.test(m))).toBe(true))
    expect(seen.some((m) => m.includes('no opener'))).toBe(true)
    stop()
  })

  it('keyboard: a REAL focusable <button>, activatable without a mouse', () => {
    render(<RecallPanel call="W1ABC" band="20m" name="Alice" image={PHOTO} hist={hist()} />)
    const btn = screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' })
    // jsdom does not synthesize click from Enter/Space on native buttons, so the guarantee
    // pinned here is structural: a genuine <button> (never a div+onClick), Tab-reachable —
    // native semantics supply Enter/Space activation through the same click handler.
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.getAttribute('type')).toBe('button')
    btn.focus()
    expect(document.activeElement).toBe(btn)
    fireEvent.click(btn)
    expect(openQrzPage).toHaveBeenCalledWith('W1ABC')
  })

  it('mousedown is default-prevented so a click cannot steal focus from the log form', () => {
    render(<RecallPanel call="W1ABC" band="20m" name="Alice" image={PHOTO} hist={hist()} />)
    const btn = screen.getByRole('button', { name: 'Open W1ABC on QRZ (browser)' })
    // fireEvent returns false when preventDefault was called — the browser-default
    // focus-on-mousedown never runs, so the caret stays in whatever field is mid-entry
    // (the browser window the click opens takes over anyway; nothing in-app should move).
    expect(fireEvent.mouseDown(btn)).toBe(false)
  })
})

// ── The sheet side of the bounded-history contract ─────────────────────────────────────────
// jsdom applies no stylesheet, so the ceiling is verified against styles.css itself. This is
// NOT a dead-selector regex test (the banned kind): the render tests above prove the DOM the
// selectors target actually exists, and the walk below reads every DECLARATION on the class —
// descending into @media — so a second rule sneaking in a different cap fails the census.
describe('RecallPanel — bounded history + compact carcass census (styles.css)', () => {
  // import.meta.url is an http: URL under the jsdom environment — resolve from the
  // package root instead (the index-preseed.test.ts pattern).
  const SHEET = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '') // prose must never read as a declaration

  /** Every top-level or @media-nested rule as {selector, body}. */
  function rules(sheet: string): Array<{ selector: string; body: string }> {
    const out: Array<{ selector: string; body: string }> = []
    let i = 0
    let selStart = 0
    while (i < sheet.length) {
      if (sheet[i] === '{') {
        const sel = sheet.slice(selStart, i).trim().replace(/\s+/g, ' ')
        i++
        const bodyStart = i
        let depth = 1
        while (i < sheet.length && depth > 0) {
          if (sheet[i] === '{') depth++
          else if (sheet[i] === '}') depth--
          i++
        }
        const body = sheet.slice(bodyStart, i - 1)
        if (sel.startsWith('@media') || sel.startsWith('@supports')) {
          out.push(...rules(body)) // a cap hiding inside a media block still counts
        } else if (!sel.startsWith('@')) {
          for (const s of sel.split(',')) if (s.trim()) out.push({ selector: s.trim(), body })
        }
        selStart = i
      } else {
        i++
      }
    }
    return out
  }
  const RULES = rules(SHEET)

  it('.recall-log-list scrolls inside a fixed em ceiling (~12em), not a viewport share', () => {
    const declaring = RULES.filter(
      (r) => r.selector.includes('.recall-log-list') && /max-height\s*:/.test(r.body),
    )
    expect(declaring.length, 'exactly one rule caps the history list').toBe(1)
    const cap = /max-height\s*:\s*([^;]+);/.exec(declaring[0].body)![1].trim()
    // A fixed em bound: the pane body is the real scroller, so the widget's ceiling must not
    // scale with the viewport (the old 0.38·--vh-eff cap re-created a second viewport-sized
    // grower inside the pane).
    expect(cap).toBe('12em')
    expect(/overflow-y\s*:\s*auto/.test(declaring[0].body), 'the ceiling must scroll, not clip').toBe(true)
  })

  // The affordance half of #192, checked as CASCADE and not as presence: the zebra stripe on
  // `.recall-log-row:nth-child(even)` already paints a background, so a hover rule that does not
  // outrank it is a hover the operator never sees on half the rows. That is exactly the class of
  // dead fix a regex-presence CSS test ships twice.
  it('a clickable prior-contact row shows a pointer, and its hover beats the zebra stripe', () => {
    const spec = (sel: string) => {
      // Class/attribute/pseudo-class count is all that separates these selectors — no ids,
      // no elements. `:nth-child(even)` counts once, like any pseudo-class.
      return (sel.match(/[.:[]/g) ?? []).length
    }
    const cursor = RULES.filter(
      (r) => r.selector === '.recall-log-row.clickable' && /cursor\s*:\s*pointer/.test(r.body),
    )
    expect(cursor.length, 'the clickable row says so with a pointer').toBe(1)

    const hover = RULES.find((r) => r.selector === '.recall-log-row.clickable:hover')
    expect(hover, 'a clickable row highlights under the pointer').toBeTruthy()
    expect(/background\s*:/.test(hover!.body)).toBe(true)
    const stripe = RULES.find((r) => r.selector === '.recall-log-row:nth-child(even)')!
    expect(spec('.recall-log-row.clickable:hover')).toBeGreaterThan(spec(stripe.selector))

    // The list is a bounded 12em scroller, so the global `:focus-visible` ring (outline-offset
    // 2px) is clipped by the scroller edge on exactly the first and last rows — where an
    // arrowing operator lands. Pull it inside.
    const focus = RULES.find((r) => r.selector === '.recall-log-row.clickable:focus-visible')
    expect(focus, 'the focused row keeps a visible ring inside the scroller').toBeTruthy()
    expect(/outline-offset\s*:\s*-2px/.test(focus!.body)).toBe(true)
  })

  it('the compact variant CSS is gone, not merely unused', () => {
    // Negative census, the cockpit-shells guard style: compact died with its last caller
    // (2026-07-31). A resurrected .recall-compact is how a "one-line recall" quietly comes back
    // without the operator asking for it. The operator DID ask for one, on FT's board at the
    // 1366-class width (2026-11-22): `.recall-line`, RecallPanel `line`, with the whole card
    // behind its ⤢ (RecallPanel.expand.test.tsx holds it), so that one name is no longer banned.
    for (const cls of ['recall-compact']) {
      const hits = RULES.filter((r) => r.selector.includes(`.${cls}`)).map((r) => r.selector)
      expect(hits, `\`.${cls}\` rules are back in styles.css:\n${hits.join('\n')}`).toEqual([])
    }
  })
})

// ── the contest-dupe tooltip must not name a band its own ruleset ignores ──────────────
//
// `contestDupe` applies only the components a ruleset's rule names, which is correct and is
// what makes this reachable at all. ARRL Sweepstakes is `by_call: true, by_band: false,
// by_mode_class: false` — rule 2.2, a station is worked ONCE regardless of band — so the
// predicate collapses to the callsign and a station worked on 40 m rightly raises the badge
// while the operator sits on 20 m. Both tooltips then interpolated the CURRENT band, so the
// operator read "Already in the contest log on 20m", checked 20 m, found nothing and concluded
// the badge was broken — in the one shipped contest where the dupe is by definition invisible
// on the band being looked at. Newly reachable: before the per-rule predicate, a cross-band SS
// dupe raised no badge at all.
//
// A band-free wording rather than naming the ROW's band: the row is not in hand here (the
// verdict that arrives is a three-state enum, and widening it would change `contestDupe` for
// the log strip and the FT cockpit too), and under a band-free rule there can be SEVERAL
// matching rows — a station worked on 40 and on 80 — so naming one would be arbitrary. The
// club badge keeps its band on purpose: that check matches the band raw, so it is always this one.
describe('RecallPanel — the contest-dupe tooltip follows the rule it is reporting', () => {
  const title = () => document.querySelector('.recall-badge.contest-dupe')!.getAttribute('title')!

  const card = (byBand: boolean, logsDupes: boolean) => (
    <RecallPanel
      call="W1AW"
      band="20m"
      hist={hist()}
      contestDupe="own"
      contestDupeByBand={byBand}
      contestLogsDupes={logsDupes}
    />
  )

  // ⚠️ BOTH ARMS PASS EVERY PROP EXPLICITLY. `contestDupeByBand` defaults to `true` in the
  // destructure and a JS default fires on an explicit `undefined`, so an arm that merely
  // omitted it would read the same branch as the other and the pair would prove nothing.
  it.each([false, true])('with a contest that keeps duplicates = %s', (logsDupes) => {
    // SWEEPSTAKES — the rule names no band, so neither may the sentence.
    const ss = render(card(false, logsDupes))
    expect(title(), 'the tooltip named a band this ruleset ignores').not.toContain('20m')
    expect(title()).toContain('regardless of band')
    expect(title()).toContain(logsDupes ? 'log it anyway' : 'refused as a dupe')
    ss.unmount()

    // THE CONTROL — Field Day, CQ WW, the QSO parties: one contact per band, so the band is
    // the most useful thing this sentence can carry and must still be carried. Without this
    // arm the assertions above pass just as well on an interpolation that simply broke.
    render(card(true, logsDupes))
    expect(title(), 'a per-band ruleset stopped naming the band').toContain('20m')
    expect(title()).not.toContain('regardless of band')
    expect(title()).toContain(logsDupes ? 'log it anyway' : 'refused as a dupe')
  })
})
