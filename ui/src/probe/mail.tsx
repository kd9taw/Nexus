// THE MAIL SCREEN IN A REAL BROWSER, for `scripts/browser-probe --desktop mail` (ui/probe/mail-probe.mjs
// drives it). jsdom never lays out, so nothing else can see whether a window keeps every control
// reachable. This is the real MailView on the app's stylesheets, with the backend's answers given at the
// IPC bridge.
//
// `?state=` picks what the bridge answers. `?backend=<url>` sends every command to
// crates/tempo-app/examples/mail_harness.rs instead: the real driver, folders and socket, against the
// mock server inside it. `?zoom=` is the app's UI zoom. `&control=1` lays a box over the Connect button.
import '../styles.css'
import '../cockpit-panes.css'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { MailView } from '../components/MailView'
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
const MANY = Array.from({ length: 40 }, (_, i) => row(i))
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
    attachments: [{ name: 'a.txt', len: 3 }],
  }),
  winlink_mark_read: () => null,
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
  const parts: Record<string, Element | null> = {
    inbox: byText(t('mail.folder.inbox')),
    declined: byText(t('mail.folder.declined')),
    newMessage: byText(t('mail.compose.new')),
    firstRow: document.querySelector('.mail-row'),
    callsign: document.querySelector('[data-pane="account"] input'),
    savePassword: byText(t('mail.account.savePassword')),
    connect: byText(t('mail.session.connect')) ?? byText(t('mail.session.disconnect')),
    log: document.querySelector('.mail-log'),
  }
  const seen: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(parts)) seen[k] = onScreen(v)
  const main = document.querySelector('main.mail-view')
  return {
    viewport: document.documentElement.dataset.viewport,
    seen,
    sideways: main ? main.scrollWidth > main.clientWidth + 1 : null,
  }
}
;(window as unknown as { __mailProbe: () => unknown }).__mailProbe = () =>
  document.querySelector('.mail-row') ? measure() : null

function Probe() {
  useViewport(zoom)
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <MailView />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
