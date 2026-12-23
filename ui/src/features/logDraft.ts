// THE LOG STRIP'S DRAFT — the contact a cockpit's log strip held when the operator left that
// cockpit for another page, kept so the strip shows it again on the way back (a user, 2026-10-14:
// "while waiting for a possibility to work a DX station, I also switch between the Nexus pages.
// However, if I then have to return to, say, the Voice Cockpit, I have to re-enter the call").
//
// WHY A STORE AND NOT A KEEP-ALIVE HOST. App draws the Phone and CW cockpits, and the Satellites
// section, in its view switch, so a page switch unmounts them, and `LogEntry` holds every field in
// its own state. The keyboard cockpits (RTTY, PSK, JS8) never lost their strip: their keep-alive
// hosts never unmount it. Phone and CW are deliberately not kept alive on the desktop: their
// unmount is part of their transmit cleanup (Phone's unkeys the rig and lets go of the microphone),
// and their window keys stop with it. So the contact stays, here, and the cockpit goes.
//
// IN MEMORY ONLY, ONE PER COCKPIT. A draft lasts as long as this window does — never across a
// restart, never in storage — and `LogEntry`'s `draft` prop names whose it is, so Voice's never
// shows in CW. What a draft holds, and when a strip keeps none, is `LogEntry`'s to say (its draft
// effect): this module keeps what it is handed and nothing else.
//
// AND WHO IS WAITING, for the marks outside the strip (#737): the folded Form key and the navigation
// read `useWaitingContacts`, which changes only when a kept line's call, Start or band count does, so
// a keystroke in a name re-renders neither.
import { useSyncExternalStore } from 'react'
import type { StateSource } from '../api'

/** A contact as its strip showed it, and what each part of it belongs to. */
export interface LogDraft {
  call: string
  /** The two reports as set for this contact, or null for a box nobody has touched. */
  rstSent: string | null
  rstRcvd: string | null
  name: string
  qth: string
  comment: string
  notes: string
  grid: string
  state: string
  /** Where the state came from, which the station reads as the contact is logged. */
  stateSource: StateSource
  callbookState: string
  country: string
  image: string | null
  parkProgram: string
  parkRef: string
  /** Whose park the box holds, and whether a hunt put it there. */
  parkFor: { call: string; hunt: boolean }
  /** The park a Needed click handed over with its station. */
  workPark: { call: string; program: string; reference: string } | null
  /** The call the callbook's answer was for. */
  enrichedFor: string
  /** When the call was entered (Unix seconds), the contact's start; null when not known. */
  enteredUnix?: number | null
  /** When Start was pressed for this contact (Unix seconds); null or absent when it was not. */
  startedUnix?: number | null
  /** The station's band-change count when the draft was kept (`AppSnapshot.bandChangeTick`): a
   *  band change while the cockpit was away clears the call as it would have on screen. */
  bandChangeTick?: number
  /** Where the radio was as the draft was kept (band, logged frequency, mode): what a band change
   *  made while the cockpit was away sets the line aside with. */
  context?: LineContext
  /** The line a band change set aside, while its Restore is still on offer. */
  bandCleared?: BandClearedLine
  /** The band, frequency and mode a restored line logs with, and its call (empty for a line restored
   *  without one), while it is the line kept. */
  restored?: LineContext & { call: string }
}

/** The band, logged frequency (MHz) and mode a contact in the strip is logged with. */
export interface LineContext {
  band: string
  freqMhz: number
  mode: string
}

/** A log line a BAND CHANGE set aside (operator ruling, 2026-10-26), or a QSY where the operator
 *  asked for that too: every box as it stood, and the band, frequency and mode it was made on,
 *  which Restore logs it with. */
export interface BandClearedLine {
  line: LogDraft
  context: LineContext
  /** Set aside by a QSY within the band ("Wipe an unlogged call when I QSY"), not a band change. */
  qsy?: boolean
}

/** A line with nothing in it: the draft that keeps only a set-aside line. */
export const BLANK_LINE: LogDraft = {
  call: '',
  rstSent: null,
  rstRcvd: null,
  name: '',
  qth: '',
  comment: '',
  notes: '',
  grid: '',
  state: '',
  stateSource: 'operator',
  callbookState: '',
  country: '',
  image: null,
  parkProgram: 'POTA',
  parkRef: '',
  parkFor: { call: '', hunt: false },
  workPark: null,
  enrichedFor: '',
}

const drafts = new Map<string, LogDraft>()

/** The draft a cockpit's strip left, if it left one. */
export function readLogDraft(key: string): LogDraft | undefined {
  return drafts.get(key)
}

/** Keep `draft` as the cockpit's, or, given null, keep none. */
export function writeLogDraft(key: string, draft: LogDraft | null): void {
  if (draft) drafts.set(key, draft)
  else drafts.delete(key)
  publishWaiting(key, draft)
}

/** The contact waiting in a cockpit's log line, not logged yet. */
export interface WaitingContact {
  call: string
  /** When Start was pressed for it (Unix seconds); null when it was not. */
  startedUnix: number | null
  /** The station's band-change count it was kept at (`LogDraft.bandChangeTick`). */
  bandChangeTick?: number
}

let waiting: ReadonlyMap<string, WaitingContact> = new Map()
const waitingListeners = new Set<() => void>()

/** A line with no call is nobody waiting: an empty one, or one that keeps only a set-aside line. */
function publishWaiting(key: string, draft: LogDraft | null): void {
  const was = waiting.get(key)
  const call = draft?.call.trim().toUpperCase()
  const now = draft && call ? { call, startedUnix: draft.startedUnix ?? null, bandChangeTick: draft.bandChangeTick } : undefined
  if (was?.call === now?.call && was?.startedUnix === now?.startedUnix && was?.bandChangeTick === now?.bandChangeTick) return
  const next = new Map(waiting)
  if (now) next.set(key, now)
  else next.delete(key)
  waiting = next
  for (const l of [...waitingListeners]) l()
}

const subscribeWaiting = (l: () => void) => {
  waitingListeners.add(l)
  return () => {
    waitingListeners.delete(l)
  }
}

/** Every cockpit's waiting contact, by its draft's key. */
export function useWaitingContacts(): ReadonlyMap<string, WaitingContact> {
  return useSyncExternalStore(subscribeWaiting, () => waiting)
}

/** Tests: no drafts, after every test (src/test-setup.ts). */
export function __resetLogDraftsForTests(): void {
  drafts.clear()
  waiting = new Map()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetLogDraftsForTests)
