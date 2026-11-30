// THE WSJT-X Tx1–Tx6 MESSAGE MACHINE, moved out of OperateCockpit unchanged so that the cockpit and FT's dock
// (FtDock) run the one copy. FT-MODE TX BEHAVIOUR IS A COMPATIBILITY CONTRACT (WSJT-X): this module is the code that
// was in the cockpit, moved, not rewritten. What it owns:
//   · the DX Call and DX Grid boxes, sent to the station's decoder as they change (`setDxBox`), reconciled with the
//     engine's contact (`qso.dxcall`, the contest's `fieldDay.dxcall`), cleared by F4/Clear (which also ends the
//     contact in the engine), after logging (`dxClearTick`) and on a band change;
//   · the six messages (`genStdMessages`), Tx5 and Tx6 editable and tracking the generated text until edited;
//   · which row goes next (`nextIndex`: the row `qso.txNow` stands for, else the operator's own pick);
//   · firing a row (`doTx`): Tx6 calls CQ with the row's text as typed (the contest's Running where one runs), and the
//     station refuses, with its reason, what it cannot send; Tx1–Tx5 force the row's text to the DX (`onOverrideTx`),
//     never on a tier that works nobody;
//   · the CQ word an edited Tx6 leaves (WSJT-X's `m_CQtype`), which every rewrite of Tx6 keeps (`regenTx6`), picked
//     from the dock's CQ chip too (`pickCqType`), and told to the engine (`setCqType`), whose word it follows
//     (`snap.cqType`: a POTA or SOTA activation's, another window's);
//   · a decode's single click (`selectDecode`): the DX boxes only, no RF action.
// The host keeps what is its own: the callsign card's dismissal runs as `onCleared` at the end of every clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import type { AppSnapshot, Tier } from '../types'
import { isRxOnly, isBeacon } from '../types'
import { cqTypeFromTx6, cqWithType, genStdMessages, isStdCall, snrForCall, stdMessageList, txRowIndex } from '../txMessages'
import { clearDxCall, rewriteCq, setCqType as sendCqType, setDxBox, startCq, startRunning } from '../api'
import { pushToast } from '../toast'
import { tx4Rrr } from './tx4Final'

export interface FtTxMachineInput {
  snap: AppSnapshot
  /** The active tier: Tx1–Tx5 work nobody on a beacon or receive-only one. */
  tier: Tier
  /** Roger the final with RRR instead of RR73 (Settings preferRrr). */
  preferRrr: boolean
  /** Bumped by App when a contact is logged with "Clear DX call and grid after logging" on. */
  dxClearTick: number
  /** Forces a row's text as the next transmission to the DX. */
  onOverrideTx: (call: string, grid: string | null, text: string) => void
  onSnap?: (s: AppSnapshot) => void
  /** The host's half of every clear of the DX boxes (the callsign card's dismissal). */
  onCleared?: () => void
}

