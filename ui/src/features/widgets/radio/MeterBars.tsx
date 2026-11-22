// THE BAR STACK — S, PO, SWR, ALC and COMP as five bars with printed scales, for the Phone and CW boards.
//
// WHAT IT GUARANTEES
//   · THE FILL IS THE ZONE. A bar's fill is drawn in the colour of the zone its reading is in, and its
//     value text matches (meterZones): no rails, no second colour. An empty bar — a transmit meter in
//     receive, the S meter while transmitting, a meter the radio does not report — is a neutral track
//     with a dash, never a colour.
//   · ONE METER FAMILY. Each reading's fraction and value text are the TX meters' own (components/
//     TxMeters `poBar`, `swrBar`, `alcBar`, `compBar`), so a reading sits at the same place here as in
//     the transmit strip; only the zone colour is this module's.
//   · NO ZONE WITHOUT A SCALE. An SWR on a scale Nexus cannot vouch for is drawn neutral under the
//     `SWR?` mark (the TX meters' honesty rule); a power with no set power is neutral.
//   · CW greys COMP in place with its reason, so nothing moves between Phone and CW.
//   · THE SAME WORDS AS THE METERS IT STANDS FOR: the S-meter's and the TX meters' own tooltips (the
//     cutoff the engine acts on, the unverified scale, PO≈ for derived watts, S paused on the air).
//   · READOUTS ONLY: nothing here is a control.
import type { CSSProperties } from 'react'
import { t } from '../../../i18n'
import { alcBar, compBar, poBar, swrBar } from '../../../components/TxMeters'
import { S_MARKS, alcZone, compZone, poZone, sFraction, sLabel, sZone, swrZone, zoneColour, type MeterZone } from './meterZones'
import './radio.css'

/** The rig's own meter names, as a front panel prints them. */
const S = 'S'
const PO = 'PO'
const SWR = 'SWR'
const SWR_UNSCALED = 'SWR?'
/** SWR is a ratio and reads as one: `1.3:1`. */
const RATIO = ':1'
/** PO with the mark that says the watts are derived from the radio's meter share, not its own (TxMeters). */
const PO_DERIVED = 'PO≈'
const ALC = 'ALC'
const COMP = 'COMP'
/** An empty reading. */
const DASH = '—'

/** What the bars read. Absent or null is no reading. */
export interface MeterReadings {
  /** S meter, dB relative to S9. */
  sDb?: number | null
  poW?: number | null
  swr?: number | null
  alc?: number | null
  compDb?: number | null
  /** The watts are derived from the radio's meter share (`txPoDerived`): PO≈, as the TX meters mark it. */
  poDerived?: boolean
  /** On the air: the S meter is paused, not zeroed, and says so. */
  onAir?: boolean
}

/** What the zones are judged against. */
export interface MeterLimits {
  /** The radio's rated output: PO's full scale. */
  ratedW: number
  /** The power the operator set, or null when unknown (PO draws no zone). */
  setW: number | null
  /** The operator's high-SWR cutoff, or null when off (red from 2.5). */
  swrCutoff: number | null
  /** Whether Nexus can vouch for this radio's SWR scale. */
  swrVerified: boolean
  /** Where the radio's own ALC zone ends on the bar (`txAlcZone`), 1 by default. */
  alcTop?: number
  /** CW: COMP is greyed in place. */
  cw?: boolean
}

interface Row {
  key: 's' | 'po' | 'swr' | 'alc' | 'comp'
  name: string
  frac: number | null
  value: string
  zone: MeterZone
  marks: readonly (readonly [string, number])[]
  off?: string
  title?: string
}

const pct = (f: number) => `${(Math.max(0, Math.min(1, f)) * 100).toFixed(2)}%`

