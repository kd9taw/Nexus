// Space-weather strip: each index as value + severity bar + plain-language HF
// impact. The numbers stay visible (project rule: never hide the physics); the
// plain language is the Mission-Control glanceable layer. In Simple mode (`gloss`)
// each acronym carries a hover/tap plain-English definition so a newcomer is
// never staring at a cryptic "SFI 142 / Kp 4"; Expert mode assumes fluency.
//
// ONLY WHAT NOAA MEASURED (propViz `wxReading`): a number whose stamp is null is the model's
// stand-in and is drawn as "—" with no colour and no impact word; a reading past its product's
// cadence keeps its number, dimmed, and says how old it is. Each gauge's sample time and source
// are on its hover. The A is NOAA's daily planetary A, dated; the Kp-derived ap rides on hover.
import type { CSSProperties } from 'react'
import type { SolarWind, SpaceWxView } from '../../types'
import {
  sfiImpact,
  kpImpact,
  aImpact,
  xrayImpact,
  bzImpact,
  windSpeedImpact,
  windSpeedKms,
  solarWindAgeSecs,
  SOLAR_WIND_STALE_SECS,
  wxReading,
  type Impact,
  type WxKey,
} from '../../propViz'
import { Tooltip, TooltipProvider } from '../ui/Tooltip'
import { t, type MessageKey } from '../../i18n'
import { dayLabel } from './SolarTrends'
import { zoneStamp } from '../../features/zoneTime'

const SEV_VAR: Record<Impact['sev'], string> = {
  quiet: 'var(--band-open)',
  active: 'var(--band-marginal)',
  warn: 'var(--alert-warning)',
}

/** The index NAMES. Technical tokens — SFI is SFI on every ham's screen in every language,
 * exactly like a band or a mode name — so they live here, not in the catalog. What each one
 * MEANS is prose and is a catalog entry (`prop.spaceWx.gloss.*`), attached per gauge below.
 * Bz deliberately has no gloss: the shipped Simple-mode table never carried one. */
const INDEX = {
  sfi: 'SFI',
  kp: 'Kp',
  a: 'A',
  xray: 'X-ray',
  bz: 'Bz',
} as const

/** The unit printed after the solar-wind speed — a unit symbol, the same in every language. */
const KMS_UNIT = 'km/s'

/** The value a gauge shows when there is no reading — a mark, not a word. */
const NO_VALUE = '—'

/** Plain-English glosses for the space-weather acronyms (Simple mode only). Looked up when
 * a gauge renders, not at import — this is module state. */
const GLOSS: Record<string, { glossKey: MessageKey }> = {
  [INDEX.sfi]: { glossKey: 'prop.spaceWx.gloss.sfi' },
  [INDEX.kp]: { glossKey: 'prop.spaceWx.gloss.kp' },
  [INDEX.a]: { glossKey: 'prop.spaceWx.gloss.a' },
  [INDEX.xray]: { glossKey: 'prop.spaceWx.gloss.xray' },
}

function Gauge({
  label,
  value,
  unit,
  impact,
  dim,
  gloss,
  title,
}: {
  label: string
  value: string
  /** A unit symbol after the value, smaller, so the number itself stays short in a narrow rail. */
  unit?: string
  impact: Impact
  /** No severity to show: the reading is old or missing, so the bar stays empty and the line is
   *  dim — an interpretation in green or amber would read as the field now. */
  dim?: boolean
  gloss?: boolean
  /** Where the number came from and when it was measured (hover). */
  title?: string
}) {
  const entry = gloss ? GLOSS[label] : undefined
  const def = entry ? t(entry.glossKey) : undefined
  const key = def ? (
    <Tooltip content={def} side="top">
      <span className="swx-k gloss" tabIndex={0}>
        {label}
      </span>
    </Tooltip>
  ) : (
    <span className="swx-k">{label}</span>
  )
  return (
    <div className="swx-gauge">
      <div className="swx-head" title={title}>
        {key}
        {/* An old or missing number is dimmed with its line, so it is never read as the field now. */}
        {unit ? (
          <span className="swx-vu">
            <span className="swx-v" data-dim={dim ? '' : undefined}>
              {value}
            </span>
            <span className="swx-u">{unit}</span>
          </span>
        ) : (
          <span className="swx-v" data-dim={dim ? '' : undefined}>
            {value}
          </span>
        )}
      </div>
      <div className="swx-bar" aria-hidden="true">
        <span className="swx-bar-fill" style={{ background: dim ? 'transparent' : SEV_VAR[impact.sev] }} />
      </div>
      {/* The impact's colour rides as `--state-ink`, lettered per theme by the sheet (in the light
          themes the caption takes the ink and the bar above keeps the colour). */}
      <div
        className="swx-impact"
        data-state-ink={dim ? undefined : 'mark'}
        style={(dim ? { color: 'var(--text-dim)' } : { '--state-ink': SEV_VAR[impact.sev] }) as CSSProperties}
      >
        {impact.text}
      </div>
    </div>
  )
}

/** "45m ago" / "3h ago", as the openings strip says it. */
export function agoLabel(secs: number): string {
  const m = Math.round(secs / 60)
  return m < 60 ? t('prop.opening.ago.mins', { mins: m }) : t('prop.opening.ago.hours', { hours: Math.round(m / 60) })
}

