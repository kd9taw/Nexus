// The manual split control — SPLIT toggle, ±1 kHz steps, and the live offset readout.
//
// ⭐ ONE COPY, USED BY THREE COCKPITS. It shipped in Phone only, so a CW operator working a
// DXpedition split — which is how DX is worked, and the case the FCC segment structure creates
// every day — had no way to set split from his cockpit at all. That is the half of the
// 2026-08-25 field report the privilege-gate fix could not reach: the gate now judges the
// transmit frequency correctly, and the operator still could not tell it what that frequency
// was.
//
// Extracted rather than copied. The logic is small but not obvious — a functional updater so
// rapid bumps that fire inside the IPC round-trip do not all read the same stale value, and an
// effect that adopts the rig's real offset when split is programmed EXTERNALLY (a pile-up spot
// with "UP 5"). Three copies of that would drift, which is exactly the defect class that cost a
// day here: three identical resolver lists where two new entries went into one of them.
//
// ⚠️ THIS IS NOT A STOP CONTROL. It is TX-adjacent — it decides where the transmitter goes —
// but it neither starts nor stops a transmission, so it must NEVER be added to a cockpit's
// stop-line census or to a sweep's `stopControls` (doing so would demand its pane be
// unhideable). See CLAUDE.md, "THE STOP LINE".
//
// Structural size is not set here: the classes are shared with Phone's original markup and the
// sheet owns them.
import { useEffect, useRef, useState } from 'react'
import type { AppSnapshot } from '../types'
import { setSplit } from '../api'
import { t } from '../i18n'

/** kHz per ± press. One is the pile-up convention; the operator holds for more. */
const SPLIT_STEP_KHZ = 1
/** How far either side of the RX dial a manual split may be pushed. */
const SPLIT_LIMIT_KHZ = 90

interface Props {
  snap: Pick<AppSnapshot, 'radio'>
  /** Apply the snapshot the IPC returns, so the readout does not wait for the next poll. */
  onSnap?: (snap: AppSnapshot) => void
  /** Surface a failure to the operator — silence here reads as "the button is broken". */
  onError?: (msg: string) => void
  /** ⭐ WHY THIS CONTROL IS DEAD, when the host knows and the control cannot (2026-09-20).
   *
   *  The host used to answer that by not rendering this at all — Phone gated it on `catOk` —
   *  and a control that VANISHES is indistinguishable from one that was never built, which
   *  for split is the worst case in the app: it is the first thing a DX chaser looks for.
   *  Passing the reason in keeps ONE fact driving both halves, the disabled buttons and the
   *  printed mark, so they cannot disagree. Omitted ⇒ nothing is wrong and nothing is said.
   *
   *  WITHOUT A MARK (CW and Operate, CAT down, 2026-11-07): the buttons are disabled and say why
   *  on hover, and nothing is added to the row. Those headers stand above Stop TX, so a box that
   *  came and went with CAT re-wrapped them and moved Stop TX 26 to 56 px; their CAT pill, in the
   *  same row, prints the state. */
  unavailable?: { mark?: string; title: string }
}

