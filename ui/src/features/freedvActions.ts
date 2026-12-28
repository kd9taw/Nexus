// What App hands the Phone screen for FreeDV inside Nexus: undefined until the station has the commands, and the
// screen then draws no FreeDV at all (features/freedvNative). A module of its own so a probe can put its own here.
import type { FreedvActions } from './freedvNative'

export const FREEDV_ACTIONS: FreedvActions | undefined = undefined
