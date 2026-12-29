// THE MAIL SCREEN IN A REAL BROWSER, for `scripts/browser-probe --desktop mail` (ui/probe/mail-probe.mjs
// drives it). jsdom never lays out, so nothing else can see whether a window keeps every control
// reachable. This is the real MailView on the app's stylesheets, with the backend's answers given at the
// IPC bridge.
//
// `?state=` picks what the bridge answers: `picked` ticks two rows first, to bring the selection's
// actions on screen; `open` opens a message whose attachments take every line the reader has; `compose` writes
// one with a photo and a plain file attached, the photo large enough for all three smaller sizes and carrying
// where it was taken; `draft` opens on a message kept from the last visit, then a message to read; `book` the address book; `group` a message to a group, a name half typed; `many` answers 2,000 messages, and `__mailTiming()` measures them. `?backend=<url>` sends every command to
// crates/tempo-app/examples/mail_harness.rs instead: the real driver, folders and socket, against the
// mock server inside it. `?zoom=` is the app's UI zoom. `&control=1` lays a box over the Connect button.
import '../styles.css'
import '../cockpit-panes.css'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { MailView } from '../components/MailView'
import { withExif } from '../components/mail/gpsJpeg.testkit'
import { t } from '../i18n'
import type { WinlinkRow } from '../types'

const params = new URLSearchParams(location.search)
const state = params.get('state') ?? 'read'
const backend = params.get('backend')
const control = params.get('control') === '1'
const zoom = Number(params.get('zoom') ?? '1')

document.documentElement.setAttribute('data-theme', params.get('theme') ?? 'dark')
document.documentElement.style.setProperty('--ui-zoom', String(zoom))
if (!backend) localStorage.clear()

// Set before anything renders: when the whole of a 2,000-message folder had drawn is measured from here.
const BOOT = performance.now()
let drawnMs: number | null = null

const row = (i: number): WinlinkRow => ({
  mid: `MID${String(i).padStart(9, '0')}`,
  from: i % 2 ? 'W1AW' : 'SMTP:someone.with.a.long.address@example.com',
  to: ['N0CALL'],
  subject: i % 3 ? `Radiogram ${i}` : `A subject long enough to wrap in a narrow column of the mail list, number ${i}`,
  date: '2026/11/07 12:00',
  bodyLen: 40,
  attachments: [],
  blobLen: 200,
  parsed: true,
  arrivedUnix: 1_790_000_000 - i,
  unread: i < 2,
})
const COUNT = state === 'many' ? 2000 : 40
const MANY = Array.from({ length: COUNT }, (_, i) => row(i))
const TRACES = Array.from({ length: 60 }, (_, i) => `peer comment: ;line ${i} of the session log, which is long enough that it has to wrap somewhere`)
const answers: Record<string, () => unknown> = {
  winlink_mailbox_list: () => MANY,
  winlink_folder_list: () => MANY.slice(0, 3),
  winlink_message: () => ({
    mid: MANY[0].mid,
    headers: [
      ['Date', '2026/11/07 12:00'],
      ['From', MANY[0].from],
      ['To', 'N0CALL'],
      ['Subject', MANY[0].subject],
    ],
    body: Array.from({ length: 80 }, (_, i) => `Line ${i} of a message long enough to need scrolling.`).join('\r\n'),
    attachments: [
      { name: 'a.txt', len: 3, program: false },
      { name: `${'a-long-name-'.repeat(9)}.exe`, len: 70_000, program: true },
    ],
    attachmentsTotal: 600_000,
  }),
  winlink_mark_read: () => null,
  winlink_contacts: () =>
    state === 'book' || state === 'group'
      ? {
          contacts: [
            { name: 'Alan', address: 'W1AW@winlink.org', note: 'Net control on Tuesdays' },
            { name: 'Zoe', address: 'zoe.with.a.long.address@emergency-services.example.org', note: '' },
          ],
          groups: [{ name: 'Tuesday net', members: ['Alan', 'Zoe', 'K1ABC', 'KE7G'] }],
          damaged: null,
        }
      : { contacts: [], groups: [], damaged: null },
  winlink_draft: () => ({
    draft: state === 'draft' ? { to: 'W1AW', cc: '', subject: 'Bridge', body: 'The bridge is out and' } : null,
    files: [],
    damaged: state === 'draft' ? ['draft-files-damaged.json'] : [],
  }),
  winlink_draft_save: () => null,
  winlink_draft_remove: () => null,
  winlink_folders: () => [
    { key: 'inbox', name: '', total: COUNT, unread: 2 },
    { key: 'outbox', name: '', total: 3, unread: 0 },
    { key: 'unconfirmed', name: '', total: 3, unread: 0 },
    { key: 'sent', name: '', total: 3, unread: 0 },
    { key: 'declined', name: '', total: 3, unread: 0 },
    { key: 'trash', name: '', total: 3, unread: 0 },
    { key: 'u-000000000001', name: 'A folder with a long name for traffic', total: 3, unread: 1 },
  ],
  winlink_search: () => MANY.slice(0, 3),
  winlink_session_status: () => ({
    running: state === 'running',
    connected: state === 'running',
    loggedIn: state === 'running',
    bytesIn: 1234,
    bytesOut: 567,
    lastByteUnix: 0,
    received: ['MID000000001'],
    sent: 1,
    declined: 0,
    unconfirmed: state === 'dropped' ? 1 : 0,
    traces: TRACES,
    outcome: state === 'dropped' ? 'peerClosed' : state === 'running' ? null : 'complete',
    failed: null,
  }),
  get_credentials_status: () => [{ id: 'winlink', connector: 'Winlink', stored: true, identity: 'N0CALL', uploads: false, enabled: true }],
}

