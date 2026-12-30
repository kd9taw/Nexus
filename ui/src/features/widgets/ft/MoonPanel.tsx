// THE MOON PANEL — what a moonbounce operator reads beside the decodes: where the Moon is, until when, the shift of
// the own echo and of the DX station's signal, the echo's delay, and how JT65 or Q65 decodes now.
//
// WHAT IT GUARANTEES
//   · IT TRANSMITS NOTHING. It holds no transmit or stop control. A Doppler method picked lets the radio's RECEIVER
//     follow the Moon and locks TX until None (moonSteer.ts); the choice shown is the station's own, so one it refuses
//     stays where it was, with the reason in words. The methods, the Sked/Rx/Tx line and the state line are drawn only
//     with `DOPPLER_CHOICES_SHOWN` (emeDecode.ts).
//   · IT KEEPS ITS PLACE (cockpit-panes.css, THE MOON PANEL): every line is one or two fixed lines, whatever the mode,
//     the band, the DX grid or the state, so nothing under it moves. A sentence too long for its place is cut with
//     its full text in the tooltip; where the last figure of a line has no room, its name is, and never its value.
//   · A FIGURE IS THE STATION'S OWN ANSWER, for the DX grid and the band on screen: an answer to an earlier grid or
//     band is not drawn as this one's. A figure not known is a dash.
//   · A line says its times in UTC, for the room it has; its tooltip has them in both zones.
//   · The names of WSJT-X's own things (the methods, F Tol, Sync, DX, Az, El) are its words in every language.
import { useEffect, useState } from 'react'
import { t } from '../../../i18n'
import { getMoonStatus, setMoonDoppler } from '../../../api'
import type { MoonMethod, MoonStatus, MoonWindow, RadioStatus, Tier } from '../../../types'
import { pollSingleFlight } from '../../../singleFlight'
import { fmtOffset } from '../../../components/TuningStrip'
import { formatDialMhz } from '../../../components/FrequencyReadout'
import { FTOL_LABEL } from '../../../components/DfField'
import { PaneCloseButton } from '../../../components/panes/PaneCloseButton'
import { useFtDecodes, useFtRadio, useFtWaterfall } from '../../selfFed/ft'
import { utcClock, zonePair, zoneRange } from '../../zoneTime'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { formOf } from '../formOption'
import { useFtFrame } from './ftFrame'
import { DOPPLER_CHOICES_SHOWN, SYNC_LABEL, isEmeTier, submodeLetter } from './emeDecode'
import { moonSteering, steerWords, whyNotSteering } from './moonSteer'
import './moon.css'

/** The Moon crosses a quarter of a degree a minute and the shift moves by a few Hz in it: ten seconds is current. */
const POLL_MS = 10_000
/** Below it nobody works off the Moon, and JT65 is decoded the HF way. */
export const EME_FROM_MHZ = 50

/** The Doppler methods offered, by WSJT-X's own names. A row more or less here is all a different choice takes. */
export const DOPPLER_METHODS = ['None', 'Constant frequency on Moon', 'Full Doppler to DX Grid'] as const
/** …and the station's names for them, in the same order. */
const METHOD_CODES: readonly ('none' | MoonMethod)[] = ['none', 'constant', 'full']

const NOT_KNOWN = '—'
const AZ = 'Az'
const EL = 'El'
const DX = 'DX'
const HZ = 'Hz'
/** What a line says, and the whole of it for the tooltip. */
type Words = { line: string; full: string }
const same = (s: string): Words => ({ line: s, full: s })
const utc = (unix: number): string => `${utcClock(unix)} UTC`
const utcSpan = (w: MoonWindow): string => `${utcClock(w.start)}–${utc(w.end)}`

const deg = (v: number | undefined): string => (v == null ? NOT_KNOWN : `${v.toFixed(1)}°`)
const hz = (v: number | null | undefined): string => (v == null ? NOT_KNOWN : `${fmtOffset(Math.round(v))} ${HZ}`)

