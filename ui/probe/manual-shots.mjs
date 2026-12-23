// The user manual's screenshots: the real app in real Chrome (through realapp.mjs), captured the same way every time.
// Not a probe: it judges nothing, it takes pictures. docs/manual-style-guide.md says what to crop to and how a capture
// becomes a published image (scripts/build-manual-images.py).
//
//   node ui/probe/manual-shots.mjs --list                    the pages it can capture and the files each writes
//   node ui/probe/manual-shots.mjs --page welcome,wizard     capture those pages (default: every page)
//   node ui/probe/manual-shots.mjs --out <dir>               where the PNGs and manifest.json go
//                                                            (default: <tmp>/nexus-manual-shots)
//
// Needs `npm ci` in ui/ and remote/ (Vite, and the Chrome runner in remote/test/browser-runtime.mjs).
//
// What is pinned, so two runs on two machines draw the same screen:
//   size      a 1920x1080 CSS-px window at device pixel ratio 2 — the app's own UI scale resolves to 100 % there, and
//             the run refuses to capture at any other scale;
//   look      Dark theme, English, fresh storage (the app's defaults; realapp.mjs's openPage);
//   clock     every page's clock starts at CLOCK_START in UTC and runs on from there (the top bar's clock, the FT
//             periods), and Math.random is seeded, so the waterfall's noise is the same on every run;
//   data      fixture answers only (FIXTURE_CALLS and the screens' fixtures below, placeholder callsigns; the operator is
//             manual-station.mjs's, and every position on a picture sits round its grid; SSTV pictures are drawn, not received);
//   network   none: Chrome resolves no host but 127.0.0.1 and blocks https/wss outright, and every page proves it by
//             fetching a public address before it is captured and reading why Chrome refused: over https the block
//             must be the reason (it acts before any lookup), and over plain http, which the block does not name, the
//             failed name lookup must be. Either layer going missing changes its reason and fails the run.
// What is not: animation phase inside the window (a waterfall line, a blinking cursor) is whatever frame the capture
// lands on.
//
// Every page writes `<name>.png` crops; the run writes manifest.json with each crop's box (CSS px; the PNG is twice
// that), the dialog text the wizard and welcome showed, and the pinned state as each page measured it. A crop whose
// element is not on screen is MISSING, and any MISSING makes the run exit 1.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { STATION } from './manual-station.mjs'
import { startApp, sleep, UI } from './realapp.mjs'

const SIZE = { w: 1920, h: 1080, scale: 2, name: '1920x1080@2' }
const CLOCK_START = Date.UTC(2026, 10, 28, 14, 0, 0) // 14:00:00 UTC, a period boundary
const SEED = 20261128

// ── the pinned clock and noise, installed in every document before any of its own scripts ──
const INIT = `(() => {
  const RealDate = Date, off = ${CLOCK_START} - RealDate.now()
  function FixedDate(...a) {
    if (!new.target) return new RealDate(RealDate.now() + off).toString()
    return a.length ? new RealDate(...a) : new RealDate(RealDate.now() + off)
  }
  FixedDate.prototype = RealDate.prototype
  FixedDate.now = () => RealDate.now() + off
  FixedDate.UTC = RealDate.UTC
  FixedDate.parse = RealDate.parse
  globalThis.Date = FixedDate
  let s = ${SEED} >>> 0
  Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
})()`

// ── fixture: FT decodes and stations, placeholder callsigns only ──
const FIXTURE_CALLS = [
  ['K1ABC', 'FN42', 'United States', -7], ['VE3ABC', 'FN03', 'Canada', -12], ['G0ABC', 'IO91', 'England', -15], ['DL1ABC', 'JO62', 'Fed. Rep. of Germany', -18],
  ['EA4XYZ', 'IN80', 'Spain', -9], ['JA1XYZ', 'PM95', 'Japan', -21], ['PY2ABC', 'GG66', 'Brazil', -14], ['W7XYZ', 'CN87', 'United States', -3],
  ['N5XYZ', 'EM12', 'United States', 2], ['F4XYZ', 'JN18', 'France', -16], ['I2ABC', 'JN45', 'Italy', -11], ['ZL2ABC', 'RE78', 'New Zealand', -22],
]
function ftFixture() {
  const calls = FIXTURE_CALLS
  const base = Math.floor(((CLOCK_START / 1000) % 86400) / 15) - 3
  const decodes = []
  const msgs = (c, g, i) => [`CQ ${c} ${g}`, `CQ DX ${c} ${g}`, `${calls[(i + 3) % calls.length][0]} ${c} ${g}`, `${calls[(i + 5) % calls.length][0]} ${c} -1${i % 10}`, `${calls[(i + 7) % calls.length][0]} ${c} RR73`, `CQ POTA ${c} ${g}`]
  let n = 0
  for (let period = 0; period < 4; period++) {
    for (let i = 0; i < calls.length; i++) {
      if ((i + period) % 3 === 2) continue
      const [c, g, country, snr] = calls[i]
      const m = msgs(c, g, i)[(i + period) % 6]
      const isCq = m.startsWith('CQ')
      decodes.push({ from: c, call: c, snr: snr - (period % 2), dtSec: ((i % 5) - 2) / 10, dt: ((i % 5) - 2) / 10, freqHz: 420 + i * 197, message: m, isCq, directedToMe: false,
        worked: i % 4 === 1, workedBand: i % 8 === 1, country, newDxcc: i === 11, newGrid: i === 6 || i === 3, grid: isCq ? g : null, lotwUser: i % 2 === 0, tier: 'FT8',
        g: period, rv: 0, id: String(++n) })
    }
  }
  const stations = calls.map(([c, g, country, snr], i) => ({ call: c, grid: g, snr, lastHeardSlot: base + 3 - (i % 3), heardCount: 2 + (i % 4), presence: 'active', worked: i % 4 === 1, workedBand: i % 8 === 1,
    country, tier: 'FT8', lotwUser: i % 2 === 0, freqHz: 420 + i * 197 }))
  return { decodes, stations, base }
}
// ── fixture: the other screens' answers, placeholder callsigns only, every position round the station's own grid ──
/** The centre of a four-character locator, in degrees. */
function gridCentre(g) {
  const u = g.toUpperCase()
  return { lat: (u.charCodeAt(1) - 65) * 10 - 90 + Number(u[3]) + 0.5, lon: (u.charCodeAt(0) - 65) * 20 - 180 + Number(u[2]) * 2 + 1 }
}
const HOME = gridCentre(STATION.grid)
const near = (dLat, dLon) => ({ lat: +(HOME.lat + dLat).toFixed(4), lon: +(HOME.lon + dLon).toFixed(4) })
const CLOCK_UNIX = CLOCK_START / 1000
/** APRS: a car, a digipeater, a weather station and a walker on RF round the station, one station heard over the
 *  internet only, and a short message exchange (the packet log is oldest first; the screen lists it newest first). */
function aprsFixture() {
  const heardBy = (atUnix) => ({ atUnix, how: 'heard', by: null, path: ['WIDE1-1'] })
  const st = (call, at, code, over = {}) => ({ call, ...at, symbolTable: '/', symbolCode: code, kind: 'position', text: '', speedKnots: null, courseDeg: null,
    path: ['WIDE1-1'], posFrom: heardBy(over.lastRfUnix ?? CLOCK_UNIX - 55), rfLast: heardBy(over.lastRfUnix ?? CLOCK_UNIX - 55), raw: '', lastHeardUnix: CLOCK_UNIX - 55, lastRfUnix: CLOCK_UNIX - 55, lastInetUnix: null, sourceKind: 'rf', packets: 4,
    firstHeardUnix: CLOCK_UNIX - 1800, wx: null, ...over })
  const stations = [
    st('K0ABC-9', near(0.12, 0.05), '>', { speedKnots: 28, courseDeg: 40 }),
    st('W0XYZ-1', near(0.21, -0.1), '#', { lastHeardUnix: CLOCK_UNIX - 70, lastRfUnix: CLOCK_UNIX - 70 }),
    st('W0XYZ-13', near(-0.06, -0.22), '_', { lastHeardUnix: CLOCK_UNIX - 130, lastRfUnix: CLOCK_UNIX - 130 }),
    st('K0ABC-7', near(-0.12, 0.14), '[', { kind: 'status', lastHeardUnix: CLOCK_UNIX - 300, lastRfUnix: CLOCK_UNIX - 300 }),
    st('VE7XYZ-9', { lat: 49.2, lon: -123.1 }, '>', { sourceKind: 'inet', lastRfUnix: null, posFrom: { atUnix: CLOCK_UNIX - 43, how: 'inet', by: null, path: [] }, rfLast: null, lastInetUnix: CLOCK_UNIX - 43, lastHeardUnix: CLOCK_UNIX - 43 }),
  ]
  const msg = (source, addressee, msgId, text, ago, sourceKind = 'rf') => ({ source, dest: 'APNEXU', path: ['WIDE1-1'], lat: null, lon: null, symbolTable: '/',
    symbolCode: '>', kind: 'message', text, speedKnots: null, courseDeg: null, addressee, msgId, atUnix: CLOCK_UNIX - ago, sourceKind, raw: '' })
  const heard = [
    msg(STATION.call, 'K0ABC-9', '31', 'MEET AT THE PARK GATE 1500Z', 200),
    msg('K0ABC-9', STATION.call, null, 'ack31', 190),
    msg('K0ABC-9', STATION.call, '07', 'ROGER 1500Z SEE YOU THERE', 180),
    msg('VE7XYZ-9', STATION.call, '12', 'HELLO FROM THE INTERNET SIDE', 70, 'inet'),
  ]
  return { stations, heard }
}
/** APRS with the internet feed on and nothing heard on RF: forty stations an APRS-IS server reported, scattered round
 *  the station. One of them is a car on the move, for the map's hover line. */
function aprsNetFixture() {
  const base = aprsFixture()
  const calls = ['K0XYZ', 'W0ABC', 'N0ABC', 'N0XYZ', 'KD0ABC', 'KD0XYZ', 'KE0ABC', 'KE0XYZ', 'AA0ABC', 'AB0XYZ']
  const codes = ['>', '-', '_', '#', '[', 'k', '-', '>', '_', 'u']
  const net = Array.from({ length: 40 }, (_, i) => {
    const a = i * 2.399963, r = 0.18 + 1.25 * Math.sqrt((i + 1) / 40), ago = 6 + ((i * 37) % 280)
    return { ...base.stations[4], call: `${calls[i % 10]}-${1 + ((i * 7 + Math.floor(i / 10)) % 15)}`, ...near(r * Math.cos(a), r * 1.3 * Math.sin(a)), symbolCode: codes[(i * 3) % 10], path: ['WIDE2-1', 'qAR', 'W0ABC-10'],
      lastInetUnix: CLOCK_UNIX - ago, lastHeardUnix: CLOCK_UNIX - ago, packets: 1 + (i % 6) }
  })
  net[0] = { ...net[0], call: 'K0XYZ-9', symbolCode: '>', speedKnots: 58, courseDeg: 0, text: 'On the move', path: ['W0ABC-3', 'WIDE2', 'qAR', 'N0XYZ-1'], lastInetUnix: CLOCK_UNIX - 37, lastHeardUnix: CLOCK_UNIX - 37 }
  return { stations: net, heard: [] }
}
/** What the APRS-IS session reports: connected and verified. */
const APRS_IS = { enabled: true, connected: true, verified: true, packets: 4812, lastPacketUnix: CLOCK_UNIX - 6, uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null }
/** The Contest screen at Field Day, this laptop a position in a club event hosted elsewhere. */
function fieldDayFixture() {
  const log = [['K1ABC', '2A', 'CT', '20m', 'CW'], ['W5XYZ', '3A', 'STX', '40m', 'CW'], ['VE3ABC', '1D', 'ONE', '20m', 'CW'], ['N7XYZ', '5A', 'AZ', '40m', 'CW']]
    .map(([call, cls, section, band, mode], i) => ({ call, class: cls, section, band, mode, submode: '', whenUnix: CLOCK_UNIX - 600 + i * 120 }))
  return {
    running: true, state: 'Idle', dxcall: null, myClass: '4A', mySection: 'CO', qsoCount: log.length, sections: 4, workedSections: ['CT', 'STX', 'ONE', 'AZ'],
    points: 8, event: 'arrlfd', poweredPoints: 16, bonusPoints: 0, totalScore: 16, eventStartUnix: CLOCK_UNIX - 7200, eventEndUnix: CLOCK_UNIX + 90000,
    rulesYear: 2026, rulesGenerated: '2026-05-01T00:00:00Z', assistanceOn: [], log, composing: [{ key: 'CLASS', raw: '4A' }, { key: 'SECTION', raw: 'CO' }], composingText: '4A CO',
    club: { syncState: 'synced', queued: 0, offlineSinceUnix: 0, hosting: false, event: 'arrlfd', hostCall: 'W0XYZ', score: 1806, qsos: 431, sections: 51,
      skewSecs: 0, dupes: [], board: [
        { posid: 'p1', posName: 'CW tent', band: '40m', mode: 'CW', operator: 'K0ABC', qsos: 148, rate: 41, lastSeenSecs: 4 },
        { posid: 'p2', posName: 'Phone tent', band: '20m', mode: 'PH', operator: 'W0XYZ', qsos: 121, rate: 28, lastSeenSecs: 6 },
        { posid: 'p3', posName: 'Digital tent', band: '20m', mode: 'DIG', operator: STATION.call, qsos: 66, rate: 22, lastSeenSecs: 2 },
        { posid: 'p4', posName: 'GOTA', band: '15m', mode: 'PH', operator: 'KD0XYZ', qsos: 96, rate: 12, lastSeenSecs: 48 },
      ] },
  }
}
/** The station's own Field Day entry in Settings: the event, its class and its section. */
const FD_ENTRY = { fdEvent: 'arrlfd', fdClass: '4A', fdSection: 'CO', fdPowerMult: 2, fdEventName: 'W0XYZ Field Day' }
/** The same Field Day worked alone (no club): a longer run, so the score line has every term. */
function fieldDaySoloFixture() {
  return { ...fieldDayFixture(), club: null, qsoCount: 431, sections: 9, workedSections: ['CT', 'STX', 'ONE', 'AZ', 'CO', 'IL', 'WI', 'MO', 'VA'],
    points: 903, poweredPoints: 1806, bonusPoints: 400, totalScore: 2206 }
}
/** The club's newest merged contacts, newest first, each with the position that logged it. */
function clubLogFixture() {
  const rows = [['N7XYZ', '5A', 'AZ', '40m', 'CW', 'p1', 'CW tent'], ['K2XYZ', '3A', 'NNY', '20m', 'PH', 'p2', 'Phone tent'], ['VE3ABC', '1D', 'ONE', '20m', 'DIG', 'p3', 'Digital tent'],
    ['W5XYZ', '3A', 'STX', '40m', 'CW', 'p1', 'CW tent'], ['K1ABC', '2A', 'CT', '15m', 'PH', 'p4', 'GOTA']]
    .map(([call, cls, section, band, mode, posid, posName], i) => ({ call, class: cls, section, band, mode, submode: '', whenUnix: CLOCK_UNIX - 30 - i * 70, posid, seq: 400 - i, posName }))
  return { total: 431, rows }
}
/** The Needed board: six stations heard now, each with the evidence that put it there (reporters round the station). */
function neededFixture() {
  const g = STATION.grid
  const row = (call, entity, band, mode, freqMhz, zone, tags, headline, evidence, ago, over = {}) => ({ call, entity, band, zone, tags, priority: 100 - zone, headline,
    mode, freqMhz, admittedAt: CLOCK_UNIX - ago, evidence, ...over })
  return [
    row('VP8XYZ', 'South Georgia Island', '20m', 'Digital', 14.074, 13, ['NewEntity', 'Dxped'], 'New one — South Georgia Island',
      `heard by W0XYZ (${g}, {km:26.4}) + K0ABC (${g}, {km:41.2}) +4 more`, 240),
    row('ZL9XYZ', 'Auckland & Campbell Is', '17m', 'CW', 18.071, 32, ['NewEntity'], 'New one — Auckland & Campbell Is', 'spotted by W0XYZ-# + K0ABC-# via cluster/RBN', 540),
    row('FO5XYZ', 'Austral Islands', '40m', 'Digital', 7.056, 32, ['NewBand', 'Dxped'], 'New band-slot — Austral Islands', `heard by K0ABC (${g}, {km:41.2})`, 120),
    row('K4XYZ', 'United States', '60m', 'Phone', 5.357, 5, ['NewState'], 'New state — Vermont', 'spotted by W0XYZ-# via cluster', 180, { state: 'VT', stateFrom: 'license' }),
    row('VE7XYZ', 'Canada', '6m', 'Digital', 50.313, 3, ['NewGrid'], 'New grid — CN89', `heard by W0XYZ (${g}, {km:26.4})`, 10),
    row('W9XYZ/P', 'United States', '20m', 'Phone', 14.285, 4, ['Pota', 'Confirm'], 'POTA US-1234 — needs confirmation', 'spotted by K0ABC-# via cluster', 20,
      { park: { program: 'POTA', reference: 'US-1234' } }),
  ]
}
/** The alert a needed station raises the moment its spot lands: the board's first row. */
const POUNCE = { v: 1, id: 1, kind: 'pounce', atMs: CLOCK_START, alert: { call: 'VP8XYZ', band: '20m', mode: 'Digital', freqMhz: 14.074, tags: ['NewEntity'], entity: 'South Georgia Island', atUnix: CLOCK_UNIX } }
/** Spots: twenty-four reports from the last few minutes. Four were heard on another continent only and two are of
 *  stations worked today, so the two filters that start on hold six back and the header reads 18 of 24. */
