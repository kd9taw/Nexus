// Gates for the amateur-satellite catalog mirror (scripts/gen-tles.mjs).
//
// The mirror is unattended CI that publishes to every install: a derivation
// bug here silently deletes birds from the list operators star from, and a
// hole in a sanity gate publishes it. So the DERIVATION is tested as a pure
// function over committed fixtures (scripts/fixtures/tles/), and every gate
// gets a payload that must fail it.
//
// Run: node --test scripts/gen-tles.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, cpSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  assemble,
  classifyTransmitter,
  dailyWeatherStatus,
  deriveAmateurCatalog,
  derivePictureSatellites,
  FIXTURE_LIMITS,
  PROD_LIMITS,
  GateError,
  noradField,
  parse3le,
  parseSatnogsTle,
} from './gen-tles.mjs'
import { scratchDir } from './scratch-dir.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = join(HERE, 'fixtures', 'tles')
const SCRIPT = join(HERE, 'gen-tles.mjs')

/// 2026-08-01T00:00:00Z — one day past the fixture corpus' fetch, so the
/// freshness gates see it exactly as a client would have, forever.
const NOW = 1_785_542_400

const read = (f) => readFileSync(join(FIX, f), 'utf8')

/// The status list as it arrived, and what the generator makes of it.
const WEATHER = read('celestrak-satcat-weather.json')
const STATUS = await dailyWeatherStatus(null, NOW, async () => WEATHER)

const sources = () => ({
  satellites: read('satnogs-satellites.json'),
  transmitters: read('satnogs-transmitters.json'),
  satnogsTle: read('satnogs-tle.json'),
  ctAmateur: read('celestrak-amateur.tle'),
  ctSatnogs: read('celestrak-satnogs.tle'),
  weatherStatus: STATUS,
})

const build = (over = {}) =>
  assemble({ ...sources(), now: NOW, limits: FIXTURE_LIMITS, ...over })

const derive = () =>
  deriveAmateurCatalog(
    JSON.parse(read('satnogs-satellites.json')),
    JSON.parse(read('satnogs-transmitters.json')),
    // The FIXED clock, never the wall one: the re-entry window is a clock
    // decision, and a fixture whose population drifts with the calendar is a
    // test that fails on a date instead of on a change.
    NOW,
  )

const noradOf = (line1) => Number(line1.slice(2, 7))

// --- the amateur derivation ------------------------------------------------

test('SO-50 survives even though every one of its transmitters says service "Unknown"', () => {
  // THE trap the research measured: `service == "Amateur"` alone loses the
  // single most-worked FM bird. Only the band predicate keeps it.
  const { birds } = derive()
  const so50 = birds.find((b) => b.norad === 27607)
  assert.ok(so50, 'SO-50 (27607) must be in the amateur population')
  assert.equal(so50.serviceAmateur, false, 'SatNOGS never calls it Amateur')
  assert.equal(so50.bandAmateur, true, '145.025 / 436.795 are amateur allocations')
})

test('a non-amateur observable with an out-of-band downlink is not amateur', () => {
  const { birds } = derive()
  assert.ok(!birds.some((b) => b.norad === 25338), 'NOAA 15 (137 MHz APT) must drop')
})

test('a dead satellite is LISTED as dead, and never carries elements', () => {
  // IO-117 / GREENCUBE: transmitter.alive lags reality, satellite.status moved
  // first, so satellite status is authoritative for `active`. The bird still
  // gets a catalog row: an operator who starred it must find out that it died,
  // not find the row gone.
  const { birds } = derive()
  const gc = birds.find((b) => b.norad === 53106)
  assert.ok(gc, 'GREENCUBE stays in the catalog')
  assert.equal(gc.status, 'dead')
  assert.equal(gc.active, false, 'nothing to publish elements for')
})

test('a live satellite whose transmitters are all silent is listed, marked silent', () => {
  const { birds } = derive()
  const ao85 = birds.find((b) => b.norad === 40967)
  assert.ok(ao85, 'AO-85 is alive and in orbit')
  assert.equal(ao85.status, 'alive')
  assert.equal(ao85.amateur, false, 'every one of its transmitters is dead')
  assert.equal(ao85.active, false)
})

test('a bird still on the pad is listed as pre-launch', () => {
  const { birds } = derive()
  const pre = birds.find((b) => b.norad === 98777)
  assert.ok(pre, 'a future bird is worth knowing about')
  assert.equal(pre.status, 'future')
  assert.equal(pre.active, false, 'nothing flies yet')
})

test('a RECENT re-entry keeps its row; an old one is history, not a catalog', () => {
  const { birds } = derive()
  assert.ok(birds.some((b) => b.norad === 50988), 'TEVEL-1 decayed 5 months ago')
  assert.ok(
    birds.some((b) => b.norad === 50989),
    'TEVEL-2 has no decay date yet — its record was edited last month',
  )
  assert.ok(!birds.some((b) => b.norad === 50987), 'TEVEL-0 decayed in 2019')
  assert.ok(!birds.some((b) => b.norad == null), 'no NORAD, no bird')
})

test('a bird whose launch failed is a known status: listed while recent, never in orbit', () => {
  // SatNOGS grew a fourth status, `launch failed`, in 2026-11 (Stork 6, lost
  // on LauncherOne 2023-01-09, its `decayed` stamped with the launch date).
  // It is upstream's verdict that the bird never reached orbit: KNOWN, so the
  // vocabulary gate lets the run publish, and NOT in orbit, so it can never
  // join the active tier however alive its transmitter record claims to be.
  // It ages out on the re-entry window, like the re-entry it effectively is.
  const sats = JSON.parse(read('satnogs-satellites.json'))
  const tx = JSON.parse(read('satnogs-transmitters.json'))
  const failed = (norad, decayed) => {
    sats.push({
      sat_id: 'FIXT' + norad,
      norad_cat_id: norad,
      norad_follow_id: null,
      name: 'FAILED-' + norad,
      names: '',
      status: 'launch failed',
      decayed,
      launched: decayed,
    })
    tx.push({
      uuid: 'TXFAILED' + norad,
      description: 'beacon',
      alive: true,
      type: 'Transmitter',
      mode: 'CW',
      service: 'Amateur',
      downlink_low: 435_100_000,
      norad_cat_id: norad,
      sat_id: 'FIXT' + norad,
    })
  }
  failed(99291, '2026-07-01T00:00:00Z') // a month before the fixture clock
  failed(99292, '2023-01-09T00:00:00Z') // Stork 6's own date — long gone

  const { birds } = deriveAmateurCatalog(sats, tx, NOW)
  const recent = birds.find((b) => b.norad === 99291)
  assert.ok(recent, 'a recent launch failure keeps its row, so a starred bird says what happened')
  assert.equal(recent.status, 'launch failed')
  assert.equal(recent.active, false, 'it never reached orbit — no elements, ever')
  assert.ok(!birds.some((b) => b.norad === 99292), 'a 2023 launch failure is history')

  const { manifest } = build({ satellites: JSON.stringify(sats), transmitters: JSON.stringify(tx) })
  const row = manifest.catalog.find((b) => b.norad === 99291)
  assert.equal(row.status, 'launch failed')
  assert.equal(row.src, undefined, 'listed without elements')

  // The gate itself still refuses a value nobody has classified.
  sats.push({ ...sats.at(-1), sat_id: 'FIXTX', norad_cat_id: 99293, status: 'operational' })
  assert.match(
    refuse(() => build({ satellites: JSON.stringify(sats), transmitters: JSON.stringify(tx) })).message,
    /status vocabulary moved: "operational" ×1/,
  )
})

