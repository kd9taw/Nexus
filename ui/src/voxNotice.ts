// PTT METHOD VOX KEYS NOTHING, AND A PHONE PTT PRESS SAYS SO (operator decision, 2026-12-11).
//
// Under PTT Method VOX Nexus sends the radio no key at all: the radio keys itself on audio.
// A Phone PTT press then looked exactly like a dead line, so it now tells the operator once, as a
// toast, per press. Words only: the press goes on exactly as before (no key is sent, any audio
// still plays, which is what VOX keys on), and no gate or stop control changes. Tune says nothing:
// its tone is what keys a working VOX setup, so a notice there would read as a fault.

import { t } from './i18n'
import { pushToast } from './toast'
import type { RadioStatus } from './types'

/** Say that PTT Method VOX keys nothing, when it is the radio's method (`radio.pttVox`). */
export function sayVoxKeysNothing(radio: Pick<RadioStatus, 'pttVox'>): void {
  if (radio.pttVox) pushToast(t('radio.ptt.voxKeysNothing'), 'info', 5000)
}
