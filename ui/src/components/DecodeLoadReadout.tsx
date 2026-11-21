// Settings ▸ Digital ▸ Decoder: the one line that says what the last few FT decodes cost this
// computer (engine `DecodeLoad`, `crates/tempo-app/src/decode_load.rs`). Read-only: it shows, it
// never changes anything.
//
//   Decoding   Keen (manual) · 6 of 16 cores · 0.9 s · room to spare
//
// Four parts, always in this order: what ran (the preset, or the standard decoder), the threads it
// ran on of the computer's logical cores, the typical time (the median of the last few passes), and
// the headroom in words, never a percentage. A count of skipped periods joins when there is one.
// Headroom needs a budget, and only FT8's full pass has one yet: FT4 and FT2 show the time alone.
//
// THE COLOUR RULE: colour only where it means something. Room to spare, comfortable and tight are
// plain text in the hint tone (fine is the absence of colour; there is no green). Only "running
// late", or any state while a period was dropped in the last ten minutes, puts the warning colour
// on the headroom word, and on nothing else. Never the accent, never red: nothing here is a safety
// state.
import { t } from '../i18n'
import type { DecodeHeadroom, DecodeLoad, JtdxPreset } from '../types'

const PRESET_NAME: Record<JtdxPreset, () => string> = {
  easy: () => t('settings.digital.jtdxPreset.easy'),
  keen: () => t('settings.digital.jtdxPreset.keen'),
  ludicrous: () => t('settings.digital.jtdxPreset.ludicrous'),
  custom: () => t('settings.digital.jtdxPreset.custom'),
}

const HEADROOM: Record<DecodeHeadroom, () => string> = {
  roomToSpare: () => t('settings.digital.decodeLoad.roomToSpare'),
  comfortable: () => t('settings.digital.decodeLoad.comfortable'),
  tight: () => t('settings.digital.decodeLoad.tight'),
  runningLate: () => t('settings.digital.decodeLoad.runningLate'),
}

/** Milliseconds as seconds to one decimal, `.`-decimal like every technical number here. */
const secs = (ms: number) => (ms / 1000).toFixed(1)

/** The readout's parts, in order, and whether the headroom word takes the warning colour. */
export function decodeLoadParts(load: DecodeLoad): { parts: string[]; headroom?: string; warn: boolean } {
  const preset = load.preset && PRESET_NAME[load.preset]()
  const ran = !preset
    ? t('settings.digital.decodeLoad.standard')
    : load.steppedDown
      ? t('settings.digital.decodeLoad.steppedDown', { preset })
      : t('settings.digital.decodeLoad.manual', { preset })
  const parts = [
    ran,
    t('settings.digital.decodeLoad.cores', { threads: load.threads, count: load.cores }),
    t('settings.digital.decodeLoad.seconds', { seconds: secs(load.medianMs) }),
  ]
  return {
    parts,
    headroom: load.headroom && HEADROOM[load.headroom](),
    warn: load.headroom === 'runningLate' || !!load.droppedRecently,
  }
}

export function DecodeLoadReadout({ load }: { load: DecodeLoad }) {
  const { parts, headroom, warn } = decodeLoadParts(load)
  return (
    <div className="settings-field" data-field="decode-load">
      <span className="settings-label">{t('settings.digital.decodeLoad.label')}</span>
      <span className="settings-hint" data-decode-load-line>
        {parts.join(' · ')}
        {headroom && (
          <>
            {' · '}
            <span data-headroom={load.headroom} className={warn ? 'settings-warn' : undefined}>
              {headroom}
            </span>
          </>
        )}
        {load.droppedCount > 0 && (
          <>
            {' · '}
            {t('settings.digital.decodeLoad.skipped', { count: load.droppedCount })}
          </>
        )}
      </span>
      {load.budgetMs !== undefined && (
        <span className="settings-hint">
          {t('settings.digital.decodeLoad.hint', { budget: secs(load.budgetMs) })}
        </span>
      )}
    </div>
  )
}