export function useFtTxMachine({ snap, tier, preferRrr, dxClearTick, onOverrideTx, onSnap, onCleared }: FtTxMachineInput) {
  const onClearedRef = useRef(onCleared)
  onClearedRef.current = onCleared
  const [dxCall, setDxCall] = useState('')
  const [dxGrid, setDxGrid] = useState('')
  // The station's JTDX-style FT8 decoder is given the DX call whenever the box holds one, as
  // WSJT-X's is. Sent when the boxes change, never on mount (the station starts with them empty).
  const sentDxBox = useRef({ call: '', grid: '' })
  useEffect(() => {
    if (sentDxBox.current.call === dxCall && sentDxBox.current.grid === dxGrid) return
    sentDxBox.current = { call: dxCall, grid: dxGrid }
    void setDxBox(dxCall, dxGrid).catch(() => {})
  }, [dxCall, dxGrid])
  // Tx5 free text: auto-tracks the generated baseline until the operator edits
  // it; Generate Std Msgs resets the edit and re-baselines (stock behavior).
  const [tx5, setTx5] = useState('')
  const tx5Edited = useRef(false)
  // Tx6: same auto-track pattern as Tx5, but follows the generated CQ until the operator edits
  // it. ⭐ WSJT-X's Tx6 is sent AS TYPED, and an edit leaves one thing behind it, its CQ type
  // (`m_CQtype`, the second word: `on_tx6_editingFinished`, mainwindow.cpp 10075-10086). Each
  // time WSJT-X runs `genStdMsgs` (9566) its `genCQMsg` (9466) writes Tx6 again as that type, our
  // call and four characters of our grid: when a caller is answered (`processMessage`, 9444), on
  // Clear DX (9830), on Generate Std Msgs (10505), and on a band or frequency change (12520,
  // 13858). `regenTx6` is that rewrite, at each of those points below.
  const [tx6, setTx6] = useState('')
  const tx6Edited = useRef(false)
  // Seeded from the engine's word, so a cockpit mounted mid-session (a second window, a board switch) shows it.
  const [cqType, setCqType] = useState<string | null>(snap.cqType ?? null)
  const cqTypeRef = useRef(cqType)
  cqTypeRef.current = cqType
  // Locally picked "next" row (0-based) until qso.txNow confirms one.
  const [localNext, setLocalNext] = useState<number | null>(null)
  // RPT = the DX's current heard SNR (case-insensitive), −10 when unheard.
  const dxSnr = snrForCall(snap.stations, dxCall)
  const msgs = useMemo(
    () =>
      genStdMessages({
        dxCall,
        myCall: snap.mycall,
        myGrid: snap.mygrid,
        snr: dxSnr,
        // WSJT-X's Tx4 rule (components/tx4Final): a compound call off its short list is RRR, FT4 is RR73.
        preferRrr: tx4Rrr(preferRrr, snap.mycall, tier),
      }),
    [dxCall, snap.mycall, snap.mygrid, dxSnr, preferRrr, tier],
  )
  useEffect(() => {
    if (!tx5Edited.current) setTx5(msgs.tx5)
  }, [msgs.tx5])
  const genTx6 = cqWithType(msgs.tx6, cqType)
  useEffect(() => {
    if (!tx6Edited.current) setTx6(genTx6)
  }, [genTx6])
  // Read through a ref: `clearDx` is created once.
  const genTx6Ref = useRef(genTx6)
  genTx6Ref.current = genTx6
  // Whether the station is calling CQ in a run that keys this box, read through a ref for the
  // same reason (set below, once the contest flags are read).
  const callingCqRef = useRef(false)
  const callingCq = (s: AppSnapshot) =>
    (s.qso?.cqRunning === true && s.qso.state === 'CallingCq') ||
    (s.contestCqTyped === true && s.fieldDay?.running === true && s.fieldDay.state === 'CallingCq')
  const onSnapRef = useRef(onSnap)
  onSnapRef.current = onSnap
  const regenTx6 = () => {
    tx6Edited.current = false
    setTx6(genTx6Ref.current)
    // WSJT-X keys the rewritten box at the next period, so a station calling CQ keys it too: the
    // box and the TX line never disagree (`Engine::rewrite_cq`).
    if (callingCqRef.current) {
      void rewriteCq(genTx6Ref.current).then((s) => onSnapRef.current?.(s)).catch((e) => pushToast(String(e), 'error'))
    }
  }

  const handleTx5 = (v: string) => {
    tx5Edited.current = true
    setTx5(v)
  }
  // A logger's UDP FreeText (JTAlert, GridTracker) sets Tx5 as WSJT-X's does, and says why its
  // over did not go out. Each one once, by its seq; one sent before this cockpit mounted is past.
  const udpFreeText = snap.udpFreeText
  const udpFreeTextSeen = useRef(udpFreeText?.seq)
  useEffect(() => {
    if (!udpFreeText || udpFreeText.seq === udpFreeTextSeen.current) return
    udpFreeTextSeen.current = udpFreeText.seq
    if (udpFreeText.fill != null) handleTx5(udpFreeText.fill)
    if (udpFreeText.refused) {
      pushToast(t('operate.tx.tx5.loggerRefused', { reason: udpFreeText.refused }), 'error')
    }
  }, [udpFreeText?.seq])
  // An edit not yet finished (`finishTx6Edit`), so Enter and then leaving the box hand it over once.
  const tx6Dirty = useRef(false)
  const handleTx6 = (v: string) => {
    tx6Edited.current = true
    tx6Dirty.current = true
    setTx6(v)
    const type = cqTypeFromTx6(v)
    if (type !== undefined) setCqType(type)
  }

  // ⭐ THE ENGINE HOLDS THE CQ WORD TOO (`Engine::set_cq_type`): the return to CQ after a contact is built from its word,
  // so a word typed or picked during a contact is told to it at once, or the box would show CQ DX and the air send the
  // old word. A nonstandard call has no directed CQ (the packer has no form for one), and tells it nothing.
  const tellCqType = (word: string | null) => {
    if (!isStdCall(snap.mycall)) return
    void sendCqType(word).then((s) => onSnapRef.current?.(s)).catch((e) => pushToast(String(e), 'error'))
  }
  /** A Tx6 edit finished (Enter, or the box left): WSJT-X's `on_tx6_editingFinished`, which sets `m_CQtype`.
   *  ⭐ WHILE THE RUN CALLS CQ THE BOX IS THE OVER: WSJT-X keys `ui->tx6->text()` at the next period (`guiUpdate`,
   *  mainwindow.cpp 7801, 7904), free text included, so the row goes to the engine as typed (`Engine::rewrite_cq`, which
   *  takes the word from it too). Handing over only the word keyed a generated `CQ QSO <call> <grid>` for `TNX QSO 73`.
   *  An engine that had already left calling CQ (a caller answered since this snapshot) keys nothing of it and keeps its
   *  word, so the word is told after, for the CQ after that contact. That is read from the answer's state, never from its
   *  word: the engine splits the row on any whitespace and WSJT-X's rule on single spaces, so with a doubled, leading or
   *  trailing space the words differ while the engine still calls CQ, and telling it the word then would re-queue a
   *  generated CQ over the text just handed over. Anywhere else the edit is the word only. */
  const finishTx6Edit = () => {
    const word = cqTypeRef.current
    const handOver = tx6Dirty.current && callingCqRef.current
    tx6Dirty.current = false
    if (!handOver) {
      if (word !== (snap.cqType ?? null)) tellCqType(word)
      return
    }
    void rewriteCq(tx6)
      .then((s) => {
        onSnapRef.current?.(s)
        if (!callingCq(s) && (s.cqType ?? null) !== word) tellCqType(word)
      })
      .catch((e) => pushToast(String(e), 'error'))
  }
  /** A word picked from the dock's CQ chip (null: plain CQ). Exactly a Tx6 edit of the word: the box is written again as
   *  WSJT-X's `genCQMsg` writes it (a hand-typed grid or free text in it is replaced, as Generate replaces it), and the
   *  engine is told; a station calling CQ keys the word at its next over. Sends nothing by itself. */
  const pickCqType = (word: string | null) => {
    setCqType(word)
    tx6Edited.current = false
    setTx6(cqWithType(msgs.tx6, word))
    tellCqType(word)
  }
  // The engine's word changed under the box (an activation started, stopped or confirmed; another window's pick): the
  // box follows, written again as `genCQMsg` writes it. A change that is the box's own coming back is not one.
  const cqTypeSeen = useRef(snap.cqType ?? null)
  useEffect(() => {
    const word = snap.cqType ?? null
    if (word === cqTypeSeen.current) return
    cqTypeSeen.current = word
    if (word === cqTypeRef.current) return
    setCqType(word)
    tx6Edited.current = false
    setTx6(cqWithType(msgs.tx6, word))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.cqType])
  const handleGenerate = () => {
    tx5Edited.current = false
    setTx5(msgs.tx5)
    regenTx6()
  }
  const clearDx = useCallback(() => {
    setDxCall('')
    setDxGrid('')
    tx5Edited.current = false
    setTx5('')
    // ⚠️ TX6 KEEPS ITS DIRECTION. WSJT-X's clear runs `genStdMsgs` (`clearDX`, mainwindow.cpp
    // 9830), which writes Tx6 again from `m_CQtype`, a member the clear never touches: the CQ
    // word typed stays, and the call and grid are ours from Settings. Blanking Tx6 here once reset
    // the operator's DIRECTED CQ after every single contact: type "CQ DX KR4FQG EM64", work one
    // station, and the next CQ went out bare (reported 2026-08-23: "it will work for one call,
    // then revert back to just CQ unless I go back to Classic and change it again").
    regenTx6()
    setLocalNext(null)
    // #204 — AND THE CALLSIGN CARD: the host's half of the clear (`onCleared`), read through a ref
    // because this callback is created once, the same way `keyRef` does for the key handler.
    onClearedRef.current?.()
  }, [])

  // F4 and the Clear button are WSJT-X's `clearDX` (mainwindow.cpp:10075), which ENDS the contact
  // with the station in the box, not only the box: the engine drops that contact, resets its start
  // time and turns TX off, so nothing more goes to that station. Editing the DX Call box away from
  // the station being worked ends it too (`on_dxCallEntry_textChanged`, :10563); a typed call is
  // then worked fresh when a Tx button sends to it. The after-log clear below stays on the screen:
  // that contact is already logged and closing.
  const endContact = () => {
    void clearDxCall().then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
  }
  const clearDxAndContact = () => {
    clearDx()
    endContact()
  }
  const editDxCall = (v: string) => {
    setDxCall(v)
    const live = snap.qso?.dxcall ?? snap.fieldDay?.dxcall ?? null
    if (live && v.trim().toUpperCase() !== live.toUpperCase()) endContact()
  }

  // Stock "Clear DX call and grid after logging": App bumps the tick when a
  // QSO is logged with the option on. Skip the mount tick.
  const dxClearSeen = useRef(dxClearTick)
  useEffect(() => {
    if (dxClearTick !== dxClearSeen.current) {
      dxClearSeen.current = dxClearTick
      clearDx()
    }
  }, [dxClearTick, clearDx])

  // A BAND CHANGE, by any route, clears the DX call in every mode this cockpit runs, FT8 and FT4
  // and the other FT modes alike, and in a contest too (operator rulings, 2026-10-26): the engine
  // has ended the contact, or the contest's partner (`Engine::on_band_change`), and bumped
  // `bandChangeTick`, and the boxes follow, so Tx1–Tx5 are those of no DX station. WSJT-X keeps the DX call on a band
  // change; Nexus clears it, because the old station is not on the new band. A contact the engine
  // already started on the new band (a spot on another band, clicked: the QSY and the call are one
  // act) stays — the effect below fills its boxes. Declared BEFORE that effect, so a snapshot that
  // carries both runs the clear first.
  const bandTickSeen = useRef(snap.bandChangeTick)
  useEffect(() => {
    const seen = bandTickSeen.current
    bandTickSeen.current = snap.bandChangeTick
    if (seen == null || snap.bandChangeTick == null || snap.bandChangeTick === seen) return
    if (!snap.qso?.dxcall) clearDx()
    else regenTx6()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.bandChangeTick])

  // A mode switch rewrites Tx6 as WSJT-X's does (`displayWidgets`, mainwindow.cpp 10803).
  const tierSeen = useRef(tier)
  useEffect(() => {
    if (tier === tierSeen.current) return
    tierSeen.current = tier
    regenTx6()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier])

  // A frequency change rewrites Tx6 as WSJT-X's does (`genCQMsg` on a new nominal frequency,
  // mainwindow.cpp 12520, only while not keyed; and `setRig`, 13858).
  const dialSeen = useRef(snap.radio.dialMhz)
  useEffect(() => {
    if (snap.radio.dialMhz === dialSeen.current || snap.radio.transmitting) return
    dialSeen.current = snap.radio.dialMhz
    regenTx6()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.radio.dialMhz, snap.radio.transmitting])

  // A retarget/abandon makes a remembered Tx-slot pick meaningless — without
  // this the next-dot stayed lit on a stale row of the NEW station's panel.
  //
  // This is also the ONE place the DX fields get reconciled with the engine. They used to be
  // seeded only by a decode-row single-click, which meant every other way a QSO starts left
  // them empty or holding the PREVIOUS station: the Work/Call buttons, a roster double-click,
  // Shift+Enter, the JTAlert/GridTracker UDP Reply path, an engine-side retarget — and above
  // all the CQ auto-answer, where a caller replies and the sequencer starts the QSO with no
  // click anywhere. An empty dxCall makes genStdMessages return blanks, so Tx1–Tx4 render "—",
  // the DX Grid box is empty and the Tx buttons are dead, all while the QSO runs correctly and
  // logs correctly. Seeding from the snapshot covers every one of those paths at once, and it
  // closes a worse hazard: pressing a Tx row with a STALE dxCall retargets the live QSO to the
  // wrong station. Operator report, 2026-07-25.
  // In a contest the station is the contest sequencer's (`fieldDay.dxcall`): a logger's Reply to a
  // CQ is worked there with no click on this screen (a field report).
  const lastDx = useRef<string | null>(null)
  useEffect(() => {
    const dx = snap.qso?.dxcall ?? snap.fieldDay?.dxcall ?? null
    // The engine resolves the grid the same way the logged GRIDSQUARE does (the exchange's
    // grid, else the roster's), so screen and log agree by construction.
    const grid = (snap.qso?.dxgrid ?? '').toUpperCase()
    if (dx !== lastDx.current) {
      lastDx.current = dx
      setLocalNext(null)
      if (dx) {
        // A station worked is WSJT-X's `processMessage`, whose `genStdMsgs` writes Tx6 again
        // (mainwindow.cpp 9444): the typed CQ went out until a station answered it.
        regenTx6()
        // The contest's sequencer names no grid: a box already holding this station (the click
        // that started it) keeps the grid that click put there; another station's is cleared.
        if (snap.qso || dxCall.trim().toUpperCase() !== dx.toUpperCase()) setDxGrid(grid)
        setDxCall(dx.toUpperCase())
      }
    } else if (dx && grid) {
      // The grid can land LATER than the call — a caller who answered with a bare report has
      // no grid until we decode one from them. Fill an empty box; never overwrite a typed one.
      setDxGrid((prev) => (prev.trim() ? prev : grid))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.qso?.dxcall, snap.qso?.dxgrid, snap.fieldDay?.dxcall])

  // ⭐ WHILE A CONTEST RUNS THAT WSJT-X HAS AN ACTIVITY FOR, THE TX6 ROW IS THE CONTEST'S CQ.
  // WSJT-X's Tx6 is its activity's CQ once one is set (`genCQMsg`): `CQ FD`, `CQ TEST`. The engine
  // names the CQ the contest's Running calls (`snap.contestCq`, present only while such a contest
  // runs, for a standard call); the row shows it, read-only, and on this computer Tx 6 calls
  // the contest's Running exactly as the strip's Call CQ does, so what goes on the air is what the
  // row shows. The operator's own Tx6 text stays underneath and is back when the contest ends.
  const contestCq = snap.contestCq ?? null
  // …and where WSJT-X has no activity for the running contest, its Tx6 is the operator's own,
  // directed or plain, as in its normal mode: the row stays editable, and on this computer Tx 6 and
  // Call CQ hand the direction typed there to the contest's Running (`snap.contestCqTyped`).
  const contestCqTyped = snap.contestCqTyped === true
  callingCqRef.current = callingCq(snap)

  // The six panel rows (Tx5 + Tx6 = the live editable texts). The "next" dot
  // follows the row qso.txNow stands for (txRowIndex) — in a contest the over its sequencer sends
  // (contestTxNow) — else the operator's local pick.
  const rowTexts = stdMessageList({ ...msgs, tx5, tx6: contestCq ?? tx6 })
  const nextIndex = txRowIndex(rowTexts, snap.qso?.txNow ?? snap.contestTxNow) ?? localNext

  /** Fire Tx row n (1-based).
   * Tx6 = Call CQ — the editable Tx6 text goes to the station whole, sent as typed;
   * apply the returned snapshot via onSnap.
   * Tx1–Tx5 force the row's text as the next transmission to the DX. */
  const txWorksNobody = isBeacon(tier) || isRxOnly(tier)
  const doTx = (n: number) => {
    if (n === 6) {
      // In a contest: the contest's Running, as the strip's Call CQ asks for it — the station
      // refuses it with its reason when the contest cannot start, and the reason is shown.
      if (contestCq) {
        setLocalNext(5)
        void startRunning().then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
        return
      }
      if (contestCqTyped) {
        // A contest WSJT-X has no activity for: WSJT-X is in its normal mode and keys Tx6 as
        // typed, so the contest's Running calls the row's text (`Engine::start_running_as_typed`).
        setLocalNext(5)
        void startRunning(null, tx6).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
        return
      }
      // ⭐ TX6 GOES OUT AS TYPED, as WSJT-X keys the text of its Tx6 box (`guiUpdate`,
      // mainwindow.cpp 7801, 7904): a CQ with the grid typed, and a row that is no CQ as the free
      // text it is. The station sends and shows what the packer makes of it, and refuses, with
      // its reason, a CQ under another call and a row it cannot encode. (This replaces the
      // refusal of any row outside the CQ grammar, the operator's 2026-09-14 decision, reversed
      // by the operator to match WSJT-X.)
      setLocalNext(5)
      void startCq(null, tx6).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
      return
    }
    // Tx1–Tx5 work nobody on a beacon or receive-only tier (their buttons are disabled; Alt+1..5
    // lands here): the station refuses them there too.
    if (txWorksNobody) return
    const call = dxCall.trim().toUpperCase()
    const text = rowTexts[n - 1]?.trim()
    if (!call || !text) return
    setLocalNext(n - 1)
    onOverrideTx(call, dxGrid.trim().toUpperCase() || null, text)
  }

  /** Single-click SELECT from a decode: populate DX Call/Grid only — no RF
   * action, no TX (stock WSJT-X). A decoded grid wins; otherwise a stale grid
   * from a previous DX is cleared. */
  const selectDecode = (call: string, grid?: string) => {
    const up = call.trim().toUpperCase()
    if (grid) setDxGrid(grid.toUpperCase())
    else if (up !== dxCall) setDxGrid('')
    setDxCall(up)
  }

  return {
    dxCall,
    dxGrid,
    editDxCall,
    setDxGrid,
    msgs,
    tx5,
    handleTx5,
    tx6,
    handleTx6,
    finishTx6Edit,
    cqType,
    pickCqType,
    /** The station's call, which the CQ chip reads (a nonstandard one has no directed CQ). */
    myCall: snap.mycall,
    contestCq,
    contestCqTyped,
    rowTexts,
    nextIndex,
    txWorksNobody,
    doTx,
    handleGenerate,
    clearDx,
    clearDxAndContact,
    selectDecode,
  }
}

export type FtTxMachine = ReturnType<typeof useFtTxMachine>
