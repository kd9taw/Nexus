// THE FT CALLSIGN CARD — the station the operator clicked, or the one the sequencer is working: who it
// is (the callbook, cty.dat), what the log holds for it on this band and mode, and the badges that
// answer "do I need it" and "is it a dupe". Moved out of the FT cockpit unchanged, so the cockpit and
// the board widget (features/widgets/ft) draw the same card; it reads only the parts of the snapshot
// named in `RecallSnap`.
import { useEffect, useState } from 'react'
import type { AppSnapshot, QrzLookup } from '../types'
import { bandKey, modeSlotWorked } from '../features/callHistory'
import { potaDupe } from '../features/potaActivation'
import { lookupCall, sameCall } from '../callsign'
import { emptyAnswer } from '../features/logAnswers'
import { useLogAnswer } from '../features/logSource'
import { contestDupe } from '../features/contestDupe'
import { qrzLookup, resolveEntity } from '../api'
import { RecallPanel } from './RecallPanel'

/** The parts of the snapshot the card reads. */
export type RecallSnap = Pick<AppSnapshot, 'stations' | 'fieldDay' | 'radio' | 'b4MatchMode' | 'newModeByClass' | 'logTick' | 'hunt' | 'activation' | 'mygrid'>

/**
 * THE CALLSIGN CARD FOR THE FT COCKPIT (#168 — "the details card is missing here").
 *
 * The card is `RecallPanel`, the same one the CW and Phone log strips have shown since
 * 2026-07-31, and none of what it shows is new: the prior-contact list, the confirmed
 * count, the DXCC/band/mode slot flags, the distance/bearing line and the private note all
 * already worked. What was missing was a PATH to it from this cockpit. `RecallPanel` had
 * exactly one caller — LogEntry — and Operate hosts no LogEntry, so clicking a roster row
 * here only ever armed the Spot button.
 *
 * This is therefore the assembly LogEntry does inline, with the log FORM left out: read the
 * logbook, resolve the award entity, ask the callbook, hand the result over. The logbook's
 * answers (features/logSource) follow `logTick` — every change to the
 * log, by any writer. That matters more here than in a strip: Operate logs in the BACKGROUND
 * (the sequencer files a contact the moment the exchange completes, with no click), so a
 * once-per-mount read would show a stale "previous contacts" list for the rest of the session
 * and tell an operator they had never worked a station they worked ten minutes ago. This card
 * used to re-read the whole log on every selection and every logged contact for that reason;
 * now a roster click costs no read, and a logged contact moves one row.
 *
 * Two deliberate differences from LogEntry, each because this cockpit is not a log strip:
 *
 *   · THE DECODED GRID SEEDS THE CARD. The station is on screen because we decoded it, and
 *     an FT8 frame carries a square. Using it when the callbook has none is what puts a
 *     distance and a bearing on the card for an operator with no QRZ subscription at all —
 *     the callbook's own square still wins when there is one, being the finer of the two.
 *   · THE LOOKUP IS SILENT AND DEBOUNCED. No credentials, no subscription, a call the
 *     callbook does not know: all of those are ordinary here, and none may put a toast on
 *     screen for a roster click. The card degrades to identity + history + badges, exactly
 *     as the CW cockpit's does today.
 */
