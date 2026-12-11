// The JTDX-style FT8 decoder's step-down notice: one line when Nexus steps the decoder's preset down
// because full passes took too long ("FT8 decoding took too long … now runs Keen instead of
// Ludicrous"), and once when a pass is late for a reply and the preset stays, on Easy (the lightest)
// or the presets above it. Under Easy, Keen and Ludicrous the step lasts until decoding keeps up
// again; under Custom (the CPU guard), for the session.
//
// What raises it is the engine's own record (`AppSnapshot.ft8StepDown`, written only by the step),
// each step once (`seq`). A step made before this window opened (a reload, a pop-out) is history,
// not news: the first snapshot only sets the mark.
import { useEffect, useRef } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import type { AppSnapshot, JtdxPreset } from './types'

/** How long the notice stays, ms. */
export const FT8_STEP_DOWN_NOTICE_MS = 15_000

/** A preset's name, as the Settings chips say it. */
function presetName(p: JtdxPreset): string {
  switch (p) {
    case 'easy':
      return t('settings.digital.jtdxPreset.easy')
    case 'keen':
      return t('settings.digital.jtdxPreset.keen')
    case 'ludicrous':
      return t('settings.digital.jtdxPreset.ludicrous')
    case 'custom':
      return t('settings.digital.jtdxPreset.custom')
  }
}

export function useFt8StepDownNotice(snap: Pick<AppSnapshot, 'ft8StepDown'> | null | undefined): void {
  const seen = useRef<number | null | undefined>(undefined)
  const sd = snap?.ft8StepDown
  const seq = snap ? (sd?.seq ?? null) : undefined
  useEffect(() => {
    if (seq === undefined) return
    if (seen.current === undefined) {
      seen.current = seq
      return
    }
    if (seq === null || seq === seen.current || !sd) return
    seen.current = seq
    const [ms, budget] = [sd.decodeMs, sd.budgetMs]
    const [from, to] = [presetName(sd.from), sd.to ? presetName(sd.to) : '']
    pushToast(
      !sd.to
        ? sd.from === 'easy'
          ? t('ft8StepDown.floor', { ms, budget })
          : t('ft8StepDown.late', { ms, budget, from })
        : sd.chosen === 'custom'
          ? t('ft8StepDown.stepped', { ms, budget, from, to })
          : t('ft8StepDown.steppedUntil', { ms, budget, from, to }),
      'info',
      FT8_STEP_DOWN_NOTICE_MS,
    )
  }, [seq, sd])
}
