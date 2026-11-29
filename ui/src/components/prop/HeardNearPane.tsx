// HEARD NEAR YOU — the stations a receiver close to the operator's grid is copying right now, each with who
// has it and how far that receiver is. The strongest evidence that a station can be worked from here: not a
// model and not a spot from another continent, but a skimmer or monitor a few hundred kilometres away.
//
// What it guarantees:
//   · THE LIST IS THE STATION'S (propagation `heardnear`, on the snapshot): a report counts only when its
//     receiver has a known place, and the operator's own decodes are not in it. This box computes nothing
//     about who heard what.
//   · NEAR IS A DISTANCE FROM THE GRID, never a continent: 500 km on HF and 400 km (250 mi) on 6 m and up,
//     where a sporadic-E patch is small and a receiver further off says nothing about the operator's sky.
//     The STATION applies both (`NEAR_KM_*` here are the words for them), keeps the freshest rows of each
//     band group apart, so a busy HF window never pushes a 6 m station out, and counts every station.
//     The note says both distances, in the operator's units.
//   · THE COUNT IS THE STATION'S TOTAL, not the number of rows the list carries.
//   · THE 6M/VHF BOARD SEES 6 M AND UP ALONE (features/conditions/vhfOnly), as its other boxes do.
//   · A call selects that station on the board, as a dot on the map does. It tunes and works nothing.
//   · With no live snapshot, no grid, or a station that predates the feed, the registry draws its one line.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Calls, bands, modes, frequencies,
// distances and signal reports are data.
import type { HeardNear } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { sixUp } from '../../features/conditions/vhfOnly'
import { gridToLatLon } from '../../grid'
import { fmtDistanceKm } from '../../units'
import { t } from '../../i18n'

/** How far from the grid a receiver may be and still be "near": HF, and 6 m and up. The station's own
 *  limits (src-tauri `HEARD_NEAR_LIMITS`), restated here for the box's words. */
export const NEAR_KM_HF = 500
export const NEAR_KM_VHF = 400

/** How many rows the box lists. */
const MAX_ROWS = 60

/** The signal report's unit. A token, the same in every language. */
const DB_UNIT = 'dB'

/** The station's rows for a board: all of them, or 6 m and up alone on the 6m/VHF board. */
export function heardNearFor(rows: readonly HeardNear[], intent: PaneContext['intent'] | undefined): HeardNear[] {
  return intent === 'vhf' ? rows.filter((r) => sixUp(r.band)) : [...rows]
}

/** The board's rows and how many stations there really are, or null when there is nothing to read them from. */
function listOf(c: Pick<PaneContext, 'prop' | 'intent' | 'myGrid'>): { rows: HeardNear[]; total: number } | null {
  const list = c.prop && c.prop.source !== 'offline' ? c.prop.heardNear : undefined
  if (!list || !Array.isArray(list.rows)) return null
  if (!c.myGrid || !gridToLatLon(c.myGrid)) return null
  const rows = heardNearFor(list.rows, c.intent)
  const total = c.intent === 'vhf' ? list.vhfTotal : list.hfTotal + list.vhfTotal
  // The total is never under what is on screen (a station that sends none).
  return { rows, total: Math.max(rows.length, Number.isFinite(total) ? total : 0) }
}

/** The box's answer. Null with no snapshot, no grid or no feed. */
export function heardNearAnswer(c: Pick<PaneContext, 'prop' | 'intent' | 'myGrid' | 'units'>): string | null {
  const list = listOf(c)
  if (!list) return null
  const vhf = c.intent === 'vhf'
  const dist = fmtDistanceKm(vhf ? NEAR_KM_VHF : NEAR_KM_HF, c.units)
  const first = list.rows[0]
  if (!first) return vhf ? t('connect.heardNear.none.vhf', { dist }) : t('connect.heardNear.none', { dist })
  return t('connect.heardNear.answer', { dist, count: list.total, call: first.call, band: first.band })
}

const snrWords = (snr: number | null | undefined) => (snr == null ? '' : `${snr > 0 ? '+' : ''}${Math.round(snr)} ${DB_UNIT}`)

export function HeardNearPane({ ctx }: { ctx: PaneContext }) {
  const rows = (listOf(ctx)?.rows ?? []).slice(0, MAX_ROWS)
  return (
    <div className="near">
      {rows.length > 0 && (
        <ul className="near-rows">
          {rows.map((r) => {
            const dist = fmtDistanceKm(r.rxKm, ctx.units)
            const selected = ctx.selectedCall === r.call
            return (
              <li className="near-row" key={`${r.call} ${r.band}`}>
                <button type="button" className="near-call" aria-pressed={selected} onClick={() => ctx.onSelectCall(selected ? null : r.call)}>
                  {r.call}
                </button>
                <span className="near-band">{r.band}</span>
                <span className="near-freq">{[r.mode, r.freqMhz != null ? r.freqMhz.toFixed(3) : null].filter(Boolean).join(' ')}</span>
                <span className="near-by">
                  {r.receivers > 1 ? t('connect.heardNear.byMore', { rx: r.rxCall, dist, more: r.receivers - 1 }) : t('connect.heardNear.by', { rx: r.rxCall, dist })}
                </span>
                <span className="near-snr">{snrWords(r.snr)}</span>
                <span className="near-age">{t('connect.heardNear.age', { mins: Math.max(1, Math.round(r.ageSecs / 60)) })}</span>
              </li>
            )
          })}
        </ul>
      )}
      <p className="near-note">{t('connect.heardNear.note', { hf: fmtDistanceKm(NEAR_KM_HF, ctx.units), vhf: fmtDistanceKm(NEAR_KM_VHF, ctx.units) })}</p>
    </div>
  )
}