test('a placeholder NORAD resolves to its follow id and appears exactly once', () => {
  // Marina: SatNOGS carries 98293 with norad_follow_id 69920; Celestrak
  // catalogues her as 69920. Joining on norad_cat_id alone doubles the bird.
  const { birds } = derive()
  const marina = birds.filter((b) => b.norad === 69920 || b.satnogsNorad === 98293)
  assert.equal(marina.length, 1, 'one bird, not a phantom plus a real one')
  assert.equal(marina[0].norad, 69920, 'the catalogued id is the identity')
  assert.equal(marina[0].satnogsNorad, 98293, 'SatNOGS is still asked under the placeholder')
})

test('the transmitter join falls back to NORAD when a record carries no sat_id', () => {
  const { birds } = derive()
  const ao7 = birds.find((b) => b.norad === 7530)
  assert.ok(ao7, 'AO-7 joins by norad_cat_id alone')
  assert.equal(ao7.bandAmateur, true, '29.502 MHz is the 10 m satellite segment')
})

// --- what an operator works the bird with ----------------------------------

test('a transmitter is classified by its TYPE, because mode cannot carry the class', () => {
  // The census that decides this (measured 2026-08-02 UTC over the live API):
  // 1100 ALIVE records are `Transmitter | FM` — FM-modulated telemetry
  // beacons — against 26 `Transceiver | FM`, which are the actual repeaters. A
  // mode-first rule publishes 1100 beacons as FM voice. `type` is 100%
  // populated and is the only field that answers "can I put a signal INTO
  // this": 0 of the 2788 alive `Transmitter` records carry an uplink.
  const t = (type, mode) => classifyTransmitter({ type, mode })
  assert.equal(t('Transmitter', 'FM'), 'beacon', 'an FM-modulated telemetry beacon is not a repeater')
  assert.equal(t('Transmitter', 'CW'), 'beacon')
  assert.equal(t('Transmitter', 'USB'), 'beacon', 'a downlink is not a transponder')
  assert.equal(t('Transceiver', 'FM'), 'fm', 'SO-50 / AO-91: uplink + downlink + FM voice')
  assert.equal(t('Transceiver', 'FMN'), 'fm', 'the other spelling SatNOGS uses')
  assert.equal(t('Transceiver', 'DSTAR'), 'fm')
  assert.equal(t('Transceiver', 'AFSK'), 'digital', 'the ISS APRS digipeater')
  assert.equal(t('Transceiver', 'FSK AX.100 Mode 5'), 'digital', 'GREENCUBE packet')
  assert.equal(t('Transceiver', 'GMSK'), 'digital')
  assert.equal(t('Transponder', 'USB'), 'linear', 'FO-29 / RS-44 / AO-73')
  assert.equal(t('Transponder', 'LSB'), 'linear', 'FO-82 files its downlink LSB')
  assert.equal(t('Transponder', 'CW'), 'linear', "AO-7's Mode A CW segment")
  assert.equal(t('Transponder', null), 'linear', "RS-44's record carries no mode at all")
  // Absent/unseen shapes are reported as unclassifiable, never guessed.
  assert.equal(t(undefined, 'FM'), null, 'no type, no class')
  assert.equal(t('Telescope', 'FM'), null, 'an upstream type this table has not seen')
})

test('a Transponder is LINEAR even when SatNOGS files its mode as FM', () => {
  // THE documented decision, pinned with the two counter-examples that force
  // it. Upstream is genuinely ambiguous here: 9 of the 30 alive Transponder
  // records say FM and 8 of those 9 describe an SSB or digimode segment of a
  // linear transponder. Reading `mode` would file the two widest linear
  // transponders in the sky as FM voice repeaters.
  const t = (mode, description) => classifyTransmitter({ type: 'Transponder', mode, description })
  assert.equal(t('FM', 'SSB Only Transpoder'), 'linear', 'QO-100 (43700), verbatim upstream')
  assert.equal(t('FM', 'Mode H/U - Linear Transponder'), 'linear', '98533, verbatim upstream')
  // The cost of the rule, stated out loud: the one genuine FM transponder in
  // the set reads linear too. It flies on 98533, which carries two real
  // linear transponders anyway, so the BIRD's classification is unchanged.
  assert.equal(t('FM', 'Mode V/U - FM Transponder'), 'linear')
  // `mode` IS trusted on a transponder for the narrower "does this leg carry
  // DATA" question — 0 of the 5 alive data-mode transponder records is wrong,
  // against 8 of 9 on the FM axis.
  assert.equal(t('BPSK', 'BPSK400 Middle Beacon'), 'digital', "QO-100's beacon segments")
  assert.equal(t('AFSK', 'Mode HF/U - Onboard SDR'), 'digital', '49402 is a data relay, not a passband')
})

test('an upstream type this build has never seen is NAMED in the job log', () => {
  // The drop is real and deliberate — nothing is guessed — but it must not be
  // silent: the bird keeps its row, its class set simply omits that leg, and
  // the only place that can ever say so is this run. A whole population
  // arriving under a new `type` would otherwise publish as "nothing to work
  // here" with a clean log.
  const { stats } = derive()
  // The corpus classifies whole — and this also pins the two exclusions: its
  // ORPHAN record carries no `type` AND no id to join on, so it reaches no
  // bird and is not a classification drop.
  assert.deepEqual(stats.unclassified, [], 'the fixture corpus classifies whole')

  const tx = JSON.parse(read('satnogs-transmitters.json'))
  const unseen = (uuid, type) => ({
    uuid,
    description: 'a shape this table has not met',
    alive: true,
    type,
    status: 'active',
    service: 'Amateur',
    downlink_low: 145900000,
    mode: 'FM',
    norad_cat_id: 7530, // an existing bird: the POPULATION must not move
  })
  const withUnseen = [...tx, unseen('FIXTX1', 'Repeater'), unseen('FIXTX2', 'Repeater')]
  // …and a DEAD one of the same shape, which must not cry wolf: a silent leg
  // contributes no class either way.
  withUnseen.push({ ...unseen('FIXTX3', 'Relay'), alive: false })

  const { birds, stats: loud } = deriveAmateurCatalog(
    JSON.parse(read('satnogs-satellites.json')),
    withUnseen,
    NOW,
  )
  assert.deepEqual(loud.unclassified, [['Repeater', 2]], 'named, counted, live only')
  assert.deepEqual(
    birds.find((b) => b.norad === 7530).classes,
    ['linear', 'beacon'],
    'the bird still publishes what IS classified — the unseen leg is omitted, not guessed',
  )

  const { log } = build({ transmitters: JSON.stringify(withUnseen) })
  const line = log.find((l) => l.startsWith('UNCLASSIFIED:'))
  assert.ok(line, `the run must say so — log was:\n${log.join('\n')}`)
  assert.match(line, /2 live amateur transmitter record\(s\)/)
  assert.match(line, /Repeater ×2/, 'the unseen value itself, so it can be looked up upstream')
  assert.ok(
    !build().log.some((l) => l.startsWith('UNCLASSIFIED:')),
    'and says nothing at all on a clean run',
  )
})