function spotsFixture() {
  const rows = [
    ['K1ABC', 'United States', 'CT', '40m', 7.031, 'CW', 'CW', 'W0XYZ-#', 'CW 21 dB 18 WPM CQ'], ['EA4XYZ', 'Spain', null, '17m', 18.1, 'Digital', 'FT8', 'K0ABC-#', 'FT8 -14 dB CQ'],
    ['W7XYZ', 'United States', 'WA', '30m', 10.123, 'CW', 'CW', 'W0XYZ-#', 'CW 15 dB 22 WPM CQ'], ['N5XYZ', 'United States', 'TX', '20m', 14.074, 'Digital', 'FT8', 'K0ABC-#', 'FT8 -3 dB CQ'],
    ['DL1ABC', 'Fed. Rep. of Germany', null, '20m', 14.025, 'CW', 'CW', 'W0XYZ-#', 'CW 9 dB 26 WPM CQ'], ['VE3ABC', 'Canada', null, '40m', 7.074, 'Digital', 'FT8', 'K0ABC-#', 'FT8 -9 dB CQ'],
    ['JA1XYZ', 'Japan', null, '15m', 21.074, 'Digital', 'FT8', 'JA1ABC-#', 'FT8 -18 dB CQ', { spotterLocal: false, spotterConts: ['AS'], spotterEntities: ['Japan'] }],
    ['K4XYZ', 'United States', 'VA', '20m', 14.285, 'Phone', null, 'W0XYZ', 'POTA US-1234 5x7 into CO'], ['G0ABC', 'England', null, '20m', 14.08, 'Digital', 'FT4', 'K0ABC-#', 'FT4 -11 dB CQ'],
    ['PY2ABC', 'Brazil', null, '10m', 28.074, 'Digital', 'FT8', 'K0ABC-#', 'FT8 -16 dB CQ'], ['W5XYZ', 'United States', 'TX', '40m', 7.185, 'Phone', null, 'K0ABC', 'calling CQ, good signal'],
    ['F4XYZ', 'France', null, '30m', 10.136, 'Digital', 'FT8', 'DL1XYZ-#', 'FT8 -20 dB CQ', { spotterLocal: false, spotterConts: ['EU'], spotterEntities: ['Fed. Rep. of Germany'] }],
    ['I2ABC', 'Italy', null, '20m', 14.0835, 'Digital', 'RTTY', 'W0XYZ-#', 'RTTY 12 dB 45 BPS CQ'], ['K9XYZ', 'United States', 'IL', '80m', 3.573, 'Digital', 'FT8', 'K0ABC-#', 'FT8 5 dB CQ', { workedAgoSecs: 5400, workedTodayUtc: true }],
    ['ZL2ABC', 'New Zealand', null, '20m', 14.018, 'CW', 'CW', 'ZL1ABC-#', 'CW 7 dB 24 WPM CQ', { spotterLocal: false, spotterConts: ['OC'], spotterEntities: ['New Zealand'] }],
    ['VE7XYZ', 'Canada', null, '17m', 18.085, 'CW', 'CW', 'W0XYZ-#', 'CW 18 dB 20 WPM CQ'], ['K2XYZ', 'United States', 'NY', '15m', 21.03, 'CW', 'CW', 'K0ABC-#', 'CW 11 dB 28 WPM TEST'],
    ['N7XYZ', 'United States', 'AZ', '10m', 28.45, 'Phone', null, 'W0XYZ', 'loud in Colorado'], ['G4XYZ', 'England', null, '40m', 7.012, 'CW', 'CW', 'G0XYZ-#', 'CW 6 dB 23 WPM CQ', { spotterLocal: false, spotterConts: ['EU'], spotterEntities: ['England'] }],
    ['W1XYZ', 'United States', 'MA', '20m', 14.074, 'Digital', 'FT8', 'K0ABC-#', 'FT8 -7 dB CQ', { workedAgoSecs: 1900, workedTodayUtc: true }],
    ['KH6ABC', 'Hawaii', null, '15m', 21.285, 'Phone', null, 'W0XYZ', 'CQ DX'], ['XE1ABC', 'Mexico', null, '20m', 14.0805, 'Digital', 'FT4', 'K0ABC-#', 'FT4 -5 dB CQ'],
    ['W8XYZ', 'United States', 'OH', '30m', 10.1085, 'CW', 'CW', 'W0XYZ-#', 'CW 24 dB 19 WPM CQ'], ['K6ABC', 'United States', 'CA', '17m', 18.14, 'Phone', null, 'K0ABC', 'SOTA activator, summit to summit'],
  ]
  return rows.map(([call, entity, state, band, freqMhz, mode, submode, spotter, comment, over = {}], i) => ({ call, entity, zone: 0, state, grid: null, band, freqMhz, mode, submode, spotter, corroborators: [],
    ageSecs: 4 + i * 23, comment, licensed: true, spotterLocal: true, spotterConts: ['NA'], spotterEntities: ['United States'], workedAgoSecs: null, workedTodayUtc: false, ...over }))
}
/** Repeaters: twelve made-up machines round the station on 2 m and 70 cm, nearest first, as a search answers them. */
function repeaterFixture() {
  const rows = [['W0XYZ', 146.94, -0.6, 103.5, 0.05, 0.08], ['K0ABC', 449.45, -5, 100, -0.1, 0.12], ['N0XYZ', 145.145, -0.6, 107.2, 0.16, -0.1], ['KD0ABC', 447.575, -5, 88.5, -0.2, -0.16],
    ['W0ABC', 147.225, 0.6, 123, 0.26, 0.2], ['K0XYZ', 448.975, -5, 0, 0.1, -0.42], ['WR0ABC', 146.67, -0.6, 100, -0.36, 0.3], ['N0ABC', 449.625, -5, 141.3, 0.45, 0.05],
    ['KE0XYZ', 145.34, -0.6, 131.8, -0.3, -0.5], ['WB0XYZ', 447.15, -5, 107.2, 0.52, -0.3], ['KC0ABC', 147.36, 0.6, 0, -0.6, 0.2], ['W0XYZ', 449.3, -5, 103.5, 0.3, 0.72]]
  const R = Math.PI / 180
  return rows.map(([callsign, outputMhz, off, tone, dLat, dLon], i) => {
    const at = near(dLat, dLon), x = dLon * 111.32 * Math.cos(HOME.lat * R), y = dLat * 110.57
    const record = { source: 'hearham', sourceId: String(4100 + i), callsign, outputMhz, inputMhz: +(outputMhz + off).toFixed(4), ctcssEncHz: tone || null, ctcssDecHz: null, dcs: null, dcsDec: null, ...at,
      city: '', county: '', state: 'CO', fm: true, dmr: false, dstar: false, fusion: false, operational: true, openUse: true, updated: '2026-11-01', links: [],
      distanceKm: +Math.hypot(x, y).toFixed(1), bearingDeg: Math.round((Math.atan2(x, y) / R + 360) % 360) }
    const channel = { id: `rp-${i}`, name: callsign, rxMhz: outputMhz, duplex: off > 0 ? 'plus' : 'minus', offsetMhz: Math.abs(off), toneMode: tone ? 'tone' : 'none', rtoneHz: tone || 88.5, ctoneHz: 88.5, dtcsCode: 23,
      mode: 'fm', comment: '', source: { source: 'hearham', sourceId: record.sourceId, callsign } }
    return { record, channel, sources: [{ source: 'hearham', sourceId: record.sourceId, channelId: channel.id, updated: record.updated }], disagreements: [], map: { ...at, callsign, outputMhz, city: '' } }
  }).sort((a, b) => a.record.distanceKm - b.record.distanceKm)
}
/** Statistics: a made-up log of 1,412 contacts over three years, every card's figures adding up to it. Two bands
 *  are logged in both letter cases, as a log merged from two programs is (20m + 20M = 498), and the 212 contacts of
 *  its first year were imported with a date and no time of day. */
function statsFixture() {
  const tally = (o) => Object.entries(o).map(([label, count]) => ({ label, count }))
  const hours = [62, 70, 82, 88, 76, 54, 38, 28, 20, 14, 11, 13, 20, 32, 45, 53, 59, 65, 69, 64, 62, 57, 56]
  const statistics = { total: 1412, uniqueCalls: 1187, confirmed: 1031, awardConfirmed: 734, dxccEntities: 87,
    byBand: tally({ '20m': 301, '40m': 204, '20M': 197, '15m': 187, '40M': 127, '17m': 124, '10m': 96, '30m': 78, '80m': 52, '6m': 24, '12m': 14, '2m': 8 }),
    byMode: tally({ FT8: 842, SSB: 263, CW: 171, FT4: 96, RTTY: 28, FM: 12 }), byYear: tally({ 2024: 212, 2025: 687, 2026: 513 }),
    byState: tally({ CA: 61, TX: 58, FL: 47, OH: 39, NY: 36, PA: 33, IL: 31, WA: 28, AZ: 26, NC: 24, VA: 22, GA: 21 }),
    topEntities: tally({ 'United States': 612, Canada: 104, Japan: 71, 'Fed. Rep. of Germany': 66, Italy: 58, Spain: 52, England: 47, Brazil: 41, France: 38, 'European Russia': 33, Poland: 29, Australia: 24 }),
    hourUtc: [...hours, 1200 - hours.reduce((a, b) => a + b, 0)], hourUnknown: 212, qsl: { card: 14, lotw: 726, eqsl: 402 } }
  const cont = (continent, entities, zones) => ({ continent, entities, qsos: Object.values(zones).reduce((a, b) => a + b, 0), zones })
  const conts = [cont('NA', 14, { 1: 6, 2: 9, 3: 178, 4: 251, 5: 262, 7: 14, 8: 22 }), cont('SA', 9, { 9: 12, 11: 41, 13: 25 }), cont('EU', 38, { 14: 171, 15: 162, 16: 62, 20: 26 }),
    cont('AS', 12, { 17: 8, 21: 14, 24: 11, 25: 71 }), cont('OC', 8, { 28: 6, 30: 24, 32: 11 }), cont('AF', 6, { 33: 12, 35: 5, 38: 9 })]
  const geography = { total: 1412, resolved: 1412, dx: 800, domestic: 612, byContinent: conts.map(({ zones, ...c }) => c),
    byZone: conts.flatMap((c) => Object.entries(c.zones).map(([zone, qsos]) => ({ zone: Number(zone), qsos }))).sort((a, b) => a.zone - b.zone) }
  return { statistics, geography }
}
/** Awards: where the same made-up log of 1,412 contacts stands (734 confirmed by LoTW or a card: the 52 % beside
 *  Statistics' 73 %). 87 entities worked and 61 confirmed, so 26 wait in "Confirm for a new one". */
function awardsFixture() {
  const bands = [['160m', 6, 2], ['80m', 19, 11], ['40m', 48, 33], ['30m', 31, 20], ['20m', 79, 57], ['17m', 44, 29], ['15m', 52, 36], ['12m', 9, 4], ['10m', 38, 24], ['6m', 5, 2], ['2m', 1, 1]]
    .map(([band, worked, confirmed]) => ({ band, worked, confirmed }))
  const wait = ['Alaska', 'Argentina', 'Austria', 'Belgium', 'Chile', 'Croatia', 'Cuba', 'Czech Republic', 'Denmark', 'Finland', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Israel', 'Mexico',
    'Netherlands', 'Norway', 'Portugal', 'Scotland', 'Slovenia', 'South Africa', 'Sweden', 'Switzerland', 'Ukraine', 'Venezuela']
  const hf = ['40m', '30m', '20m', '17m', '15m', '10m']
  const needed = wait.map((entity, i) => ({ entity, bands: hf.filter((_, b) => (i * 5 + b * 3) % 7 < 2 + (i % 3)) })).map((n, i) => (n.bands.length ? n : { ...n, bands: [hf[i % 6]] }))
  const grids = [['6m', 24, 11], ['2m', 7, 3]].map(([band, worked, confirmed]) => ({ band, worked, confirmed }))
  return { qsos: 1412, confirmedQsos: 734, dxccWorked: 87, dxccConfirmed: 61, dxccWorkedTotal: 87, dxccConfirmedTotal: 61, dxccDisagreements: [], stateDisagreements: [], dxccCredited: 0, readyToSubmit: 61,
    slotsWorked: 332, slotsConfirmed: 219, bands, modes: [['CW', 41, 27], ['Phone', 49, 30], ['Digital', 78, 55]].map(([mode, worked, confirmed]) => ({ mode, worked, confirmed })),
    needed, slotNeeded: [], achievements: [], fiveBandWorked: 9, fiveBandConfirmed: 4, satDxccWorked: 0, satDxccConfirmed: 0, wazWorked: 24, wazConfirmed: 19,
    honorRoll: { currentTotal: 340, confirmed: 61, threshold: 331, achieved: false, needed: 270, numberOne: false, numberOneNeeded: 279 },
    was: { worked: 48, confirmed: 41, needed: ['AK', 'DE', 'HI', 'ME', 'MS', 'ND', 'RI', 'VT', 'WY'], fiveBandWorked: 11, fiveBandConfirmed: 5 },
    vucc: { worked: 29, confirmed: 13, bands: grids, satWorked: 1, satConfirmed: 0, awards: grids.map((g) => ({ ...g, threshold: 100, achieved: false })) },
    iota: { worked: 6, confirmed: 0, cardConfirmed: 0 }, bandTargets: [], bandNeeds: { dxcc: [], was: [], waz: [] } }
}
/** Journey for that log: level 17, this year's DX Marathon, and every First earned but the park (details name fixture
 *  stations; a distance is the app's own km token). `weeks` switches the weekly streak on. */
