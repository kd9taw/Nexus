// PTT METHOD VOX KEYS NOTHING, AND A PRESS SAYS SO (operator decision, 2026-12-11).
//
// Under PTT Method VOX Nexus sends the radio no key at all: the radio keys itself on audio.
// A PTT press or a Tune start then looked exactly like a dead line, so it now tells the operator
// once, as a toast, per press. Words only: the press goes on exactly as before (no key is sent,
// any audio still plays, which is what VOX keys on), and no gate or stop control changes.

import { t } from './i18n'
import { pushToast } from './toast'
import type { RadioStatus } from './types'

/** Say that PTT Method VOX keys nothing, when it is the radio's method (`radio.pttVox`). */
export function sayVoxKeysNothing(radio: Pick<RadioStatus, 'pttVox'>): void {
  if (radio.pttVox) pushToast(t('radio.ptt.voxKeysNothing'), 'info', 5000)
}

/** A Tune press: says it only when the press STARTS a tune (not its stop), and not while Tune is
 *  the radio's own carrier through Nexus's Flex client (`flexTune`), which keys the radio itself. */
export function sayVoxOnTune(radio: Pick<RadioStatus, 'pttVox' | 'tuning' | 'flexTune'>): void {
  if (!radio.tuning && radio.flexTune == null) sayVoxKeysNothing(radio)
}