test('a bird carries the SET of classes its live transmitters add up to', () => {
  const { birds } = derive()
  const classes = (n) => birds.find((b) => b.norad === n)?.classes
  // AO-7: a Mode A linear transponder AND a CW beacon — the multi-class case
  // is not hypothetical, and a single "primary" label would delete half of it.
  assert.deepEqual(classes(7530), ['linear', 'beacon'])
  assert.deepEqual(classes(44909), ['linear'], 'RS-44, from a record with no mode at all')
  assert.deepEqual(classes(27607), ['fm', 'beacon'], 'SO-50: the repeater and its telemetry')
  assert.deepEqual(classes(43017), ['fm'], 'AO-91')
  assert.deepEqual(classes(25544), ['digital'], 'the ISS APRS digipeater')
  assert.deepEqual(classes(39444), ['beacon'], "AO-73's fixture record is telemetry only")
  // Emission order is fixed, so the published bytes do not churn.
  for (const b of birds) {
    assert.deepEqual(
      b.classes,
      ['linear', 'fm', 'digital', 'beacon'].filter((c) => b.classes.includes(c)),
      `${b.name} classes out of canonical order`,
    )
  }
})

test('a bird with nothing live left is classified EMPTY, never unclassified', () => {
  // The sentinel this design refuses: `[]` says "we looked, there is nothing
  // to work"; the field being ABSENT says "this payload predates the
  // classification". They must never collapse into one value — a client that
  // cannot tell them apart has to guess, which is the whole failure mode.
  const { birds } = derive()
  const ao85 = birds.find((b) => b.norad === 40967)
  assert.equal(ao85.amateur, false, 'alive in orbit, every transmitter dead')
  assert.deepEqual(ao85.classes, [], 'a real answer, and an empty one')
  // …and a DEAD bird still says what it was, from the transmitters that are
  // still marked live: the row exists so a ★ stays readable.
  assert.deepEqual(birds.find((b) => b.norad === 53106).classes, ['beacon'])
})

test('every catalog row carries its classes, with or without elements', () => {
  // Both row-emission sites must agree: the dedupe keeps whichever row it
  // prefers, so a field on only one of them is a field that vanishes at random.
  const { manifest } = build()
  for (const row of manifest.catalog) {
    assert.ok(Array.isArray(row.classes), `${row.name} (${row.norad}) has no classes`)
  }
  const withEls = manifest.catalog.find((r) => r.norad === 7530)
  assert.ok(withEls.src, 'AO-7 has elements')
  assert.deepEqual(withEls.classes, ['linear', 'beacon'])
  const sourceless = manifest.catalog.find((r) => r.norad === 61999)
  assert.equal(sourceless.src, undefined, 'and this one has none')
  assert.deepEqual(sourceless.classes, ['beacon'])
})

// --- the union -------------------------------------------------------------

test('the union publishes elements for exactly the ACTIVE amateur population', () => {
  const { manifest } = build()
  const cat = manifest.catalog
  assert.equal(cat.length, 19, 'nineteen amateur birds in the fixture')
  assert.equal(manifest.catalogCount, 19)
  const withEls = cat.filter((b) => b.src)
  assert.equal(withEls.length, 12, 'twelve of them are active AND have current elements')
  assert.equal(manifest.count, manifest.elements.length)
  assert.equal(manifest.count, 12)
  // Nothing outside the population rides along.
  for (const el of manifest.elements) {
    assert.ok(
      cat.some((b) => b.norad === noradOf(el.line1)),
      `${el.name} is not in the amateur catalog`,
    )
  }
  assert.ok(
    !manifest.elements.some((e) => noradOf(e.line1) === 25338),
    'NOAA 15 rode in on GROUP=satnogs and must be filtered out',
  )
  // The listed-but-not-drawn line: Celestrak carries AO-85's elements, and the
  // mirror deliberately does not publish them — a bird with nothing left to
  // work is a row that says "silent", never a track on the map.
  assert.ok(
    !manifest.elements.some((e) => noradOf(e.line1) === 40967),
    'AO-85 is in GROUP=amateur, but silent birds carry no elements',
  )
  const ao85 = cat.find((b) => b.norad === 40967)
  assert.equal(ao85.src, undefined, 'and its catalog row says it has none')
  assert.equal(ao85.amateur, false)
})

test('a bird that leaves the population keeps a row that says what happened', () => {
  // THE regression this whole catalog exists to prevent: a starred bird that
  // dies, re-enters or goes silent must never simply stop existing — the
  // operator would have no row to read and no ★ to click off.
  const { manifest } = build()
  const row = (n) => manifest.catalog.find((b) => b.norad === n)
  assert.deepEqual(
    { ...row(53106) },
    {
      norad: 53106,
      name: 'GREENCUBE',
      status: 'dead',
      amateur: true,
      decayed: false,
      classes: ['beacon'],
    },
    'dead in orbit: status dead, its transmitter record still claims alive',
  )
  assert.equal(row(40967).status, 'alive')
  assert.equal(row(40967).amateur, false, 'alive but nothing left to work')
  assert.equal(row(50988).status, 're-entered')
  assert.equal(row(50988).decayed, true)
  assert.equal(row(98777).status, 'future')
  assert.ok(!row(50987), 'a 2019 re-entry is not a bird anyone is chasing')
  assert.ok(!row(25338), 'and a non-amateur observable never had a row to lose')
})

test('an object in GROUP=amateur that the derivation drops is named out loud', () => {
  // The one way this list can be SHORTER than the one Nexus used to ship.
  // Two of Celestrak's 97 have no amateur transmitter on record at SatNOGS;
  // dropping them may be right, dropping them silently is not.
  const sats = JSON.parse(read('satnogs-satellites.json')).filter((s) => s.norad_cat_id !== 40967)
  const { log } = build({ satellites: JSON.stringify(sats) })
  const line = log.find((l) => /GROUP=amateur carries/.test(l))
  assert.ok(line, 'the divergence is reported')
  assert.match(line, /40967/)
})

test('the run reports the birds that left since the last publish, by name', () => {
  // A count ratchet cannot see a curation regression that swaps birds. The
  // previous manifest names them, so the job log names them too.
  const { log } = build({
    prevCatalog: [
      { norad: 25544, name: 'ISS (ZARYA)' },
      { norad: 99999, name: 'GONE BIRD' },
    ],
  })
  const line = log.find((l) => /^departed/.test(l))
  assert.ok(line, 'a departure is reported')
  assert.match(line, /GONE BIRD \(99999\)/)
  assert.ok(!/ISS/.test(line), 'a bird that is still listed has not departed')
})

test('a known-amateur bird with no elements stays in the catalog, sourceless', () => {
  // The honesty line: it must not silently vanish — the client needs to be
  // able to say "no current elements" rather than pretend the bird is gone.
  const { manifest, log } = build()
  const quiet = manifest.catalog.find((b) => b.norad === 61999)
  assert.ok(quiet, 'the bird stays in the catalog')
  assert.equal(quiet.src, undefined, 'with no element source')
  assert.equal(quiet.status, 'alive')
  assert.ok(log.some((l) => /uncovered/.test(l)), 'the run reports what it could not cover')
})