function journeyFixture(weeks = 0) {
  const at = (daysAgo) => CLOCK_UNIX - daysAgo * 86400
  const first = (id, title, meaning, heritage, detail, daysAgo) => ({ id, title, meaning, heritage, unlocked: daysAgo != null, whenUnix: daysAgo == null ? null : at(daysAgo), detail })
  const firsts = [
    first('first-qso', 'First Contact', 'Your very first logged QSO — the start of the whole journey.', 'Every operator remembers their first contact; this is yours.', '', 700),
    first('first-cw', 'First CW', 'You made a contact in Morse code.', 'CW is the oldest mode and still the most efficient weak-signal voice of the hobby.', 'K1ABC · United States', 520),
    first('first-phone', 'First Phone', 'You made your first voice (SSB/FM) contact.', 'Phone is the most direct way to meet another operator — just talk.', 'W7XYZ · United States', 690),
    first('first-digital', 'First Digital', 'You made your first digital (FT8/FT4/…) contact.', "Digital modes decode signals you can't even hear — the modern weak-signal frontier.", 'N5XYZ · United States', 700),
    first('first-dx', 'First DX', 'You worked your first foreign country — DXCC entity #1.', 'Working DX (distant/foreign stations) is the chase at the heart of the hobby.', 'Canada', 698),
    first('first-1000mi', 'First 1,000-Mile Contact', 'Your signal reached more than 1,000 miles.', "A thousand miles on the air is a milestone many never realize they've crossed.", 'K1ABC · {km:2810}', 697),
    first('first-5000mi', 'First 5,000-Mile Contact', 'You spanned more than 5,000 miles in a single contact.', 'Five thousand miles usually means a real intercontinental opening worked.', 'JA1XYZ · {km:9320}', 640),
    first('first-grid', 'First Grid Logged', 'You logged a contact with a Maidenhead grid square.', 'Grid squares (the 1980s VHF locator system) power the map and VUCC.', 'EM12', 700),
    first('first-vhf', 'First VHF (6 m+)', 'You made your first contact on 6 m or higher.', 'The VHF bands open in dramatic, fleeting ways — sporadic-E, tropo, aurora.', 'W0XYZ · United States', 410),
    first('first-pota', 'First POTA Contact', 'You worked your first Parks On The Air activator.', 'POTA revitalized the hobby — operators activating parks for hunters to chase.', null, null),
    first('first-confirmed', 'First Confirmation', 'A contact was confirmed (LoTW/QSL) — it now counts toward awards.', "Confirmation is the real payoff: a stranger reciprocated, and it's official.", 'VE3ABC · Canada', 688),
  ]
  const board = (id, title, meaning, keys, missing, unconfirmed) => { const cells = keys.map((k) => ({ key: String(k), label: String(k), worked: !missing.includes(k), confirmed: !missing.includes(k) && !unconfirmed.includes(k) }))
    return { id, title, meaning, cells, worked: cells.filter((c) => c.worked).length, total: cells.length } }
  const states = 'AK AL AR AZ CA CO CT DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(' ')
  const zonesIn = [1, 2, 3, 4, 5, 7, 8, 9, 11, 13, 14, 15, 16, 17, 20, 21, 24, 25, 28, 30, 32, 33, 35, 38]
  const collections = [
    board('states', 'Worked All States', 'Fill in all 50 — the classic fill-the-map chase.', states, ['AK', 'HI'], ['DE', 'ME', 'MS', 'ND', 'RI', 'VT', 'WY']),
    board('continents', 'Worked All Continents', "Six continents — the most reachable 'whole world' board.", ['AF', 'AS', 'EU', 'NA', 'OC', 'SA'], [], ['AF']),
    board('zones', 'CQ Zones', 'All 40 CQ zones — a finite, satisfying global grid.', Array.from({ length: 40 }, (_, i) => i + 1), Array.from({ length: 40 }, (_, i) => i + 1).filter((z) => !zonesIn.includes(z)), [1, 17, 21, 35, 38]),
  ]
  const feat = (id, title, meaning, heritage, tier, current, target, unit, detail, gateHint = null) => ({ id, title, meaning, heritage, tier, unlocked: current >= target, current, target, unit, detail, gated: gateHint != null, gateHint })
  const feats = [
    feat('band-slam', 'Band Slam', 'Make a contact on every HF band, 160 m through 10 m.', 'Working all nine HF bands proves a flexible station and patient operating.', 'gold', 9, 9, 'bands', null),
    feat('mode-slam', 'Mode Slam', 'Make a contact on CW, Phone and Digital.', 'Each mode is its own craft; working all three is a well-rounded operator.', 'silver', 3, 3, 'modes', null),
    feat('grayline-dx', 'Gray-Line DX', 'Work DX along the sunrise/sunset terminator — the gray-line window.', 'For a few minutes at dawn/dusk the gray line gives a striking propagation boost.', 'gold', 1, 1, 'contacts', 'JA1XYZ'),
    feat('miles-per-watt', '1000 Miles-per-Watt', 'Cover 1,000 miles for every watt — efficiency over brute power.', 'The QRP-ARCI 1000-MPW award rewards skill and conditions, not a big amplifier.', 'legendary', 0, 1000, 'mi/W', null, 'Set your station power in Settings to unlock miles-per-watt.'),
    feat('qrp-dx', 'QRP DX', 'Work a DX entity running 5 watts or less.', 'QRP DX is a point of pride — crossing oceans on the power of a night-light.', 'gold', 0, 1, 'contacts', null, 'Set your station power in Settings to unlock QRP feats.'),
    feat('es-season', 'Sporadic-E Summer', 'Work 6 m over {km:1000} during the summer sporadic-E season.', 'Each summer the E layer thickens into fleeting clouds that hurl 6 m far past the horizon.', 'silver', 1, 1, 'opening', 'W0XYZ'),
    feat('top-band-winter', 'Top-Band Season', 'Work 160 m over {km:1500} during the winter top-band DX season.', 'On 160 m the long winter nights and quiet ionosphere open the hardest band on the dial.', 'gold', 0, 1, 'opening', null),
  ]
  return { level: 17, xp: 24180, xpIntoLevel: 1180, xpForLevel: 2400, totalQsos: 1412, nextMilestone: null, firsts, ladders: [], collections, feats,
    bests: [{ id: 'longest', title: 'Longest distance', value: '10464 mi', detail: 'VK2XYZ · Australia', distanceKm: 16840 }, { id: 'best-snr', title: 'Strongest signal', value: '+24 dB', detail: 'K1ABC · United States', distanceKm: null },
      { id: 'busiest-day', title: 'Most QSOs in a day', value: '87', detail: '2025-06-28', distanceKm: null }],
    streak: { enabled: weeks > 0, weeks, activeThisWeek: weeks > 0 }, marathon: { year: 2026, entities: 64, zones: 28, score: 92, bestYear: 2025, bestScore: 118 } }
}
/** DXpeditions: five made-up operations on the air and six announced for the weeks ahead, each with a modelled
 *  path from the station (a band's 24 hourly scores are one opening round its best hour). Placeholder callsigns. */
function dxpedFixture() {
  const day0 = Math.floor(CLOCK_UNIX / 86400) * 86400
  const hourly = (peakUtc, top, width) => Array.from({ length: 24 }, (_, h) => { const d = Math.min(Math.abs(h - peakUtc), 24 - Math.abs(h - peakUtc)); return Math.max(0, +(top * (1 - (d / width) ** 2)).toFixed(2)) })
  const grade = (v) => (v >= 0.75 ? 'Excellent' : v >= 0.55 ? 'Good' : v >= 0.35 ? 'Fair' : 'Marginal')
  const z = (h) => String((h + 24) % 24).padStart(2, '0') + '00'
  const look = (band, peakUtc, top, width = 4) => ({ band, workability: grade(top), score: top, window: z(peakUtc - 2) + '–' + z(peakUtc + 2) + 'Z', grayline: false, hourly: hourly(peakUtc, top, width), reliability: Math.round(top * 100), modeNow: [] })
  const op = (call, entity, region, fromDay, toDay, bearingDeg, octant, distanceKm, need, modes, outlook, mostWantedRank = null) => ({ call, entity, region, startUnix: day0 + fromDay * 86400, endUnix: day0 + toDay * 86400,
    bands: outlook.map((o) => o.band), modes, octant, bearingDeg, distanceKm, outlook, best: outlook[0].band + ' ' + outlook[0].workability, website: 'https://example.com/' + call.toLowerCase(), need, newModes: [], mostWantedRank })
  const onAir = [
    op('VP8XYZ', 'South Georgia Island', 'SA', -4, 9, 146, 'SE', 12480, 'Atno', ['CW', 'SSB', 'FT8'], [look('20m', 15, 0.82), look('17m', 16, 0.61), look('30m', 23, 0.44)], 14),
    op('FO5XYZ', 'Austral Islands', 'OC', -2, 12, 238, 'SW', 7890, 'NewBand', ['CW', 'FT8'], [look('40m', 6, 0.66), look('20m', 2, 0.58)]),
    op('ZD7ABC', 'St. Helena', 'AF', -9, 3, 98, 'E', 11240, 'Confirm', ['SSB', 'FT8'], [look('15m', 17, 0.57), look('17m', 18, 0.49)]),
    op('T32XYZ', 'East Kiribati', 'OC', -1, 6, 256, 'W', 8410, 'Atno', ['CW', 'SSB', 'FT8', 'RTTY'], [look('30m', 9, 0.47), look('40m', 10, 0.41)], 52),
    op('5W0ABC', 'Samoa', 'OC', -6, 1, 247, 'SW', 9060, 'Satisfied', ['FT8'], [look('20m', 4, 0.38)]),
  ]
  const upcoming = [
    op('3Y0XYZ', 'Bouvet Island', 'AF', 3, 24, 132, 'SE', 14950, 'Atno', ['CW', 'SSB', 'FT8'], [look('20m', 18, 0.52), look('30m', 22, 0.4)], 2),
    op('KH8XYZ', 'American Samoa', 'OC', 5, 14, 248, 'SW', 9150, 'NewBand', ['CW', 'FT8'], [look('20m', 4, 0.6), look('15m', 1, 0.45)]),
    op('S79ABC', 'Seychelles', 'AF', 8, 20, 48, 'NE', 16020, 'Atno', ['SSB', 'FT8'], [look('17m', 15, 0.42)], 71),
    op('JD1XYZ', 'Ogasawara', 'AS', 12, 19, 311, 'NW', 9480, 'NewMode', ['CW'], [look('20m', 23, 0.55), look('40m', 11, 0.5)]),
    op('VK9XYZ', 'Lord Howe Island', 'OC', 17, 30, 253, 'W', 12690, 'Atno', ['CW', 'SSB', 'FT8'], [look('20m', 5, 0.48)], 38),
    op('H40ABC', 'Temotu Province', 'OC', 26, 40, 262, 'W', 11020, 'Atno', ['FT8', 'RTTY'], [look('30m', 10, 0.44)], 44),
  ]
  // Open at the page's own hour (14:00 UTC) on its best band: a Work row. The rest wait for their windows.
  const card = (o, status, liveConfirmed, howToCall, ft8Mode, priority) => ({ call: o.call, entity: o.entity, need: o.need, band: o.outlook[0].band, bearingDeg: o.bearingDeg, octant: o.octant, distanceKm: o.distanceKm, status,
    likelihood: o.outlook[0].workability, likelihoodScore: o.outlook[0].score, liveConfirmed, howToCall, ft8Mode, windowHint: o.outlook[0].window, priority, modes: o.modes })
  const workableNow = [card(onAir[0], 'WorkNow', true, 'SuperFox — call below 1000 Hz and wait', 'SuperFox', 100), card(onAir[2], 'OpeningPredicted', false, 'Standard FT8 — call at your offset', null, 40),
    card(onAir[1], 'NotOpen', false, 'Standard FT8 — call at your offset', null, 60), card(onAir[3], 'NotOpen', false, 'Fox/Hound — call above 1000 Hz', 'FoxHound', 80)]
  const windows = [...onAir, ...upcoming].map((o, i) => ({ call: o.call, engine: 'p533', best: o.best, outlook: o.outlook,
    days: Array.from({ length: 7 }, (_, d) => ({ dayUnix: day0 + d * 86400, best: o.best, score: +Math.max(0.1, o.outlook[0].score - 0.06 * ((d * 3 + i) % 4)).toFixed(2) })), startUnix: o.startUnix, endUnix: o.endUnix }))
  // The rest of the snapshot is a quiet sun and nothing else, enough for the top bar's chips.
  const spaceWx = { sfi: 148, kp: 2, aIndex: 6, xrayClass: 'B4.2', flare: false, fetched: true, sfiAt: CLOCK_UNIX - 3600, kpAt: CLOCK_UNIX - 120, xrayAt: CLOCK_UNIX - 60, aDay: CLOCK_UNIX - 86400 }
  return { snap: { advisory: { bands: [] }, openings: [], dxpeditions: { workableNow, active: onAir.map((o) => o.call), upcoming, onAir }, spaceWx, source: 'live', asOf: CLOCK_UNIX - 120 }, windows }
}
/** Tempo on 40 m: five made-up stations heard in the Tempo tiers, their decodes, and three threads. `thread` picks
 *  what the open one holds: a finished exchange, the three waiting states of an outbound message, or one mid-send. */
function tempoFixture(base) {
  const heard = [['K1ABC', 'FN42', 'United States', -11, 'TempoFast', 1520], ['VE3ABC', 'FN03', 'Canada', -17, 'TempoDeep', 980], ['W7XYZ', 'CN87', 'United States', -6, 'TempoFast', 1810],
    ['N5XYZ', 'EM12', 'United States', -14, 'TempoFast', 2240], ['G0ABC', 'IO91', 'England', -21, 'TempoDeep', 640]]
  const stations = heard.map(([call, grid, country, snr, tier, freqHz], i) => ({ call, grid, snr, lastHeardSlot: base + 3 - (i % 3), heardCount: 3 + i, presence: i === 4 ? 'idle' : 'active', worked: i === 0, workedBand: i === 0, country, tier, lotwUser: i % 2 === 0, freqHz }))
  const says = ['GM, copying you fine on 40 m', 'CQ VE3ABC FN03', 'CQ W7XYZ CN87', 'W7XYZ N5XYZ EM12', 'CQ G0ABC IO91']
  const decodes = heard.map(([call, grid, country, snr, tier, freqHz], i) => ({ from: call, call, snr, dtSec: (i - 2) / 10, dt: (i - 2) / 10, freqHz, message: says[i], isCq: says[i].startsWith('CQ'), directedToMe: i === 0, worked: i === 0, workedBand: i === 0,
    country, newDxcc: false, newGrid: i === 3, grid: says[i].startsWith('CQ') ? grid : null, lotwUser: i % 2 === 0, tier, g: 0, rv: 0, id: 't' + i }))
  const inb = (from, text, snr, freqHz, dtSec, tier, ago) => ({ from, to: STATION.call, text, slot: base - ago, directedToMe: true, outbound: false, snr, freqHz, dtSec, tier })
  const out = (to, text, tier, ago, state = {}) => ({ from: STATION.call, to, text, slot: base - ago, directedToMe: false, outbound: true, snr: null, freqHz: 1500, dtSec: null, tier, ...state })
  const done = [inb('K1ABC', 'GM, copying you fine on 40 m', -11, 1520, 0.2, 'TempoFast', 9), out('K1ABC', 'GM, solid here too. Antenna is a dipole at 10 m', 'TempoFast', 7, { delivered: true, attempts: 1 }),
    inb('K1ABC', 'Same here. Going to try 20 m after lunch - 73', -9, 1520, 0.1, 'TempoFast', 5), out('K1ABC', 'Sounds good, see you there. 73', 'TempoFast', 3, { delivered: true, attempts: 1 })]
  const waiting = [out('VE3ABC', 'are you on for the 40 m sked at 0200z?', 'TempoDeep', 12, { noAck: true, attempts: 4 }), out('VE3ABC', 'bringing the portable vertical this time', 'TempoDeep', 4, { attempts: 2 }),
    out('VE3ABC', 'and a spare battery', 'TempoDeep', 1, { stored: true })]
  const thread = (which) => which === 'waiting' ? [{ peer: 'VE3ABC', messages: waiting }] : which === 'sending' ? [{ peer: 'W7XYZ', messages: [out('W7XYZ', 'hello', 'TempoFast', 1, { attempts: 1 })] }]
    : [{ peer: 'K1ABC', messages: done }, { peer: 'VE3ABC', messages: [inb('VE3ABC', 'sked at 0200z still on?', -17, 980, -0.1, 'TempoDeep', 30)] }, { peer: 'W7XYZ', messages: [out('W7XYZ', 'hello', 'TempoFast', 40, { delivered: true, attempts: 1 })] }]
  return { stations, decodes, done: thread('done'), waiting: thread('waiting'), sending: thread('sending') }
}
/** POTA activators on the air: made-up parks round the station, placeholder callsigns. */
function potaFixture() {
  const spot = (activator, reference, name, freqKhz, mode, at, over = {}) => ({ program: 'POTA', reference, name, activator, freqKhz, mode, spotter: 'K0ABC', comment: null, grid: STATION.grid, ...at, ...over })
  return [
    spot('W9XYZ/P', 'US-1234', 'Pine Hollow State Park', 14285, 'SSB', near(0.3, 0.2), { newPark: true, bandOpen: true }),
    spot('K0ABC/P', 'US-4567', 'Granite Ridge State Forest', 7056, 'FT8', near(-0.4, 0.1), { bandOpen: true }),
    spot('K1ABC/P', 'US-0821', 'Cottonwood Bend Wildlife Area', 10113, 'CW', near(0.1, -0.5), { newPark: true }),
    spot('VE3ABC/P', 'CA-0123', 'Aspen Meadow Provincial Park', 18100, 'FT8', near(0.5, -0.3), { newPark: true }),
  ]
}
/** An activation of the station's own, under way at the first of those parks. */
const ACTIVATION = { program: 'POTA', reference: 'US-1234', qsoCount: 27, parks: [{ reference: 'US-1234', count: 27, p2p: 2 }], grid: STATION.grid, startedAt: CLOCK_UNIX - 5400 }
/** That activation's contacts, newest first: the fixture stations on three bands, two of them from parks of their own. */
const ACTIVATION_LOG = Array.from({ length: 27 }, (_, i) => ({ id: 2000 - i, whenUnix: CLOCK_UNIX - 140 - i * 190, call: FIXTURE_CALLS[i % FIXTURE_CALLS.length][0],
  band: i < 12 ? '20m' : i < 24 ? '40m' : '30m', mode: i < 12 ? 'SSB' : i < 24 ? 'FT8' : 'CW', ota: i === 2 || i === 9 ? { theirProgram: 'POTA', theirRef: 'US-4567' } : null }))