/** The five rows, read and zoned: exported for the needle face and for tests. */
export function meterRows(r: MeterReadings, l: MeterLimits): Row[] {
  const rated = l.ratedW > 0 ? l.ratedW : 100
  const rows: Row[] = []
  rows.push(
    r.sDb == null
      ? { key: 's', name: S, frac: null, value: DASH, zone: 'none', marks: S_MARKS, title: r.onAir ? t('scope.smeter.title.tx') : t('scope.smeter.title.none') }
      : {
          key: 's',
          name: S,
          frac: sFraction(r.sDb),
          value: sLabel(r.sDb),
          zone: sZone(r.sDb),
          marks: S_MARKS,
          title: t('scope.smeter.title', { reading: sLabel(r.sDb), db: Math.round(r.sDb) }),
        },
  )
  {
    const marks = [0, 0.25, 0.5, 0.75, 1].map((f) => [String(Math.round(rated * f)), f] as const)
    const b = r.poW == null ? null : poBar(r.poW, rated)
    const derived = b != null && r.poDerived === true
    rows.push({
      key: 'po',
      name: derived ? PO_DERIVED : PO,
      frac: b?.frac ?? null,
      value: b?.value ?? DASH,
      zone: b ? poZone(r.poW!, l.setW) : 'none',
      marks,
      title: derived ? t('meters.tx.po.derived') : t('meters.tx.po.title'),
    })
  }
  {
    const b = r.swr == null ? null : swrBar(r.swr)
    const marks = [
      ['1', 0],
      ['1.5', 0.25],
      ['2', 0.5],
      ['3', 1],
    ] as const
    rows.push({
      key: 'swr',
      name: b && !l.swrVerified ? SWR_UNSCALED : SWR,
      frac: b?.frac ?? null,
      value: b ? `${r.swr!.toFixed(1)}${RATIO}` : DASH,
      zone: b ? swrZone(r.swr!, l.swrCutoff, l.swrVerified) : 'none',
      marks,
      title: !l.swrVerified ? t('meters.tx.swr.unverified') : l.swrCutoff != null ? t('meters.tx.swr.cutoff', { ratio: l.swrCutoff.toFixed(1) }) : t('meters.tx.swr.title'),
    })
  }
  {
    const top = l.alcTop ?? 1
    const b = r.alc == null ? null : alcBar(r.alc, top)
    const marks = [
      ['0', 0],
      ['50', 0.5],
      ['100', 1],
    ] as const
    rows.push({ key: 'alc', name: ALC, frac: b?.frac ?? null, value: b?.value ?? DASH, zone: b ? alcZone(r.alc!, top) : 'none', marks, title: t('meters.tx.alc.title') })
  }
  {
    const b = l.cw || r.compDb == null ? null : compBar(r.compDb)
    const marks = [
      ['0', 0],
      ['10', 0.4],
      ['20', 0.8],
    ] as const
    rows.push({
      key: 'comp',
      name: COMP,
      frac: b?.frac ?? null,
      value: l.cw ? t('radioWidgets.meters.phoneOnly') : (b?.value ?? DASH),
      zone: b ? compZone(r.compDb!) : 'none',
      marks,
      off: l.cw ? t('radioWidgets.meters.phoneOnly') : undefined,
      title: t('meters.tx.comp.title'),
    })
  }
  return rows
}

/** The bar stack. */
export function MeterBars({ readings, limits }: { readings: MeterReadings; limits: MeterLimits }) {
  const rows = meterRows(readings, limits)
  return (
    <div className="rw-bars" role="group" aria-label={t('radioWidgets.meters.aria')}>
      {rows.map((row) => {
        const colour = row.frac == null ? null : zoneColour(row.zone)
        const fill: CSSProperties | undefined = row.frac == null ? undefined : { width: pct(row.frac), ...(colour ? { backgroundColor: colour } : {}) }
        return (
          <div
            key={row.key}
            className="rw-bar-row"
            data-meter={row.key}
            data-zone={row.frac == null ? 'empty' : row.zone}
            data-off={row.off ? '' : undefined}
            title={row.off ?? row.title}
          >
            <span className="rw-bar-name">{row.name}</span>
            <span className="rw-bar-track">
              <span className="rw-bar-scale" aria-hidden="true">
                {row.marks.map(([label, f]) => (
                  <span key={label} className="rw-bar-mark" style={{ left: pct(f) }}>
                    {label}
                  </span>
                ))}
              </span>
              <span className="rw-bar-rail" aria-hidden="true">
                {fill && <span className="rw-bar-fill" style={fill} />}
              </span>
            </span>
            <span className="rw-bar-value" style={colour ? { color: colour } : undefined}>
              {row.value}
            </span>
          </div>
        )
      })}
    </div>
  )
}