window.__TAURI_INTERNALS__ = {
  invoke: async <T,>(cmd: string, args?: unknown): Promise<T> => {
    if (backend) {
      const r = await fetch(`${backend}/invoke`, { method: 'POST', body: JSON.stringify({ cmd, args: args ?? {} }) })
      const value = await r.json()
      if (!r.ok) throw value
      return value as T
    }
    if (cmd in answers) return answers[cmd]() as T
    throw new Error(`${cmd} is not answered in the Mail probe`)
  },
}

/** The element whose own words are `text`. */
const saying = (text: string, among = '.mail-note') =>
  [...document.querySelectorAll<HTMLElement>(among)].find((p) => p.textContent?.trim() === text) ?? null

/** The photo's smaller sizes: the buttons that name a count of pixels. */
const offerButtons = () =>
  [...document.querySelectorAll('.mail-compose .settings-linkbtn')].filter((b) => /\d px/.test(b.textContent ?? ''))

/** The least space between two smaller sizes standing beside each other, in pixels. `null` when each
 *  has a line of its own. */
function offerGap(): number | null {
  const boxes = offerButtons().map((b) => b.getBoundingClientRect())
  const gaps = boxes.slice(1).flatMap((b, i) => (b.top < boxes[i].bottom && b.bottom > boxes[i].top ? [b.left - boxes[i].right] : []))
  return gaps.length > 0 ? Math.round(Math.min(...gaps) * 10) / 10 : null
}

/** A photo as a phone leaves it: a real JPEG, 1500 px wide, with a position in its EXIF block. */
async function photo(): Promise<File> {
  const c = document.createElement('canvas')
  c.width = 1500
  c.height = 1100
  const x = c.getContext('2d')!
  for (let i = 0; i < 60; i++) {
    x.fillStyle = `hsl(${(i * 37) % 360},70%,50%)`
    x.fillRect((i * 197) % 1500, (i * 153) % 1100, 220, 160)
  }
  const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), 'image/jpeg', 0.9))
  return new File([withExif(new Uint8Array(await blob.arrayBuffer()), 'position')], 'IMG_2041.jpg', { type: 'image/jpeg' })
}