test('overlapping groups draw a bird once, and the newest epoch wins', () => {
  const { manifest } = build()
  const iss = manifest.elements.filter((e) => noradOf(e.line1) === 25544)
  assert.equal(iss.length, 1, 'ISS is in both Celestrak groups and the SatNOGS TLEs')
  assert.equal(iss[0].line1.slice(18, 32), '26212.89378683', 'the freshest set wins')
})

test('a placeholder bird publishes the catalogued element, not the placeholder one', () => {
  // Both sources have Marina: SatNOGS under 98293 (older), Celestrak under
  // 69920 (fresher). Publishing both would draw her twice under two ids.
  const { manifest } = build()
  const marina = manifest.elements.filter((e) => /MARINA/i.test(e.name))
  assert.equal(marina.length, 1)
  assert.equal(noradOf(marina[0].line1), 69920)
  assert.ok(!manifest.elements.some((e) => noradOf(e.line1) === 98293))
})

test('every catalog entry with elements agrees with its element line', () => {
  // The identity invariant the client depends on: it keys birds by the NORAD
  // in the element line, so a catalog row that disagrees is a status stamped
  // on the wrong bird.
  const { manifest } = build()
  const byNorad = new Map(manifest.elements.map((e) => [noradOf(e.line1), e]))
  for (const b of manifest.catalog) {
    if (!b.src) continue
    assert.ok(byNorad.has(b.norad), `catalog ${b.norad} claims elements it has not got`)
  }
  assert.equal(byNorad.size, manifest.catalog.filter((b) => b.src).length)
})

/// Rewrite a TLE line 1's epoch (cols 19–32) and repair its mod-10 checksum,
/// so ONE committed element can be aged either side of the ceiling without
/// committing a second bird. A bad checksum here would drop the bird on line
/// integrity and let the staleness test pass for the wrong reason — the
/// "published inside the ceiling" assertion below is what rules that out.
const reEpoch = (line1, epoch) => {
  const body = line1.slice(0, 18) + epoch + line1.slice(32, 68)
  let sum = 0
  for (const c of body) {
    if (c >= '0' && c <= '9') sum += +c
    else if (c === '-') sum += 1
  }
  return body + String(sum % 10)
}

test('an element past the staleness ceiling is refused, and its bird is listed without one', () => {
  // THE POSITIVE CONTROL for MAX_ELEMENT_AGE_DAYS, and the reason it exists.
  // SatNOGS /api/tle/ is a last-known-value cache with NO EXPIRY: it serves a
  // bird's final recorded TLE forever. So a bird that drops out of both
  // Celestrak groups used to be republished every six hours with a frozen
  // element, one day staler each time — measured on live upstream 2026-09-07,
  // 39 of 374 published birds, the oldest a 2014 epoch (4534 d), four of them
  // objects SATCAT says have RE-ENTERED. FROZEN BIRD is exactly that shape:
  // one source, one element, an epoch from 2014, and an `updated` stamp from
  // 2023 saying upstream stopped touching the record years ago.
  const { manifest, log } = build()
  const row = manifest.catalog.find((b) => b.norad === 62222)
  assert.ok(row, 'the bird keeps its catalog row — it is in orbit and transmitting')
  assert.equal(row.status, 'alive')
  assert.equal(row.amateur, true, 'and its transmitter is live: this is not a dead bird')
  assert.equal(row.src, undefined, 'but nothing claims to know where it is')
  assert.ok(
    !manifest.elements.some((e) => noradOf(e.line1) === 62222),
    'no element is published for it — a frozen element points an antenna at a fiction',
  )
  assert.ok(
    log.some((l) => /STALE-DROPPED/.test(l) && /FROZEN BIRD \(62222\)/.test(l)),
    'and the drop is named in the job log, never silent',
  )

  // BOTH DIRECTIONS: it is the AGE that drops it, not the bird and not a
  // malformed line. Same record, same single source, one day INSIDE the
  // ceiling — published.
  const at = (epoch) => {
    const sn = JSON.parse(read('satnogs-tle.json')).map((r) =>
      r.norad_cat_id === 62222 ? { ...r, tle1: reEpoch(r.tle1, epoch) } : r,
    )
    return build({ satnogsTle: JSON.stringify(sn) })
  }
  const inside = at('26184.00000000') // 29.0 d before the fixture clock
  assert.equal(
    inside.manifest.catalog.find((b) => b.norad === 62222).src,
    'satnogs-tle',
    'inside the ceiling the very same element publishes',
  )
  assert.equal(inside.manifest.count, 13, 'and the bird counts')
  assert.ok(
    !inside.log.some((l) => /STALE-DROPPED/.test(l)),
    'nothing is dropped, so nothing is reported',
  )
  const outside = at('26182.00000000') // 31.0 d — one day past
  assert.equal(outside.manifest.catalog.find((b) => b.norad === 62222).src, undefined)
  assert.equal(outside.manifest.count, 12)
})

test('a bird only SatNOGS has elements for is still published', () => {
  const { manifest } = build()
  const lapan = manifest.catalog.find((b) => b.norad === 40931)
  assert.equal(lapan.src, 'satnogs-tle', 'Celestrak 404s IO-86; SatNOGS carries it')
})

test('the manifest reports per-source provenance and counts', () => {
  const { manifest } = build()
  assert.equal(manifest.schema, 2)
  assert.deepEqual(manifest.sources, {
    'celestrak-amateur': 9,
    'celestrak-satnogs': 1,
    'satnogs-tle': 2,
  })
  const summed = Object.values(manifest.sources).reduce((a, b) => a + b, 0)
  assert.equal(summed, manifest.count)
})

test('the licence and its credit travel INSIDE every payload', () => {
  // NOT decoration: the population and statuses are BY-SA, and this payload
  // is redistributed twice — as the published mirror asset, and as the seed
  // snapshot bundled in every installer (NOTICE, "Redistributed SatNOGS
  // material" §1 and §2). Both entries state that the licence survives the
  // file being copied out of its artifact, which is only true while this
  // field is written. Drop it and the obligation quietly goes unmet in a
  // shipped installer.
  const { manifest } = build()
  assert.equal(manifest.attribution.license, 'CC-BY-SA-4.0')
  for (const credit of ['SatNOGS DB', 'Libre Space Foundation', 'CelesTrak', 'T.S. Kelso']) {
    assert.ok(
      manifest.attribution.text.includes(credit),
      `attribution text no longer credits ${credit}`,
    )
  }
})

test('per-bird status fields ride the catalog', () => {
  const { manifest } = build()
  const iss = manifest.catalog.find((b) => b.norad === 25544)
  assert.deepEqual(iss, {
    norad: 25544,
    name: 'ISS (ZARYA)',
    status: 'alive',
    amateur: true,
    decayed: false,
    classes: ['digital'],
    src: 'celestrak-amateur',
  })
})

// --- the gates -------------------------------------------------------------

