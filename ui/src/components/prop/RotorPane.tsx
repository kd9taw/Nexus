// The Rotor pane — a real control surface for the rotctld rotator (the Phase-1
// plumbing shipped earlier: point/point-at-call/read; this adds the cockpit).
// Compass rose with the LIVE azimuth needle (polled while mounted), click-the-
// rose or type to slew, STOP, and the WMM magnetic heading beside true so a
// compass-zeroed controller reads the same number. Draws only its box's one
// line when no rotator is CONFIGURED — honesty: a needle with no rotctld behind
// it would be an ornament. A configured rotator
// that does not report its position keeps the pane, with "—" where the needle
// would be: pointing and STOP do not depend on the readback.
//
// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): the prose is in
// the catalog under `rotor.pane.*`. Its ■ STOP halts ROTATION, not a transmission — it is on no
// cockpit's stop-line census and no sweep looks for it — so nothing here is deferred.
//
// The units rule lands on the COMPASS: every azimuth and elevation in degrees, the true/
// magnetic `°T`/`°M` marks, the `az°` and `el°` the entry fields ask for, the `EL` plate and the
// four cardinal letters are the vocabulary of the instrument and stay in the code.
//
// ELEVATION (2026-09-29, the Yaesu G-5500): shown and settable only when the rotator's own
// backend declares an elevation axis (`read_rotator_state`'s `elRange`, from rotctld's
// `\dump_state` — never guessed from the model's name), within the range it declares. Each move
// carries the other axis only while the mast is still on its way to it (features/rotorTargets);
// otherwise the backend keeps that axis where the rotator reports it. The one ■ STOP stops both.
// A browser on Nexus Remote keeps the azimuth-only pane it had.
//
// LINE 2, BESIDE A COCKPIT (`entryCall`): the call in that cockpit's log entry, the bearing and
// distance to it, and Point. The bearing is the station's own answer to "where would a point at
// this call turn the antenna" (`rotatorBearingToCall`: the point's resolver, read only), never one
// worked out here, so the number shown is the number Point turns to. Point is the cockpits'
// point-at-call (`rotorPointAt`), short path, and LP beside it the long way round (#338, the
// cockpit strip's pair: two buttons, never a toggle, since every bearing Nexus shows is short path
// and a state misread points the beam 180° wrong). They turn the antenna and nothing else: they key
// nothing, and this pane's ■ STOP stops rotation, never a transmission. No bearing is said in words
// (the station is not placed, or the operator's own grid is not set), never drawn as a number
// nobody resolved; no call, no line. A browser has no line 2 at all: the bearing read is the
// desktop's, and Nexus Remote offers it nothing new.
//
// THE STATION ON THE ROSE (2026-10-14, asked for by a user as an instant indication of how far the
// antenna is off and whether to point): line 2's bearing is drawn on the rose too, dotted from the
// hub to a bug on the rim, under both needles, and line 2 says how far off it the antenna is, "20°
// off", the short way round. It is line 2's own answer, so it shows exactly when line 2 has a
// bearing: no call, no station placed, no grid of your own, a failed read or a browser draws
// neither. The rose is TRUE north up: the needle is the rotator's reading, and the bearing is the
// one Point sends the rotator as it stands, so no declination touches either. No reading from the
// rotator, no number: an "off" from a needle nobody read would be a guess.
//
// THE MOON (EME, 2026-11-03): with the station's grid set, a line under the controls says where the
// Moon stands from the station (`moon_status`: topocentric, parallax included, no refraction) and
// offers Follow the Moon, which turns the rotator after it — the elevation too where the backend
// declares one — and holds the antenna while the Moon is below the horizon. It is one tracker with
// the satellite pass: arming a pass ends it, it disarms a live pass, and stopSatTrack (Stop following,
// ■ STOP and every manual move here) ends it. Beside a cockpit whose call's grid the station knows,
// the line also gives the next EME window with that station (the Moon above the horizon at both
// ends). Rotators only: nothing here keys, tunes or corrects Doppler.
//
// NO ROTATOR, A STATION SELECTED: the box is the shared compass dial's bearing-only face (features/widgets/radio/
// CompassDial, the operator's reference: the short-path line and the dashed long-path line with their bearings,
// the bearing in the centre, SP / LP / DISTANCE / GRID under it), so a rotation direction is shown on the one
// compass everywhere. It is a drawing with nothing to press: no rotator, nothing to point.
//
// IN THE DASHBOARD RAIL the pane is compact in a short box and grows into a taller or wider one: the
// rose and the readings as big as the box holds, centred (rotorFit.ts measures the box; styles.css draws).
import { useEffect, useRef, useState } from 'react'
import {
  getDeclination,
  getMoonStatus,
  getSatTrackStatus,
  getSettings,
  pointRotator,
  pointRotatorElevation,
  readRotatorState,
  rotatorBearingToCall,
  startMoonTrack,
  stopRotator,
  stopSatTrack,
} from '../../api'
import type { CallBearing, MoonStatus, MoonTrack, RotatorState, SatTrackStatus } from '../../types'
import { magneticDeg } from '../../grid'
import { pushToast } from '../../toast'
import { t } from '../../i18n'
import { pollSingleFlight } from '../../singleFlight'
import { follow, gap, pending, ROTATOR_POLL_MS, type Pending } from '../../features/rotorTargets'
import { FRESH, observe, shown as liveView, type Liveness } from '../../features/rotorLiveness'
import { fmtDistanceKm, useUnits } from '../../units'
import { pointedTo, rotorPointAt } from '../rotorPointAt'
import { useRotorFit } from './rotorFit'
import { CompassDial } from '../../features/widgets/radio/CompassDial'