/** Opens a message, or starts one and gives its file box two files. True once all of it is drawn. */
let begun = false
function staged(): boolean {
  if (state === 'open' || state === 'draft') {
    if (state === 'draft' && !begun && !document.querySelector('.mail-compose')) return false
    if (!begun) document.querySelector<HTMLButtonElement>('.mail-row')!.click()
    begun = true
    return document.querySelector('.mail-body') != null
  }
  if (state === 'book') {
    if (!begun) saying(t('mail.book.open'), 'button')!.click()
    begun = true
    return document.querySelector('.mail-book-list') != null
  }
  if (state === 'group') {
    const to = document.querySelector<HTMLInputElement>('.mail-address input')
    if (!to) saying(t('mail.compose.new'), 'button')!.click()
    else if (to.value === '') {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(to, 'Tuesday net, a')
      to.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return document.querySelector('.mail-offers') != null
  }
  if (state !== 'compose') return true
  if (!document.querySelector('.mail-compose')) {
    ;[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === t('mail.compose.new'))!.click()
    return false
  }
  if (!begun) {
    begun = true
    void photo().then((picture) => {
      const box = document.querySelector<HTMLInputElement>('.mail-compose input[type=file]')!
      const files = new DataTransfer()
      files.items.add(picture)
      files.items.add(new File(['73'], 'notes.txt', { type: 'text/plain' }))
      box.files = files.files
      box.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  return offerButtons().length === 3
}

/** Each named control, and whether it is on screen once scrolled to: inside the window, held by
 *  every ancestor that clips, and the topmost thing at its centre. */
function measure() {
  const holds = (o: { left: number; top: number; right: number; bottom: number }, i: DOMRect) =>
    i.left >= o.left - 0.5 && i.right <= o.right + 0.5 && i.top >= o.top - 0.5 && i.bottom <= o.bottom + 0.5
  const win = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const onScreen = (el: Element | null | undefined): boolean => {
    if (!el) return false
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || !holds(win, r)) return false
    if (control && el.textContent?.trim() === t('mail.session.connect')) {
      // Laid here, after the scroll that brought the button into view, so it covers where it stands.
      const cover = document.createElement('div')
      Object.assign(cover.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, zIndex: '99', background: '#000' })
      document.body.appendChild(cover)
      queueMicrotask(() => cover.remove())
    }
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a)
      if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY) && !holds(a.getBoundingClientRect(), r)) return false
    }
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return top != null && (top === el || el.contains(top))
  }
  const byText = (text: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null
  const tab = (key: string) => document.querySelector(`[role="tab"][data-folder="${key}"]`)
  const parts: Record<string, Element | null> = {
    inbox: tab('inbox'),
    declined: tab('declined'),
    trash: tab('trash'),
    ownFolder: tab('u-000000000001'),
    newMessage: byText(t('mail.compose.new')),
    newFolder: byText(t('mail.folders.new')),
    search: document.querySelector('.mail-search input'),
    sort: document.querySelector('.mail-listbar select'),
    firstTick: document.querySelector('.mail-row-tick'),
    firstRow: document.querySelector('.mail-row'),
    callsign: document.querySelector('[data-pane="account"] input'),
    savePassword: byText(t('mail.account.savePassword')),
    connect: byText(t('mail.session.connect')) ?? byText(t('mail.session.disconnect')),
    log: document.querySelector('.mail-log'),
  }
  if (state === 'picked') {
    parts.move = byText(t('mail.action.move'))
    parts.delete = byText(t('mail.action.delete'))
    parts.markUnread = byText(t('mail.action.markUnread'))
  }
  if (state === 'open') {
    const reader = document.querySelector('[data-pane="message"]')
    const saves = [...(reader?.querySelectorAll('button') ?? [])].filter((b) => b.textContent?.trim() === t('mail.reader.save'))
    parts.saveFirst = saves[0] ?? null
    parts.saveProgram = saves[1] ?? null
    parts.programLine = saying(t('mail.reader.programWarning', { name: `${'a-long-name-'.repeat(9)}.exe` }))
    parts.tooManyLine = saying(t('mail.reader.tooMany', { total: 600_000, shown: 2 }))
    parts.saveAll = byText(t('mail.reader.saveAll'))
  }
  if (state === 'book') {
    parts.newContact = byText(t('mail.book.newContact'))
    parts.editFirst = document.querySelector('.mail-book-list button')
    parts.deleteLast = document.querySelector('.mail-book-list:last-of-type li:last-child button:last-of-type')
  }
  if (state === 'group') {
    parts.goesTo = document.querySelector('.mail-address + .mail-note')
    parts.firstOffer = document.querySelector('.mail-offers li')
    parts.lastOffer = document.querySelector('.mail-offers li:last-child')
  }
  if (state === 'draft') {
    parts.continueDraft = byText(t('mail.draft.continue'))
    parts.damagedLine = document.querySelector('[data-pane="message"] .mail-error')
  }
  if (state === 'compose') {
    parts.attach = byText(t('mail.attach.add'))
    parts.queue = byText(t('mail.compose.queue'))
    parts.discard = byText(t('mail.compose.discard'))
    parts.removeFile = byText(t('mail.attach.removeShort'))
    parts.locationLine = saying(t('mail.attach.location'))
    offerButtons().forEach((b, i) => (parts[`offer${i}`] = b))
  }
  const seen: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(parts)) seen[k] = onScreen(v)
  const main = document.querySelector('main.mail-view')
  return {
    viewport: document.documentElement.dataset.viewport,
    seen,
    ...(state === 'compose' ? { offerGap: offerGap(), systemFileBox: document.querySelector('input[type=file]')!.getClientRects().length > 0 } : {}),
    sideways: main ? main.scrollWidth > main.clientWidth + 1 : null,
  }
}
let ticked = false
;(window as unknown as { __mailProbe: () => unknown }).__mailProbe = () => {
  if (!document.querySelector('.mail-row')) return null
  if (state === 'picked' && !ticked) {
    ticked = true
    document.querySelectorAll<HTMLInputElement>('.mail-row-tick').forEach((b, i) => i < 2 && b.click())
    return null
  }
  if (!staged()) return null
  return measure()
}

