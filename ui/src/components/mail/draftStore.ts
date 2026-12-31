// THE MESSAGE BEING WRITTEN, KEPT. MailView holds the draft while it is on screen; this is the copy in the
// mailbox folder, which outlives the screen and the app (`winlink_draft` and its two sisters).
//
// ONE LINE. A save, a removal and a read each run on a thread of their own in the backend. Leaving Mail
// saves and coming back reads, so a read that overtook the save would bring back the older text, and a
// save that overtook a removal would bring back a message already queued. Each waits for the one before.
import { winlinkDraft, winlinkDraftRemove, winlinkDraftSave } from '../../api'
import type { Draft, DraftFile } from './mailText'

let line: Promise<unknown> = Promise.resolve()

function inLine<T>(work: () => Promise<T>): Promise<T> {
  const done = line.then(work)
  line = done.catch(() => {})
  return done
}

export const loadDraft = () => inLine(winlinkDraft)

export const removeDraft = () => inLine(winlinkDraftRemove)

/** Keeps the draft. `files` only when they differ from the ones kept: they can be megabytes. */
export const saveDraft = ({ to, cc, subject, body }: Draft, files?: readonly DraftFile[]) =>
  inLine(() => winlinkDraftSave({ to, cc, subject, body }, files?.map(({ name, data }) => ({ name, data }))))

/** Nothing in it that anybody would miss. */
export const isBlank = (d: Draft) =>
  d.attachments.length === 0 && [d.to, d.cc, d.subject, d.body].every((text) => text.trim() === '')

/** The same files: names and bytes, whatever is on offer for them. */
export const sameFiles = (a: readonly DraftFile[], b: readonly DraftFile[] | null) =>
  b !== null && a.length === b.length && a.every((f, i) => f.name === b[i].name && f.data === b[i].data)
