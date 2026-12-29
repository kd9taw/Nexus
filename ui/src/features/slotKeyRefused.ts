// A slot over (FT8, FT4, JS8 and the other timed-slot modes) the radio would not key, the UI half.
// The station drops the over, halts TX and sends when and why (crates/tempo-app/src/engine.rs,
// `halt_tx_for_refused_key`); this is the operator's sentence for it. WSJT-X stops on the same
// failure and shows its "Rig Control Error"; here the status lane says it, and keeps saying it
// until TX is turned on again.

// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) from birth. Every key is
// written literally.

import type { SlotKeyRefused } from '../types'
import type { StatusItem } from '../status'
import { t } from '../i18n'

/** The status-lane item after a refused slot key halted TX, or null. `why` is the rig link's own
 *  answer, interpolated as data and never translated. A key Nexus's own Flex client kept off the
 *  air for the audio route has a sentence of its own, by cause: the radio refused nothing, and the
 *  PTT and CAT advice would be wrong. So does a key Nexus kept off the air because the sound card's
 *  transmit audio would not open; `why` is then the sound card's error. And one it kept off the air
 *  because the radio did not take Split Operation's TX frequency; `why` is the rig link's answer.
 *  And one it kept off the air because it could not confirm the radio's SPLIT is off after letting
 *  go of its own split: Split Operation's other choices are refused too until that is cleared, so
 *  the lane says how to clear it instead. And one it kept off the air because Split Operation Fake
 *  It read the radio's SPLIT on: Fake It is already the setting the split advice would offer, so the
 *  lane says to turn SPLIT off on the radio instead; and, when that ON is only remembered because
 *  Nexus cannot read the split now, to check the CAT connection or press Test CAT as well; and,
 *  when that ON is only OmniRig's answer for a split it has not read yet, that OmniRig has not read
 *  it, since the radio may well be simplex. And one it kept off the air because the radio did not
 *  take Nexus's mode again: PTT was never asked for, so the headline says so too. */
export function slotKeyRefusedLane(
  r: SlotKeyRefused | null | undefined,
): Omit<StatusItem, 'id'> | null {
  if (!r) return null
  // UTC, as every time an operator logs is.
  const time = new Date(r.at * 1000).toISOString().slice(11, 19)
  if (r.modeFailed) {
    return {
      tier: 'critical',
      message: t('shell.lane.slotModeRefused.message'),
      detail: t('shell.lane.slotModeRefused.detail', { time, why: r.why }),
    }
  }
  return {
    tier: 'critical',
    message: t('shell.lane.slotKeyRefused.message'),
    detail: r.txAudioFailed
      ? t('shell.lane.slotKeyRefused.txAudio', { time, why: r.why })
      : r.splitFailed && r.splitOffUnconfirmed
        ? t('shell.lane.slotKeyRefused.splitOff', { time })
      : r.splitFailed && r.splitReadsOn && r.splitOnRemembered
        ? t('shell.lane.slotKeyRefused.splitRemembered', { time })
      : r.splitFailed && r.splitReadsOn && r.splitUnread
        ? t('shell.lane.slotKeyRefused.splitUnread', { time })
      : r.splitFailed && r.splitReadsOn
        ? t('shell.lane.slotKeyRefused.splitReadsOn', { time })
      : r.splitFailed
        ? t('shell.lane.slotKeyRefused.split', { time, why: r.why })
        : !r.flexAudio
        ? t('shell.lane.slotKeyRefused.detail', { time, why: r.why })
        : r.flexAudio.cause === 'daxUnfed'
          ? t('shell.lane.slotKeyRefused.flex.daxUnfed', { time, mode: r.flexAudio.mode })
          : t('shell.lane.slotKeyRefused.flex.notYetDax', { time, mode: r.flexAudio.mode }),
  }
}
