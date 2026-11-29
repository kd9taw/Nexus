// COMING UP — what the band model expects to change over the hours ahead: which band opens next and which
// closes, each band's next change, soonest first. The future half of "what changed" (the openings log is
// the past half).
//
// What it guarantees:
//   · THE 24h BAND×HOUR BOX'S OWN FORECAST. It reads the same per-band, per-UTC-hour likelihood
//     (`BandOutlook.hourly`, the modelled band outlook toward the long-haul DX directions) and the model's
//     own "workable" line (propViz `OPEN_THRESHOLD`, Fair), so a row here and a cell there cannot disagree.
//   · A FORECAST, NOT A REPORT. Nothing here was heard; every row is the model's. The box says so.
//   · EACH BAND'S NEXT CHANGE ONLY, and only inside the window (`COMING_HOURS`): a band that stays as it is
//     has no row.
//   · HOURS ARE THE MODEL'S: a change is placed at the start of the UTC hour whose cell differs from now's.
//
// Pure: the caller supplies the forecast and the UTC hour it is now.
import type { BandOutlook } from '../../types'
import { OPEN_THRESHOLD } from '../../propViz'

/** How far ahead it looks, hours. */
export const COMING_HOURS = 12

export interface Coming {
  band: string
  change: 'opens' | 'closes'
  /** The UTC hour (0–23) the change is placed at. */
  hour: number
  /** Whole hours from the hour it is now. */
  inHours: number
}

export function comingChanges(bands: readonly BandOutlook[], nowHour: number, hours = COMING_HOURS): Coming[] {
  const out: Coming[] = []
  for (const b of bands) {
    const h = b.hourly ?? []
    if (h.length < 24) continue
    const open = (hour: number) => (h[((hour % 24) + 24) % 24] ?? 0) >= OPEN_THRESHOLD
    const now = open(nowHour)
    for (let d = 1; d <= hours; d++) {
      if (open(nowHour + d) === now) continue
      out.push({ band: b.band, change: now ? 'closes' : 'opens', hour: (nowHour + d) % 24, inHours: d })
      break
    }
  }
  return out.sort((x, y) => x.inHours - y.inHours)
}