/// Run a build that must be REFUSED, and hand the refusal back so the caller
/// can pin which gate caught it (a payload rejected for the wrong reason is a
/// gate that isn't doing its job).
const refuse = (fn) => {
  try {
    fn()
  } catch (e) {
    assert.ok(e instanceof GateError, `expected a gate refusal, got ${e}`)
    return e
  }
  assert.fail('expected a gate refusal, the payload was accepted')
}

const rejects = (over, re) => assert.match(refuse(() => build(over)).message, re)

test('the ISS canary refuses a set that lost it', () => {
  const ct = read('celestrak-amateur.tle')
    .split('\n')
    .filter((l) => !/25544/.test(l) && !/^ISS/.test(l))
    .join('\n')
  const sn = JSON.parse(read('satnogs-tle.json')).filter((r) => r.norad_cat_id !== 25544)
  rejects(
    { ctAmateur: ct, ctSatnogs: read('celestrak-satnogs.tle').replace(/^ISS[\s\S]*$/m, ''), satnogsTle: JSON.stringify(sn) },
    /25544/,
  )
})

test('the worked-bird canary tolerates one loss and refuses two', () => {
  // A gate that hard-requires every well-known bird stalls the mirror the day
  // one of them re-enters; a gate that requires none cannot see the amateur
  // derivation breaking. The rule is "most of them, still here".
  const drop = (norads) => {
    const sats = JSON.parse(read('satnogs-satellites.json')).map((s) =>
      norads.includes(s.norad_cat_id) ? { ...s, status: 're-entered' } : s,
    )
    return { satellites: JSON.stringify(sats) }
  }
  assert.doesNotThrow(() => build(drop([43678])))
  rejects(drop([43678, 39444]), /worked-bird canar/i)
})

test('the count ratchet refuses a silent mass shrink, and the override says so out loud', () => {
  rejects({ prevCount: 1000 }, /floor/)
  const { manifest, log } = build({ prevCount: 1000, ratchetOverride: true })
  assert.equal(manifest.count, 12)
  assert.ok(
    log.some((l) => /RATCHET OVERRIDE/.test(l) && /1000/.test(l)),
    'the override must name the baseline it waived',
  )
})

test('the ratchet is waived only by the override, never by a missing baseline', () => {
  assert.doesNotThrow(() => build({ prevCount: 0 }))
  rejects({ prevCount: 1000, ratchetOverride: false }, /floor/)
})

test('a broken amateur join is refused rather than published', () => {
  // At PRODUCTION limits, over a synthetic catalog big enough for the ratio
  // gates to have an opinion (the committed fixture is 13 birds by design).
  const at = (over) => refuse(() => assemble({ ...sources(), now: NOW, limits: PROD_LIMITS, ...over }))
  const catalog = (n, amateurOf) => {
    const sats = []
    const tx = []
    for (let i = 0; i < n; i++) {
      const norad = 700000 + i
      sats.push({ sat_id: 'S' + i, norad_cat_id: norad, name: 'SAT ' + i, status: 'alive' })
      const a = amateurOf(i)
      if (!a) continue
      tx.push({
        uuid: 'T' + i,
        description: 'x',
        alive: true,
        service: a.service ? 'Amateur' : 'Unknown',
        downlink_low: a.band ? 435_000_000 : 137_620_000,
        norad_cat_id: norad,
        sat_id: 'S' + i,
      })
    }
    return { satellites: JSON.stringify(sats), transmitters: JSON.stringify(tx) }
  }

  // The population vanished — the predicate broke outright.
  assert.match(at({ transmitters: '[]' }).message, /population 0/)
  // The predicate stopped discriminating. 700 of 800 is inside the population
  // ceiling, so only the SHARE gate can see it — a broken predicate does not
  // have to overflow to be wrong.
  assert.match(
    at(catalog(800, (i) => (i < 700 ? { service: true, band: true } : null))).message,
    /share .* outside/,
  )
  // The `service` field emptied upstream. The band clause is a strict superset
  // of the service clause, so the population size and its share are UNMOVED —
  // only the per-clause census can see this one.
  assert.match(
    at(catalog(1000, (i) => (i < 300 ? { service: false, band: true } : null))).message,
    /service=="Amateur"/,
  )
  // `downlink_low` changed shape (units, nesting, a string): the service
  // clause still finds birds, the band clause goes dark.
  assert.match(
    at(catalog(1000, (i) => (i < 300 ? { service: true, band: false } : null))).message,
    /amateur band/,
  )
})

test("Celestrak's in-cycle refusal is a 200 with prose, and must not read as data", () => {
  const inCycle =
    'GP data has not updated since your last successful download of GROUP=amateur at 2026-08-01 18:17:46 UTC.\n'
  rejects({ ctAmateur: inCycle }, /has not updated/)
  rejects({ ctSatnogs: 'No GP data found\n' }, /No GP data found/)
})

test('a corrupt line drops its bird alone; wholesale corruption refuses the payload', () => {
  // Break the checksum on line 1 of named birds. AO-10 (14129) is carried by
  // Celestrak alone, so losing it really costs a bird — a bird the other two
  // legs also have would just be re-covered.
  const corrupt = (text, norads) =>
    text
      .split('\n')
      .map((l) =>
        /^1 /.test(l) && l.length === 69 && norads.includes(Number(l.slice(2, 7)))
          ? l.slice(0, 68) + (l[68] === '9' ? '8' : '9')
          : l,
      )
      .join('\n')
  const ct = read('celestrak-amateur.tle')
  const { manifest, log } = build({ ctAmateur: corrupt(ct, [14129]) })
  assert.equal(manifest.count, 11, 'the corrupt bird drops, the rest publish')
  assert.ok(!manifest.catalog.find((b) => b.norad === 14129).src, 'and says it has no elements')
  assert.ok(log.some((l) => /rejected/.test(l)))
  rejects(
    { ctAmateur: corrupt(ct, [14129, 25544, 27607, 44909, 43017, 7530, 43678, 39444]) },
    /integrity/,
  )
})

/// A real Alpha-5 element pair, as SatNOGS `/api/tle/` served it on
/// 2026-11-24: TITANIA is catalog object 100900, which the five-column TLE
/// field can only write as `A0900`.
const TITANIA = {
  tle0: '0 TITANIA',
  tle1: '1 A0900U 26227T   26327.91052938  .00001328  00000-0  70231-4 0  9996',
  tle2: '2 A0900  97.4374  36.4540 0000598  83.5532 276.5769 15.17176689  8062',
  tle_source: 'Space-Track.org',
  sat_id: 'XGKA-2142-1660-9388-0553',
  norad_cat_id: 100900,
}

/// Rewrite a line's catalog field and re-sign its checksum, so a test can
/// build the one defect it means to and no other.
const resign = (line) => {
  const body = line.slice(0, 68)
  let sum = 0
  for (const c of body) sum += c >= '0' && c <= '9' ? +c : c === '-' ? 1 : 0
  return body + (sum % 10)
}
const withNorad = (line, field) => resign(line.slice(0, 2) + field + line.slice(7))

