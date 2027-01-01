// THE BEST TIMES BOX BESIDE THE TRANSMIT CONTROLS IN A REAL BROWSER, for `scripts/browser-probe --desktop
// besttimes` (ui/probe/besttimes-probe.mjs drives it). jsdom never lays out, so nothing else can see
// whether the box growing when its answer lands moves a transmit control.
//
// The real dashboard rail with the Best times box at its top, beside a cockpit column ending in a TX
// strip (Stop TX, Tune) and a TX dock (PTT), laid out in the flow as a cockpit lays them out. The box
// opens on a call already asked (the per-window "last call"), and its answer is held back 1.5 s, so the
// probe sees the box before and after it grows (`data-answered` on <html> once it has).
//
// `&control=1` is the CONTROL: the same box drawn bare in the cockpit column ABOVE the TX strip, outside
// any frame, where its growing must push Stop TX down; the probe must see that move.
//
// `?paths=1` is THE CHART BY PATH: the box and the Path over the day strip, drawn at the widths they meet
// (`BOXES`), for the switch above each chart and the long-path mark in its cells. `&lang=`, `&text=larger`
// and `&theme=light` set the language, the text size and the theme.
//
// `&meteor=plain|shower|short` is METEOR SCATTER in the same boxes, or in the rail without `paths=1`: the
// Meteors chip chosen, with an answer the shack worked out (an everyday day, the Geminids, a short path).
import '../styles.css'
import '../cockpit-panes.css'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { OwnedDashRail } from '../components/DashRail.testkit'
import { saveRailWidth } from '../features/dashRail'
import { surfaceSet } from '../features/windowScope'
import { BestTimesPane } from '../components/prop/BestTimesPane'
import { PathDayPane } from '../components/prop/PathDayStrip'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import type { PathPrediction } from '../types'
import settings from '../components/__fixtures__/defaultSettings.json'

const params = new URLSearchParams(location.search)
const control = params.get('control') === '1'

const meteor = params.get('meteor') as keyof typeof METEORS | null
const paths = params.get('paths') === '1'
const CATALOGS = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
const lang = params.get('lang') ?? 'en'

document.documentElement.setAttribute('data-theme', params.get('theme') ?? 'dark')
document.documentElement.setAttribute('data-text-size', params.get('text') ?? 'normal')
localStorage.clear()
if (lang in CATALOGS) {
  installCatalog(lang, CATALOGS[lang as keyof typeof CATALOGS])
  setLocale(lang)
}
saveRailWidth(340)
surfaceSet('nexus.dashrail.config', JSON.stringify({ slots: { rail1: 'bestTimes', rail2: 'clock', rail3: 'bandTiles', rail4: 'spacewx' } }))
surfaceSet('nexus.bestTimes.call', meteor ? 'K1ABC' : 'EC1DD')
if (meteor) surfaceSet('nexus.bestTimes.mode', meteor === 'shower' ? 'Meteors 2m' : 'Meteors 6m')

const now = Math.floor(Date.now() / 3_600_000) * 3600
const WORDS = ['Closed', 'Marginal', 'Fair', 'Good', 'Excellent'] as const
const HOURS = Array.from({ length: 24 }, (_, h) => ({
  unix: now - (now % 86_400) + h * 3600, kp: 2, kpSource: h < 12 ? 'measured' as const : 'forecast' as const,
  polarShort: false, polarLong: h > 18, greyMe: h === 7, greyDx: h === 19,
}))
/** The path strip's day over the same hours: the long path in the second half, at every place on the ramp. */
const DAY: PathPrediction = {
  engine: 'p533', bands: [], mufNow: 20, mufHourly: [],
  day: {
    nowHour: 14, mufShort: Array(24).fill(20), mufLong: Array(24).fill(20), hours: HOURS,
    bands: ['10m', '15m', '20m', '40m', '80m'].map((band, b) => ({
      band, cells: Array.from({ length: 24 }, (_, h) => {
        const pct = ((h * 9 + b * 17) % 90) + 8
        return h < 12 ? { shortPct: pct, longPct: 2, verdict: 'short' as const, confidence: 'likely' as const } : { shortPct: 2, longPct: pct, verdict: 'long' as const, confidence: 'likely' as const }
      }),
    })),
  },
}
/** The widths (css px) a box's content meets: the narrowest dashboard rail, a box under the map on a
 *  1366×768 screen, a full rail, and one side by side on a large screen. */
const BOXES = [240, 289, 420, 860]
const ANSWER = {
  state: 'answer', call: 'EC1DD', entity: 'Spain', basis: { kind: 'grid', from: 'callbook', grid: 'IN52TK' }, myGrid: 'FN31',
  km: 1530.6, bearing: 227.4, engine: 'p533', power: { watts: 100, source: 'default', amplifier: false },
  answer: {
    engine: 'p533', mode: 'FT8', perMode: true,
    now: { kind: 'try', band: '20m', word: 'Good', untilUnix: now + 4 * 3600, allDay: false, runnerUp: { band: '17m', word: 'Fair' } },
    windows: [5, 8, 11, 15, 19].map((o, i) => ({ band: ['15m', '40m', '20m', '80m', '17m'][i], fromUnix: now + o * 3600, toUnix: now + (o + 2) * 3600, word: 'Fair', greyline: i === 1, longShot: false })),
    week: { forecastUntilUnix: now + 2 * 86_400, flags: [{ dayUnix: now - (now % 86_400) + 86_400, kp: 5.3 }] },
    chart: ['10m', '12m', '15m', '17m', '20m', '30m', '40m', '60m', '80m', '160m'].map((band, b) => ({
      // Every word of the ramp on both paths; the long path takes the second half of the day.
      band, licensed: b !== 7, cells: Array.from({ length: 24 }, (_, h) => {
        const word = WORDS[(h + b) % 5]
        return h < 12 ? { word, route: 'short', short: word, long: WORDS[0] } : { word, route: 'long', short: WORDS[0], long: word }
      }),
    })),
    hours: HOURS, nowHour: new Date().getUTCHours(), longUsed: false,
  },
}
/** What the shack answers for three paths from EN52 (`propagation::meteor`, 2027-03-10 14 UTC, 2027-12-14
 *  09 UTC, 2027-01-20 03 UTC): hour scores, the words' first letters, the sides, the shower's own hours. */