/** The Bz gauge, honest about its reading. The station keeps its last good solar-wind sample while
 * NOAA's DSCOVR feed is unreachable, so the sample carries the time its reading was made: past
 * SOLAR_WIND_STALE_SECS the gauge says when that was instead of interpreting it, and with no sample
 * at all it says so. An older station sends no time; its sample reads as it always did. */
function BzGauge({ sw, gloss }: { sw: SolarWind | null; gloss?: boolean }) {
  if (!sw) {
    return <Gauge label={INDEX.bz} value={NO_VALUE} impact={{ sev: 'quiet', text: t('prop.spaceWx.bz.none') }} dim gloss={gloss} />
  }
  const age = solarWindAgeSecs(sw, Date.now())
  const stale = age != null && age >= SOLAR_WIND_STALE_SECS
  return (
    <Gauge
      label={INDEX.bz}
      value={sw.bzNt.toFixed(1)}
      impact={stale ? { sev: 'quiet', text: t('prop.spaceWx.bz.stale', { ago: agoLabel(age) }) } : bzImpact(sw.bzNt)}
      dim={stale}
      gloss={gloss}
    />
  )
}

/** Where each index comes from, with its sample time, for the gauge's hover. */
function sourceLine(wx: SpaceWxView, key: WxKey, at: number): string {
  switch (key) {
    case 'sfi':
      return t('prop.spaceWx.src.sfi', { time: zoneStamp(at) })
    case 'kp':
      return t('prop.spaceWx.src.kp', { time: zoneStamp(at) })
    case 'xray':
      return t('prop.spaceWx.src.xray', { time: zoneStamp(at) })
    case 'a': {
      const line = t('prop.spaceWx.src.a', { day: dayLabel(at) })
      return wx.apNow != null ? `${line} · ${t('prop.spaceWx.src.apNow', { ap: wx.apNow.toFixed(0) })}` : line
    }
  }
}

/** One index gauge under the honesty rule: a stand-in is a dash, a stale reading its age. */
function IndexGauge({
  wx,
  index: k,
  label,
  value,
  impact,
  unit,
  gloss,
  now,
}: {
  wx: SpaceWxView
  /** Which index (never a catalog key: `k` is the `<T>` key attribute the string guard reads). */
  index: WxKey
  label: string
  value: string
  impact: Impact
  unit?: string
  gloss?: boolean
  now: number
}) {
  const r = wxReading(wx, k, now)
  if (!r.real) {
    return (
      <Gauge
        label={label}
        value={NO_VALUE}
        impact={{ sev: 'quiet', text: t('prop.spaceWx.none') }}
        dim
        gloss={gloss}
        title={t('prop.spaceWx.src.standIn')}
      />
    )
  }
  const title = r.at != null ? sourceLine(wx, k, r.at) : undefined
  return (
    <Gauge
      label={label}
      value={value}
      unit={unit}
      impact={r.stale && r.ageSecs != null ? { sev: 'quiet', text: t('prop.spaceWx.stale', { ago: agoLabel(r.ageSecs) }) } : impact}
      dim={r.stale}
      gloss={gloss}
      title={title}
    />
  )
}

export function SpaceWxGauges({ wx, gloss }: { wx: SpaceWxView; gloss?: boolean }) {
  const now = Date.now()
  const windKms = windSpeedKms(wx, now)
  const body = (
    <section className="swx-strip panel" aria-label={t('prop.spaceWx.aria')}>
      <IndexGauge wx={wx} index="sfi" now={now} label={INDEX.sfi} value={wx.sfi.toFixed(0)} impact={sfiImpact(wx.sfi)} gloss={gloss} />
      <IndexGauge wx={wx} index="kp" now={now} label={INDEX.kp} value={wx.kp.toFixed(0)} impact={kpImpact(wx.kp)} gloss={gloss} />
      {/* The daily A carries its day, small after the number, the way the bar dates the SSN. */}
      <IndexGauge
        wx={wx}
        index="a"
        now={now}
        label={INDEX.a}
        value={wx.aIndex.toFixed(0)}
        unit={wx.aDay != null ? dayLabel(wx.aDay) : undefined}
        impact={aImpact(wx.aIndex)}
        gloss={gloss}
      />
      <IndexGauge
        wx={wx}
        index="xray"
        now={now}
        label={INDEX.xray}
        value={wx.xrayClass.replace('-class', '')}
        impact={xrayImpact(wx.xrayClass)}
        gloss={gloss}
      />
      <BzGauge sw={wx.solarWind ?? null} gloss={gloss} />
      {/* No speed is drawn rather than a solar wind that has stopped or an old one: `windSpeedKms`
          is null for a speed the station does not know and for a stale sample (Bz above says how
          old it is), the rule the dashboard bar reads too. */}
      {windKms != null && (
        <Gauge
          label={t('prop.spaceWx.wind')}
          value={windKms.toFixed(0)}
          unit={KMS_UNIT}
          impact={windSpeedImpact(windKms)}
          gloss={gloss}
        />
      )}
    </section>
  )
  // The tooltip primitive needs a provider in scope; only mount it when glossing.
  return gloss ? <TooltipProvider>{body}</TooltipProvider> : body
}