test('an Alpha-5 catalog field decodes the way Space-Track defines it', () => {
  // Space-Track's published examples, verbatim, plus the scheme's edges.
  assert.equal(noradField('A0000'), 100000)
  assert.equal(noradField('E8493'), 148493)
  assert.equal(noradField('J2931'), 182931)
  assert.equal(noradField('P4018'), 234018)
  assert.equal(noradField('W1928'), 301928)
  assert.equal(noradField('Z9999'), 339999)
  assert.equal(noradField('H9999'), 179999, 'H is the last letter before the I gap')
  assert.equal(noradField('N0000'), 220000, 'N is the last letter before the O gap')
  // An ordinary five-digit field reads exactly as it always did.
  assert.equal(noradField('25544'), 25544)
  assert.equal(noradField('00005'), 5)
  assert.equal(noradField('    5'), 5)
  // I and O are not in the alphabet, nor are lower case or a letter elsewhere.
  for (const bad of ['I0000', 'O0000', 'a0900', '1A345', 'A09 0', '', 'AB']) {
    assert.equal(noradField(bad), null, bad)
  }
})

test('an Alpha-5 element pair is a bird, keyed by its real catalog number', () => {
  const { elements, rejected } = parseSatnogsTle(JSON.stringify([TITANIA]))
  assert.deepEqual(rejected, [])
  assert.equal(elements[0].norad, 100900)
  assert.equal(elements[0].key, 100900)
  const ct = parse3le([TITANIA.tle0, TITANIA.tle1, TITANIA.tle2].join('\n'), 'celestrak-satnogs')
  assert.equal(ct.elements[0].norad, 100900, 'and the same from a 3LE feed')
  // Parity: an ordinary pair still keys by its five digits.
  const iss = read('celestrak-amateur.tle')
    .split('\n')
    .filter((l) => l.trim())
  const i = iss.findIndex((l) => /^1 25544U/.test(l))
  const plain = parse3le(iss.slice(i - 1, i + 2).join('\n'), 'celestrak-amateur')
  assert.equal(plain.elements[0].norad, 25544)
})

test("a pair whose two lines name different objects is refused, Alpha-5 or not", () => {
  // The client's SGP4 refuses such a pair outright, so publishing it would
  // ship a bird that can never be drawn.
  const split = { ...TITANIA, tle2: withNorad(TITANIA.tle2, 'A0901') }
  assert.equal(parseSatnogsTle(JSON.stringify([split])).rejected.length, 1)
  const plain = { ...TITANIA, tle1: withNorad(TITANIA.tle1, '25544'), tle2: withNorad(TITANIA.tle2, '25545') }
  assert.equal(parseSatnogsTle(JSON.stringify([plain])).rejected.length, 1)
  // …and a field outside the alphabet is no catalog number at all.
  const bad = { ...TITANIA, tle1: withNorad(TITANIA.tle1, 'I0900'), tle2: withNorad(TITANIA.tle2, 'I0900') }
  assert.equal(parseSatnogsTle(JSON.stringify([bad])).rejected.length, 1)
})

test('an Alpha-5 amateur bird is published with elements, end to end', () => {
  const sats = JSON.parse(read('satnogs-satellites.json'))
  const tx = JSON.parse(read('satnogs-transmitters.json'))
  const tles = JSON.parse(read('satnogs-tle.json'))
  sats.push({
    sat_id: TITANIA.sat_id,
    norad_cat_id: 100900,
    norad_follow_id: null,
    name: 'TITANIA',
    names: '',
    status: 'in orbit',
    decayed: null,
    launched: '2026-10-01T18:32:00Z',
  })
  tx.push({
    uuid: 'TXTITANIA',
    description: 'beacon',
    alive: true,
    type: 'Transmitter',
    mode: 'CW',
    service: 'Amateur',
    downlink_low: 435_100_000,
    norad_cat_id: 100900,
    sat_id: TITANIA.sat_id,
  })
  // Re-dated to the fixture clock's eve (day 212 of 2026) and re-signed, so
  // the freshness gates see it as the rest of the corpus does.
  const dated = { ...TITANIA, tle1: resign(TITANIA.tle1.slice(0, 18) + '26212.00000000' + TITANIA.tle1.slice(32)) }
  tles.push(dated)
  const { manifest } = build({
    satellites: JSON.stringify(sats),
    transmitters: JSON.stringify(tx),
    satnogsTle: JSON.stringify(tles),
  })
  const row = manifest.catalog.find((b) => b.norad === 100900)
  assert.ok(row, 'TITANIA has its catalog row under 100900')
  assert.ok(row.src, 'and carries elements')
  const el = manifest.elements.find((e) => e.line1 === dated.tle1)
  assert.ok(el, 'the Alpha-5 lines publish verbatim — the client decodes them')
})

test('a structurally surprising feed is a fault, not a short set', () => {
  rejects({ ctAmateur: read('celestrak-amateur.tle').split('\n').slice(0, 5).join('\n') }, /multiple of 3/)
  rejects({ satnogsTle: '{"detail":"throttled"}' }, /not a JSON array/)
  rejects({ satellites: 'null' }, /not a JSON array/)
})

test('freshness is median-shaped, and never publishes what the client will refuse', () => {
  // The client twin (propagation::live::tle::validate_tles) refuses a set
  // unless half its birds are under 3 d old. Publishing one it will refuse
  // ages every install's elements for nothing.
  //
  // The median clock is +10 d, not the +40 d it used to be: past
  // MAX_ELEMENT_AGE_DAYS the per-element ceiling now drops the whole set
  // BEFORE a median exists to judge, so the median gate has to be provoked
  // from inside the ceiling. It is still a live gate — a feed that stalls for
  // a week and a half is exactly what it is for.
  rejects({ now: NOW + 10 * 86_400 }, /median/)
  rejects({ now: NOW + 5 * 86_400 }, /under 3 d/)
  // …and a feed that has stopped moving ALTOGETHER does not quietly publish a
  // thin set: the ceiling empties it and the count ratchet refuses the run.
  // That is the pairing that makes the ceiling safe to add — see gate 3.
  rejects({ now: NOW + 40 * 86_400 }, /ratchet floor/)
})

test('one nameless upstream record costs its NAME, never the whole run', () => {
  // SatNOGS records can carry an empty `tle0`. Serializing that as a 3LE
  // triple writes a BLANK name line, the re-parse drops it, and the whole
  // run died on "line count is not a multiple of 3" — one upstream typo
  // halting the mirror, blaming a truncated feed for our own gap.
  const sn = JSON.parse(read('satnogs-tle.json')).map((r) =>
    r.norad_cat_id === 40931 ? { ...r, tle0: '' } : r,
  )
  const { manifest } = build({ satnogsTle: JSON.stringify(sn) })
  const lapan = manifest.elements.find((e) => noradOf(e.line1) === 40931)
  assert.ok(lapan, 'the bird is still published')
  assert.equal(lapan.name, 'LAPAN-A2', "the catalog's own name stands in")
  assert.equal(manifest.catalog.find((b) => b.norad === 40931).name, 'LAPAN-A2')
  assert.ok(
    manifest.elements.every((e) => e.name.trim() !== ''),
    'no element may be published nameless — the 3LE form has nowhere to put it',
  )
})

test('the published text and JSON round-trip to the same elements', () => {
  const { manifest, threeLe } = build()
  assert.deepEqual(parse3le(threeLe, 'roundtrip').elements.map((e) => ({
    name: e.name,
    line1: e.line1,
    line2: e.line2,
  })), manifest.elements)
})

