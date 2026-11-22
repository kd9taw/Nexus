// THE PHONE/CW RADIO WIDGETS, SELF-FED — each face of this folder drawn from the stores, handed its
// instance and nothing else (features/widgets/cockpitWidgets), so it draws the same wherever a board puts
// it: the radio status from its slice (features/selfFed/radio), the forecast from the band menu's store,
// the licence spans from the engine, the selected station from the selection bus, the rotator's heading
// from its own read, the operator's call from the shell's slice.
//
// WHAT IT GUARANTEES
//   · NOTHING IS SHIMMED. Before a radio is staged a radio widget draws nothing, never a made-up radio;
//     the compass draws its empty rose until a rotator or a station gives it a bearing.
//   · READS ONLY. Every value here is read: the rotator's heading (`readRotator`, the read the rotator
//     strip already polls), the station's bearing (`useCallBearings`, the read-only twin of the point),
//     the licence spans. No widget here moves the rig, turns the antenna, keys or stops a transmission;
//     the band cells are plain until a frame hands them a band handler.
import { useEffect, useState } from 'react'
import { isOnAir } from '../../../types'
import { useSwrCutoff } from '../../../swrCutoff'
import { useBandConditions } from '../../../bandConditions'
import { usePrivilegeSpans } from '../../../spectrum/usePrivilegeSpans'
import { readRotator, resolveEntity } from '../../../api'
import { pollSingleFlight } from '../../../singleFlight'
import { ROTATOR_POLL_MS } from '../../rotorTargets'
import { useCallBearings } from '../../callBearing'
import { useRadio } from '../../selfFed/radio'
import { useShellChrome } from '../../selfFed/shell'
import { useWidgetSelection } from '../selectionBus'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { MeterBars } from './MeterBars'
import { NeedleMeter } from './NeedleMeter'
import { FilterShape } from './FilterShape'
import { BandPlanBar } from './BandPlanBar'
import { planLinesFor, type PlanLines } from './bandPlan'
import { BandButtons } from './BandButtons'
import { CompassDial } from './CompassDial'
import type { RadioStatus } from '../../../types'

const rated = (r: RadioStatus) => (r.ratedWatts != null && r.ratedWatts > 0 ? r.ratedWatts : 100)
/** The power the operator set, in watts, or null when the radio reports none. */
const setWatts = (r: RadioStatus) => (r.rfPower == null ? null : r.rfPower * rated(r))

/** The bar stack. */
export function MeterBarsWidget(_: CockpitWidgetProps) {
  const radio = useRadio()
  const swrCutoff = useSwrCutoff()
  if (!radio) return null
  const onAir = isOnAir(radio)
  return (
    <MeterBars
      readings={{
        sDb: onAir ? null : radio.smeterDb,
        poW: radio.txPoW,
        swr: radio.txSwr,
        alc: radio.txAlc,
        compDb: radio.txCompDb,
        poDerived: radio.txPoDerived === true,
        onAir,
      }}
      limits={{
        ratedW: rated(radio),
        setW: setWatts(radio),
        swrCutoff,
        swrVerified: radio.swrScaleVerified === true,
        alcTop: radio.txAlcZone ?? 1,
        cw: radio.operatingMode === 'cw',
      }}
    />
  )
}

/** The needle face. */
export function MeterNeedleWidget(_: CockpitWidgetProps) {
  const radio = useRadio()
  if (!radio) return null
  return <NeedleMeter sDb={radio.smeterDb ?? null} poW={radio.txPoW ?? null} onAir={isOnAir(radio)} ratedW={rated(radio)} setW={setWatts(radio)} />
}

/** The filter shape. */
export function FilterShapeWidget(_: CockpitWidgetProps) {
  const radio = useRadio()
  if (!radio) return null
  return (
    <FilterShape
      mode={radio.rigMode ?? radio.sideband}
      widthHz={radio.filterWidthHz ?? null}
      shiftHz={null}
      notchHz={radio.manualNotch ? (radio.notchFreqHz ?? null) : null}
    />
  )
}

/** How long after a failed read the station's entity is asked for again (ms): the privilege spans' own
 *  refresh. */
export const PLAN_RETRY_MS = 30_000

/** The plan the operator's station is read by, as the engine reads a spotted station (bandPlan
 *  `planLinesFor`): the operator's call, resolved to its DXCC entity by the engine's own resolver. A call
 *  nothing places, or no call set, reads by the IARU lines, as the engine's would. Null only while the
 *  first answer for the call on screen is on its way, so a US station never flashes Region 1 lines.
 *  A FAILED READ is not an answer: it draws the IARU lines for now and asks again every PLAN_RETRY_MS
 *  until the engine answers; an answer is final for its call. */
function useStationPlanLines(): PlanLines | null {
  const call = (useShellChrome()?.mycall ?? '').trim().toUpperCase()
  const [got, setGot] = useState<{ call: string; lines: PlanLines } | null>(null)
  useEffect(() => {
    if (!call) return
    let live = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const ask = () => {
      Promise.resolve()
        .then(() => resolveEntity(call))
        .then(
          (e) => {
            if (live) setGot({ call, lines: planLinesFor(typeof e === 'string' ? e : null) })
          },
          () => {
            if (!live) return
            setGot((prev) => (prev && prev.call === call ? prev : { call, lines: planLinesFor(null) }))
            retry = setTimeout(ask, PLAN_RETRY_MS)
          },
        )
    }
    ask()
    return () => {
      live = false
      clearTimeout(retry)
    }
  }, [call])
  if (!call) return 'iaru'
  return got && got.call === call ? got.lines : null
}

/** The band-plan bar for the radio's dial, in the station's own plan, with the licence hatching for the
 *  section's emission. */
export function BandPlanWidget(_: CockpitWidgetProps) {
  const radio = useRadio()
  const lines = useStationPlanLines()
  const spans = usePrivilegeSpans(radio?.operatingMode, !!radio)
  if (!radio || !lines) return null
  return <BandPlanBar band={radio.band} lines={lines} dialMhz={radio.dialMhz} txMhz={radio.splitTxMhz ?? null} privileges={spans} />
}

/** The band grid, tinted by the forecast. Plain cells: no frame hands it a band handler yet. */
export function BandGridWidget(_: CockpitWidgetProps) {
  const radio = useRadio()
  const condition = useBandConditions()
  if (!radio) return null
  return <BandButtons current={radio.band} condition={condition} />
}

/** The rotator's heading, read every rotator poll; null while no rotator answers. */
function useRotatorHeading(): number | null {
  const [az, setAz] = useState<number | null>(null)
  useEffect(
    () =>
      pollSingleFlight('compass heading', ROTATOR_POLL_MS, (owns) =>
        readRotator().then(
          (v) => {
            if (owns()) setAz(typeof v === 'number' && Number.isFinite(v) ? v : null)
          },
          () => {
            if (owns()) setAz(null)
          },
        ),
      ),
    [],
  )
  return az
}

/** The compass dial: the rotator's heading, and the selected station's bearing as its target. */
export function CompassWidget(_: CockpitWidgetProps) {
  const az = useRotatorHeading()
  const { station } = useWidgetSelection()
  const aims = useCallBearings(station ? [station] : [])
  const aim = station ? aims.get(station) : undefined
  const bearing = aim && 'bearing' in aim ? aim.bearing : null
  const grid = bearing?.pointed.to === 'grid' ? bearing.pointed.grid : null
  return <CompassDial azDeg={az} targetDeg={bearing?.pointed.bearing ?? null} targetCall={station} km={bearing?.km ?? null} targetGrid={grid} />
}