export function OperateRecall({
  snap,
  call,
  mode,
  fdActive,
  kept,
  board,
  line,
  lastFirst,
  onOpenLog,
  onShowCall,
  onRemove,
  hideNote,
  paneTitle,
  grip,
}: {
  snap: RecallSnap
  call: string
  mode: string
  /** Is a contest session running? The card's contest-scoped dupe badge depends on it. */
  fdActive?: boolean
  /** The card stands in an arranged column, where it keeps its size (RecallPanel `kept`). */
  kept?: boolean
  /** On a board (RecallPanel `board`), and drawn as one line there (RecallPanel `line`). */
  board?: boolean
  line?: boolean
  /** The last contact's date, band and mode straight under the name (RecallPanel `lastFirst`). */
  lastFirst?: boolean
  /** The card's own ✕ — #204 made the card a ⊞ entry (`recall`); this is the same tick. */
  onRemove?: () => void
  hideNote?: string
  paneTitle?: string
  /** The id the card's head is dragged by (RecallPanel `grip`). */
  grip?: string
  onOpenLog?: (call: string, id?: string | null) => void
  /** #204: open the card of the station this one is calling. */
  onShowCall?: (call: string) => void
}) {
  // The call the LOG knows (`lookupCall`): a station heard hashed, `<K1ABC>`, is K1ABC — its prior
  // contacts, its callbook entry, its dupe — and the unresolved `<...>` is nobody, so it gets no card.
  const cu = lookupCall(call)
  const [book, setBook] = useState<QrzLookup | null>(null)
  const [entity, setEntity] = useState<string | null>(null)
  /** The call `entity` is the answer for: it stands on the one before until the next is answered. */
  const [entityCall, setEntityCall] = useState('')

  // The award identity comes from cty.dat via the CALL — never the callbook's country
  // string, which spells entities differently enough ("Germany" vs "Fed. Rep. of Germany")
  // that NEW ONE fired forever on every contact with one. LogEntry's ruling, same reason.
  useEffect(() => {
    let stale = false
    void resolveEntity(cu)
      .then((e) => {
        if (stale) return
        setEntity(e)
        setEntityCall(cu)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [cu])

  useEffect(() => {
    setBook(null)
    if (cu.length < 3) return
    let stale = false
    // Debounced: arrowing down the roster walks through calls, and each one must not spend
    // a callbook request on a station the operator did not stop at.
    const id = setTimeout(() => {
      void qrzLookup(cu)
        .then((r) => {
          if (!stale) setBook(r)
        })
        .catch(() => {})
    }, 400)
    return () => {
      stale = true
      clearTimeout(id)
    }
  }, [cu])

  const station = (cu && snap.stations.find((s) => lookupCall(s.call) === cu)) || null
  // ⭐ THE CONTEST-SCOPED DUPE, the second verdict on this card — and the only one that is
  // right during a contest. `hist.dupeThisBand` below it asks the GENERAL log "ever worked on
  // this band", which lights for a 2019 QSO that is a perfectly fresh contest contact; the
  // contest log answers the question the operator is actually asking mid-run. Both stay: the
  // lifetime verdict is what keeps this card agreeing with the solid B4 chip the roster and
  // the decode feed show for the same station.
  //
  // Zero IPC — `snap.fieldDay` carries the whole contest log, so this costs a roster click
  // nothing. The mode class is the literal every cockpit supplies for itself ('PH' in
  // PhoneCockpit, 'CW' in CwCockpit, 'DIG' in the JS8/RTTY/PSK strips); this cockpit runs
  // WSJT-X digital tiers only, so 'DIG' is its literal.
  //
  // Gated on `fdActive` as well as the snapshot block, so switching the contest off clears
  // the badge on the spot rather than waiting for a snapshot that has dropped `fieldDay`.
  const fdDupe = contestDupe(fdActive ? snap.fieldDay : null, cu, snap.radio.band, 'DIG')
  // The card's answers follow `logTick` (#282): the sequencer logs in the background with the
  // SAME station still on the card, and a card that read the log only on a call change left
  // "New DXCC!" standing over a contact that was already in the log until the operator clicked
  // someone else. Until the window has an answer the card shows the empty log's history (none),
  // and no need badge (below).
  const histQuestion = {
    kind: 'callHistory',
    call: cu,
    band: snap.radio.band,
    mode,
    matchMode: snap.b4MatchMode ?? false,
  } as const
  const hist = useLogAnswer(histQuestion, snap.logTick) ?? emptyAnswer(histQuestion)
  // The roster's country is cty.dat-resolved from the call, like `resolveEntity` — so it is
  // the right thing to stand in with while that request is in flight, and the badges do not
  // flicker through "new one" on the way to the truth.
  const entityForBadge = entity ?? station?.country ?? book?.country ?? null
  // `null` and '' are one answer to both old functions: no entity, nothing new, no slots. NO NEED
  // BADGE UNTIL ITS ANSWER IS HERE: the empty log's answer stands in until then, and it calls every
  // entity new — "New DXCC!" over a worked one while the log loaded (C17D).
  const entityQuestion = { kind: 'entity', entity: entityForBadge ?? '' } as const
  const entityAnswered = useLogAnswer(entityQuestion, snap.logTick)
  const entityAnswer = entityAnswered ?? emptyAnswer(entityQuestion)
  const newEntity = entityAnswered !== undefined && entityAnswer.newEntity
  const slots = entityAnswer.slots
  const liveBand = bandKey({ band: snap.radio.band, freqMhz: snap.radio.dialMhz })
  const newBandSlot =
    slots.workedEver &&
    !slots.bandUnknown &&
    liveBand !== null &&
    !slots.bandsWorked.includes(liveBand)
  const newModeSlot =
    slots.workedEver && !newBandSlot && !modeSlotWorked(slots.modesWorked, mode, snap.newModeByClass)
  // While activating: the POTA dupe (warn only) in place of "worked ever on this band". An FT
  // message carries no park, so theirs is the hunt's when the hunt is this station.
  const hunt = snap.hunt && sameCall(snap.hunt.call, cu) ? snap.hunt : null
  const potaDupeNow = potaDupe(hist.qsos, snap.activation, {
    call: cu,
    band: snap.radio.band,
    mode,
    theirProgram: hunt?.program,
    theirRef: hunt?.reference,
    whenUnix: Math.floor(Date.now() / 1000),
  })

  return (
    <RecallPanel
      call={cu}
      band={snap.radio.band}
      // The operator's QRZ nickname over their full name, for the same reason the log strip
      // prefers it: it is what they answer to on the air.
      name={book?.nickname || book?.name}
      qth={book?.qth}
      // The station's own resolved subdivision, not the callbook's: it is the SAME hint the
      // Needed board and WAS score against (dto.rs `Station::state`), so the card cannot say
      // one state while the award maths counts another. #237.
      state={station?.state}
      grid={book?.grid || station?.grid}
      country={book?.country}
      entity={entityCall === cu ? entity : null}
      image={book?.image}
      myGrid={snap.mygrid}
      hist={hist}
      activating={snap.activation?.reference != null && snap.activation.restored !== true}
      potaDupe={potaDupeNow}
      contestDupe={fdDupe}
      contestLogsDupes={snap.fieldDay?.dupeRule?.logDupes === true}
      // `!== false`, not `=== true`: an absent rule is `contestDupe`'s LEGACY_TRIPLE, which
      // names the band. The two must agree about the rule or the badge and its sentence
      // describe different contests.
      contestDupeByBand={snap.fieldDay?.dupeRule?.byBand !== false}
      newEntity={newEntity}
      newBandSlot={newBandSlot}
      newModeSlot={newModeSlot}
      // No Lookup button in this cockpit — the card must not tell the operator to press one.
      hasLookup={false}
      // The rail is SHARED with the Stations roster; unbounded this card took it down to
      // ~2 rows at 1024x768 and off-screen at 175 % zoom. See `.cockpit-recall`.
      bounded
      kept={kept}
      board={board}
      line={line}
      lastFirst={lastFirst}
      onOpenLog={onOpenLog}
      // #204: the station this one is calling, when its last frame named one.
      calling={station?.calling ?? null}
      onShowCall={onShowCall}
      onRemove={onRemove}
      hideNote={hideNote}
      paneTitle={paneTitle}
      grip={grip}
    />
  )
}
