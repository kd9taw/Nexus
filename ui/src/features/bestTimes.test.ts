// Best times' words (features/bestTimes): each state with no answer, the basis line on every answer
// and "Rough." only for a country centre, the answer's now / next / week lines, and — in every
// language — no percent sign anywhere.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { installCatalog, setLocale, type PartialCatalog } from '../i18n'
import type { BestTimes, BestTimesView, MeteorHours } from '../types'
import {
  basisLine,
  cellTitle,
  invitesGrid,
  invitesLookup,
  lastSpottedLine,
  meteorHourTitle,
  meteorLines,
  modelLine,
  noWindowLine,
  nowLines,
  radioModeOf,
  startMode,
  stateLine,
  weekLines,
  whereLine,
  windowRows,
} from './bestTimes'

const CATALOGS: [string, PartialCatalog][] = Object.entries(
  import.meta.glob<Record<string, unknown>>(['../i18n/[a-z][a-z].ts', '../i18n/[a-z][a-z]-[a-z][a-z][a-z][a-z].ts'], { eager: true }),
).map(([path, module]) => [path.replace(/^.*\/|\.ts$/g, ''), Object.values(module).find((v) => typeof v === 'object') as PartialCatalog])

/** 2026-05-15 12:00 UTC. */
const NOW = 1_778_846_400

function answer(over: Partial<BestTimes> = {}): BestTimes {
  return {
    engine: 'p533',
    mode: 'FT8',
    perMode: true,
    now: { kind: 'try', band: '20m', word: 'Good', untilUnix: NOW + 8 * 3600, allDay: false, runnerUp: { band: '17m', word: 'Fair' } },
    windows: [
      { band: '15m', fromUnix: NOW + 10 * 3600, toUnix: NOW + 11 * 3600, word: 'Fair', greyline: false, longShot: false },
      { band: '40m', fromUnix: NOW + 17 * 3600, toUnix: NOW + 19 * 3600, word: 'Good', route: 'long', greyline: true, longShot: false, stormKp: 5 },
    ],
    week: { forecastUntilUnix: NOW + 2 * 86_400, flags: [{ dayUnix: NOW - 12 * 3600 + 86_400, kp: 5.33 }] },
    chart: [{ band: '20m', licensed: true, cells: Array.from({ length: 24 }, () => ({ word: 'Good' as const })) }],
    hours: [],
    nowHour: 12,
    longUsed: true,
    noTxBand: false,
    ...over,
  }
}

function view(over: Partial<BestTimesView> = {}): BestTimesView {
  return {
    state: 'answer',
    call: 'EA8ABC',
    entity: 'Canary Islands',
    basis: { kind: 'grid', from: 'heard', grid: 'IL18' },
    myGrid: 'EN52',
    km: 5000,
    bearing: 105.6,
    answer: answer(),
    engine: 'p533',
    power: { watts: 100, source: 'default', amplifier: false },
    ...over,
  }
}

/** A meteor day from NOW (12 UTC, 07 in Chicago): best 06 to 18 UTC, poor 22 to 02, the trails north of
 *  the line until 23 UTC and from 04. */
function meteorDay(over: Partial<MeteorHours> = {}): MeteorHours {
  return {
    band: '6m',
    lift: 8,
    turn: { off: 14, you: 96, they: 311 },
    hours: Array.from({ length: 24 }, (_, i) => {
      const h = (12 + i) % 24
      const word = h >= 6 && h < 18 ? 'best' : h >= 22 || h < 2 ? 'poor' : h < 4 ? 'fair' : 'good'
      return { unix: NOW + i * 3600, score: word === 'best' ? 90 : 30, word, side: h === 23 || h < 4 ? 'S' : 'N' } as const
    }),
    ...over,
  }
}
const meteorView = (m: Partial<MeteorHours> = {}, over: Partial<BestTimesView> = {}) =>
  view({ answer: undefined, power: undefined, km: 1107, bearing: 109.8, meteor: meteorDay(m), ...over })
/** One line of a meteor answer by its key; undefined when it is not said. */
const line = (v: BestTimesView, key: string) => meteorLines(v, false).find((l) => l.key === key)?.text

