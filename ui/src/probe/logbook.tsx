// THE LOGBOOK'S WIDTH AND ITS COLUMN MOVES IN A REAL BROWSER, for `scripts/browser-probe --desktop logbook`
// (ui/probe/logbook-probe.mjs drives it). jsdom never lays out, so nothing else can see whether the
// Logbook spans the window it is shown in, whether a table too wide for it scrolls inside its own
// scroller rather than the page, or whether a real drag on a header reaches the column move.
//
// The real Logbook in the app's own wrapper (`.app` > `main.layout single`) on the app's stylesheets, at
// the zoom the app picks for the window (`fitScale`) with the real `useViewport` publishing the size
// class. The station's answers are given at the IPC bridge; a command not answered here is refused.
//
// `?cols=wide` shows every column the chooser offers, so the table is wider than any window here.
// `?control=uncapped` takes the table's useful-width cap off beside the docked card (the dock check's CONTROL).
// `?control=cap` is the CONTROL: the old centred measure put back on the Logbook's panel, which the
// probe must see leave the panel narrower than the window's content box.
// `?zoom=1.5` pins the UI zoom instead of the window's fit (the row-button sweep runs at 100% and
// 150%), `?sat=1` gives the station satellite names so the row's ⋯ menu carries its satellite
// entries, `?theme=light` draws the light theme, `?n=10000` sets the log's size, `?control=thin` is
// the row sweep's CONTROL: the old 22 px row buttons put back, which the probe must see fail the
// target size, `?control=padded` is the row height's: the row's padding put back round the buttons'
// cell, which the probe must see make the row taller than its targets, and `?control=blind` is the blind-tap check's: a row button hidden the way the old
// rows hid theirs (opacity 0, still clickable), which the probe must see reported. `?control=clickasks` is the
// click check's: a row that sends a delete when it is clicked, which the probe must name. `?text=larger` (or
// `large`) is the Text size setting, applied as the app applies it (`data-text-size` on <html>), and
// `?control=widecard` is the dock sweep's CONTROL: the sheet's card least width put out of step with the
// dock decision (22.5rem against its 18), which the probe must see squeeze the table beside the card.
// `?control=loosehead` is the docked card's ✕ check's CONTROL: its head let scroll away with the card.
// `?lang=de` draws the page in that language, its catalog installed as main.tsx installs it (the export
// tray's fit is checked in every language), `?control=narrowkind` is the export tray's CONTROL: the
// ADIF-for picker squeezed narrower than its options, which the probe must see cut them, and
// `?control=narrowcall` does the same to both pickers of your own call (the export's and the filter's);
// `?control=narrowlists` does it to the Band and Mode lists of Log QSO.
import '../styles.css'
import '../cockpit-panes.css'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Logbook } from '../components/Logbook'
import { answerAs } from '../features/logAnswers.testkit'
import type { LogQuestion } from '../features/logAnswers'
import { ENTITY_FLAG, NO_FLAG } from '../features/entityFlag'
import { LOG_COLUMNS, type LogColumnsSaved } from '../features/logColumns'
import { fitScale } from '../useScale'
import { useViewport } from '../useViewport'
import type { LoggedQso } from '../types'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

const params = new URLSearchParams(location.search)
const CATALOGS = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
const lang = params.get('lang')
if (lang && lang in CATALOGS) {
  installCatalog(lang, CATALOGS[lang as keyof typeof CATALOGS])
  setLocale(lang)
}
if (params.get('control') === 'narrowlists') {
  const s = document.createElement('style')
  s.textContent = '.logbook-field select { max-width: 3em !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'narrowkind') {
  const s = document.createElement('style')
  s.textContent = 'select:has(option[value="otherLogger"]) { max-width: 4em !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'narrowcall') {
  const s = document.createElement('style')
  s.textContent = 'select:has(option[value="none"]) { max-width: 4em !important; }'
  document.head.appendChild(s)
}
document.documentElement.setAttribute('data-theme', params.get('theme') === 'light' ? 'light' : 'dark')
localStorage.clear()
document.documentElement.setAttribute('data-text-size', params.get('text') || 'normal')
if (params.get('control') === 'widecard') {
  const s = document.createElement('style')
  s.textContent = '.log-dock { min-width: 22.5rem !important; flex-basis: 22.5rem !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'loosehead') {
  const s = document.createElement('style')
  s.textContent = '.log-dock-top { position: static !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'cap') {
  const s = document.createElement('style')
  s.textContent = '.layout.single > .panel.log-view { max-width: 1100px !important; margin: 0 auto !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'uncapped') {
  const s = document.createElement('style')
  s.textContent = '.log-body.docked > .logbook-table { flex: 1 1 auto !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'thin') {
  const s = document.createElement('style')
  s.textContent = '.logbook-row .log-rowbtn { height: 22px !important; min-width: 22px !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'padded') {
  const s = document.createElement('style')
  s.textContent = '.logbook .logbook-row .log-rowactions { margin-block: 0 !important; }'
  document.head.appendChild(s)
}
if (params.get('control') === 'blind') {
  const s = document.createElement('style')
  s.textContent = '.logbook-row .log-rowedit { opacity: 0 !important; }'
  document.head.appendChild(s)
}
const zoom = Number(params.get('zoom')) || fitScale(innerWidth, innerHeight) / 100
document.documentElement.style.setProperty('--ui-zoom', String(zoom))