export function SplitControl({ snap, onSnap, onError, unavailable }: Props) {
  const allowed = unavailable == null
  // Dead with no printed mark: the reason rides on each disabled button instead.
  const quietReason = unavailable && !unavailable.mark ? unavailable.title : undefined
  const failed = (local: string) => () => onError?.(local)
  // The desired TX dial lives in the snapshot; a plain retune clears it (backend).
  // Offset is kHz off the RX dial; default +5, the common pileup.
  const [splitOffsetKhz, setSplitOffsetKhz] = useState(5)
  const splitTxMhz = snap.radio.splitTxMhz ?? null
  const splitOn = splitTxMhz != null
  // A change the station is keeping until the radio stops transmitting. The buttons go on from what was
  // asked for; the SPLIT light stays on what the radio has, and the readout is marked as not sent yet.
  const waiting = snap.radio.splitWaiting ?? null
  const askedTxMhz = waiting ? waiting.txMhz : splitTxMhz
  const askedOn = askedTxMhz != null
  // What a refusal resets the readout from: the radio as last rendered.
  const latestRadio = useRef(snap.radio)
  latestRadio.current = snap.radio

  // When split turns on externally — a pile-up spot programming "UP 5" — adopt the rig's real
  // offset so the readout and the next bump start from the truth, not a stale default.
  const wasSplitOn = useRef(false)
  useEffect(() => {
    if (askedOn && !wasSplitOn.current && askedTxMhz != null) {
      setSplitOffsetKhz(Math.round((askedTxMhz - snap.radio.dialMhz) * 1000))
    }
    wasSplitOn.current = askedOn
  }, [askedOn, askedTxMhz, snap.radio.dialMhz])

  // A press the licence refuses (outside the operator's privileges, past a band edge) is refused
  // by the backend with its reason, which is shown as it is; and the readout goes back to the
  // offset the radio really has, so it never shows a split that was not set.
  const applySplitTx = (offsetKhz: number) =>
    setSplit(snap.radio.dialMhz + offsetKhz / 1000)
      .then((s) => onSnap?.(s))
      .catch((e: unknown) => {
        onError?.(typeof e === 'string' && e ? e : t('phone.split.setFailed'))
        // The LATEST snapshot, not the one this press was made from: after an accepted press
        // and a refused one in quick succession, the radio is on the accepted one.
        const radio = latestRadio.current
        const asked = radio.splitWaiting ? radio.splitWaiting.txMhz : radio.splitTxMhz
        if (asked != null) setSplitOffsetKhz(Math.round((asked - radio.dialMhz) * 1000))
      })

  const toggleSplit = () =>
    askedOn
      ? setSplit(null)
          .then((s) => onSnap?.(s))
          .catch(failed(t('phone.split.clearFailed')))
      : applySplitTx(splitOffsetKhz)

  // Accumulate on local state (functional updater) so rapid bumps that fire before the
  // IPC/onSnap round-trip don't all read the same stale value and collapse into one step.
  const bumpSplit = (delta: number) =>
    setSplitOffsetKhz((prev) => {
      const next = Math.max(-SPLIT_LIMIT_KHZ, Math.min(SPLIT_LIMIT_KHZ, prev + delta))
      if (askedOn) void applySplitTx(next)
      return next
    })

  return (
    <div className={`ph-split ${splitOn ? 'on' : ''}`}>
      <button disabled={!allowed}
        className="ph-split-toggle"
        onClick={toggleSplit}
        title={
          quietReason ??
          (splitOn
            ? t('phone.split.on.title', { freq: splitTxMhz?.toFixed(3) ?? '' })
            : t('phone.split.off.title'))
        }
      >
        SPLIT
      </button>
      <button disabled={!allowed}
        className="ph-split-step"
        onClick={() => bumpSplit(-SPLIT_STEP_KHZ)}
        title={quietReason ?? t('phone.split.lower.title', { step: SPLIT_STEP_KHZ })}
      >
        −
      </button>
      <span className="ph-split-amt mono" title={waiting ? t('phone.split.waiting.title') : t('phone.split.offset.title')}>
        {splitOffsetKhz >= 0 ? `+${splitOffsetKhz}` : `${splitOffsetKhz}`}
        {waiting && '…'}
      </span>
      <button disabled={!allowed}
        className="ph-split-step"
        onClick={() => bumpSplit(SPLIT_STEP_KHZ)}
        title={quietReason ?? t('phone.split.higher.title', { step: SPLIT_STEP_KHZ })}
      >
        +
      </button>
      {/* TEXT, never colour alone, and the glyph is decoration: the WORD is what a screen
          reader and a monochrome display get. Same shape as the cockpit's own ⊘ marks. */}
      {unavailable?.mark && (
        <span className="ph-unavail" role="note" title={unavailable.title}>
          <span aria-hidden="true">⊘</span> {unavailable.mark}
        </span>
      )}
    </div>
  )
}