/** Every line a view can put on screen. */
function allLines(v: BestTimesView): string[] {
  const n = nowLines(v)
  return [
    stateLine(v, 'metric'),
    basisLine(v),
    whereLine(v, 'metric'),
    n?.head,
    n?.detail,
    ...(n?.notes ?? []),
    ...windowRows(v, NOW).flatMap((r) => [r.when, r.word, ...r.tags]),
    noWindowLine(v),
    ...weekLines(v),
    modelLine(v, NOW),
    lastSpottedLine(v.call, [{ call: 'EA8ABC', band: '20m', ageSecs: 840 } as never]),
    cellTitle('20m', 3, 'Fair', 'long', false),
    ...meteorLines(v, false).map((l) => l.text),
    ...(v.meteor?.hours ?? []).map(meteorHourTitle),
  ].filter((x): x is string => typeof x === 'string')
}

afterEach(() => setLocale('en'))

// Times print in UTC and local: pin a zone that is not UTC (CDT, UTC−5, in May), so a local side
// that printed UTC again cannot pass.
const PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/Chicago'
})
afterAll(() => {
  if (PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = PRIOR_TZ
})

describe('the states with no answer', () => {
  it('each says its own line, and none comes with a basis', () => {
    const say = (state: BestTimesView['state']) => stateLine(view({ state, basis: undefined, answer: undefined }), 'metric')
    expect(say('noGrid')).toBe('Set your grid square in Settings to get an answer.')
    expect(say('enterCall')).toBe('Enter a callsign.')
    expect(say('unplaceable')).toMatch(/can't place this call/)
    expect(say('maritime')).toMatch(/^Maritime or aeronautical mobile: location unknown/)
    expect(say('you')).toBe("That's you.")
    expect(say('tooClose')).toBe('EA8ABC is under 300 km away. That close, the model cannot tell the bands apart, so Nexus gives no answer.')
    expect(stateLine(view({ state: 'sameEntity', entity: 'United States', basis: undefined, answer: undefined }), 'metric')).toMatch(
      /where in United States they are/,
    )
    // Negative control: an answer has no state line.
    expect(stateLine(view(), 'metric')).toBeNull()
  })

  it('invites a grid and a lookup only where they can help', () => {
    expect(invitesGrid(view({ state: 'maritime', basis: undefined }))).toBe(true)
    expect(invitesGrid(view({ state: 'unplaceable', basis: undefined }))).toBe(true)
    expect(invitesLookup(view({ basis: { kind: 'entity' } }))).toBe(true)
    expect(invitesLookup(view())).toBe(false)
    expect(invitesGrid(view())).toBe(false)
    expect(invitesLookup(view({ state: 'maritime', basis: undefined }))).toBe(false)
  })
})

describe('the basis line', () => {
  it('names what the location rests on, and says Rough only for a country centre', () => {
    // Both ends by name: a bare grid reads as either station's (FK52 was taken for the operator's own).
    expect(basisLine(view())).toBe('From your grid EN52 to their grid IL18, sent on the air.')
    expect(basisLine(view({ basis: { kind: 'grid', from: 'logged', grid: 'IL18' } }))).toMatch(/from your log\. It may be old\.$/)
    expect(basisLine(view({ basis: { kind: 'grid', from: 'typed', grid: 'IL28' } }))).toMatch(/the grid you typed/)
    expect(basisLine(view({ basis: { kind: 'position', from: 'callbook' } }))).toMatch(/callbook's position/)
    // A stroked call the callbook answered from the home call's record.
    expect(basisLine(view({ call: 'W1AW/4', basis: { kind: 'grid', from: 'callbookBase', grid: 'FN31', base: 'W1AW' } }))).toBe(
      "From your grid EN52 to their grid FN31, the callbook's address for W1AW, the home call. They may be elsewhere.",
    )
    expect(basisLine(view({ call: 'EA8/DL1ABC', basis: { kind: 'entity', base: 'DL1ABC' } }))).toBe(
      "Worked out from the center of Canary Islands. Rough. The callbook has only DL1ABC's home address, in another country, so it is not used.",
    )
    const centre = basisLine(view({ basis: { kind: 'entity' } }))
    expect(centre).toBe('Worked out from the center of Canary Islands. Rough.')
    for (const from of ['typed', 'logForm', 'heard', 'callbook', 'logged'] as const)
      expect(basisLine(view({ basis: { kind: 'grid', from, grid: 'IL18' } }))).not.toMatch(/Rough/)
  })
})

describe('the answer', () => {
  it('says now first, on the hour, with the runner-up', () => {
    const n = nowLines(view())!
    expect(n.head).toBe('Now: try 20m')
    expect(n.detail).toBe('Good, until about 20:00 UTC · 15:00 local. 17m possible, weaker.')
    expect(nowLines(view({ answer: answer({ now: { kind: 'try', band: '20m', word: 'Excellent', allDay: true } }) }))!.detail).toBe(
      'Excellent, all day.',
    )
    expect(nowLines(view({ answer: answer({ now: { kind: 'longShot', band: '40m', word: 'Marginal', allDay: false } }) }))!.head).toBe(
      'Now: a long shot on 40m',
    )
    expect(nowLines(view({ answer: answer({ now: { kind: 'notNow', allDay: false } }) }))!.head).toBe('Not now.')
  })

  it('passes over a band a flare is estimated to cost 10 dB, and says so', () => {
    const n = nowLines(
      view({ answer: answer({ now: { kind: 'try', band: '15m', word: 'Fair', allDay: false, untilUnix: NOW + 3600, passedOver: { band: '20m', db: 12 } } }) }),
    )!
    expect(n.head).toBe('Now: try 15m')
    expect(n.notes[0]).toMatch(/^20m would lead, but .* about 12 dB now\.$/)
  })

  it('lists windows by day and hour, in UTC and local, with their tags', () => {
    const rows = windowRows(view(), NOW)
    expect(rows.map((r) => r.when)).toEqual([
      'today 22:00–23:00 UTC · 17:00–18:00 local',
      'tomorrow 05:00–07:00 UTC · 00:00–02:00 local',
    ])
    expect(rows[1].tags).toEqual(['grayline', 'long path', 'Kp 5 forecast'])
    expect(windowRows(view(), NOW, 1)).toHaveLength(1)
  })

  it('blames the licence, not the path, when the licence has no transmit band in the mode', () => {
    expect(noWindowLine(view({ answer: answer({ windows: [], now: { kind: 'notNow', allDay: false }, noTxBand: true, mode: 'SSB' }) }))).toBe(
      'Your license has no band to transmit SSB on, so there is nothing to suggest.',
    )
  })

  it('says when there is no workable hour, and not when now is open', () => {
    expect(noWindowLine(view({ answer: answer({ windows: [], now: { kind: 'notNow', allDay: false } }) }))).toBe(
      'The model finds no workable hour for FT8 in the next day.',
    )
    expect(noWindowLine(view({ answer: answer({ windows: [] }) }))).toBeNull()
  })

  it('says the week repeats, with a line for each forecast day that reaches the path', () => {
    const lines = weekLines(view())
    expect(lines[0]).toBe('This week: these same hours repeat each day.')
    expect(lines[1]).toMatch(/: Kp 5\.3 forecast, and this path reaches the auroral zone\.$/)
    expect(lines).toHaveLength(3)
    const none = weekLines(view({ answer: answer({ week: { flags: [] } }) }))
    expect(none).toEqual(['This week: these same hours repeat each day.', 'No Kp forecast is held, so no day can be told apart.'])
  })

  it('names the model and its month, and admits what it lacks — the gain the answer itself assumed', () => {
    expect(modelLine(view({ antGainDbi: 0 }), NOW)).toBe('P.533 monthly median for May · FT8 · antenna gain not set')
    expect(modelLine(view({ antGainDbi: 6 }), NOW)).toBe('P.533 monthly median for May · FT8')
    // No gain in the view (an older shack): nothing is claimed about it.
    expect(modelLine(view({ antGainDbi: undefined }), NOW)).toBe('P.533 monthly median for May · FT8')
    expect(modelLine(view({ antGainDbi: 0, answer: answer({ engine: 'heuristic', perMode: false }) }), NOW)).toBe(
      'Simple model · FT8 · the same for every mode',
    )
  })

  it('takes the newest spot of the call for its one line', () => {
    const rows = [
      { call: 'ea8abc', band: '15m', ageSecs: 3000 },
      { call: 'EA8ABC', band: '20m', ageSecs: 840 },
      { call: 'EA8XYZ', band: '10m', ageSecs: 10 },
    ] as never
    expect(lastSpottedLine('EA8ABC', rows)).toBe('Last spotted 14 min ago on 20m.')
    expect(lastSpottedLine('K1ABC', rows)).toBeNull()
  })

  it('starts from the radio mode when it is one it knows, else FT8', () => {
    expect(startMode('CW')).toBe('CW')
    expect(startMode('SSB')).toBe('SSB')
    expect(startMode('FT4')).toBe('FT4')
    expect(startMode('RTTY')).toBe('FT8')
    expect(startMode(null)).toBe('FT8')
  })
})

describe('meteor scatter', () => {
  it('starts on Meteors only from a radio in MSK144, on its band when that is 2 m, else 6 m', () => {
    const on = (tier: string, band: string, operatingMode = 'digital') =>
      startMode(radioModeOf({ radio: { operatingMode, band }, link: { tier } }))
    expect(on('MSK144', '2m')).toBe('Meteors 2m')
    expect(on('MSK144', '6m')).toBe('Meteors 6m')
    expect(on('MSK144', '20m')).toBe('Meteors 6m')
    expect(on('FT8', '2m')).toBe('FT8')
    expect(on('MSK144', '6m', 'cw')).toBe('CW')
    // A kept choice comes back as it was.
    expect(startMode('Meteors 2m')).toBe('Meteors 2m')
  })

  it('says the best and the poorest hours in both zones, a run round midnight or the end of the day whole', () => {
    expect(line(meteorView(), 'now')).toBe('Now: one of the best hours.')
    expect(line(meteorView(), 'best')).toBe('Best hours: 06:00–18:00 UTC · 01:00–13:00 local.')
    expect(line(meteorView(), 'poor')).toBe('Poorest: 22:00–02:00 UTC · 17:00–21:00 local.')
    // Two runs are two; no poor hour is no line.
    const two = meteorDay().hours.map((h, i) => ({ ...h, word: i === 2 || i === 5 ? ('best' as const) : ('good' as const) }))
    expect(line(meteorView({ hours: two }), 'best')).toBe(
      'Best hours: 14:00–15:00 UTC · 09:00–10:00 local; 17:00–18:00 UTC · 12:00–13:00 local.',
    )
    expect(line(meteorView({ hours: two }), 'poor')).toBeUndefined()
  })

  it('says point straight at them, and both turns and both headings only when the shack says it is worth it', () => {
    expect(line(meteorView({ turn: undefined }), 'heading')).toBe('Point straight at them: 110°.')
    expect(line(meteorView(), 'heading')).toBe(
      'This hour it is worth turning both beams about 14° to the N: you to 96°, they to 311°. If they do not turn too, point straight at them: 110°.',
    )
  })

  it('says which side has more of the trails and until when', () => {
    expect(line(meteorView(), 'side')).toBe('More of the trails are on the N side of the line until about 23:00 UTC · 18:00 local.')
    const allNorth = meteorDay().hours.map((h) => ({ ...h, side: 'N' }))
    expect(line(meteorView({ hours: allNorth }), 'side')).toBe('More of the trails are on the N side of the line all day.')
  })

  it('has a word for the distance, and the lift only on a short path', () => {
    expect(line(meteorView({ lift: 24 }, { km: 420 }), 'distance')).toMatch(/^A short path .* Lift your beam about 24°/)
    expect(line(meteorView(), 'distance')).toBe('A good distance for meteor scatter.')
    expect(line(meteorView({}, { km: 1800 }), 'distance')).toMatch(/^A long path .* slow/)
  })

  it('names a shower with its own hours here, overhead and the doubt about its peak; says when there is none', () => {
    expect(line(meteorView(), 'shower')).toBe('No big shower is near its peak. These are the everyday meteors.')
    const hours = meteorDay().hours.map((h, i) => ({ ...h, shower: (i >= 14 && i < 18) || i >= 23 }))
    const v = meteorView({ hours, shower: { name: 'Geminids', overheadUnix: NOW + 20 * 3600 } })
    expect(line(v, 'shower')).toBe(
      'The Geminids are near their peak. Their hours on this path: 02:00–06:00 UTC · 21:00–01:00 local, Fri; 11:00–12:00 UTC · 06:00–07:00 local.',
    )
    expect(line(v, 'overhead')).toBe('Around 08:00 UTC · 03:00 local they come from overhead and give little.')
    expect(line(v, 'peak')).toBe('The peak itself can come hours early or late.')
    expect(line(meteorView({ shower: { name: 'Ursids' } }), 'shower')).toBe('The Ursids are near their peak, but add little on this path.')
  })

  it('the card has the distance, the hours, the side and the heading, and no more', () => {
    expect(meteorLines(meteorView({ shower: { name: 'Ursids' } }), true).map((l) => l.key)).toEqual(['distance', 'now', 'best', 'side', 'heading'])
    expect(meteorLines(view(), true)).toEqual([])
  })

  it('says why there is no answer, and asks for a grid or a lookup where only the country is known', () => {
    const say = (state: BestTimesView['state'], over: Partial<BestTimesView> = {}) => view({ state, basis: undefined, answer: undefined, ...over })
    expect(stateLine(say('meteorClose'), 'metric')).toMatch(/^Under 300 km a meteor trail is nearly overhead/)
    expect(stateLine(say('meteorFar', { limitKm: 2200 }), 'metric')).toBe('Too far for one meteor trail. The limit on this band is about 2200 km.')
    expect(stateLine(say('meteorFar', { limitKm: 2200 }), 'imperial')).toMatch(/about 1350 mi\.$/)
    const centre = say('meteorCentre')
    expect(stateLine(centre, 'metric')).toMatch(/too rough to point by/)
    expect([invitesGrid(centre), invitesLookup(centre)]).toEqual([true, true])
    expect([invitesGrid(say('meteorFar')), invitesLookup(say('meteorClose'))]).toEqual([false, false])
  })
})

describe('in every language', () => {
  it('no line carries a percent sign, and every answer carries its basis', () => {
    const views = [
      view(),
      view({ basis: { kind: 'entity' } }),
      view({ answer: answer({ engine: 'heuristic', perMode: false, now: { kind: 'notNow', allDay: false, passedOver: { band: '20m', db: 11 } } }) }),
      view({ state: 'sameEntity', basis: undefined, answer: undefined }),
      view({ state: 'maritime', basis: undefined, answer: undefined }),
      meteorView(),
      meteorView({ turn: undefined, shower: { name: 'Geminids' } }, { km: 1900 }),
      meteorView({ hours: meteorDay().hours.map((h) => ({ ...h, shower: true })), shower: { name: 'Geminids', overheadUnix: NOW } }, { km: 400 }),
      view({ state: 'meteorFar', limitKm: 2200, answer: undefined }),
    ]
    expect(CATALOGS.length).toBeGreaterThanOrEqual(8)
    for (const [locale, catalog] of CATALOGS) {
      installCatalog(locale, catalog)
      setLocale(locale)
      for (const v of views) {
        const lines = allLines(v)
        for (const l of lines) expect(l, `${locale}: ${l}`).not.toMatch(/%/)
        if (v.state === 'answer') expect(basisLine(v), locale).toBeTruthy()
      }
      for (const from of ['typed', 'logForm', 'heard', 'callbook', 'callbookBase', 'logged'] as const) {
        const line = basisLine(view({ basis: { kind: 'grid', from, grid: 'IL18', base: 'W1AW' } }))
        expect(line, `${locale} ${from}`).toContain('EN52')
        expect(line, `${locale} ${from}`).toContain('IL18')
      }
    }
  })
})