// --- the satellites that only send -----------------------------------------

const weather = () => JSON.parse(readFileSync(join(HERE, 'fixtures', 'weather-satellites.json'), 'utf8'))
const pictures = (w = weather(), amateur = new Set()) =>
  derivePictureSatellites(
    w.satellites,
    w.transmitters,
    w.satcat.filter((r) => r.OPS_STATUS_CODE === '+').map((r) => r.NORAD_CAT_ID),
    amateur,
  ).map((s) => s.norad)

test('the rule gives the weather satellites that send pictures on 137 MHz today, and no others', () => {
  // Not METOP-A, Meteor-M 1 or Meteor-M 2 (silent, whatever their SatNOGS rows still say), not
  // Meteor-M2 2, and not NOAA 15, 18 or 19, whose pictures are off.
  assert.deepEqual(pictures(), [57166, 59051])
})

test('the set follows the data: each half of the rule takes a satellite out and lets one in', () => {
  const off = weather()
  for (const t of off.transmitters) if (t.norad_cat_id === 57166) t.alive = false
  assert.deepEqual(pictures(off), [59051])

  const status = weather()
  for (const r of status.satcat) if (r.NORAD_CAT_ID === 59051) r.OPS_STATUS_CODE = '-'
  assert.deepEqual(pictures(status), [57166])

  const down = weather()
  for (const s of down.satellites) if (s.norad_cat_id === 59051) s.status = 're-entered'
  assert.deepEqual(pictures(down), [57166])

  const next = weather()
  next.satellites.push({ norad_cat_id: 70001, name: 'METEOR M2-5', status: 'in orbit' })
  next.transmitters.push({ norad_cat_id: 70001, alive: true, mode: 'LRPT', downlink_low: 137_900_000 })
  next.satcat.push({ NORAD_CAT_ID: 70001, OPS_STATUS_CODE: '+' })
  assert.deepEqual(pictures(next), [57166, 59051, 70001])
})

test('data on 137 MHz that is no picture, and pictures elsewhere, do not count', () => {
  for (const change of [{ mode: 'DSB' }, { mode: 'FSK' }, { downlink_low: 1_700_000_000 }]) {
    const w = weather()
    w.transmitters = w.transmitters.map((t) => (t.mode === 'LRPT' ? { ...t, ...change } : t))
    assert.deepEqual(pictures(w), [], JSON.stringify(change))
  }
})

test('a satellite that can be worked is never receive only', () => {
  assert.deepEqual(pictures(weather(), new Set([59051])), [57166])
})

/// A real element line, moved to another day and given its checksum again.
const onDay = (line1, day) => {
  const body = line1.slice(0, 18) + day + line1.slice(32, 68)
  const sum = [...body].reduce((n, c) => n + (c === '-' ? 1 : c >= '0' && c <= '9' ? +c : 0), 0)
  return body + (sum % 10)
}
const METEOR_4 = [
  'METEOR-M2 4',
  '1 59051U 24039A   26357.19117347 -.00000032  00000+0  53053-5 0  9990',
  '2 59051  98.7301 314.3654 0006936 352.2989   7.8081 14.22446726146135',
]
const METEOR_3 = [
  'METEOR-M2 3',
  '1 57166U 23091A   26364.34014683 -.00000032  00000-0  49387-5 0  9992',
  '2 57166  98.5833  55.0276 0003287 334.3645  25.7370 14.24059229182436',
]
const withWeather = (day) => {
  const w = weather()
  return {
    satellites: JSON.stringify([...JSON.parse(read('satnogs-satellites.json')), ...w.satellites.filter((s) => s.norad_cat_id !== 25338)]),
    transmitters: JSON.stringify([...JSON.parse(read('satnogs-transmitters.json')), ...w.transmitters]),
    ctSatnogs: `${read('celestrak-satnogs.tle').trimEnd()}\n${METEOR_4[0]}\n${onDay(METEOR_4[1], day)}\n${METEOR_4[2]}\n`,
  }
}

test('they publish under their own key, and the amateur set does not change by one byte', () => {
  const plain = build({ ...withWeather('26212.19117347'), weatherStatus: null }).manifest
  const { manifest, threeLe, log } = build(withWeather('26212.19117347'))
  assert.deepEqual(manifest.receiveOnly.map((e) => e.name), ['METEOR-M2 4'])
  assert.deepEqual(Object.keys(manifest.receiveOnly[0]), ['name', 'line1', 'line2'])
  // An older Nexus reads only these.
  assert.deepEqual(manifest.elements, plain.elements)
  assert.deepEqual(manifest.catalog, plain.catalog)
  assert.equal(manifest.count, plain.count)
  assert.ok(!threeLe.includes('METEOR'))
  // Meteor-M2 3 has no elements in this fixture: said, not published.
  assert.ok(log.some((l) => l.includes('57166') && l.includes('no current elements')))
})

test('one the amateur catalog lists for a beacon alone is receive only as well', () => {
  // Meteor-M2 3 sends telemetry at 3405 MHz, in an amateur band, so the catalog has it. Nothing on it
  // can be worked.
  const w = withWeather('26212.19117347')
  w.ctSatnogs += `${METEOR_3[0]}\n${onDay(METEOR_3[1], '26212.34014683')}\n${METEOR_3[2]}\n`
  const { manifest } = build(w)
  assert.deepEqual(manifest.catalog.find((b) => b.norad === 57166).classes, ['beacon'], 'premise')
  assert.deepEqual(manifest.receiveOnly.map((e) => e.name), ['METEOR-M2 3', 'METEOR-M2 4'])
  // The amateur set is the same one with it.
  const { manifest: plain } = build({ ...w, weatherStatus: null })
  assert.deepEqual([manifest.elements, manifest.catalog], [plain.elements, plain.catalog])
})

test('elements past the staleness ceiling are not published for them either', () => {
  assert.deepEqual(build(withWeather('26150.19117347')).manifest.receiveOnly, [])
})

// --- the status list, once a day --------------------------------------------

const DAY = 86_400
/// What `run` prints on stdout, where GitHub reads its warnings.
async function printed(run) {
  const { log } = console
  const lines = []
  console.log = (line) => lines.push(line)
  try {
    return [await run(), lines]
  } finally {
    console.log = log
  }
}
const isWarning = (line) => /^::warning::[^\n]+$/.test(line)

test('a second run of the same day does not ask for the status list, and a new day does', async () => {
  let asked = 0
  const ask = async () => {
    asked += 1
    return WEATHER
  }
  let status = null
  // 00:00, 06:00, 12:00 and 18:00 of one day, then 00:00 of the next. Between them the manifest is
  // written and read again.
  for (const [hours, total] of [[0, 1], [6, 1], [12, 1], [18, 1], [24, 2]]) {
    status = JSON.parse(JSON.stringify(await dailyWeatherStatus(status, NOW + hours * 3600, ask)))
    assert.equal(asked, total, `${hours} h`)
    assert.deepEqual(status.operational, [57166, 59051], `${hours} h: known all along`)
  }
})