/** Satellites: four birds the station chases and their passes over its grid for the next two days. The orbits are
 *  made up (no elements were propagated): each pass is a rise, a peak and a set a real pass could have. `shiftMin`
 *  moves every pass in time: at -19 the first one is ten minutes old, the pass a tracking picture is taken in. */
function satFixture(shiftMin = 0) {
  const BIRDS = { 'JAS-2 (FO-29)': [24278, 'linear', 1100], 'SO-50': [27607, 'fm', 640], 'ISS (ZARYA)': [25544, 'fm', 420], 'RS-44 & BREEZE-KM R/B': [44909, 'linear', 1350] }
  const pass = (name, inMin, durMin, maxElDeg, aosAzDeg, losAzDeg, earn = null) => ({ name, norad: BIRDS[name][0], aosUnix: CLOCK_UNIX + (inMin + shiftMin) * 60, losUnix: CLOCK_UNIX + (inMin + shiftMin + durMin) * 60,
    maxElDeg, aosAzDeg, losAzDeg, status: 'alive', earn })
  const earn = (newGrids, newEntities, gridSample) => ({ newGrids, gridSample, newEntities, entitySample: newEntities ? ['Canada'] : [], score: newGrids + 50 * newEntities })
  const passes = [
    pass('JAS-2 (FO-29)', 9, 15, 57, 10, 210, earn(2, 0, ['DN70', 'DM68'])), pass('SO-50', 46, 10, 31, 170, 5, earn(1, 0, ['EM09'])), pass('ISS (ZARYA)', 88, 11, 54, 225, 50, earn(3, 1, ['DN80', 'EN01', 'DO21'])),
    pass('RS-44 & BREEZE-KM R/B', 126, 22, 44, 200, 350, earn(4, 1, ['CN87', 'DN06', 'DO33', 'EN12'])), pass('JAS-2 (FO-29)', 114, 14, 12, 40, 280), pass('SO-50', 147, 11, 62, 190, 20, earn(2, 0, ['EL29', 'EM50'])),
    pass('ISS (ZARYA)', 185, 10, 17, 290, 130), pass('JAS-2 (FO-29)', 468, 17, 71, 150, 340, earn(3, 0, ['DM42', 'DM33', 'CM97'])), pass('RS-44 & BREEZE-KM R/B', 512, 18, 24, 95, 5),
    pass('SO-50', 640, 9, 22, 330, 110), pass('ISS (ZARYA)', 742, 11, 38, 310, 120, earn(1, 0, ['EN34'])), pass('JAS-2 (FO-29)', 801, 19, 48, 20, 230, earn(2, 0, ['DN70', 'DM68'])),
  ].sort((a, b) => a.aosUnix - b.aosUnix)
  const birds = Object.entries(BIRDS).map(([name, [norad, cls, altKm]], i) => { const at = near(8 - i * 7, -22 + i * 15)
    return { name, norad, ...at, altKm, footprintKm: Math.round(3.57 * Math.sqrt(altKm) * 38), track: Array.from({ length: 36 }, (_, k) => [CLOCK_UNIX - 300 + k * 60, +(at.lat + (k - 5) * 2.6).toFixed(3), +(at.lon + (k - 5) * 1.7).toFixed(3)]),
      status: 'alive', amateur: true, classes: [cls] } })
  const view = { usableCount: birds.length, agingCount: 0, heldBackCount: 0, tleFetchedAt: CLOCK_UNIX - 20000, tleSource: 'mirror', tleAgeDays: 0.3, birds, passes, excluded: [] }
  const tx = (description, mode, down, up, over = {}) => ({ description, alive: true, mode, uplinkLowHz: up?.[0] ?? null, downlinkLowHz: down[0], invert: false, uplinkHighHz: up?.[1] ?? null, downlinkHighHz: down[1] ?? null,
    uplinkMode: up ? mode : null, downlinkMode: mode, kind: up ? 'transponder' : 'beacon', ...over })
  const transmitters = { 'JAS-2 (FO-29)': [tx('Mode U CW Beacon', 'CW', [435795000]), tx('Mode V/U Linear Transponder', 'LSB', [435800000, 435900000], [145900000, 146000000], { invert: true, uplinkMode: 'LSB', downlinkMode: 'USB' }),
      tx('Mode U Digitalker', 'FM', [435910000])],
    'SO-50': [tx('Mode V/U FM Voice Repeater', 'FM', [436795000], [145850000, null])] }
  // The first bird's pass across the sky: up in the north, round by the west, down in the south-west.
  const first = passes[0], n = 24
  const passTrack = Array.from({ length: n + 1 }, (_, k) => { const f = k / n, az = (370 - 160 * f) % 360; return [Math.round(first.aosUnix + f * (first.losUnix - first.aosUnix)), +az.toFixed(1), +(first.maxElDeg * Math.sin(Math.PI * f)).toFixed(1)] })
  return { view, passes, transmitters, first, passTrack }
}
/** The birds the station chases (its starred ones), the first of them the bird the pictures open. */
const SAT_CHASED = ['JAS-2 (FO-29)', 'SO-50', 'ISS (ZARYA)', 'RS-44 & BREEZE-KM R/B']
/** Memories: one net with a schedule and a reminder, and a repeater, in two groups. */
const MEMORIES = { version: 2, groups: [{ id: 'nets', name: 'HF Traffic & Ragchew Nets', order: 0 }, { id: 'local', name: 'VHF/UHF Calling & Simplex', order: 1 }],
  memories: [
    { id: 'm-net', name: 'Regional Traffic Net', kind: 'hfnet', rxMhz: 3.905, mode: 'LSB', groups: ['nets'], favorite: true, source: 'user',
      notes: 'Documentation fixture — not a real net.', net: { days: [1, 2, 3, 4, 5], utcTime: '23:30', alertEnabled: true, alertLeadMin: 10 } },
    { id: 'm-call', name: '2m calling', kind: 'simplex', rxMhz: 146.52, mode: 'FM', groups: ['local'], favorite: false, source: 'user' },
  ] }
/** The SSTV screen's channel list, read from the app's own plan (`sstv_band_plan` in tempo-app's bandplan.rs) so the
 *  picture's band pill names the channel the app would: the stub's empty plan reads every dial as "(custom)". */
