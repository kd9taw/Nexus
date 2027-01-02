// "WANT TO TRY NEW FEATURES EARLY?" — the rule for the one question about beta versions (BetaAsk.tsx draws it, AppShell
// offers it as the last of its launch dialogs).
//
//   · WHO AND WHEN. An install that was set up before this version: at its first start with it. A new one: at its third
//     start. Only at a start where no other launch dialog was due, and never over operating: otherwise the next start.
//   · ONCE PER COMPUTER. Either button, Escape or a click outside settles it; all but Yes are No. Beta versions on,
//     however they were turned on, settle it too: an operator who turns them off again in Settings has answered.
//     A Yes that could not be saved is no answer.
//   · WHERE IT IS KEPT. The answer is a durable key (features/durableStore): in the browser storage, which the radio
//     windows of one computer (`--profile`) share, so one answer serves them all, and beside the settings, so a lost
//     browser store or a restored backup does not bring the question back. The count of starts is in the browser
//     storage alone. Each radio window's start counts as one.
//   · WHAT YES DOES IN ANOTHER RADIO WINDOW: nothing. Each has settings of its own, and its switch stays as it is.
import { durableGet, durableSet } from '../features/durableStore'

export const BETAS_ANSWERED_KEY = 'nexus.shell.betasAnswered'
const STARTS_KEY = 'nexus.shell.betasStarts'
/** The start at which a new install is asked. */
const ASK_AT_START = 3

export const betasAnswered = (): boolean => durableGet(BETAS_ANSWERED_KEY) !== null
export const markBetasAnswered = (): void => durableSet(BETAS_ANSWERED_KEY, '1')

/** Count this start of Nexus, and say whether the question is due at it. `setUp`: Nexus was set up here before this
 *  start. Call it once a start. A store that cannot be read or written is never asked. */
export function countStart(setUp: boolean): boolean {
  try {
    const before = localStorage.getItem(STARTS_KEY)
    const starts = before === null && setUp ? ASK_AT_START : Math.min((Number(before) || 0) + 1, ASK_AT_START)
    localStorage.setItem(STARTS_KEY, String(starts))
    return starts >= ASK_AT_START && !betasAnswered()
  } catch {
    return false
  }
}