const SIZE = 148
const R = SIZE / 2 - 10

/** The on-air abbreviation for the reciprocal heading: an invariant token, as on RotorStrip. */
const LONG_PATH = 'LP'

/** The Moon's mark on its line. */
const MOON = '☾'

/** The words for each state of the Moon follow. */
function moonState(tr: MoonTrack): string {
  if (tr.state === 'belowHorizon') return t('rotor.pane.moon.below')
  if (tr.state === 'rotorLost') return t('rotor.pane.moon.lost')
  return tr.elevation ? t('rotor.pane.moon.following') : t('rotor.pane.moon.following.azOnly')
}

/** A unix time as the UTC clock the operator logs by. */
function utcHm(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(11, 16)
}

/** The instrument's own marks: the compass points, and the abbreviation the bearing field asks
 *  for. Tokens, named so the catalog guard reads them as a decision. */
const CARDINALS = ['N', 'E', 'S', 'W']
const AZ_ENTRY = 'az°'
/** The elevation's plate and the abbreviation its entry field asks for. */
const EL_PLATE = 'EL'
const EL_ENTRY = 'el°'

function azFromClick(e: React.MouseEvent<SVGSVGElement>): number {
  const rect = e.currentTarget.getBoundingClientRect()
  const dx = e.clientX - rect.left - rect.width / 2
  const dy = e.clientY - rect.top - rect.height / 2
  return (Math.atan2(dx, -dy) * (180 / Math.PI) + 360) % 360
}

/** Why the station has no bearing for a call: the code its bearing read refused with, or null for a
 *  failure it did not name (then no bearing is drawn, and Point stays: the point says what it finds). */
type NoBearing = 'noGrid' | 'unknownStation' | null

function noBearing(e: unknown): NoBearing {
  const code = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  return code === 'noGrid' || code === 'unknownStation' ? code : null
}

/** The station's last answer for line 2, and the call it answered for. */
type EntryAim = { call: string } & ({ bearing: CallBearing } | { why: NoBearing })

/** The selected station as the bearing-only face draws it (no rotator configured). */
export interface RotorStation {
  call: string
  deg: number
  km: number
  grid: string | null
}