/** How long the Moon stays up, or when it rises. */
function upWords(pass: MoonWindow | null | undefined, now: number): Words {
  if (pass === undefined) return same('')
  if (pass === null) return same(t('moon.down.long'))
  if (!pass.openNow) return { line: t('moon.down', { time: utc(pass.start) }), full: t('moon.down', { time: zonePair(pass.start) }) }
  const min = Math.max(0, Math.round((pass.end - now) / 60))
  return same(min >= 48 * 60 - 1 ? t('moon.up.long') : t('moon.up', { h: Math.floor(min / 60), m: min % 60 }))
}

/** The two lines about the DX station's end. */
function windowWords(w: MoonWindow | null): Words {
  if (!w) return same(t('moon.both.none'))
  return w.openNow
    ? { line: t('moon.both.until', { end: utc(w.end) }), full: t('moon.both.until', { end: zonePair(w.end) }) }
    : { line: t('moon.both.next', { time: utcSpan(w) }), full: t('moon.both.next', { time: zoneRange(w.start, w.end) }) }
}

/** How the mode in use decodes, and why the moonbounce way does not apply where it does not. JT65 and Q65 say their
 *  name alone while the station does not send their settings (`radio.emeDecode`). */
function decodeWords(tier: Tier, radio: RadioStatus, periodSecs: number): { line: string; why: string } {
  const e = radio.emeDecode
  if (!e) return { line: String(tier), why: isEmeTier(tier) ? '' : t('moon.decode.otherMode') }
  const name = tier === 'Q65' ? `Q65-${periodSecs}${submodeLetter(e.submode)}` : `${tier}${submodeLetter(e.submode)}`
  const line = [name, `${FTOL_LABEL} ${e.ftolHz}`, ...(e.sync == null ? [] : [`${SYNC_LABEL} ${e.sync}`])].join(' · ')
  return { line, why: tier === 'JT65' && radio.dialMhz < EME_FROM_MHZ ? t('moon.decode.hf') : t('moon.decode.more', { more: t('radioLine.more.label'), radio: t('radioLine.radio.label') }) }
}

/** The Moon as the station answers it for `dxGrid`, asked while the FT screen is the one on screen. */
function useMoon(active: boolean, dxGrid: string, band: string | null): { moon: MoonStatus | null; shifts: boolean; asked: boolean; at: number } {
  const [got, setGot] = useState<{ moon: MoonStatus | null; grid: string; band: string | null; at: number } | null>(null)
  useEffect(() => {
    if (!active) return
    return pollSingleFlight('moon panel', POLL_MS, (owns) =>
      getMoonStatus(dxGrid || null)
        .then((moon) => {
          if (owns()) setGot({ moon, grid: dxGrid, band, at: Date.now() / 1000 })
        })
        .catch(() => {}),
    )
  }, [active, dxGrid, band])
  let moon = got?.moon ?? null
  if (moon && got!.grid !== dxGrid) moon = { ...moon, dx: null, window: null }
  // The angles are any band's; a shift is of the band it was asked for.
  return { moon, shifts: got?.band === band, asked: got != null, at: got?.at ?? 0 }
}

/** One figure: its name and its value. */
function Figure({ name, value, title }: { name: string; value: string; title?: string }) {
  return (
    <span className="moon-fig" title={title}>
      <span className="moon-name">{name}</span> <span className="mono">{value}</span>
    </span>
  )
}

