// What App hands the Phone screen for FreeDV inside Nexus. Where the station reports none (`freedvNative` in the
// snapshot) the screen draws no FreeDV at all. A module of its own so a probe can put its own here.
import { selectFreedv, setFreedvHearBand, setFreedvSquelch, startFreedvAgain } from '../api'
import { patchSettings } from '../settings/patch'
import type { FreedvActions } from './freedvNative'

export const FREEDV_ACTIONS: FreedvActions | undefined = {
  select: selectFreedv,
  setSquelch: setFreedvSquelch,
  setHearBand: setFreedvHearBand,
  // "Play receive audio here", the operator's own setting, and only it.
  turnSpeakerOn: () => patchSettings(() => ({ monitorEnabled: true })),
  startAgain: startFreedvAgain,
}
