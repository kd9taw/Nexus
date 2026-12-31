// The table both windows' tests of a click on a skimmer's spot read (#823): App.skimmedSpots.test.tsx and
// DetachedPanel.skimmedSpots.test.tsx. The dial, the rig's mode and Enable TX of the same clicks are the
// station's half, src-tauri/src/skimmed_spot_tests.rs.
import { buildChaseTargets, chaseWork } from './features/chase'
import type { MapSpot, NeedAlert, SpotRow } from './types'

/** A DX and a US call on three bands, with what the band plan says of each frequency
 *  (`classify_spot_mode`: a US call by the FCC's lines, anyone else by IARU's). */
export const PLACES = [
  { call: 'HI3K', band: '80m', freqMhz: 3.585, guess: 'Digital' },
  { call: 'K1ABC', band: '80m', freqMhz: 3.585, guess: 'Digital' },
  { call: 'HI3K', band: '40m', freqMhz: 7.0898, guess: 'Phone' },
  { call: 'K1ABC', band: '40m', freqMhz: 7.0898, guess: 'Digital' },
  { call: 'HI3K', band: '40m', freqMhz: 7.045, guess: 'Digital' },
  { call: 'K1ABC', band: '40m', freqMhz: 7.045, guess: 'CW' },
  { call: 'HI3K', band: '20m', freqMhz: 14.12, guess: 'Phone' },
  { call: 'K1ABC', band: '20m', freqMhz: 14.12, guess: 'Digital' },
] as const
export type Place = (typeof PLACES)[number]

/** The words that choose the screen, and the rest: a word that names no screen, and no word at all, which is
 *  also every human's spot (the station never sends a word out of a human's comment). */
export const NAMING = ['CW', 'RTTY', 'FT8', 'FT4', 'PSK', 'PSK31', 'PSK63'] as const
export const SILENT = ['JS8', 'JT65', 'MFSK', null] as const
export type Word = (typeof NAMING)[number] | (typeof SILENT)[number]

export const spotRow = (p: Place, word: Word): SpotRow =>
  ({
    call: p.call, entity: '', zone: 0, band: p.band, freqMhz: p.freqMhz, mode: p.guess, submode: word,
    spotter: 'W3LPL-#', corroborators: [], ageSecs: 30, comment: '', licensed: true,
  }) as unknown as SpotRow

/** The dot the station draws of that spot: `skimmed` only for a word that chooses the screen. */
export const mapSpot = (p: Place, word: Word): MapSpot =>
  ({
    call: p.call, lat: 0, lon: 0, band: p.band, heardMe: false, ageSecs: 30, time: 0, approx: true,
    freqMhz: p.freqMhz, mode: p.guess,
    ...((NAMING as readonly unknown[]).includes(word) ? { skimmed: word } : {}),
  }) as MapSpot

/** The Needed row the station makes of that spot: FT8, FT4 and RTTY by name, any other by its class, with
 *  the exact mode beside it where there is one ("PSK" names none). */
export const needRow = (p: Place, word: Word): NeedAlert => {
  const named = (NAMING as readonly unknown[]).includes(word) ? (word as string) : null
  const mode = named == null ? p.guess : /^PSK/.test(named) ? 'Digital' : named
  const exactMode = named === 'PSK' ? null : (named ?? (p.guess === 'CW' ? 'CW' : null))
  return {
    call: p.call, entity: '', band: p.band, zone: 0, tags: ['NewBand'], priority: 30, headline: '', mode, exactMode,
    freqMhz: p.freqMhz, rule: 'cluster',
  } as NeedAlert
}

/** The screen a click opens and what the station is asked: the section, the tier it must be on, whether
 *  Enable TX is to be left as it is, and whether the station looks the spot up for its dial. */
export interface Landing {
  section: string
  view: string
  tier?: 'FT8' | 'FT4'
  keepTx: boolean
  skimmed: boolean
}
const CLASS: Record<string, Landing> = {
  CW: { section: 'cw', view: 'cw', keepTx: false, skimmed: false },
  Phone: { section: 'phone', view: 'phone', keepTx: false, skimmed: false },
  Digital: { section: 'digital', view: 'operate', keepTx: false, skimmed: false },
}
/** Before #823 every click but FT8's, FT4's and a Needed RTTY row's landed by `guess`. */
export function landing(p: Place, word: Word): Landing {
  switch (word) {
    case 'CW':
      // Where the frequency said data the click opened FT, which arms nothing.
      return { section: 'cw', view: 'cw', keepTx: p.guess === 'Digital', skimmed: false }
    case 'RTTY':
      return { section: 'rtty', view: 'rtty', keepTx: p.guess === 'Digital', skimmed: true }
    case 'FT8':
    case 'FT4':
      return { ...CLASS.Digital, tier: word }
    case 'PSK':
    case 'PSK31':
    case 'PSK63':
      return { section: 'keyboard', view: 'psk', keepTx: false, skimmed: true }
    default:
      return CLASS[p.guess]
  }
}

/** The same of a Needed row. An RTTY one opened RTTY before, and armed. A bare "PSK" one names no exact mode,
 *  so it opens by its class. A CW one names the feed, and the station finds the skimmer's word if there is one. */
export function neededLanding(p: Place, word: Word): Landing {
  const l = word === 'PSK' ? CLASS.Digital : landing(p, word)
  return { ...l, keepTx: false, skimmed: l.skimmed || l.view === 'cw' }
}

/** What a Chase box's Work button hands up of that Needed row. */
export const chaseSpot = (p: Place, word: Word) => chaseWork(buildChaseTargets([needRow(p, word)], null, 0)[0])

/** The same of a Chase box. It has no guess to hand up beside the word, so a CW row leaves Enable TX to the
 *  station, which holds the spot (`arms_anew`); an RTTY one opened FT or Phone before, and arms nothing. */
export function chaseLanding(p: Place, word: Word): Landing {
  const l = neededLanding(p, word)
  return { ...l, keepTx: l.view === 'rtty' }
}

/** The same Needed row when the station is also on the air from a park: its park goes with the click. */
export const PARK = { program: 'POTA', reference: 'US-0001' }
export const parkRow = (p: Place, word: Word): NeedAlert => ({ ...needRow(p, word), park: PARK })
/** The park a Work of that row carries: only to a screen whose log line takes it. The rest tag the hunt. */
export const parkOf = (l: Landing) => (l.view === 'cw' || l.view === 'phone' ? PARK : null)

/** One `workSpot` call read as a [`Landing`], with the frequency, band and call it named. */
export function asked(args: readonly unknown[]) {
  const [section, freqMhz, band, call, tier, park, keepTx, skimmed] = args
  return { section, freqMhz, band, call, tier, park: park ?? null, keepTx: keepTx === true, skimmed: skimmed === true }
}