export function RotorPane({ entryCall = null, station = null }: { entryCall?: string | null; station?: RotorStation | null } = {}) {
  // null = never read (no rotator / daemon down) → pane hides itself.
  const [az, setAz] = useState<number | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  const [entry, setEntry] = useState('')
  // The elevation as the rotator reports it, and the range its backend declares — null for a
  // rotator with no elevation axis, which is what keeps the elevation out of the pane there.
  const [el, setEl] = useState<number | null>(null)
  const [elRange, setElRange] = useState<[number, number] | null>(null)
  const [targetEl, setTargetEl] = useState<number | null>(null)
  const [elEntry, setElEntry] = useState('')
  // What this pane still hands over for the axis it is NOT moving (features/rotorTargets):
  // followed through every reading, dropped on arrival, STOP, a satellite track or a failure.
  const pendingAz = useRef<Pending | null>(null)
  const pendingEl = useRef<Pending | null>(null)
  const [declination, setDeclination] = useState<number | null>(null)
  // Satellite auto-track owning the rotor right now (Satellites section's loop).
  // Shown so the operator knows WHY the needle moves on its own — and so a manual
  // slew/STOP halts the LOOP, not just one command the loop's next 3 s tick redoes.
  const [satTrack, setSatTrack] = useState<SatTrackStatus | null>(null)
  // Is a rotator CONFIGURED at all? Split from "is it reading back", because the two are
  // different stations and only one of them should lose the pane — see the null branch below.
  const [configured, setConfigured] = useState(false)
  // What the last read found. ⚠️ A rotator that reports no position and one that does not answer
  // at all are different stations: the Hy-Gain DCU-1 has no read-back and still points; a
  // controller that is switched off answers nothing, and "pointing still works" is then untrue
  // (a tester read "Error 61" on every command).
  const [reading, setReading] = useState<RotatorState['reading'] | null>(null)
  // The grace (features/rotorLiveness): a rotator that has answered keeps its last reading, drawn
  // as stale, until it has missed a few polls in a row, so one lost reply is not a lost rotator.
  const live = useRef<Liveness>(FRESH)
  const [stale, setStale] = useState(false)
  // THE MOON (EME): where it stands from the station, and the rotator's Moon follow while it owns
  // the mast. Null until the station's grid places it. `dxGrid` is line 2's station grid, when the
  // station knows it, for the EME window with it.
  const [moon, setMoon] = useState<MoonStatus | null>(null)
  const dxGrid = useRef<string | null>(null)
  // The grid `moon` was asked about: a window answer is for that grid, and none other.
  const [moonFor, setMoonFor] = useState<string | null>(null)
  const alive = useRef(true)
  const units = useUnits()
  // LINE 2's call: the desktop's only (see the header).
  const aimCall = entryCall ? entryCall : null
  const [aim, setAim] = useState<EntryAim | null>(null)
  // The pane, for its box's measure (rotorFit): in the dashboard rail it grows into a taller box.
  const pane = useRef<HTMLElement>(null)
  const shown = az != null || configured
  useRotorFit(pane, shown)

  useEffect(() => {
    alive.current = true
    getSettings()
      .then((st) => {
        if (alive.current) setConfigured((st.rotatorModel ?? 0) > 0 || st.rotatorHost.trim() !== '')
      })
      .catch(() => {})
    // One single-flight poll (#335): `read_rotator` takes the engine mutex (before the rotator
    // I/O), so a tick skips while the last read is still out.
    const stop = pollSingleFlight('rotor pane', 2_000, (owns) =>
      Promise.allSettled([
        readRotatorState().then((st) => {
          if (!owns()) return
          live.current = observe(live.current, st)
          const v = liveView(live.current)
          setStale(v.stale)
          setAz(v.state?.azDeg ?? null)
          setReading(v.state?.reading ?? null)
          setEl(v.state?.elDeg ?? null)
          // Absent: rotctld did not answer what the rotator can do this time, so what was
          // known stands. No rotator at all is null.
          if (st == null) setElRange(null)
          else if (st.elRange !== undefined) setElRange(st.elRange)
          // A stale reading is the last one again: it says nothing new about where a slew got to.
          if (!v.stale) {
            pendingAz.current = follow(pendingAz.current, v.state?.azDeg ?? null, true)
            pendingEl.current = follow(pendingEl.current, v.state?.elDeg ?? null, false)
          }
        }).catch(() => {
          if (!owns()) return
          live.current = observe(live.current, 'failed')
          const v = liveView(live.current)
          setStale(v.stale)
          setAz(v.state?.azDeg ?? null)
          setReading(v.state?.reading ?? null)
          setEl(v.state?.elDeg ?? null)
        }),
        (() => {
          const asked = dxGrid.current
          return getMoonStatus(asked).then((m) => {
            if (!owns()) return
            setMoon(m)
            setMoonFor(asked)
          })
        })(),
        getSatTrackStatus().then((t) => {
          if (!owns()) return
          setSatTrack(t)
          // A pass owns the mast: nothing this pane sent before it may be handed over after it.
          if (t) pendingAz.current = pendingEl.current = null
        }),
      ]),
    )
    getDeclination()
      .then((d) => alive.current && setDeclination(d))
      .catch(() => {})
    return () => {
      alive.current = false
      stop()
    }
  }, [])

  // Line 2's bearing: asked the moment the entry's call changes and again on every poll, because
  // what the station knows of the call moves under it (the log form's grid lands from the callbook
  // a moment after the call is typed, and the bearing moves with it). An answer goes with its poll.
  useEffect(() => {
    if (!aimCall) return
    const stop = pollSingleFlight('rotor pane entry', ROTATOR_POLL_MS, (owns) =>
      rotatorBearingToCall(aimCall).then(
        (bearing) => {
          if (owns()) setAim({ call: aimCall, bearing })
        },
        (e) => {
          if (owns()) setAim({ call: aimCall, why: noBearing(e) })
        },
      ),
    )
    return () => {
      stop()
      setAim(null)
    }
  }, [aimCall])

  // ⭐ A ROTATOR YOU CANNOT READ IS STILL A ROTATOR YOU CAN POINT. This used to be
  // `if (az == null) return null`, which deleted the rose, the click-to-slew, the typed bearing
  // AND the STOP button the moment the readback failed — and readback fails for reasons that
  // have nothing to do with pointing. Model 403 (Hy-Gain DCU-1/DCU-1X, a curated entry) has no
  // `get_position` in the bundled Hamlib at all: it answers `p` with `RPRT -11` for ever while
  // taking every `P` perfectly. Its owner had no compass, no slew and no stop.
  //
  // So the two states are separated: no rotator CONFIGURED draws only the box's one line (most
  // stations; drawn here, since the frame never sees a null from this component), while a rotator
  // that is configured but not reporting keeps its whole control surface with an honest "—" where
  // the needle would be. A fake needle would be the dishonest half; a missing STOP button is the
  // dangerous one.
  if (!shown)
    return station ? (
      <section className="rotor-pane rotor-pane--bearing panel">
        <CompassDial azDeg={null} targetDeg={station.deg} targetCall={station.call} km={station.km} targetGrid={station.grid} />
        <p className="pane-basic">{t('connect.pane.rotor.basic')}</p>
      </section>
    ) : (
      <p className="pane-basic">{t('connect.pane.rotor.basic')}</p>
    )

  const slew = (deg: number) => {
    const d = ((Math.round(deg) % 360) + 360) % 360
    setTarget(d)
    // An elevation still on its way goes with the bearing; otherwise the backend keeps the
    // elevation where the rotator reports it.
    const withEl = pendingEl.current?.deg
    pendingAz.current = pending(d)
    // ALWAYS stop the sat track first (no-op when idle): while a track owns the
    // rotor the loop re-commands az/el every 3 s, so a bare pointRotator would be
    // reverted within one tick. Halt the loop, then take the rotor manually.
    stopSatTrack()
      .then(() => {
        setSatTrack(null)
        return withEl === undefined ? pointRotator(d) : pointRotator(d, withEl)
      })
      .catch((e) => {
        pendingAz.current = null
        pushToast(
          t('rotor.pane.slew.failed', { error: e instanceof Error ? e.message : String(e) }),
          'error',
        )
      })
  }

  const elevate = (deg: number) => {
    if (!elRange) return
    const [lo, hi] = elRange
    const e = Math.round(deg)
    // Refused here, before anything is sent, rather than clamped onto the stop.
    if (!Number.isFinite(e) || e < lo || e > hi) {
      pushToast(t('rotor.pane.el.outside', { min: lo, max: hi }), 'error')
      return
    }
    setTargetEl(e)
    const withAz = pendingAz.current?.deg
    pendingEl.current = pending(e)
    stopSatTrack()
      .then(() => {
        setSatTrack(null)
        return withAz === undefined ? pointRotatorElevation(e) : pointRotatorElevation(e, withAz)
      })
      .catch((err) => {
        pendingEl.current = null
        pushToast(
          t('rotor.pane.slew.failed', { error: err instanceof Error ? err.message : String(err) }),
          'error',
        )
      })
  }

  const needle = (deg: number, len: number) => {
    const rad = (deg - 90) * (Math.PI / 180)
    return { x: SIZE / 2 + len * Math.cos(rad), y: SIZE / 2 + len * Math.sin(rad) }
  }
  const cur = az != null ? needle(az, R - 8) : null
  const tgt = target != null ? needle(target, R - 2) : null
  const mag = az != null ? magneticDeg(az, declination) : null
  const silent = az == null && reading === 'notAnswering'
  // An answer is for the call it was asked about: one for the call before is no answer.
  const entryAim = aimCall != null && aim?.call === aimCall ? aim : null
  const entryBearing = entryAim && 'bearing' in entryAim ? entryAim.bearing : null
  const entryWhy = entryAim && 'why' in entryAim ? entryAim.why : null
  // The station on the rose (the header): line 2's bearing as Point sends it, and how far off it the
  // antenna is, from the two whole numbers the pane shows, so the three agree.
  const toward = entryBearing ? entryBearing.pointed.bearing : null
  // The EME window is asked about the station's own grid only, never a country's centre.
  dxGrid.current = entryBearing?.pointed.to === 'grid' ? entryBearing.pointed.grid : null
  const off = toward != null && az != null ? gap(Math.round(az), Math.round(toward) % 360, true) : null

  // FOLLOW THE MOON: the mast goes where the Moon is from now on, so nothing this pane sent before may
  // be handed over after it. It ends with the one Stop every tracker answers to (stopSatTrack), which
  // a manual move and ■ STOP call first, and when a satellite pass is armed.
  const followMoon = () => {
    pendingAz.current = pendingEl.current = null
    setTarget(null)
    setTargetEl(null)
    startMoonTrack()
      .then((track) => setMoon((m) => (m ? { ...m, track } : m)))
      .catch((e) =>
        pushToast(t('rotor.pane.moon.failed', { error: e instanceof Error ? e.message : String(e) }), 'error'),
      )
  }
  const stopMoon = () => {
    stopSatTrack()
      .then(() => setMoon((m) => (m ? { ...m, track: null } : m)))
      .catch((e) =>
        pushToast(t('rotor.stop.failed', { error: e instanceof Error ? e.message : String(e) }), 'error'),
      )
  }

  const pointAtEntry = (call: string, longPath = false) => {
    // The mast goes where the station sends it now, so nothing this pane sent before may be handed
    // over after it (features/rotorTargets), and its own target needle and "→" lines no longer say
    // where the mast is going.
    pendingAz.current = pendingEl.current = null
    setTarget(null)
    setTargetEl(null)
    rotorPointAt()(call, longPath)
  }

  return (
    <section className="rotor-pane panel" ref={pane}>
      <div className="rotor-row">
        {/* The viewBox lets the sheet draw the rose smaller (the dashboard rail's box) without cropping it;
            at its own size it changes nothing. */}
        <svg
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="rotor-rose"
          onClick={(e) => slew(azFromClick(e))}
          role="img"
          aria-label={
            az != null
              ? t('rotor.pane.rose.aria', { deg: Math.round(az) })
              : t('rotor.pane.rose.aria.unknown')
          }
        >
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} className="rotor-ring" />
          {CARDINALS.map((c, i) => {
            const p = needle(i * 90, R - 14)
            return (
              <text key={c} x={p.x} y={p.y + 4} textAnchor="middle" className="rotor-cardinal">
                {c}
              </text>
            )
          })}
          {Array.from({ length: 12 }, (_, i) => {
            const a = i * 30
            const o = needle(a, R)
            const inn = needle(a, R - 5)
            return <line key={a} x1={inn.x} y1={inn.y} x2={o.x} y2={o.y} className="rotor-tick" />
          })}
          {/* The station's bearing, under both needles. Drawn at north and turned, so it scales with the
              rose; it takes no clicks (styles.css), so a click on it slews as the rose does. */}
          {toward != null && (
            <g className="rotor-bearing" transform={`rotate(${toward} ${SIZE / 2} ${SIZE / 2})`}>
              <line x1={SIZE / 2} y1={SIZE / 2} x2={SIZE / 2} y2={SIZE / 2 - R} className="rotor-bearing-line" />
              <path d={`M ${SIZE / 2} ${SIZE / 2 - R} l -4 -7 h 8 z`} className="rotor-bearing-bug" />
            </g>
          )}
          {tgt && (
            <line
              x1={SIZE / 2}
              y1={SIZE / 2}
              x2={tgt.x}
              y2={tgt.y}
              className="rotor-needle target"
            />
          )}
          {cur && (
            <line
              x1={SIZE / 2}
              y1={SIZE / 2}
              x2={cur.x}
              y2={cur.y}
              className={stale ? 'rotor-needle stale' : 'rotor-needle'}
            />
          )}
          <circle cx={SIZE / 2} cy={SIZE / 2} r={3} className="rotor-hub" />
        </svg>
        <div className="rotor-side">
          <div
            className={stale ? 'rotor-az mono stale' : 'rotor-az mono'}
            title={
              stale
                ? t('rotor.pane.stale')
                : az == null
                ? silent
                  ? t('rotor.pane.notAnswering')
                  : t('rotor.pane.az.title.unknown')
                : mag != null
                  ? t('rotor.pane.az.title.magnetic', { deg: Math.round(az), mag })
                  : t('rotor.pane.az.title')
            }
          >
            {az == null ? '—°T' : `${Math.round(az)}°T`}
            {mag != null && <span className="rotor-mag"> {mag}°M</span>}
          </div>
          {elRange && (
            <div
              className={stale ? 'rotor-el mono stale' : 'rotor-el mono'}
              title={t('rotor.pane.el.title', { min: elRange[0], max: elRange[1] })}
            >
              {EL_PLATE} {el == null ? '—' : Math.round(el)}°
            </div>
          )}
          <div className="rotor-entry">
            <input
              className="settings-input mono"
              type="number"
              min={0}
              max={359}
              placeholder={AZ_ENTRY}
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && entry.trim() !== '') {
                  slew(Number(entry))
                  setEntry('')
                }
              }}
              aria-label={t('rotor.pane.entry.aria')}
            />
            {elRange && (
              <input
                className="settings-input mono"
                type="number"
                min={elRange[0]}
                max={elRange[1]}
                placeholder={EL_ENTRY}
                value={elEntry}
                onChange={(e) => setElEntry(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && elEntry.trim() !== '') {
                    elevate(Number(elEntry))
                    setElEntry('')
                  }
                }}
                aria-label={t('rotor.pane.el.entry.aria', { min: elRange[0], max: elRange[1] })}
              />
            )}
            <button
              type="button"
              className="rotor-stop"
              onClick={() => {
                // One STOP for both axes (rotctld `S`, the GS-232B's All Stop), and nothing this
                // pane sent before it may be handed over after it: the next move keeps both axes
                // where they stopped.
                pendingAz.current = pendingEl.current = null
                // Stop the track first (no-op when idle): the satTrack poll is up to
                // 2 s stale, and a bare rotor stop mid-pass would be undone by the
                // loop's next 3 s tick. Belt-and-braces halt.
                stopSatTrack()
                  .then(() => {
                    setSatTrack(null)
                    return stopRotator()
                  })
                  .then(() => {
                    // Stopped, so heading nowhere: what it was sent to is no longer on its way.
                    // Not before the rotator answers — a stop that failed may leave it moving.
                    setTarget(null)
                    setTargetEl(null)
                  })
                  .catch((e) =>
                    pushToast(
                      t('rotor.stop.failed', {
                        error: e instanceof Error ? e.message : String(e),
                      }),
                      'error',
                    ),
                  )
              }}
              title={t('rotor.pane.stop.title')}
            >
              {t('rotor.pane.stop.label')}
            </button>
          </div>
          {/* Line 2, under the controls for the reason the lines below are: above them it would move
              ■ STOP every time a call was entered or logged. */}
          {aimCall && (
            <div
              className="rotor-aim"
              title={
                entryBearing
                  ? t('rotor.pane.aim.title', { call: aimCall, to: pointedTo(entryBearing.pointed) })
                  : undefined
              }
            >
              <span className="rotor-aim-to mono">
                → {aimCall}
                {entryBearing &&
                  ` ${Math.round(entryBearing.pointed.bearing) % 360}° (${fmtDistanceKm(entryBearing.km, units)})`}
              </span>
              {off != null && (
                <span
                  className={stale ? 'rotor-aim-off mono stale' : 'rotor-aim-off mono'}
                  title={stale ? t('rotor.pane.stale') : t('rotor.pane.aim.off.title', { call: aimCall, deg: off })}
                >
                  {t('rotor.pane.aim.off', { deg: off })}
                </span>
              )}
              {entryWhy === 'unknownStation' && <span className="rotor-aim-why">{t('rotor.pane.aim.unknown')}</span>}
              {entryWhy === 'noGrid' && <span className="rotor-aim-why">{t('rotor.pane.aim.noGrid')}</span>}
              {entryWhy == null && (
                <button
                  type="button"
                  className="rotor-aim-point"
                  onClick={() => pointAtEntry(aimCall)}
                  title={t('rotor.pane.aim.point.title', { call: aimCall })}
                >
                  {t('rotor.pane.aim.point.label')}
                </button>
              )}
              {/* LONG PATH (#338), beside Point and under the same guard: no station placed, no
                  slew either way. Desktop only, as line 2 is: a browser on Nexus Remote has no
                  line 2, as the strip's browser branch keeps its short-path button alone. */}
              {entryWhy == null && (
                <button
                  type="button"
                  className="rotor-aim-point"
                  onClick={() => pointAtEntry(aimCall, true)}
                  title={t('rotor.pane.aim.pointLong.title', { call: aimCall })}
                >
                  {LONG_PATH}
                </button>
              )}
            </div>
          )}
          {/* What is on its way, UNDER the controls: above them, each line pushed ■ STOP down the
              moment a slew began, which is when it is wanted — and in a short rail, off the pane. */}
          {satTrack && (
            <div
              className="rotor-slewing"
              title={t('rotor.pane.track.title', {
                bird: satTrack.name,
                state: satTrack.state,
              })}
            >
              ⟳ {satTrack.name}
            </div>
          )}
          {moon && (
            <div className="rotor-moon">
              <span className="rotor-moon-at mono" title={t('rotor.pane.moon.at.title')}>
                {MOON} {t('rotor.pane.moon.at', { az: Math.round(moon.azDeg), el: Math.round(moon.elDeg) })}
              </span>
              {moon.track ? (
                <>
                  <span className="rotor-moon-state">{moonState(moon.track)}</span>
                  <button type="button" className="rotor-aim-point" onClick={stopMoon}>
                    {t('rotor.pane.moon.stop')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="rotor-aim-point"
                  onClick={followMoon}
                  title={t('rotor.pane.moon.follow.title')}
                >
                  {t('rotor.pane.moon.follow')}
                </button>
              )}
              {aimCall && dxGrid.current && moonFor === dxGrid.current && (
                <span className="rotor-moon-window">
                  {moon.window == null
                    ? t('rotor.pane.moon.window.none', { call: aimCall })
                    : moon.window.openNow
                      ? t('rotor.pane.moon.window.now', { call: aimCall, end: utcHm(moon.window.end) })
                      : t('rotor.pane.moon.window.next', {
                          call: aimCall,
                          start: utcHm(moon.window.start),
                          end: utcHm(moon.window.end),
                        })}
                </span>
              )}
            </div>
          )}
          {target != null && (az == null || Math.abs(((target - az + 540) % 360) - 180) > 2) && (
            <div className="rotor-slewing" title={t('rotor.pane.commanded.title')}>
              → {target}°
            </div>
          )}
          {elRange && targetEl != null && (el == null || Math.abs(targetEl - el) > 2) && (
            <div className="rotor-slewing" title={t('rotor.pane.commandedEl.title')}>
              → {EL_PLATE} {targetEl}°
            </div>
          )}
          <p className="rotor-hint">
            {stale
              ? t('rotor.pane.stale')
              : az != null
              ? elRange
                ? t('rotor.pane.hint.azel')
                : t('rotor.pane.hint')
              : silent
                ? t('rotor.pane.notAnswering')
                : t('rotor.pane.hint.noPosition')}
          </p>
        </div>
      </div>
    </section>
  )
}
