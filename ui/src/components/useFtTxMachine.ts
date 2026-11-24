// THE WSJT-X Tx1–Tx6 MESSAGE MACHINE, moved out of OperateCockpit unchanged so that the cockpit and FT's dock
// (FtDock) run the one copy. FT-MODE TX BEHAVIOUR IS A COMPATIBILITY CONTRACT (WSJT-X): this module is the code that
// was in the cockpit, moved, not rewritten. What it owns:
//   · the DX Call and DX Grid boxes, sent to the station's decoder as they change (`setDxBox`), reconciled with the
//     engine's contact (`qso.dxcall`, the contest's `fieldDay.dxcall`), cleared by F4/Clear (which also ends the
//     contact in the engine), after logging (`dxClearTick`) and on a band change;
//   · the six messages (`genStdMessages`), Tx5 and Tx6 editable and tracking the generated text until edited;
//   · which row goes next (`nextIndex`: the row `qso.txNow` stands for, else the operator's own pick);
//   · firing a row (`doTx`): Tx6 calls CQ (the contest's Running where one runs), refusing a CQ that is not in
//     WSJT-X's grammar; Tx1–Tx5 force the row's text to the DX (`onOverrideTx`), never on a tier that works nobody;
//   · a decode's single click (`selectDecode`): the DX boxes only, no RF action.
// The host keeps what is its own: the callsign card's dismissal runs as `onCleared` at the end of every clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import type { AppSnapshot, Tier } from '../types'
import { isRxOnly, isBeacon } from '../types'
import { cqDirFromText, cqSuggestionFromText, genStdMessages, snrForCall, stdMessageList, txRowIndex } from '../txMessages'
import { clearDxCall, setDxBox, startCq, startRunning } from '../api'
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
  // Tx6 free text: same auto-track pattern as Tx5, but follows msgs.tx6
  // (the CQ message) until the operator edits it for a directed CQ.
  const [tx6, setTx6] = useState('')
  const tx6Edited = useRef(false)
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
  useEffect(() => {
    if (!tx6Edited.current) setTx6(msgs.tx6)
  }, [msgs.tx6])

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
  const handleTx6 = (v: string) => {
    tx6Edited.current = true
    setTx6(v)
  }
  const handleGenerate = () => {
    tx5Edited.current = false
    setTx5(msgs.tx5)
    tx6Edited.current = false
    setTx6(msgs.tx6)
  }
  const clearDx = useCallback(() => {
    setDxCall('')
    setDxGrid('')
    tx5Edited.current = false
    setTx5('')
    // ⚠️ TX6 IS DELIBERATELY NOT CLEARED. It is the CQ message, and it has nothing to do with
    // the DX call this clears — the stock option is "Clear DX call and grid after logging",
    // and that is exactly what it promises. Wiping Tx6 here reset the operator's DIRECTED CQ
    // after every single contact: type "CQ DX KR4FQG EM64", work one station, and the next CQ
    // went out bare (reported 2026-08-23: "it will work for one call, then revert back to just
    // CQ unless I go back to Classic and change it again").
    //
    // WSJT-X keeps the two apart for the same reason: editing Tx6 sets `m_CQtype`
    // (`mainwindow.cpp on_tx6_editingFinished`), a member the DX-clear never touches, so a
    // directed CQ persists across contacts until the operator edits it back. `cqDirFromText`
    // re-reads this field on every Tx6 fire, so keeping the text IS keeping the direction —
    // and clearing it back to a plain CQ stays one edit away.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.bandChangeTick])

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

  // The six panel rows (Tx5 + Tx6 = the live editable texts). The "next" dot
  // follows the row qso.txNow stands for (txRowIndex) — in a contest the over its sequencer sends
  // (contestTxNow) — else the operator's local pick.
  const rowTexts = stdMessageList({ ...msgs, tx5, tx6: contestCq ?? tx6 })
  const nextIndex = txRowIndex(rowTexts, snap.qso?.txNow ?? snap.contestTxNow) ?? localNext

  /** #254's refusal of a Tx6 text that is not a CQ in WSJT-X's grammar, naming the form that
   *  would work when `cqSuggestionFromText` can derive one from the operator's own words. */
  const refuseMalformedCq = () => {
    const fix = cqSuggestionFromText(tx6, snap.mycall)
    pushToast(
      fix
        ? t('operate.tx.cq.malformed.try', { fix })
        : t('operate.tx.cq.malformed', { mycall: snap.mycall.toUpperCase() }),
      'error',
    )
  }

  /** Fire Tx row n (1-based).
   * Tx6 = Call CQ — parse the editable Tx6 text for a directed token and call
   * startCq(dir | null) directly; apply the returned snapshot via onSnap.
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
      const dir = cqDirFromText(tx6, snap.mycall)
      // ⭐ #254 — A MALFORMED CQ IS REFUSED, NOT REPLACED.
      //
      // `dir === undefined` means the Tx6 text is not a CQ in WSJT-X's grammar
      // (`CQ [TOKEN] MYCALL [GRID4]`). This used to fall back to `startCq(null)` — a PLAIN
      // CQ — while the box went on showing what the operator had typed, so "CQ W9ABC POTA"
      // put a bare CQ on the air and said nothing. That breaks the transmit path's plainest
      // rule: never transmit a message different from the one shown.
      //
      // Operator decision 2026-09-14: WARN ONLY. The grammar is WSJT-X's and is not widened,
      // and nothing is auto-rewritten — we refuse before anything keys and name the form that
      // would work when `cqSuggestionFromText` can derive one from the operator's OWN words.
      if (dir === undefined) {
        refuseMalformedCq()
        return
      }
      if (contestCqTyped) {
        setLocalNext(5)
        void startRunning(dir).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
        return
      }
      setLocalNext(5)
      void startCq(dir).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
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
    contestCq,
    contestCqTyped,
    rowTexts,
    nextIndex,
    txWorksNobody,
    doTx,
    refuseMalformedCq,
    handleGenerate,
    clearDx,
    clearDxAndContact,
    selectDecode,
  }
}

export type FtTxMachine = ReturnType<typeof useFtTxMachine>