const base = 1_790_000_000
/** `?flags=1`: every entity there is, a row each in turn, the ones with no flag among them. `?control=greedyflag`
 *  is the flag check's CONTROL: flags that take their room whether or not the line has it to spare; `leadingflag`
 *  is the other, flags before their names, where one that does not fit still pushes the name right. */
const ENTITIES = params.get('flags') ? [...Object.keys(ENTITY_FLAG), ...Object.keys(NO_FLAG)].sort() : null
if (params.get('control') === 'greedyflag') {
  const s = document.createElement('style')
  s.textContent = '.flag-mark { flex: none !important; width: calc(1.25em + var(--space-2) + 1px); }'
  document.head.appendChild(s)
}
if (params.get('control') === 'leadingflag') {
  const s = document.createElement('style')
  s.textContent = '.flag-line > .flag-mark { order: -1; margin-inline: 0 calc(-1 * var(--flag-gap)); }'
  document.head.appendChild(s)
}
const LOG: LoggedQso[] = Array.from({ length: Number(params.get('n')) || 60 }, (_, n) => ({
  // Portable and prefixed calls among them, the widest a callsign column has to hold.
  id: `id-${n}`, call: ['', 'VP2V/W9XYZ', '', 'KH6/VE3ABC/M', 'DL/PA3ABC/P'][n % 5] || `K${n}ABC`, grid: 'EN52', band: n % 2 ? '40m' : '20m', freqMhz: n % 2 ? 7.074 : 14.074, mode: n % 3 ? 'FT8' : 'CW',
  rstSent: '-10', rstRcvd: '-12', name: 'Pat', qth: 'Springfield',
  comment: n % 3 ? null : 'Big signal on the long path, running 100 W into a dipole', notes: n % 5 ? null : 'Dipole at 10 m',
  country: n % 7 ? 'United States' : 'Democratic Republic of the Congo', whenUnix: base - n * 600, confirmed: n % 4 === 0, awardConfirmed: n % 4 === 0,
  ...(ENTITIES && { entity: ENTITIES[n % ENTITIES.length], country: ENTITIES[n % ENTITIES.length],
    // A logged number, so a portable call flies its entity's flag too.
    dxcc: 1 }),
  // Made under three calls of yours, the longest a portable one, and some that name none.
  stationCallsign: ['KD9TAW', 'KD9TAW', 'VP2V/KD9TAW/P', null, 'K9EVT'][n % 5],
  qslRcvd: { card: false, lotw: n % 4 === 0, eqsl: false, qrz: false }, extra: [['CQZ', '4'], ['ITUZ', '8'], ['CONT', 'NA']],
}))

const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  ask_log: (a) => answerAs(a.q as LogQuestion, LOG),
  lotw_sat_names: () => (params.get('sat') ? ['AO-91', 'ISS', 'SO-50'] : []),
  log_operators: () => [],
  log_activations: () => [],
}
const refused = new Set<string>()
/** Every command the page sent the station, in order — what a click or a tap set off. */
const calls: string[] = []
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string, args: Record<string, unknown> = {}): Promise<T> => {
    calls.push(cmd)
    if (cmd in answers) return Promise.resolve(answers[cmd](args) as T)
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the Logbook probe`))
  },
}
if (params.get('control') === 'clickasks') {
  document.addEventListener('click', (e) => {
    if ((e.target as Element).closest('.logbook-row:not(.head)')) calls.push('delete_qso')
  })
}
const probe = window as unknown as { __refused: () => string[]; __calls: () => string[]; __saved: (LogColumnsSaved | null)[] }
probe.__refused = () => [...refused]
probe.__calls = () => [...calls]
probe.__saved = []

const WIDE: LogColumnsSaved = { shown: LOG_COLUMNS.filter((c) => !c.base).map((c) => c.id), hidden: [], widths: {} }

function Probe() {
  useViewport(zoom)
  const [columns, setColumns] = useState<LogColumnsSaved | null>(params.get('cols') === 'wide' ? WIDE : null)
  return (
    <div className="app">
      <main className="layout single">
        <Logbook
          defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" logTick={1}
          columns={columns}
          onColumnsChange={(c) => {
            probe.__saved.push(c)
            setColumns(c)
          }}
        />
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