test('a refusal warns, keeps the last known states, and is asked once', async () => {
  let asked = 0
  const refuse = async () => {
    asked += 1
    throw new Error('HTTP 403:\nstop asking')
  }
  const [status, lines] = await printed(() => dailyWeatherStatus(STATUS, NOW + DAY, refuse))
  assert.deepEqual(status.operational, [57166, 59051])
  assert.equal(asked, 1)
  assert.equal(lines.length, 1)
  assert.ok(isWarning(lines[0]) && lines[0].includes('HTTP 403: stop asking'), lines[0])
  // The set is published from what was known.
  const { manifest } = build({ ...withWeather('26212.19117347'), weatherStatus: status })
  assert.deepEqual(manifest.receiveOnly.map((e) => e.name), ['METEOR-M2 4'])
  // The rest of that day: not asked, and nothing to warn of.
  const [later, quiet] = await printed(() => dailyWeatherStatus(status, NOW + DAY + 6 * 3600, refuse))
  assert.deepEqual([later, asked, quiet], [status, 1, []])
})

test('an answer that is no list warns and keeps the last known states too', async () => {
  for (const text of ['', '[]', 'No SATCAT data found', '{"a":1}']) {
    const [status, lines] = await printed(() => dailyWeatherStatus(STATUS, NOW + DAY, async () => text))
    assert.deepEqual(status.operational, [57166, 59051], text)
    assert.ok(lines.length === 1 && isWarning(lines[0]), text)
  }
})

test('a status list that never arrived leaves the key out, stops nothing and is not asked for twice a day', async () => {
  // No manifest at all, one from before the status was in it, and one that is damaged.
  for (const prev of [null, undefined, {}, { asked: 5, operational: 'x' }]) {
    const none = async () => {
      throw new Error('HTTP 503')
    }
    const [status, lines] = await printed(() => dailyWeatherStatus(prev, NOW, none))
    assert.equal(status.operational, null)
    assert.ok(lines.length === 1 && isWarning(lines[0]))
    assert.deepEqual(await dailyWeatherStatus(status, NOW + 3600, () => assert.fail('asked')), status)
    const { manifest, log } = build({ ...withWeather('26212.19117347'), weatherStatus: status })
    assert.ok(!('receiveOnly' in manifest), 'no set is claimed')
    assert.equal(manifest.count, build().manifest.count)
    assert.ok(log.some((l) => l.startsWith('RECEIVE-ONLY SKIPPED')))
  }
})

// --- end to end ------------------------------------------------------------

test('the script publishes from fixtures, and publishes nothing when they degrade', () => {
  const run = (dir, out, env = {}) =>
    execFileSync(process.execPath, [SCRIPT, out], {
      env: { ...process.env, TLES_FIXTURE_DIR: dir, TLES_NOW: String(NOW), ...env },
      encoding: 'utf8',
      stdio: 'pipe',
    })

  const good = scratchDir('tles-ok-')
  run(FIX, good)
  const manifest = JSON.parse(readFileSync(join(good, 'tles.json'), 'utf8'))
  assert.equal(manifest.count, 12)
  assert.equal(manifest.catalog.length, 19)
  assert.ok(existsSync(join(good, 'tles.txt')), 'the 3LE import path keeps its file')

  const bad = scratchDir('tles-bad-')
  const badFix = scratchDir('tles-fix-')
  cpSync(FIX, badFix, { recursive: true })
  writeFileSync(join(badFix, 'satnogs-transmitters.json'), '[]')
  assert.throws(() => run(badFix, bad), /Command failed|status 1/)
  assert.ok(!existsSync(join(bad, 'tles.json')), 'a failed gate publishes NOTHING')
})

test('the script takes the status from the last manifest that day and asks again the next', () => {
  // The fixtures without the status list: asking for it fails, so a warning means it was asked for.
  const noList = scratchDir('tles-nolist-')
  for (const f of ['satnogs-satellites.json', 'satnogs-transmitters.json', 'satnogs-tle.json',
    'celestrak-amateur.tle', 'celestrak-satnogs.tle']) cpSync(join(FIX, f), join(noList, f))
  const run = (dir, now, prev) => {
    const out = scratchDir('tles-day-')
    const stdout = execFileSync(process.execPath, [SCRIPT, out], {
      env: { ...process.env, TLES_FIXTURE_DIR: dir, TLES_NOW: String(now), TLES_PREV: prev },
      encoding: 'utf8',
      stdio: 'pipe',
    })
    const file = join(out, 'tles.json')
    return { file, stdout, status: JSON.parse(readFileSync(file, 'utf8')).weatherStatus }
  }
  const first = run(FIX, NOW, join(noList, 'no-such-file.json'))
  assert.deepEqual(first.status, { asked: '2026-08-01', operational: [57166, 59051] })
  assert.equal(first.stdout, '')
  const second = run(noList, NOW + 6 * 3600, first.file)
  assert.deepEqual([second.status, second.stdout], [first.status, ''])
  const nextDay = run(noList, NOW + DAY, second.file)
  assert.deepEqual(nextDay.status, { asked: '2026-08-02', operational: [57166, 59051] })
  assert.ok(isWarning(nextDay.stdout.trimEnd()), nextDay.stdout)
})

test('any answer but 200 is one request and one warning, and none on a day already asked', () => {
  // The script's own requests, answered here: every fixture as its source, the status list refused.
  // The fixtures are far too few for the published set, so the run ends at a gate, after them.
  const dir = scratchDir('tles-wire-')
  const answers = join(dir, 'answers.mjs')
  writeFileSync(answers, `
    import { readFileSync } from 'node:fs'
    const files = [['api/satellites', 'satnogs-satellites.json'], ['api/transmitters', 'satnogs-transmitters.json'],
      ['api/tle', 'satnogs-tle.json'], ['GROUP=amateur', 'celestrak-amateur.tle'], ['GROUP=satnogs', 'celestrak-satnogs.tle']]
    globalThis.setTimeout = (f) => setImmediate(f)
    globalThis.fetch = async (url) => {
      console.log('asked ' + url)
      const file = files.find(([part]) => String(url).includes(part))
      return file
        ? new Response(readFileSync(${JSON.stringify(FIX)} + '/' + file[1]))
        : new Response('no', { status: Number(process.env.TEST_STATUS) })
    }
  `)
  const run = (code, prev) => {
    const prevFile = join(dir, 'prev.json')
    writeFileSync(prevFile, JSON.stringify({ weatherStatus: prev }))
    const env = { ...process.env, TLES_NOW: String(NOW), TLES_PREV: prevFile, TEST_STATUS: String(code) }
    delete env.TLES_FIXTURE_DIR
    const { stdout } = spawnSync(process.execPath, ['--import', pathToFileURL(answers).href, SCRIPT, dir], { env, encoding: 'utf8' })
    const lines = stdout.split('\n')
    const asked = lines.filter((l) => l.startsWith('asked '))
    const status = asked.filter((l) => l.includes('/satcat/'))
    assert.equal(asked.length - status.length, 5, 'scene: the other sources all answered')
    return [status.length, lines.filter(isWarning).length]
  }
  for (const code of [403, 404, 429, 500, 503]) {
    assert.deepEqual(run(code, { asked: '2026-07-31', operational: [59051] }), [1, 1], `${code}`)
  }
  assert.deepEqual(run(403, { asked: '2026-08-01', operational: [59051] }), [0, 0])
})