const METEORS = {
  plain: {
    km: 1106.5, bearing: 109.7, grid: 'FM18', from: 1804687200, band: '6m', lift: 8,
    turn: { off: 14, you: 96, they: 311 }, shower: undefined,
    scores: [85, 83, 78, 71, 63, 53, 38, 22, 12, 9, 11, 17, 22, 25, 36, 57, 81, 96, 99, 99, 100, 98, 91, 86],
    words: 'bbbbggffppppfffgbbbbbbbb', sides: 'N*9 S*5 N*10', its: '000000000000000000000000',
  },
  shower: {
    km: 1315.6, bearing: 214.9, grid: 'EM12', from: 1828774800, band: '2m', lift: 5,
    turn: undefined, shower: { name: 'Geminids', overheadUnix: 1828857600 },
    scores: [7, 23, 69, 100, 95, 69, 36, 10, 5, 4, 4, 4, 3, 2, 2, 9, 29, 53, 66, 61, 40, 15, 5, 5],
    words: 'pfgbbgfpppppppppfgggfppp', sides: 'NW*1 SE*14 NW*9', its: '001111000000000001110000',
  },
  short: {
    km: 400.5, bearing: 122.4, grid: 'EN70', from: 1800414000, band: '6m', lift: 25,
    turn: { off: 30, you: 152, they: 276 }, shower: undefined,
    scores: [40, 34, 45, 64, 74, 68, 61, 65, 81, 96, 100, 94, 87, 83, 79, 73, 63, 49, 33, 22, 21, 30, 44, 49],
    words: 'ffggbgggbbbbbbbbggffffgg', sides: 'SW*5 NE*14 SW*5', its: '000000000000000000000000',
  },
}
const WORD = { b: 'best', g: 'good', f: 'fair', p: 'poor' }
function meteorAnswer(m: (typeof METEORS)[keyof typeof METEORS]) {
  const sides = m.sides.split(' ').flatMap((s) => Array<string>(Number(s.split('*')[1])).fill(s.split('*')[0]))
  return {
    state: 'answer', call: 'K1ABC', basis: { kind: 'grid', from: 'callbook', grid: m.grid }, myGrid: 'EN52', km: m.km, bearing: m.bearing, engine: 'p533',
    meteor: {
      band: m.band, lift: m.lift, turn: m.turn, shower: m.shower,
      hours: m.scores.map((score, i) => ({ unix: m.from + i * 3600, score, word: WORD[m.words[i] as keyof typeof WORD], side: sides[i], shower: m.its[i] === '1' })),
    },
  }
}
const answers: Record<string, () => unknown> = {
  get_settings: () => settings,
  get_best_times: () =>
    new Promise((resolve) =>
      setTimeout(() => {
        resolve(meteor ? meteorAnswer(METEORS[meteor]) : ANSWER)
        setTimeout(() => document.documentElement.setAttribute('data-answered', 'yes'), 300)
      }, paths ? 0 : 1500),
    ),
}
const refused = new Set<string>()
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string): Promise<T> => {
    if (cmd in answers) return Promise.resolve(answers[cmd]() as T)
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the Best times probe`))
  },
}
;(window as unknown as { __refused: () => string[] }).__refused = () => [...refused]

function Probe() {
  useViewport(1)
  if (paths)
    return (
      <div className="app" style={{ height: '100%', overflow: 'auto', display: 'block' }}>
        {BOXES.map((w) => (
          <div key={w} data-box={w} className="connect-pane" style={{ width: w, padding: 0, marginBottom: 24 }}>
            <BestTimesPane units="metric" />
            {!meteor && <PathDayPane pred={DAY} scrub={null} />}
          </div>
        ))}
      </div>
    )
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', flex: '1 1 auto', minHeight: 0 }}>
        <div style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {control ? <BestTimesPane units="metric" /> : <div style={{ flex: '1 1 auto' }} />}
          <div className="cockpit-txstrip" data-tx="TX strip" style={{ display: 'flex', gap: 8, padding: 6 }}>
            <button type="button" className="op-btn stop" data-tx="Stop TX">Stop TX</button>
            <button type="button" data-tx="Tune">Tune</button>
          </div>
          <div className="cockpit-txdock" data-tx="TX dock" style={{ height: 90 }}>
            <button type="button" data-tx="PTT">PTT</button>
          </div>
        </div>
        {!control && (
          <OwnedDashRail section="phone" myGrid="EN52" myCall="" theme="dark" stations={[]} prop={null} needByCall={new Map()} onHide={() => {}} />
        )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