async function sstvPlan() {
  const src = await readFile(join(UI, '..', 'crates', 'tempo-app', 'src', 'bandplan.rs'), 'utf8')
  const body = src.split('pub fn sstv_band_plan()')[1]?.split('\n}\n')[0] ?? ''
  const rows = [...body.matchAll(/\bch\("([^"]*)", "([^"]*)", ([\d.]+), "([^"]*)", "([^"]*)", "([^"]*)"\)/g)]
    .map(([, band, group, dial, mode, label, note]) => ({ band, group, dialMhz: Number(dial), mode, label, note, tx: true }))
  if (!rows.some((r) => r.dialMhz === 14.23 && r.mode === 'USB')) throw new Error('manual-shots: no 14.230 USB row read from sstv_band_plan')
  return rows
}
const SSTV_PLAN = await sstvPlan()
/** The gallery's received pictures: what each one shows (drawn by `SSTV_ART` in the page) and how it arrived. */
const SSTV_GALLERY = [
  { art: 'scene', call: STATION.call, mode: 'PD-120', at: '14:09', fskId: null },
  { art: 'scene-noisy', call: 'K1ABC', mode: 'Scottie 1', at: '14:27', fskId: null },
  { art: 'scene', call: STATION.call, mode: 'Scottie 2', at: '14:41', fskId: null },
  { art: 'bars', call: `${STATION.call}  ${STATION.grid}`, mode: 'Scottie 1', at: '14:52', fskId: STATION.call },
]
/** Made-up SSTV pictures, drawn on a canvas in the page: a landscape (sky, sun, two hills), the same torn by noise, and
 *  colour bars over a grey ramp. A call plate at the bottom left, white on black, as a sender's ident would be. */
const SSTV_ART = `(kind, call, w = 320, h = 256) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d')
  if (kind === 'bars') {
    const cols = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0']
    cols.forEach((col, i) => { x.fillStyle = col; x.fillRect(Math.round(i * w / 7), 0, Math.ceil(w / 7), h * 0.72) })
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff'); x.fillStyle = g; x.fillRect(0, h * 0.72, w, h * 0.14)
    x.fillStyle = '#111'; x.fillRect(0, h * 0.86, w, h * 0.14)
    x.fillStyle = '#fff'; x.font = 'bold ' + Math.round(h * 0.07) + 'px monospace'; x.textBaseline = 'middle'; x.fillText(call, w * 0.03, h * 0.93)
    return c.toDataURL('image/png')
  }
  const sky = x.createLinearGradient(0, 0, 0, h * 0.7); sky.addColorStop(0, '#1f3f8a'); sky.addColorStop(1, '#6f9fd0'); x.fillStyle = sky; x.fillRect(0, 0, w, h)
  x.fillStyle = '#ffe08a'; x.beginPath(); x.arc(w * 0.8, h * 0.2, h * 0.09, 0, 7); x.fill()
  x.fillStyle = '#35503f'; x.beginPath(); x.moveTo(0, h * 0.63); x.quadraticCurveTo(w * 0.5, h * 0.55, w, h * 0.66); x.lineTo(w, h); x.lineTo(0, h); x.fill()
  x.fillStyle = '#22382c'; x.beginPath(); x.moveTo(0, h * 0.8); x.quadraticCurveTo(w * 0.4, h * 0.68, w, h * 0.84); x.lineTo(w, h); x.lineTo(0, h); x.fill()
  if (kind === 'scene-noisy') { let s = 7; const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
    for (let i = 0; i < w * h / 9; i++) { x.fillStyle = 'rgba(255,255,255,' + (0.25 * r()).toFixed(2) + ')'; x.fillRect(r() * w, r() * h, 1.5, 1.5) } }
  if (call) { const f = Math.round(h * 0.085); x.font = 'bold ' + f + 'px monospace'; const tw = x.measureText(call).width, y = h * 0.95 - f * 1.4
    x.fillStyle = '#000'; x.fillRect(w * 0.02, y, tw + f * 0.6, f * 1.4); x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(call, w * 0.02 + f * 0.3, y + f * 0.7) }
  return c.toDataURL('image/png')
}`
/** A Tempo thread with a fixture station: two messages in, each with its SNR, audio frequency and dT, and two replies
 *  out, both acknowledged (the double tick). */
const THREAD_PEER = 'K1ABC'
function threadFixture() {
  const msg = (outbound, text, slot, over = {}) => ({ from: outbound ? STATION.call : THREAD_PEER, to: outbound ? THREAD_PEER : STATION.call, text, slot,
    directedToMe: !outbound, outbound, snr: null, freqHz: outbound ? 1500 : 1520, dtSec: null, tier: 'TempoFast', ...over })
  return [{ peer: THREAD_PEER, messages: [
    msg(false, 'GM, copying you fine on 40 m', 1, { snr: -11, dtSec: 0.2 }),
    msg(true, 'GM, solid here too. Antenna is a dipole at 10 m', 2, { delivered: true, attempts: 1 }),
    msg(false, 'Same here. Going to try 20 m after lunch - 73', 3, { snr: -9, dtSec: 0.1 }),
    msg(true, 'Sounds good, see you there. 73', 4, { delivered: true, attempts: 1 }),
  ] }]
}
/** What the RTTY and PSK decoders have printed: one station calling CQ, placeholder callsigns. */
const RTTY_TEXT = 'CQ CQ CQ DE K1ABC K1ABC K1ABC K\nCQ CQ CQ DE K1ABC K1ABC K1ABC K\n'
const PSK_TEXT = 'CQ CQ CQ de K1ABC K1ABC K1ABC\nCQ CQ CQ de K1ABC K1ABC K1ABC pse k\n'
/** A whole contact as each decoder prints it, a fixture station and the manual's own, with `faint` printed at low
 *  confidence (the decoder's doubt renders faint). */
const qsoText = (lines, faint) => { const text = lines.join('\n') + '\n', at = text.indexOf(faint)
  return { text, conf: Array.from(text, (_, i) => (i >= at && i < at + faint.length ? 20 : 100)) } }
const ME = STATION.call
const PSK_QSO = qsoText([`CQ CQ de K1ABC K1ABC pse k`, `K1ABC de ${ME} ${ME} kn`,
  `${ME} de K1ABC GM Alex, tnx for the call. UR 599 here in Salem. Name Pat. HOW copy? ${ME} de K1ABC kn`,
  `K1ABC de ${ME} R R tnx Pat, solid copy here. Name Alex, QTH Denver. K1ABC de ${ME} kn`], 'Name Pat. HOW copy')
const RTTY_QSO = qsoText([`CQ CQ CQ DE K1ABC K1ABC K1ABC K`, `K1ABC DE ${ME} ${ME} K`,
  `${ME} DE K1ABC GA OM TNX FER CALL UR 599 599 NAME PAT PAT QTH SALEM MA HW? ${ME} DE K1ABC K`,
  `K1ABC DE ${ME} R TNX PAT UR 599 599 NAME ALEX QTH DENVER CO 73 K1ABC DE ${ME} K`], 'NAME PAT PAT QTH')
/** Radio and timing fields a live station has, so nothing reads NaN. */
const RADIO_EXTRA = { nextSlotMs: 9000, timeSyncOk: true, clockOffsetMs: 0, rxLevel: 0.35, tuning: false, txWatchdog: false, decodeDepth: 3, qsoRecording: false, txEven: false, txCycleAuto: true, holdTxFreq: false, rigMode: 'USB', rigConfirmed: true, dtSec: 0.1 }
/** The stub's answers: a period of decodes every 15 s (four in all), a waterfall with the fixture stations' tones, a
 *  contact in progress when `manual-shots.qso` is set, and a new install when `manual-shots.fresh` is. */
function stub() {
  const { decodes, stations, base } = ftFixture()
  const aprs = aprsFixture()
  return `
const MS = (k: string) => localStorage.getItem('manual-shots.' + k) === '1'
Object.assign(snapshot.radio, ${JSON.stringify(RADIO_EXTRA)}, { slot: ${base + 3} }); snapshot.mode = 'qso'
snapshot.mycall = ${JSON.stringify(STATION.call)}; snapshot.mygrid = ${JSON.stringify(STATION.grid)}
if (localStorage.getItem('manual-shots.qso') === '1') { snapshot.qso = { state: 'AwaitRr73', dxcall: 'K1ABC', dxgrid: 'FN42', rxReport: -7, running: true, cqRunning: false, txNow: 'K1ABC ${STATION.call} R-07', txCount: 1 }; snapshot.radio.txEnabled = true }
const ALL_DECODES: any[] = ${JSON.stringify(decodes)}; const T0 = Date.now(); let shownG = -1
snapshot.stations = ${JSON.stringify(stations)}
export async function getSnapshot(): Promise<any> { const g = Math.floor((Date.now() - T0) / 15000); if (g !== shownG) { shownG = g; snapshot.recentDecodes = MS('tempo') ? TEMPO.decodes : ALL_DECODES.filter((d) => d.g <= g) } return { ...snapshot } }
export async function getSpectrumRow(): Promise<any> {
  const row = Array.from({ length: 512 }, () => 0.22 + 0.06 * Math.random())
  const t = Math.floor(Date.now() / 160)
  for (const [k, f] of ${JSON.stringify(stations.map((s) => s.freqHz))}.entries()) {
    if (Math.floor(Date.now() / 15000 + k) % 3 === 2) continue
    const tone = (t * 7 + k * 13) % 8
    const bin = Math.round(((f + tone * 6.25) / 4000) * 512)
    row[bin] = 0.55 + 0.05 * (k % 5); row[bin + 1] = 0.4
  }
  return { row, loHz: 0, hiHz: 4000, source: 'audio' }
}
export async function getSettings(): Promise<any> { return localStorage.getItem('manual-shots.fresh') === '1' ? { ...settingsFixture, setupWizardSeen: false }
  : MS('station') ? { ...settingsFixture, mycall: ${JSON.stringify(STATION.call)}, mygrid: ${JSON.stringify(STATION.grid)}, fdActive: MS('fd'), fdOperator: ${JSON.stringify(STATION.call)},
    ...(MS('fd') || MS('fdset') ? ${JSON.stringify(FD_ENTRY)} : {}),
    ...(MS('aprsis') ? { aprsIsEnabled: true, aprsIsRadiusKm: 150, aprsIsWatchCalls: ['K0ABC-9', 'VE7XYZ-9'] } : {}) } : settingsFixture }
// APRS: the fixture net as it stands (four on RF, one from the internet); with 'aprsrf' a 2 m radio on the channel in
// FM, decoding, and nothing from the internet; with 'aprshf' an HF radio that cannot reach the channel; with 'aprsis' the
// internet feed on and its forty stations alone.
const APRS_NET: any = MS('aprsis') ? ${JSON.stringify(aprsNetFixture())}
  : MS('aprsrf') ? { stations: ${JSON.stringify(aprs.stations.slice(0, 4))}, heard: ${JSON.stringify(aprs.heard.slice(0, 3))} } : ${JSON.stringify(aprs)}
export async function getAprsStations(): Promise<any> { return { ttlMin: 60, fadeAfterMin: 20, stations: APRS_NET.stations } }
export async function getAprsHeard(): Promise<any> { return APRS_NET.heard }
if (MS('aprsrf')) Object.assign(snapshot.radio, { dialMhz: 144.39, band: '2m', sideband: 'FM', rigMode: 'FM', operatingMode: 'FM', rxRangesMhz: [[0.03, 470]] })
if (MS('aprshf')) Object.assign(snapshot.radio, { dialMhz: 7.07, band: '40m', sideband: 'USB', rigMode: 'USB', rxRangesMhz: [[0.03, 54]] })
export async function getAprsHealth(): Promise<any> { const now = Math.floor(Date.now() / 1000)
  return { arm: 'auto', audioPeak: 0.2, lastAudioUnix: now, drains: 400, framesSeen: 21, framesDecoded: MS('aprshf') ? 0 : 21, lastDecodeUnix: now - 55, lastFrameSeenUnix: now - 55,
    framePeak: 0.2, maxFramePeak: 0.25, frameClippedSamples: 0, radioName: 'VHF radio', bandRadioCount: MS('aprsrf') ? 2 : 1 } }
export async function getAprsIsStatus(): Promise<any> { return MS('aprsis') ? ${JSON.stringify(APRS_IS)}
  : { enabled: false, connected: false, verified: false, packets: 0, lastPacketUnix: null, uplinkEnabled: false, uploaded: 0, gateRejected: 0, lastReject: null } }
if (MS('activating')) snapshot.activation = ${JSON.stringify(ACTIVATION)}
if (MS('fd')) snapshot.fieldDay = MS('fdsolo') ? ${JSON.stringify(fieldDaySoloFixture())} : ${JSON.stringify(fieldDayFixture())}
export async function fdClubLogNewest(): Promise<any> { return MS('fd') ? ${JSON.stringify(clubLogFixture())} : null }
export async function getNeedAlerts(): Promise<any> { return MS('needed') ? ${JSON.stringify(neededFixture())} : [] }
// Where each needed entity is, so the board and the alert can give a beam heading from the station's grid.
export async function getDxccEntityLocations(): Promise<any> { return MS('needed') ? [['South Georgia Island', -54.4, -36.6], ['Auckland & Campbell Is', -50.7, 166.1], ['Austral Islands', -23.4, -149.5],
  ['Canada', 56.1, -106.3], ['United States', 39.8, -98.6]] : [] }
const SAT: any = MS('sattrack') ? ${JSON.stringify(satFixture(-19))} : ${JSON.stringify(satFixture())}
export async function getSatellites(): Promise<any> { return MS('sats') ? SAT.view : ${JSON.stringify(null)} ?? { birds: [], passes: [], excluded: [] } }
export async function getSatPassNeeds(names: string[]): Promise<any> { return MS('sats') ? SAT.passes.filter((q: any) => (names ?? []).includes(q.name)) : [] }
export async function getSatDetail(name: string): Promise<any> { const pass = SAT.passes.find((q: any) => q.name === name) ?? null
  return { name, norad: pass?.norad ?? null, status: 'alive', transmitters: SAT.transmitters[name] ?? [], dataFetchedAt: ${CLOCK_UNIX - 86400}, transmittersCovered: true, elementAgeDays: 0.3, pass,
    passTrack: name === SAT.first.name ? SAT.passTrack : [], passRates: [] } }
// A pass being worked: the first bird's linear transponder held, both legs Doppler-corrected, the bird past its peak.
const SAT_TRACK = { name: SAT.first.name, state: 'tracking', mode: 'doppler-only', dopplerDownlink: true, dopplerUplink: true, uplinkOffer: 'none', uplinkOfferMap: null, uplinkRadio: 'Radio 1', uplinkRadioId: 1,
  azDeg: null, elDeg: null, aosAzDeg: SAT.first.aosAzDeg, maxElDeg: SAT.first.maxElDeg, satAzDeg: 263, satElDeg: 49, rangeKm: 1480, rangeRateKmS: 4.75, altKm: 1100, downlinkHz: 435856500, uplinkHz: 145942400,
  downlinkShiftHz: -6900, uplinkShiftHz: 2300, transponder: 'Mode V/U Linear Transponder', transponderIndex: 1, inverting: true, offsetHz: 6500, halfWidthHz: 50000, elementAgeDays: 0.3,
  elementEpochUnix: ${CLOCK_UNIX - 26000}, aosUnix: SAT.first.aosUnix, losUnix: SAT.first.losUnix }
export async function getSatTrackStatus(): Promise<any> { return MS('sattrack') ? SAT_TRACK : null }
export async function getSatTransponder(): Promise<any> { return MS('sattrack') ? { name: SAT.first.name, index: 1, description: 'Mode V/U Linear Transponder', binding: { radioId: 1, radioName: 'Radio 1', band: '70cm', fm: false } } : null }
if (MS('sattrack')) Object.assign(snapshot.radio, { dialMhz: 435.8565, band: '70cm', sideband: 'USB', rigMode: 'USB' })
export async function getAllSpots(): Promise<any> { return MS('spots') ? ${JSON.stringify(spotsFixture())} : [] }
// Repeaters: no saved channel lists and nothing wrong with their file; a search answers the fixture machines.
export async function radioprogListProjects(): Promise<any> { return [] }
export async function radioprogFileNotice(): Promise<any> { return null }
export async function radioprogSaveProject(): Promise<any> { return undefined }
export async function repeaterSearch(): Promise<any> { return { lists: [{ source: 'hearham', fetchedUtc: ${CLOCK_UNIX - 3600}, stale: false }], coverageGap: null, missingStates: [], rsgbUnavailable: false, rsgbBeyond: [],
  rows: ${JSON.stringify(repeaterFixture())} } }
// Awards and Journey on the made-up log ('awards'), the weekly streak switched on with 'streak'.
// The Official Awards tab's other reads, each an empty answer of its own shape (the generated default crashes the tab).
export async function getConfirmationDiagnostics(): Promise<any> { return { diagnoses: [], buckets: [], oneAway: [], waitingOnPartner: 0, pendingLag: 0 } }
export async function getCustomAwards(): Promise<any> { return { awards: [], progress: [] } }
export async function getDxccChart(): Promise<any> { return { bands: [], rows: [] } }
export async function getWhatToQsl(): Promise<any> { return [] }
export async function getPotaActivator(): Promise<any> { return { calls: [], parks: [] } }
export async function getAwardStatus(award: string): Promise<any> { return { award, creditCode: '', worked: 0, confirmed: 0, submitted: 0, granted: 0, ready: [] } }
export async function getAwards(): Promise<any> { return MS('awards') ? ${JSON.stringify(awardsFixture())} : { achievements: [] } }
export async function getJourney(): Promise<any> { return MS('streak') ? ${JSON.stringify(journeyFixture(31))} : MS('awards') ? ${JSON.stringify(journeyFixture())}
  : { level: 1, xp: 0, xpIntoLevel: 0, xpForLevel: 100, totalQsos: 0, nextMilestone: null, firsts: [], ladders: [], collections: [], feats: [], bests: [], streak: { enabled: false, weeks: 0, activeThisWeek: false } } }
// DXpeditions: the propagation snapshot carries only the expedition board, and the path sweep its windows.
const DXPED: any = ${JSON.stringify(dxpedFixture())}
export async function getPropagation(): Promise<any> { return MS('dxped') ? DXPED.snap : null }
export async function getDxpedWindows(): Promise<any> { return MS('dxped') ? DXPED.windows : [] }
// Tempo: 40 m in a Tempo tier, its own stations and decodes, and the thread the page asks for already open.
const TEMPO: any = ${JSON.stringify(tempoFixture(base))}
if (MS('tempo')) { Object.assign(snapshot.radio, { dialMhz: 7.043, band: '40m' }); Object.assign(snapshot.link, { tier: 'TempoFast', snrDb: -11, freqHz: 1520 }); snapshot.stations = TEMPO.stations
  snapshot.conversations = MS('tempo-waiting') ? TEMPO.waiting : MS('tempo-sending') ? TEMPO.sending : TEMPO.done; snapshot.activePeer = snapshot.conversations[0].peer }
export async function selectPeer(peer: string | null): Promise<any> { snapshot.activePeer = peer; return { ...snapshot } }
export async function getOtaSpots(program: string): Promise<any> { return MS('pota') && program === 'POTA' ? ${JSON.stringify(potaFixture())} : [] }
export async function getActivation(): Promise<any> { return MS('activating') ? ${JSON.stringify(ACTIVATION)} : { program: null, reference: null, qsoCount: 0 } }
const STATS: any = ${JSON.stringify(statsFixture())}
export async function askLog(q: any): Promise<any> { if (MS('activating') && q?.kind === 'page' && q.query?.filter?.myRef) return { rows: ${JSON.stringify(ACTIVATION_LOG)}, total: 27 }
  if (MS('stats') && q?.kind === 'statistics') return STATS.statistics
  throw new Error('no log') }
export async function getLogStats(): Promise<any> { if (MS('stats')) return STATS.geography; throw new Error('no log') }
// The timeline: buckets ending with the page's own hour, day or month, three modes with a made-up count in each.
export async function getLogTimeline(range: string): Promise<any> {
  const n = range === 'pastDay' ? 24 : range === 'past30Days' ? 30 : 12, now = new Date()
  const edge = (i: number) => range === 'pastYear' ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1) + i, 1) / 1000
    : (Math.floor(now.getTime() / 1000 / (range === 'pastDay' ? 3600 : 86400)) - (n - 1) + i) * (range === 'pastDay' ? 3600 : 86400)
  let seed = 7 + n
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const line = (label: string, top: number) => ({ label, counts: Array.from({ length: n }, (_, i) => Math.round(top * (0.25 + 0.75 * rnd()) * (i % 7 > 4 ? 1.6 : 1))) })
  const scale = range === 'pastDay' ? 1 : range === 'past30Days' ? 2 : 9
  return { edges: Array.from({ length: n + 1 }, (_, i) => edge(i)), modes: [line('FT8', 5 * scale), line('SSB', 2 * scale), line('CW', 1.4 * scale)] }
}
export async function parksCount(): Promise<any> { return MS('pota') ? 90000 : 0 }
export async function huntedParksCount(): Promise<any> { return MS('pota') ? 312 : 0 }
// RTTY and PSK with a station printing: a CQ in the transcript (the sequencer's Answer offers its call), the AFC
// settled a few hertz off, and the tuning scope's crossed ellipses.
const RTTY_TEXT = ${JSON.stringify(RTTY_TEXT)}
const RTTY_QSO = ${JSON.stringify(RTTY_QSO)}
export async function getRttyState(): Promise<any> { return MS('rtty-qso') ? { ...rtty, text: RTTY_QSO.text, charConf: RTTY_QSO.conf, afcHz: -12, afcLocked: true }
  : MS('rtty') ? { ...rtty, text: RTTY_TEXT, charConf: Array.from(RTTY_TEXT, () => 100), afcHz: 4, afcLocked: true, auto: true, heardCq: 'K1ABC' } : rtty }
let scopeSeq = 0
export async function getRttyScope(): Promise<any> {
  if (!MS('rtty')) return { live: false, seq: 0, peak: 0, xy: [], offsetHz: null }
  const xy: number[] = []
  for (let i = 0; i < 96; i++) { const a = (i / 96) * 2 * Math.PI, mark = i % 2 === 0
    const x = mark ? 127 * Math.cos(a) : 14 * Math.cos(a), y = mark ? 12 * Math.sin(a) : 120 * Math.sin(a); xy.push(Math.round(x), Math.round(y)) }
  return { live: true, seq: ++scopeSeq, peak: 0.4, xy, offsetHz: -18 }
}
const PSK_TEXT = ${JSON.stringify(PSK_TEXT)}
const PSK_QSO = ${JSON.stringify(PSK_QSO)}
export async function getPskState(): Promise<any> { return MS('psk-qso') ? { ...psk, text: PSK_QSO.text, charConf: PSK_QSO.conf, afcHz: -4, signal: true } : MS('psk') ? { ...psk, text: PSK_TEXT, charConf: Array.from(PSK_TEXT, () => 100), afcHz: -5, signal: true, latched: MS('psk-latched') } : psk }
// Continuous TX latched: each typed character is taken and the latch stays up.
export async function pskType(): Promise<any> { return getPskState() }
// Parked on the 20 m SSTV calling channel, where every gallery card was received; or on the ISS downlink, in FM.
if (MS('sstv')) snapshot.radio.dialMhz = 14.23
if (MS('iss')) Object.assign(snapshot.radio, { dialMhz: 145.8, band: '2m', sideband: 'FM', rigMode: 'FM', operatingMode: 'FM' })
// The setup wizard's health strip: a station that works (TX switched on), and one with nothing connected.
if (MS('health-ok')) Object.assign(snapshot.radio, { catOk: true, rxLevel: 0.004, txEnabled: true })
if (MS('health-bad')) Object.assign(snapshot.radio, { catOk: false, catDetail: 'no reply from the radio', rxLevel: 0, audioError: 'no input device', txEnabled: false })
export async function getLicensedBandPlan(mode: string): Promise<any> { return (MS('sstv') || MS('iss')) && mode === 'sstv' ? ${JSON.stringify(SSTV_PLAN)} : [] }
const SSTV_HEALTH = { armed: true, audioPeak: 0.3, drains: 400, visSeen: 4, lastVisUnix: ${CLOCK_UNIX - 160}, unknownVis: 0, lastUnknownVisCode: null,
  lastUnknownVisUnix: null, images: 4, lastImageUnix: ${CLOCK_UNIX - 71}, transmitting: false }
export async function getSstvState(): Promise<any> {
  if (!MS('sstv')) return { ...sstv, ...(globalThis as any).__sstvOver }
  // Audio stamped from the page's own clock on every read: a fixed stamp goes stale after 10 s and the screen then
  // reports that no audio reaches the decoder.
  const health = { ...SSTV_HEALTH, lastAudioUnix: Math.floor(Date.now() / 1000) }
  return { ...sstv, armed: true, health, gallery: ${JSON.stringify(SSTV_GALLERY.map((g, i) => ({ path: `sstv-${i}.png`, mode: g.mode, finishedUtc: `2026-11-28T${g.at}:00Z`, freqMhz: 14.23, lines: 256, fskId: g.fskId })).reverse())} }
}
if (MS('thread')) { snapshot.conversations = ${JSON.stringify(threadFixture())}; snapshot.activePeer = ${JSON.stringify(THREAD_PEER)} }
`
}

// ── page helpers ──
const ELEMENTS = 'button, [role=button], [role=tab], [role=menuitem], a, label, summary'
/** A real mouse click at the centre of the first visible control whose text (or aria-label) is `text`, else whose text
 *  starts with it. */
async function click(p, text, sel = ELEMENTS) {
  const at = await p.evaluate(`(() => { const want = ${JSON.stringify(text)}; const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
    const e = els.find((x) => x.textContent.trim() === want || x.getAttribute('aria-label') === want) ?? els.find((x) => x.textContent.trim().startsWith(want)); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!at) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  return true
}
/** A real mouse click at the centre of the first drawn element matching `sel`. */
async function clickAt(p, sel) {
  const at = await p.evaluate(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0 && r.height > 0); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
  if (!at) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  return true
}
const escape = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500) }
/** Until the page has drawn more than `min` characters of text. */
async function drawn(p, min = 200) {
  for (let i = 0; i < 90; i++) { await sleep(1000); if ((await p.evaluate('document.body.innerText.length').catch(() => 0)) > min) return }
  throw new Error('the page never drew')
}
/** The box of the first element matching `sel`. */
const boxOf = (p, sel) => p.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
/** The smallest ancestor of the element whose own text starts with `text` that is at least minW x minH. */
const paneOf = (p, text, minW, minH) => p.evaluate(`(() => { const want = ${JSON.stringify(text)}.toLowerCase(); let e = [...document.querySelectorAll('h1,h2,h3,h4,span,div,button,strong')].find((x) => x.children.length < 3 && x.textContent.trim().toLowerCase().startsWith(want) && x.getBoundingClientRect().width > 0); while (e) { const r = e.getBoundingClientRect(); if (r.width >= ${minW} && r.height >= ${minH}) return { x: r.left, y: r.top, width: r.width, height: r.height }; e = e.parentElement } return null })()`)
const pad = (r, n = 6) => r && { x: Math.max(0, r.x - n), y: Math.max(0, r.y - n), width: Math.min(SIZE.w - Math.max(0, r.x - n), r.width + 2 * n), height: Math.min(SIZE.h - Math.max(0, r.y - n), r.height + 2 * n) }
/** The pane whose title is `title`, from its top edge down `height` px (or the whole pane). */
const paneTop = (p, title, height) => p.evaluate(`(() => { const f = [...document.querySelectorAll('.pane-frame')].find((e) => e.getBoundingClientRect().width > 0 && e.querySelector('.pane-title')?.textContent.trim().toLowerCase() === ${JSON.stringify(title.toLowerCase())}); if (!f) return null
  const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, ${height ?? 9999}) } })()`)
/** The box round the first drawn element matching each of `sels` (a kept-alive screen's hidden twin has no box). */
const span = (p, ...sels) => p.evaluate(`(() => { const rs = ${JSON.stringify(sels)}.map((s) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0)); if (rs.some((r) => !r)) return null
  const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top)); return { x, y, width: Math.max(...rs.map((r) => r.right)) - x, height: Math.max(...rs.map((r) => r.bottom)) - y } })()`)
const dialogText = (p) => p.evaluate(`document.querySelector('.ui-dialog')?.innerText ?? ''`)

// ── the pages: each opens its own window(s) and writes its crops through `crop` ──
const PAGES = {
  operate: {
    about: 'FT8/FT4 as it opens (Roster board), its parts, the Boards menu, and the Classic board',
    files: ['operate-screen', 'shell-top-bar', 'operate-radio-line', 'operate-transmit-strip', 'operate-dock', 'operate-band-activity', 'operate-roster', 'operate-boards-menu', 'operate-classic'],
    async run({ open, crop }) {
      const p = await open('operate')
      await drawn(p); await sleep(52000) // four periods of decodes
      await crop(p, 'operate-screen', { x: 0, y: 0, width: SIZE.w, height: SIZE.h })
      await crop(p, 'shell-top-bar', { x: 0, y: 0, width: SIZE.w, height: 80 })
      const strip = await paneOf(p, 'Stop TX', 1700, 40)
      const dock = await paneOf(p, 'Generate Std Msgs', 1700, 40)
      await crop(p, 'operate-radio-line', strip && { x: 0, y: 80, width: SIZE.w, height: strip.y - 80 - 4 })
      await crop(p, 'operate-transmit-strip', pad(strip))
      await crop(p, 'operate-dock', pad(dock))
      await crop(p, 'operate-band-activity', pad(await paneOf(p, 'Band Activity', 500, 300)))
      await crop(p, 'operate-roster', pad(await paneOf(p, 'Call Roster', 500, 300)))
      await click(p, 'Boards ▾'); await sleep(900)
      const m = await boxOf(p, '.ui-menu')
      await crop(p, 'operate-boards-menu', m && { x: m.x - 330, y: 40, width: Math.min(SIZE.w - (m.x - 330), m.width + 660), height: m.y + m.height - 40 + 10 })
      await escape(p)
      await click(p, 'Classic'); await sleep(2500)
      const strip2 = await paneOf(p, 'Stop TX', 1700, 40), dock2 = await paneOf(p, 'Generate Std Msgs', 1700, 40)
      await crop(p, 'operate-classic', strip2 && dock2 && { x: 0, y: strip2.y + strip2.height + 2, width: SIZE.w, height: dock2.y - (strip2.y + strip2.height) - 4 })
      await p.close()
    },
  },
  'operate-qso': {
    about: 'FT8/FT4 with a contact in progress: the transmit strip and the dock',
    files: ['operate-qso-sequence', 'operate-dock-qso'],
    async run({ open, crop }) {
      const p = await open('operate', { 'manual-shots.qso': '1' })
      await drawn(p); await sleep(50000)
      await crop(p, 'operate-qso-sequence', pad(await paneOf(p, 'Stop TX', 1700, 40)))
      await crop(p, 'operate-dock-qso', pad(await paneOf(p, 'Generate Std Msgs', 1700, 40)))
      await p.close()
    },
  },
  welcome: {
    about: 'the welcome an install that ran the earlier layout sees once',
    files: ['shell-welcome'],
    async run({ open, crop, note }) {
      const p = await open('operate', { 'nexus.features.wizardSeen': '1' })
      await drawn(p); await sleep(4000)
      await click(p, 'Continue'); await sleep(1500)
      await crop(p, 'shell-welcome', pad(await boxOf(p, '.ui-dialog'), 0))
      note('welcomeText', await dialogText(p))
      await p.close()
    },
  },
  wizard: {
    about: 'the setup wizard on a new install, one picture per step',
    files: ['wizard-about-you', 'wizard-look', 'wizard-station', 'wizard-rig', 'wizard-log', 'wizard-layout', 'wizard-finish'],
    async run({ open, crop, note }) {
      // A new install: no storage at all but the theme, and settings that have never seen the wizard.
      const p = await open('operate', { 'manual-shots.fresh': '1' }, { fresh: true })
      await drawn(p, 50); await sleep(5000)
      await p.evaluate('globalThis.__DEFAULT_ARR = true; 1')
      const text = {}
      for (const [i, name] of this.files.entries()) {
        if (i === 0) { await click(p, 'Experienced'); await sleep(500) }
        text[name] = await dialogText(p)
        await crop(p, name, pad(await boxOf(p, '.ui-dialog'), 0))
        if (i < this.files.length - 1 && !(await click(p, 'Next'))) break
        await sleep(1500)
      }
      note('wizard', text)
      await p.close()
    },
  },
  aprs: {
    about: 'APRS round the station: the message list and the position beacon',
    files: ['aprs-messages', 'aprs-beacon-form'],
    async run({ open, crop }) {
      const p = await open('aprs', { 'manual-shots.station': '1' })
      await drawn(p); await sleep(8000)
      // The Messages pane down to its last message (the pane itself runs on to the dock).
      await crop(p, 'aprs-messages', await p.evaluate(`(() => { const l = document.querySelector('.aprs-messages'); const f = l?.closest('.pane-frame'); if (!f) return null
        const a = f.getBoundingClientRect(), b = l.getBoundingClientRect(); return { x: a.left, y: a.top, width: a.width, height: b.bottom - a.top + 10 } })()`))
      // The beacon line's fields, from its title to the path picker (Send beacon stands at the line's far right end).
      await crop(p, 'aprs-beacon-form', await p.evaluate(`(() => { const l = document.querySelector('.aprs-dock-beacon'); const f = l?.querySelector('.aprs-dock-fields'); if (!f) return null
        const a = l.getBoundingClientRect(), b = f.getBoundingClientRect(); return { x: a.left, y: a.top - 4, width: b.right - a.left + 10, height: a.height + 8 } })()`))
      await p.close()
    },
  },
  'aprs-radio': {
    about: 'APRS with a 2 m radio on the channel: the radio line with the decoder counting',
    files: ['aprs-rf-ready'],
    async run({ open, crop }) {
      const line = (p) => span(p, '.aprs-line-channel', '.aprs-line-tools')
      const p = await open('aprs', { 'manual-shots.station': '1', 'manual-shots.aprsrf': '1' })
      await drawn(p); await sleep(8000)
      await crop(p, 'aprs-rf-ready', pad(await line(p), 8))
      await p.close()
    },
  },
  'aprs-internet': {
    about: 'APRS with the internet feed on and no 2 m radio in the station: the screen, and the map\'s hover line on a station the feed reported',
    files: ['aprs-internet-feed', 'aprs-map-hover'],
    async run({ open, crop }) {
      const p = await open('aprs', { 'manual-shots.station': '1', 'manual-shots.aprshf': '1', 'manual-shots.aprsis': '1' })
      await drawn(p); await sleep(8000)
      await clickAt(p, '.aprs-map .ml-collapse'); await sleep(1500) // the Layers list folded, so the map shows whole
      // The screen under the shell's two rows: the radio line down to the panes' last row.
      const top = await span(p, '.aprs-line-channel', '.aprs-line-tools'), dock = await boxOf(p, '.aprs-dock-beacon')
      await crop(p, 'aprs-internet-feed', top && { x: 0, y: top.y - 10, width: SIZE.w, height: (dock ? dock.y - 44 : SIZE.h) - (top.y - 10) })
      // The pointer walked over the map until the hover line names the car.
      const map = await boxOf(p, '.aprs-map')
      let found = false
      for (let y = map.y + 60; y < map.y + map.height - 20 && !found; y += 10) for (let x = map.x + 20; x < map.x + map.width - 20 && !found; x += 10) {
        await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
        found = await p.evaluate(`(document.querySelector('.map-hover')?.textContent ?? '').includes('K0XYZ-9')`)
      }
      await sleep(600)
      await crop(p, 'aprs-map-hover', found ? pad(await span(p, '.map-hover'), 10) : null)
      await p.close()
    },
  },
  awards: {
    about: 'Awards on a made-up log: the Official Awards tab and its Sat VUCC card; the Journey tab\'s hero card, DX Marathon and Firsts, and the hero card with the weekly streak on',
    files: ['journey', 'awards-official', 'awards-sat-vucc', 'journey-streak'],
    async run({ open, crop }) {
      const hero = (p) => p.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.includes('Share') && e.getBoundingClientRect().width > 0); let e = b
        while (e && e.getBoundingClientRect().width < innerWidth * 0.9) e = e.parentElement; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
      let p = await open('awards', { 'manual-shots.station': '1', 'manual-shots.awards': '1' })
      await drawn(p); await sleep(5000)
      // The hero card and the row of panes under it, down to the foot of Firsts.
      const h = await hero(p), firsts = await p.evaluate(`(() => { const f = [...document.querySelectorAll('.pane-frame')].find((e) => e.getBoundingClientRect().width > 0 && e.querySelector('.pane-head')?.textContent.trim().toLowerCase().startsWith('firsts')); if (!f) return null
        const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
      await crop(p, 'journey', h && firsts && { x: h.x - 4, y: h.y - 4, width: h.width + 8, height: Math.min(firsts.y + firsts.height + 4, SIZE.h) - h.y + 4 })
      await click(p, 'Official Awards'); await sleep(3000)
      // From the award cards down to the foot of DXCC by band, the width of the tab.
      await crop(p, 'awards-official', await p.evaluate(`(() => { const c = document.querySelector('.aw-card'), b = document.querySelector('.aw-bands')?.closest('.aw-panel'), n = document.querySelector('.aw-needed')?.closest('.aw-panel'); if (!c || !b || !n) return null
        const a = c.getBoundingClientRect(), d = b.getBoundingClientRect(), e = n.getBoundingClientRect(); return { x: a.left - 16, y: a.top - 40, width: e.right - a.left + 32, height: d.bottom - a.top + 48 } })()`))
      await crop(p, 'awards-sat-vucc', pad(await p.evaluate(`(() => { const c = [...document.querySelectorAll('.aw-card')].find((e) => e.querySelector('.aw-k')?.textContent.trim().toLowerCase() === 'sat vucc'); if (!c) return null
        const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`), 8))
      await p.close()
      p = await open('awards', { 'manual-shots.station': '1', 'manual-shots.awards': '1', 'manual-shots.streak': '1' })
      await drawn(p); await sleep(5000)
      await crop(p, 'journey-streak', pad(await hero(p), 4))
      await p.close()
    },
  },
  dxped: {
    about: 'DXpeditions on made-up operations: the hero line and On the air now, the Coming up time line, and the detail panel with the chase and the wake-me alarm armed',
    files: ['dxpeditions-work-now', 'dxpeditions-calendar', 'dxpeditions-alarm'],
    async run({ open, crop }) {
      const p = await open('dxped', { 'manual-shots.station': '1', 'manual-shots.dxped': '1' })
      await drawn(p); await sleep(5000)
      const sec = (sel) => p.evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getBoundingClientRect().width > 0); if (!e) return null
        const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
      // The hero line and the On the air now pane under it (the pane's own width).
      const onAir = await sec('.dxped-onair'), hero = await p.evaluate(`(() => { const e = [...document.querySelectorAll('.section-bar')].find((x) => x.getBoundingClientRect().width > 0 && x.textContent.includes('on the air now')); return e ? e.getBoundingClientRect().top : null })()`)
      await crop(p, 'dxpeditions-work-now', onAir && hero != null && { x: onAir.x - 4, y: hero - 4, width: onAir.width + 8, height: onAir.y + onAir.height - hero + 8 })
      // Coming up, from its head to a little under its last bar.
      const coming = await sec('.dxped-coming'), last = (await sec('.dxped-coming .dxt-rows'))
      await crop(p, 'dxpeditions-calendar', coming && last && { x: coming.x - 4, y: coming.y - 4, width: coming.width + 8, height: last.y + last.height - coming.y + 16 })
      // The detail panel of an operation whose window is hours off, with the star and the alarm on and the lead set to 30 minutes.
      await click(p, 'T32XYZ'); await sleep(600)
      await click(p, '☆ Chase'); await click(p, '⏰ Wake me before the window'); await sleep(500)
      await p.evaluate(`(() => { const s = [...document.querySelectorAll('select.cal-lead')].find((e) => e.getBoundingClientRect().width > 0); if (!s) return
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '30'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await sleep(800)
      const detail = await sec('.dxped-detail'), foot = await p.evaluate(`(() => { const d = [...document.querySelectorAll('.dxped-detail')].find((x) => x.getBoundingClientRect().width > 0)
        return d ? Math.max(...[...d.querySelectorAll('button, select')].map((b) => b.getBoundingClientRect().bottom)) : null })()`)
      await crop(p, 'dxpeditions-alarm', detail && foot && { x: detail.x - 4, y: detail.y - 4, width: detail.width + 8, height: foot - detail.y + 20 })
      await p.close()
    },
  },
  tempo: {
    about: 'Tempo on made-up stations: the workspace with a finished thread open, the three waiting states of an outbound message, and one bubble mid-send',
    files: ['tempo-workspace', 'tempo-queued', 'tempo-delivery-tick'],
    async run({ open, crop }) {
      const box = (p, sel, last) => p.evaluate(`(() => { const es = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getBoundingClientRect().width > 0), e = es[${last ? 'es.length - 1' : '0'}]; if (!e) return null
        const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
      let p = await open('chat', { 'manual-shots.station': '1', 'manual-shots.tempo': '1' })
      await drawn(p); await sleep(5000)
      // The whole screen under the shell's two rows.
      const head = await box(p, '.board-head')
      await crop(p, 'tempo-workspace', head && { x: 0, y: head.y - 6, width: SIZE.w, height: SIZE.h - head.y + 6 })
      await p.close()
      p = await open('chat', { 'manual-shots.station': '1', 'manual-shots.tempo': '1', 'manual-shots.tempo-waiting': '1' })
      await drawn(p); await sleep(4000)
      // The thread from its header to its last bubble.
      const top = await box(p, '.conversation'), last = await box(p, '.conversation .bubble-row', true)
      await crop(p, 'tempo-queued', top && last && { x: top.x - 4, y: top.y - 4, width: top.width + 8, height: last.y + last.height - top.y + 20 })
      await p.close()
      p = await open('chat', { 'manual-shots.station': '1', 'manual-shots.tempo': '1', 'manual-shots.tempo-sending': '1' })
      await drawn(p); await sleep(4000)
      await crop(p, 'tempo-delivery-tick', pad(await box(p, '.conversation .bubble'), 14))
      await p.close()
    },
  },
  contest: {
    about: 'the Contest screen at Field Day, this laptop a position in a club event: the club board',
    files: ['fieldday-club-board'],
    async run({ open, crop }) {
      const p = await open('fieldDay', { 'manual-shots.station': '1', 'manual-shots.fd': '1' })
      await drawn(p); await sleep(6000)
      // From the club line to the board's last position.
      await crop(p, 'fieldday-club-board', await p.evaluate(`(() => { const c = document.querySelector('[aria-label="Club sync"]'); if (!c) return null
        const log = [...c.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Club log')?.getBoundingClientRect(); if (!log) return null
        const a = c.getBoundingClientRect(); return { x: a.left, y: a.top, width: a.width, height: log.top - a.top - 2 } })()`))
      await p.close()
    },
  },
  'contest-score': {
    about: 'the Contest screen at Field Day, worked alone: the header, the score line and the sections board',
    files: ['fieldday-scoreboard'],
    async run({ open, crop }) {
      const p = await open('fieldDay', { 'manual-shots.station': '1', 'manual-shots.fd': '1', 'manual-shots.fdsolo': '1' })
      await drawn(p); await sleep(6000)
      await click(p, 'Got it'); await sleep(800)
      // From the Field Day line (class, section, Running / S&P) to the foot of the sections board.
      await crop(p, 'fieldday-scoreboard', await p.evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === 'Worked sections board'); const h = document.querySelector('.fd-role-toggle'); if (!b || !h) return null
        b.scrollIntoView({ block: 'end' }); const a = h.getBoundingClientRect(), r = b.getBoundingClientRect(); return { x: r.left - 8, y: a.top - 12, width: r.width + 16, height: r.bottom - a.top + 20 } })()`))
      await p.close()
    },
  },
  'settings-contesting': {
    about: 'Settings, the Contesting tab: Field Day\'s own fields, and Club Sync down to Find club events',
    files: ['settings-field-day', 'settings-club-sync'],
    async run({ open, crop }) {
      const p = await open('settings', { 'manual-shots.station': '1', 'manual-shots.fdset': '1' })
      await drawn(p); await sleep(3000)
      await click(p, 'Contesting', '.settings-tabs [role=tab]'); await sleep(2500)
      const section = async (id) => { await p.evaluate(`document.querySelector('#${id}')?.scrollIntoView({ block: 'center' }); 1`); await sleep(1200); return boxOf(p, '#' + id) }
      await crop(p, 'settings-field-day', pad(await section('settings-field-day')))
      // The club section's hosting and joining half; the spectator scoreboard under it has a picture of its own.
      const club = await section('settings-field-day-club')
      const find = await p.evaluate(`(() => { const b = [...document.querySelectorAll('#settings-field-day-club button')].find((e) => e.textContent.trim() === 'Find club events')?.getBoundingClientRect(); return b ? b.bottom : null })()`)
      await crop(p, 'settings-club-sync', club && find && { x: club.x - 6, y: club.y - 6, width: club.width + 12, height: find - club.y + 9 })
      await p.close()
    },
  },
  rtty: {
    about: 'RTTY with a station printing and Auto on: the Decoded Text pane head, the tuning scope, and the sequencer in the transmit strip',
    files: ['rtty-decoder-armed', 'rtty-tuning-scope', 'rtty-auto-sequencer'],
    async run({ open, crop }) {
      const p = await open('rtty', { 'manual-shots.station': '1', 'manual-shots.rtty': '1' })
      await drawn(p); await sleep(7000)
      await crop(p, 'rtty-decoder-armed', await paneTop(p, 'Decoded Text', 108))
      await crop(p, 'rtty-tuning-scope', pad(await span(p, '.rtty-tuning-cell'), 4))
      // Auto, Run CQ and Answer, the state beside them, and the sequencer's Esc Abort.
      await crop(p, 'rtty-auto-sequencer', pad(await span(p, '.rtty-seq-arm', '.rtty-auto-stop'), 8))
      await p.close()
    },
  },
  psk: {
    about: 'PSK with a station printing: the Decoded Text pane head, and the dock\'s macros and compose line',
    files: ['psk-decoder', 'psk-tx-dock'],
    async run({ open, crop }) {
      const p = await open('psk', { 'manual-shots.station': '1', 'manual-shots.psk': '1' })
      await drawn(p); await sleep(7000)
      await crop(p, 'psk-decoder', await paneTop(p, 'Decoded Text', 112))
      // The dock from its first macro to the Esc Stop key (the log line stands to the right of it).
      const dock = await span(p, '.cockpit-txdock'), keep = await span(p, '.cockpit-txdock-keep')
      await crop(p, 'psk-tx-dock', dock && keep && { x: dock.x, y: dock.y, width: keep.x + keep.width - dock.x + 8, height: dock.height })
      await p.close()
    },
  },
  'rtty-qso': {
    about: 'RTTY copying a whole contact with a station, part of one line printed at low confidence',
    files: ['rtty-copy'],
    async run({ open, crop }) {
      const p = await open('rtty', { 'manual-shots.station': '1', 'manual-shots.rtty-qso': '1' })
      await drawn(p); await sleep(5000)
      await crop(p, 'rtty-copy', await paneTop(p, 'Decoded Text', 160))
      await p.close()
    },
  },
  'psk-qso': {
    about: 'PSK netted on a station and copying a whole contact, part of one line printed at low confidence',
    files: ['psk-decode-netted'],
    async run({ open, crop }) {
      const p = await open('psk', { 'manual-shots.station': '1', 'manual-shots.psk-qso': '1' })
      await drawn(p); await sleep(5000)
      await crop(p, 'psk-decode-netted', await paneTop(p, 'Decoded Text', 164))
      await p.close()
    },
  },
  'psk-latched': {
    about: 'PSK with continuous TX on the air: the compose line part-way through a sentence to a station',
    files: ['psk-continuous-typing'],
    async run({ open, crop }) {
      const p = await open('psk', { 'manual-shots.station': '1', 'manual-shots.psk': '1', 'manual-shots.psk-latched': '1' })
      await drawn(p); await sleep(4000)
      // Typed key by key: while latched the field takes only typed characters (each goes on the air as it is made).
      await p.evaluate(`(() => { const e = [...document.querySelectorAll('.cw-send input.cw-type')].find((x) => x.getBoundingClientRect().width > 0); e?.focus(); return !!e })()`)
      for (const ch of `K1ABC de ${STATION.call} tnx fer the call - rig here is 25 W to an EFHW at 9 m and the`) {
        for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', type === 'keyDown' ? { type, key: ch, text: ch } : { type, key: ch })
      }
      await sleep(1000)
      // The send row: their call, the compose line, Send, the TX latch reading On air, and Esc Stop.
      // Two px above and below, so the macro keys over the row stay out of the picture.
      const row = await span(p, '.cw-send input', '.psk-stop')
      await crop(p, 'psk-continuous-typing', row && { x: row.x - 6, y: row.y - 2, width: row.width + 12, height: row.height + 4 })
      await p.close()
    },
  },
  satellites: {
    about: 'Satellites with four birds chased: the schedule, an alarm armed, a bird\'s pass, and its transponders',
    files: ['satellites-schedule', 'satellites-pass-alarm', 'satellites-pass-column', 'satellite-transponders'],
    async run({ open, crop }) {
      const p = await open('sats', { 'manual-shots.station': '1', 'manual-shots.sats': '1', 'nexus.sats.chasing': JSON.stringify(SAT_CHASED), 'nexus.sats.alarms': JSON.stringify({ [SAT_CHASED[0]]: { leadMin: 15 } }) })
      await drawn(p); await sleep(7000)
      await click(p, SAT_CHASED[0], '.sat-pick'); await sleep(4000)
      // The planning column from its head to the schedule's last row.
      await crop(p, 'satellites-schedule', await p.evaluate(`(() => { const l = [...document.querySelectorAll('.sats-lead')].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0); const rows = [...document.querySelectorAll('.sats-sched-scroll tr')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        return l && rows.length ? { x: l.left, y: l.top, width: l.width, height: rows.at(-1).bottom - l.top + 10 } : null })()`))
      // The pass box: the bird's line, the sky dome and the globe, the timeline, and what the pass could earn.
      await crop(p, 'satellites-pass-column', await p.evaluate(`(() => { const b = [...document.querySelectorAll('.sats-pass-box')].find((e) => e.getBoundingClientRect().width > 0); if (!b) return null
        const r = b.getBoundingClientRect(); const low = Math.max(...[...b.parentElement.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0 && q.top < r.bottom + 60).map((q) => q.bottom))
        return { x: r.left - 8, y: r.top - 6, width: r.width + 16, height: low - r.top + 16 } })()`))
      // The transponder chooser (the second cell of the radio box).
      await crop(p, 'satellite-transponders', pad(await p.evaluate(`(() => { const c = [...document.querySelectorAll('.sats-radio-cell')].filter((e) => e.getBoundingClientRect().width > 0).at(-1); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`), 8))
      // The schedule's right-hand columns (the table scrolls sideways in its column): the head and the first two passes.
      await crop(p, 'satellites-pass-alarm', await p.evaluate(`(() => { const s = [...document.querySelectorAll('.sats-sched-scroll')].find((e) => e.getBoundingClientRect().width > 0); if (!s) return null; s.scrollLeft = s.scrollWidth
        const rows = [...s.querySelectorAll('tr')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0); const el = [...s.querySelectorAll('th')].find((e) => /Max/.test(e.textContent))?.getBoundingClientRect(); const box = s.getBoundingClientRect()
        return rows.length > 2 && el ? { x: el.left - 4, y: rows[0].top - 2, width: box.right - el.left + 4, height: rows[2].bottom - rows[0].top + 6 } : null })()`))
      await p.close()
    },
  },
  'satellites-pass': {
    about: 'Satellites while a pass is worked on a linear transponder: the Frequencies and Transponder box, the Radio and Dial lines, and the log strip',
    files: ['satellites-doppler-passband', 'satellites-radio-pin', 'satellites-lock-on', 'satellites-log-qso'],
    async run({ open, crop }) {
      const p = await open('sats', { 'manual-shots.station': '1', 'manual-shots.sats': '1', 'manual-shots.sattrack': '1', 'nexus.sats.chasing': JSON.stringify(SAT_CHASED) })
      await drawn(p); await sleep(7000)
      await click(p, SAT_CHASED[0], '.sat-pick'); await sleep(4000)
      await crop(p, 'satellites-doppler-passband', pad(await span(p, '.sats-radio'), 10))
      // One line of the readiness rail: the box's width, the height of the control that line carries.
      const line = (label) => p.evaluate(`(() => { const bar = [...document.querySelectorAll('.sats-armbar')].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0)
        const b = [...document.querySelectorAll('.sats-armbar button')].find((e) => e.getBoundingClientRect().width > 0 && e.textContent.trim().endsWith(${JSON.stringify(label)}))?.getBoundingClientRect()
        return bar && b ? { x: bar.left - 4, y: b.top - 2, width: bar.width + 8, height: b.height + 4 } : null })()`)
      await crop(p, 'satellites-radio-pin', await line('pin this radio'))
      await crop(p, 'satellites-lock-on', await line('Lock on'))
      // The log strip's panel, with the line under its Log button: the dial it names is the downlink the pass holds.
      await crop(p, 'satellites-log-qso', await p.evaluate(`(() => { let e = [...document.querySelectorAll('.sats-log')].find((x) => x.getBoundingClientRect().width > 0); if (!e) return null; while (e.parentElement && !e.classList.contains('panel')) e = e.parentElement
        const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`))
      await p.close()
    },
  },
  memories: {
    about: 'Memories: a net open in the editor',
    files: ['memories-net-editor'],
    async run({ open, crop }) {
      const p = await open('memories', { 'manual-shots.station': '1', 'nexus.memory.bank.v2': JSON.stringify(MEMORIES) })
      await drawn(p); await sleep(4000)
      await click(p, '✎'); await sleep(1500)
      // The net's row and its editor, down to Done.
      await crop(p, 'memories-net-editor', await p.evaluate(`(() => { const e = document.querySelector('.mv-row-edit.active'); const d = document.querySelector('.mv-editor-done'); if (!e || !d) return null
        let row = e; while (row.parentElement && row.getBoundingClientRect().width < innerWidth * 0.5) row = row.parentElement
        const r = row.getBoundingClientRect(), b = d.getBoundingClientRect(); const x = r.left - 4
        return { x, y: r.top - 6, width: r.right - x + 8, height: b.bottom - r.top + 16 } })()`))
      await p.close()
    },
  },
  'memories-bank': {
    about: 'Memories filled from four starter packs: the Starter packs dialog, the bank in List view, and ＋ New in Grid view',
    files: ['memories-packs', 'memories-list', 'memories-new'],
    async run({ open, crop }) {
      const p = await open('memories', { 'manual-shots.station': '1' })
      await drawn(p); await sleep(4000)
      // The bank starts empty; four packs go in through the dialog's own buttons, so their groups and counts are the app's.
      await click(p, 'Packs'); await sleep(1500)
      for (const name of ['VHF/UHF Calling & Simplex', 'HF FT8 & FT4', 'Emergency & EmComm', 'HF Traffic & Ragchew Nets']) {
        await p.evaluate(`[...document.querySelectorAll('.mv-pack')].find((e) => e.querySelector('.mv-pack-name')?.textContent.trim() === ${JSON.stringify(name)})?.querySelector('button')?.click(); 1`)
        await sleep(600)
      }
      await sleep(7000) // the toasts gone
      await crop(p, 'memories-packs', pad(await boxOf(p, '.mv-packs'), 0))
      await escape(p)
      const section = () => p.evaluate(`(() => { const r = document.querySelector('.memories-view').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
      const s = await section()
      await crop(p, 'memories-list', s && { ...s, height: Math.min(s.height, 600) })
      await click(p, 'Grid'); await sleep(1000)
      await click(p, '+ New') || await click(p, '＋ New'); await sleep(1500)
      await crop(p, 'memories-new', await section())
      await p.close()
    },
  },
  needed: {
    about: 'the Needed board in its own window, its filter row open',
    files: ['needed-detached'],
    async run({ open, crop, app }) {
      const p = await open('needed', { 'manual-shots.station': '1', 'manual-shots.needed': '1' })
      await p.call('Page.navigate', { url: app.origin + '/?panel=needed' })
      await drawn(p, 100); await sleep(5000)
      await click(p, 'Filter'); await sleep(1500)
      await crop(p, 'needed-detached', await p.evaluate(`(() => { const rows = [...document.querySelectorAll('[role=row]')]; const last = rows.at(-1)?.getBoundingClientRect(); if (!last) return null
        return { x: 0, y: 0, width: innerWidth, height: last.bottom + 8 } })()`))
      await p.close()
    },
  },
  'needed-board': {
    about: 'the Needed board on the Hunt screen: its rows, its filter row open, and the alert a new one raises',
    files: ['needed-board', 'needed-filters', 'needed-new-one-alert'],
    async run({ open, crop }) {
      // The alert arrives as the app's own event would, a few seconds after the screen is up.
      const init = `;window.__TAURI__ = { event: { listen: async (name, cb) => { if (name === 'alert') setTimeout(() => cb({ payload: ${JSON.stringify(POUNCE)} }), 6000); return () => {} } } }`
      const p = await open('needed', { 'manual-shots.station': '1', 'manual-shots.needed': '1' }, { init })
      await drawn(p); await sleep(9000)
      await crop(p, 'needed-new-one-alert', pad(await span(p, '.pounce-banner'), 4))
      await click(p, '✕', '.pounce-close'); await sleep(800)
      // The pane from its header to its last row, and where its table starts.
      const board = () => p.evaluate(`(() => { const r = [...document.querySelectorAll('[role=row]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        const h = [...document.querySelectorAll('h1,h2,h3,h4,span,div,strong')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === 'needed now' && e.getBoundingClientRect().width > 0)?.getBoundingClientRect()
        if (r.length < 2 || !h) return null; const y = h.top - 12; return { x: r[0].left - 2, y, width: r[0].width + 4, head: r[0].top - y, height: r.at(-1).bottom - y + 8 } })()`)
      const b = await board()
      await crop(p, 'needed-board', b && { x: b.x, y: b.y, width: b.width, height: b.height })
      await click(p, 'Filter'); await sleep(1500)
      const f = await board()
      await crop(p, 'needed-filters', f && { x: f.x, y: f.y, width: f.width, height: f.head })
      await p.close()
    },
  },
  pota: {
    about: 'POTA / SOTA: the hunter with activators on the air, and the same with an activation of the station\'s own running',
    files: ['pota-hunter', 'pota-activation'],
    async run({ open, crop }) {
      for (const [file, extra] of [['pota-hunter', {}], ['pota-activation', { 'manual-shots.activating': '1' }]]) {
        const p = await open('pota', { 'manual-shots.station': '1', 'manual-shots.pota': '1', ...extra })
        await drawn(p); await sleep(7000)
        // The hunter's pane down to its last line. With an activation: the column beside it, from the activation's own
        // line down the Activation pane's first dozen contacts.
        await crop(p, file, await p.evaluate(`(() => { const drawn = (e) => e.getBoundingClientRect().width > 0
          if (${JSON.stringify(file)} === 'pota-activation') { const a = [...document.querySelectorAll('.act-pane')].find(drawn); let line = [...document.querySelectorAll('button, span, label, a')].find((e) => drawn(e) && e.children.length === 0 && e.textContent.trim() === 'Activation window')
            if (!a || !line) return null; const c = a.getBoundingClientRect(); while (line.parentElement && line.getBoundingClientRect().width < c.width - 40) line = line.parentElement
            const l = line.getBoundingClientRect(), x = Math.min(l.left, c.left) - 8; return { x, y: l.top - 8, width: Math.max(l.right, c.right) - x + 8, height: Math.min(c.bottom, l.top + 470) - l.top + 16 } }
          let pane = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'HUNT' && drawn(b)); if (!pane) return null
          while (pane.parentElement && pane.parentElement.getBoundingClientRect().width < 1100) pane = pane.parentElement
          const r = pane.getBoundingClientRect(); const leaves = [...pane.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0)
          return { x: r.left, y: r.top, width: r.width, height: Math.max(...leaves.map((q) => q.bottom)) - r.top + 12 } })()`))
        await p.close()
      }
    },
  },
  spots: {
    about: 'Spots as it opens on a busy band: the header, the filter row with its two starting filters counting what they hold back, and the first rows',
    files: ['spots-filters'],
    async run({ open, crop }) {
      const p = await open('spots', { 'manual-shots.station': '1', 'manual-shots.spots': '1' })
      await drawn(p); await sleep(6000)
      // The panel from its header down its first six rows.
      await crop(p, 'spots-filters', await p.evaluate(`(() => { const s = document.querySelector('.spots-panel'); const rows = [...(s?.querySelectorAll('.np-row') ?? [])].filter((e) => e.getBoundingClientRect().width > 0); if (rows.length < 7) return null
        const a = s.getBoundingClientRect(), b = rows[6].getBoundingClientRect(); return { x: a.left, y: a.top, width: a.width, height: b.bottom - a.top + 4 } })()`))
      await p.close()
    },
  },
  program: {
    about: 'Repeaters: the search card near the station and the results bar; then a search\'s results, and the channel list with one machine added',
    files: ['program-search', 'program-repeaters', 'program-channel-list'],
    async run({ open, crop }) {
      const p = await open('program', { 'manual-shots.station': '1', 'nexus.program.recents.v1': JSON.stringify([{ kind: 'grid', label: STATION.grid, ...HOME }]) })
      await drawn(p); await sleep(4000)
      await crop(p, 'program-search', await p.evaluate(`(() => { const q = document.querySelector('.rp-query'); const h = document.querySelector('.rp-found > header') ?? document.querySelector('.rp-found'); if (!q || !h) return null
        const a = q.getBoundingClientRect(), b = h.getBoundingClientRect(); return { x: a.left - 6, y: a.top - 6, width: a.width + 12, height: b.bottom - a.top + 12 } })()`))
      // A search: the results card with its map and list. Then the nearest machine added, and the channel list down to its row.
      await clickAt(p, '.rp-fetch'); await sleep(3000)
      await crop(p, 'program-repeaters', pad(await boxOf(p, '.rp-found'), 4))
      await clickAt(p, '.rp-row .rp-add'); await sleep(1500)
      await crop(p, 'program-channel-list', await p.evaluate(`(() => { const b = document.querySelector('.rp-builder'); const r = [...(b?.querySelectorAll('.rp-chan-rows > *') ?? [])].at(-1); if (!r) return null
        const a = b.getBoundingClientRect(), c = r.getBoundingClientRect(); return { x: a.left, y: a.top, width: a.width, height: c.bottom - a.top + 10 } })()`))
      await p.close()
    },
  },
  stats: {
    about: 'Statistics on a made-up log: the whole page, and the By band card',
    files: ['stats', 'stats-by-band'],
    async run({ open, crop }) {
      const p = await open('stats', { 'manual-shots.station': '1', 'manual-shots.stats': '1' })
      await drawn(p); await sleep(5000)
      await crop(p, 'stats', await boxOf(p, '.stats-page'))
      await crop(p, 'stats-by-band', pad(await paneTop(p, 'By band'), 4))
      await p.close()
    },
  },
  sstv: {
    about: 'SSTV: the screen with a gallery of made-up pictures, the gallery, and the Transmit pane with a picture loaded',
    files: ['sstv', 'sstv-gallery', 'sstv-composer'],
    async run({ open, crop, out }) {
      // The pictures first, drawn in a page of the app's own origin; then handed to the screen as the files its gallery names.
      const art = await open('operate', {})
      const imgs = {}
      for (const [i, g] of SSTV_GALLERY.entries()) imgs[`sstv-${i}.png`] = await art.evaluate(`(${SSTV_ART})(${JSON.stringify(g.art)}, ${JSON.stringify(g.call)})`)
      const source = await art.evaluate(`(${SSTV_ART})('scene', '', 1024, 768)`)
      await art.close()
      const file = join(out, 'landscape.png')
      await writeFile(file, Buffer.from(source.split(',')[1], 'base64'))
      const init = `;window.__TAURI__ = { core: { convertFileSrc: (p) => (${JSON.stringify(imgs)})[p] ?? null } }`
      const p = await open('sstv', { 'manual-shots.station': '1', 'manual-shots.sstv': '1' }, { init })
      await drawn(p); await sleep(8000)
      await crop(p, 'sstv', { x: 0, y: 0, width: SIZE.w, height: SIZE.h })
      // The Gallery pane down to its last card.
      await crop(p, 'sstv-gallery', await p.evaluate(`(() => { const f = [...document.querySelectorAll('.pane-frame')].find((e) => e.querySelector('.pane-title')?.textContent.trim() === 'Gallery'); if (!f) return null
        const g = f.getBoundingClientRect(); const inside = [...f.querySelectorAll('.pane-body *')].filter((e) => /^(IMG|CANVAS)$/.test(e.tagName) || (e.children.length === 0 && e.textContent.trim()))
          .map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        return { x: g.left, y: g.top, width: g.width, height: Math.max(...inside.map((r) => r.bottom)) - g.top + 12 } })()`))
      // A picture into the Transmit pane through its own file input: the pane burns the station's call into it.
      const { root } = await p.call('DOM.getDocument', { depth: -1 })
      const { nodeId } = await p.call('DOM.querySelector', { nodeId: root.nodeId, selector: '.sstv-tx-file input[type=file]' })
      await p.call('DOM.setFileInputFiles', { nodeId, files: [file] }); await sleep(3000)
      await crop(p, 'sstv-composer', await p.evaluate(`(() => { const f = [...document.querySelectorAll('.pane-frame')].find((e) => e.querySelector('.pane-title')?.textContent.trim() === 'Transmit'); if (!f) return null
        const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`))
      await p.close()
    },
  },
  'sstv-radio-line': {
    about: 'SSTV\'s radio line: the channel list open on the 20 m calling channel, and the line parked on the ISS downlink in FM',
    files: ['sstv-band-picker', 'sstv-iss-preset'],
    async run({ open, crop }) {
      const line = (p) => span(p, '.rl-band', '.rl-dial')
      let p = await open('sstv', { 'manual-shots.station': '1', 'manual-shots.sstv': '1' })
      await drawn(p); await sleep(6000)
      await clickAt(p, '.band-menu-trigger'); await sleep(1500)
      // The list the channel pick opens.
      await crop(p, 'sstv-band-picker', await p.evaluate(`(() => {
        const m = [...document.querySelectorAll('div, ul')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.width < 600 && /160 m/.test(e.textContent) && /70 cm/.test(e.textContent) }).at(-1); if (!m) return null
        const r = m.getBoundingClientRect(); return { x: r.left - 10, y: r.top - 12, width: r.width + 20, height: r.height + 22 } })()`))
      await p.close()
      p = await open('sstv', { 'manual-shots.station': '1', 'manual-shots.iss': '1' })
      await drawn(p); await sleep(6000)
      await crop(p, 'sstv-iss-preset', pad(await line(p), 8))
      await p.close()
    },
  },
  'wizard-health': {
    about: 'the setup wizard\'s rig step: the Setup health strip on a working station, and with nothing connected',
    files: ['wizard-setup-health-ok', 'wizard-setup-health-fail'],
    async run({ open, crop }) {
      for (const [file, flag] of [['wizard-setup-health-ok', 'health-ok'], ['wizard-setup-health-fail', 'health-bad']]) {
        const p = await open('operate', { 'manual-shots.fresh': '1', ['manual-shots.' + flag]: '1' }, { fresh: true })
        await drawn(p, 50); await sleep(5000)
        await p.evaluate('globalThis.__DEFAULT_ARR = true; 1')
        await click(p, 'Experienced'); await sleep(500)
        for (let i = 0; i < 3; i++) { await click(p, 'Next'); await sleep(1500) }
        await p.evaluate(`document.querySelector('.setup-health')?.scrollIntoView({ block: 'center' }); 1`); await sleep(1000)
        await crop(p, file, pad(await span(p, '.setup-health'), 6))
        await p.close()
      }
    },
  },
  journey: {
    about: 'the Journey share card, drawn by the app\'s own renderer for the station',
    files: ['journey-share-card'],
    async run({ open, out, shot }) {
      const p = await open('awards', { 'manual-shots.station': '1' })
      await drawn(p); await sleep(2000)
      const png = await p.evaluate(`(async () => { const { renderShareCard } = await import('/src/features/shareCard.ts'); const { t } = await import('/src/i18n/index.ts')
        return renderShareCard({ call: ${JSON.stringify(STATION.call)}, headline: t('journey.level', { level: 17 }), sub: t('journey.share.sub', { qsos: (1412).toLocaleString('en-US'), xp: (24180).toLocaleString('en-US') }),
          footer: t('journey.share.footer') }).toDataURL('image/png') })()`)
      await shot(p, 'journey-share-card', Buffer.from(png.split(',')[1], 'base64'))
      await p.close()
    },
  },
  'tempo-thread': {
    about: 'Tempo: a thread with a station, both replies acknowledged',
    files: ['tempo-delivered'],
    async run({ open, crop }) {
      const p = await open('chat', { 'manual-shots.station': '1', 'manual-shots.thread': '1' })
      await drawn(p); await sleep(6000)
      // The thread's header down to its last bubble.
      await crop(p, 'tempo-delivered', await p.evaluate(`(() => { const c = document.querySelector('.conversation.panel'), h = c?.querySelector('.conv-header')
        const last = [...(c?.querySelectorAll('.bubble') ?? [])].at(-1); if (!h || !last) return null
        const a = c.getBoundingClientRect(), t = h.getBoundingClientRect().top; return { x: a.left, y: t, width: a.width, height: last.getBoundingClientRect().bottom - t + 12 } })()`))
      await p.close()
    },
  },
}

const { values: args } = parseArgs({ options: { list: { type: 'boolean' }, page: { type: 'string' }, out: { type: 'string' } } })
if (args.list) {
  for (const [name, page] of Object.entries(PAGES)) console.log(`${name.padEnd(19)} ${page.about}\n${' '.repeat(20)}${page.files.map((f) => f + '.png').join(' ')}`)
  process.exit(0)
}
const chosen = args.page ? args.page.split(',').map((s) => s.trim()) : Object.keys(PAGES)
for (const n of chosen) if (!PAGES[n]) { console.error(`manual-shots: no page "${n}" (--list names them)`); process.exit(2) }
const OUT = resolve(args.out ?? join(tmpdir(), 'nexus-manual-shots'))
await mkdir(OUT, { recursive: true })

const manifest = { size: SIZE, clockStart: new Date(CLOCK_START).toISOString(), seed: SEED, pages: {} }
const missing = []
// No host but this machine's, and no TLS or secure socket at all.
const app = await startApp('manualshots', { stub: stub(), switches: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] })
// Why Chrome refused each request, by request: the page itself only ever sees "Failed to fetch".
const NET_CHECK = ['https://example.com/', 'http://example.com/']
const sent = new Map(), refused = new Map()
// A request keeps the address it was sent to: Chrome may upgrade plain http to https and redirect it under the same id.
app.browser.on('Network.requestWillBeSent', (q, sid) => { if (!sent.has(q.requestId) && NET_CHECK.includes(q.request.url)) sent.set(q.requestId, { url: q.request.url, sid }) })
app.browser.on('Network.loadingFailed', (q) => refused.set(q.requestId, q.blockedReason ? 'blocked' : q.errorText))
/** Each check address's refusal reason on this page, or REACHED. */
const reasons = (p) => Object.fromEntries(NET_CHECK.map((u) => {
  const ids = [...sent].filter(([, v]) => v.sid === p.sessionId && v.url === u).map(([id]) => id)
  return [u, ids.length ? ids.map((id) => refused.get(id) ?? 'REACHED').join(',') : 'not sent']
}))
try {
  for (const name of chosen) {
    const rec = manifest.pages[name] = { crops: {}, pinned: [] }
    /** A window on `route` with the app's defaults plus `storage`, its clock and noise pinned before it loads. */
    const open = async (route, storage = {}, { fresh = false, init = '' } = {}) => {
      const p = await app.openPage(route, SIZE, storage)
      await p.call('Network.enable', {})
      await p.call('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] })
      await p.call('Page.enable', {}) // without it the script below is accepted and never runs (measured)
      await p.call('Page.addScriptToEvaluateOnNewDocument', { source: INIT + init })
      await p.call('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
      await p.call('Emulation.setLocaleOverride', { locale: 'en-US' })
      // A new install keeps nothing but the look and this tool's own switches.
      if (fresh) await p.evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.locale', 'en'); localStorage.setItem('manual-shots.fresh', '1')
        ${Object.entries(storage).filter(([k]) => k.startsWith('manual-shots.')).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join('; ')}; 1`)
      await p.call('Page.reload', {})
      await sleep(500)
      return p
    }
    /** What the page actually ran with, checked: a capture at another scale, size or clock is refused. */
    const pinned = async (p) => {
      const m = await p.evaluate(`(async () => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, theme: document.documentElement.getAttribute('data-theme'),
        zoom: getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom').trim(), lang: document.documentElement.lang, now: new Date().toISOString(),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        network: (await Promise.all(${JSON.stringify(NET_CHECK)}.map((u) => fetch(u, { mode: 'no-cors', cache: 'no-store' }).then(() => 'REACHED ' + u, () => '')))).filter(Boolean).join(' ') || 'none',
        offOrigin: performance.getEntriesByType('resource').map((e) => e.name).filter((u) => !u.startsWith(location.origin) && !u.startsWith('data:') && !u.startsWith('blob:')) }))()`)
      await sleep(300)
      m.refused = reasons(p)
      rec.pinned.push(m)
      const bad = []
      if (m.w !== SIZE.w || m.h !== SIZE.h || m.dpr !== SIZE.scale) bad.push(`window ${m.w}x${m.h}@${m.dpr}`)
      if (m.theme !== 'dark') bad.push(`theme ${m.theme}`)
      if (m.zoom !== '1') bad.push(`UI scale ${m.zoom}`)
      if (m.tz !== 'UTC' || Math.abs(Date.parse(m.now) - CLOCK_START) > 15 * 60_000) bad.push(`clock ${m.now} ${m.tz}`)
      if (m.network !== 'none' || m.offOrigin.length) bad.push(`network: ${m.network} ${m.offOrigin.join(' ')}`)
      if (m.refused[NET_CHECK[0]] !== 'blocked') bad.push(`https not stopped by the block: ${m.refused[NET_CHECK[0]]}`)
      if (m.refused[NET_CHECK[1]] !== 'net::ERR_NAME_NOT_RESOLVED') bad.push(`http not stopped by the resolver: ${m.refused[NET_CHECK[1]]}`)
      if (bad.length) throw new Error(`manual-shots: ${name} did not run pinned: ${bad.join('; ')}`)
    }
    const checked = new WeakSet()
    const crop = async (p, file, r) => {
      if (!checked.has(p)) { await pinned(p); checked.add(p) }
      if (!r || r.width < 4 || r.height < 4) { console.log('MISSING', file, r); missing.push(file); return }
      const { data } = await p.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { ...r, scale: 1 } })
      await writeFile(join(OUT, file + '.png'), Buffer.from(data, 'base64'))
      rec.crops[file] = r
      console.log('shot', join(OUT, file + '.png'))
    }
    const note = (k, v) => { rec[k] = v }
    /** A picture the page drew itself (not a crop of the screen), checked as a crop is. */
    const shot = async (p, file, bytes) => {
      if (!checked.has(p)) { await pinned(p); checked.add(p) }
      await writeFile(join(OUT, file + '.png'), bytes)
      rec.crops[file] = 'drawn'
      console.log('shot', join(OUT, file + '.png'))
    }
    console.log(`── ${name}: ${PAGES[name].about}`)
    await PAGES[name].run({ open, crop, note, app, out: OUT, shot })
  }
} finally {
  await app.stop()
  await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
}
console.log(`manual-shots: ${Object.values(manifest.pages).reduce((n, r) => n + Object.keys(r.crops).length, 0)} pictures in ${OUT}` + (missing.length ? `; MISSING ${missing.join(', ')}` : ''))
process.exit(missing.length ? 1 : 0)