export function MoonPanel({ settings }: CockpitWidgetProps) {
  // The compact form: where the Moon is and the own echo (and the state line, with the Doppler methods).
  const compact = formOf('moon', settings) === 'compact'
  const frame = useFtFrame()
  const radio = useFtRadio()
  const tier = useFtWaterfall()?.tier
  const periodSecs = useFtDecodes()?.periodSecs ?? 60
  const dxGrid = (frame.dxGrid ?? '').trim().toUpperCase()
  const { moon, shifts, asked, at } = useMoon(frame.active !== false, dxGrid, radio?.band ?? null)
  const [refused, setRefused] = useState<string | null>(null)
  if (!radio || !tier) return null
  const title = t('moon.title')
  const up = upWords(moon?.pass, at)
  const dx = moon?.dx
  const both = windowWords(moon?.window ?? null)
  const decode = decodeWords(tier, radio, periodSecs)
  // What stands in the DX station's two lines when there are no figures for one.
  const noDx = asked && !moon ? t('moon.noGrid') : t('moon.dx.none')
  const steer = moonSteering(radio)
  const picked = steer?.method ?? 'none'
  const pick = (method: 'none' | MoonMethod) => {
    setRefused(null)
    setMoonDoppler(method, dxGrid)
      .then((s) => s && frame.onSnap?.(s))
      .catch((e) => setRefused(String(e)))
  }
  const state = refused ? whyNotSteering(refused) : steerWords(radio.moonSteer)
  return (
    <div className="moon-panel" data-moon-state={refused ? 'refused' : (radio.moonSteer?.state ?? 'off')}>
      <div className="panel-header">
        <h2>{title}</h2>
        <PaneCloseButton title={title} {...frame.paneClose?.('moon')} />
      </div>
      <div className="moon-body">
        <div className="moon-line">
          <Figure name={AZ} value={deg(moon?.azDeg)} />
          <Figure name={EL} value={deg(moon?.elDeg)} />
          <span className="moon-note" title={up.full}>
            {up.line}
          </span>
        </div>
        <div className="moon-line">
          <Figure name={t('moon.self')} value={hz(shifts ? moon?.selfDopplerHz : null)} title={t('moon.self.title')} />
          <Figure name={t('moon.delay')} value={moon?.echoDelayS == null ? NOT_KNOWN : `${moon.echoDelayS.toFixed(2)} s`} title={t('moon.delay.title')} />
        </div>
        {!compact && (
          <>
            <div className="moon-dx">
              {dx ? (
                <>
                  <div className="moon-line">
                    <Figure name={DX} value={dxGrid} />
                    <Figure name={AZ} value={`${Math.round(dx.azDeg)}°`} />
                    <Figure name={EL} value={`${Math.round(dx.elDeg)}°`} />
                    <Figure name={t('moon.dxDoppler')} value={hz(shifts ? dx.dopplerHz : null)} title={t('moon.dxDoppler.title')} />
                  </div>
                  <div className="moon-line">
                    <span className="moon-text" title={both.full}>
                      {both.line}
                    </span>
                  </div>
                </>
              ) : (
                <p className="moon-two" title={noDx}>
                  {noDx}
                </p>
              )}
            </div>
            <div className="moon-block">
              <div className="moon-line">
                <span className="moon-text mono" title={decode.why || undefined}>
                  {decode.line}
                </span>
                {/* One line in every mode: beside the settings of JT65 and Q65 there is no room, so there it is the tooltip. */}
                {!radio.emeDecode && decode.why && (
                  <span className="moon-note" title={decode.why}>
                    {decode.why}
                  </span>
                )}
              </div>
            </div>
          </>
        )}
        {DOPPLER_CHOICES_SHOWN && (
          <div className="moon-block">
            {!compact && (
              <>
                <div className="moon-methods" role="radiogroup" aria-label={t('moon.method.aria')}>
                  <span className="moon-name">{t('moon.method.label')}</span>
                  {DOPPLER_METHODS.map((m, i) => (
                    <label key={m} className="moon-method">
                      <input type="radio" name="moon-doppler" checked={picked === METHOD_CODES[i]} onChange={() => pick(METHOD_CODES[i])} />
                      {m}
                    </label>
                  ))}
                </div>
                <div className="moon-line">
                  <Figure name={t('moon.sked')} value={formatDialMhz(radio.dialMhz)} title={t('moon.sked.title')} />
                  <Figure name="Rx" value={hz(steer?.rxHz ?? 0)} />
                  {/* The receiver alone is steered: with a method there is no Tx figure. */}
                  <Figure name="Tx" value={hz(steer ? null : 0)} />
                </div>
              </>
            )}
            <p className="moon-two moon-state" role="status" title={state}>
              {state}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