// When the last of a long folder's rows is in the page.
new MutationObserver((_, obs) => {
  if (document.querySelectorAll('.mail-row').length >= COUNT) {
    drawnMs = performance.now() - BOOT
    obs.disconnect()
  }
}).observe(document.getElementById('root')!, { childList: true, subtree: true })

/** The 2,000-message measurements, each to the next painted frame: the folder drawn, re-sorted, every
 *  row selected, and the last row ticked. */
;(window as unknown as { __mailTiming: () => Promise<unknown> }).__mailTiming = async () => {
  const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
  const timed = async (f: () => void) => {
    const t0 = performance.now()
    f()
    await painted()
    return Math.round(performance.now() - t0)
  }
  const sort = document.querySelector('.mail-listbar select') as HTMLSelectElement
  const sorted = await timed(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sort, 'subject')
    sort.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const all = document.querySelector('.mail-listbar input[type=checkbox][aria-label]') as HTMLInputElement
  const selectedAll = await timed(() => all.click())
  const ticks = document.querySelectorAll<HTMLInputElement>('.mail-row-tick')
  const lastTick = await timed(() => ticks[ticks.length - 1].click())
  return {
    rows: document.querySelectorAll('.mail-row').length,
    drawnMs: drawnMs === null ? null : Math.round(drawnMs),
    sortedMs: sorted,
    selectAllMs: selectedAll,
    oneTickMs: lastTick,
  }
}

function Probe() {
  useViewport(zoom)
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <MailView />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
