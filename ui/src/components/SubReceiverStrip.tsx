// THE SUB RECEIVER STRIP — the Phone cockpit's view of a dual-receiver radio's SECOND receiver.
//
// ⭐ IT RENDERS NOTHING UNLESS THE SNAPSHOT OFFERS A SUB NEXUS CAN COMMAND OR READ (`subRowShown`). A
// radio with one receiver, a radio nobody has read a manual for (UNKNOWN — never a "no", and no
// Sub UI on it, ruling D3), a shared-front-end radio this build does not offer a Sub for, a
// dual-receiver radio on a CAT path that can neither name nor read its Sub (operator ruling
// 2026-09-23, "Hide it"), and a station older than the field all draw exactly what they drew
// before; goldens in
// PhoneCockpit.subreceiver.test.tsx and CwCockpit.subreceiver.test.tsx hold that byte for byte.
//
// Two hosts, by operator ruling ("Phone and CW"): Phone's receiver pane and CW's rig strip. Main's
// controls are labelled MAIN (`MainReceiverPlate`) exactly while this row is drawn.
//
// ⚠️ A NEW COMPONENT, NOT A WIDENED SHARED ONE. The dual-receiver ruling D9 puts the Sub's
// meters and scope PER HOST, so no meter host changes: this is not `SMeter` (one host) or
// `TxMeters` (three) grown a Sub mode. It draws no meter face: the Sub's S reading is a word
// beside its dial, and a second needle is not this row's to add. The scope's hosts were named later (operator ruling 2026-10-05, "Phone and CW
// scopes"): both hand `PhoneScope` the Sub's marker (`subScopeMarker`, below), drawn exactly
// while this row is.
//
// What it draws, all of it from the snapshot and the controls table:
//   · the Sub's dial, band and mode — the uplink an acknowledged satellite split rides, else what
//     the radio REPORTS (`receivers.subReadRoute`: read every second on an IC-7610; on an
//     IC-9700 on Read or slowly while the dial is still), else "—";
//   · the Sub's S reading as the radio's own words (S7, S9+10) — text, not a second meter (D9
//     keeps meters per host);
//   · a Read button where each read moves the radio's selection (`onRequest`), so the operator
//     decides when it does;
//   · the operator's "Read the sub receiver" choice (`receivers.subReadMode`: Off / On request
//     only / Slowly, operator ruling 2026-12-01), the same setting as Settings ▸ More radio settings',
//     and with Off a line saying nothing is read and how to turn it on — and no Read;
//   · the Sub's rows the table offers (`subChainControls`): RF, AF and squelch where the vendor
//     table credits the Sub with the stage (D7) and the CAT path can name the Sub — each one
//     showing what the radio last REPORTED or ACCEPTED, whichever is newer;
//   · one line for each honest "no": a level NOT CONFIRMED for the Sub (never "not on this
//     radio"), and how the values are known: set and not read back, or read on request.
import { useEffect, useRef, useState } from 'react'
import type { AppSnapshot, RadioStatus, ReceiverStatus, SubReadMode } from '../types'
import { readSubReceiver, setSubLevel } from '../api'
import { patchSettings } from '../settings/patch'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { formatDialMhz } from './FrequencyReadout'
import { sLabel } from './SMeter'
import { WheelRange } from './WheelRange'
import {
  deadControlProps,
  subCauseFor,
  subChainControls,
  subRowShown,
  subUnconfirmedPlates,
  type RigControl,
  type SubState,
} from '../features/rigControls'

/** The rig's own names for its two receivers, as printed on a front panel. INVARIANT. */
const SUB = 'SUB'
const MAIN = 'MAIN'
/** Not known. */
const DASH = '—'
/** The keys that move a range input — a held one is a drag. */
const ADJUSTMENT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

/** The Sub rows Nexus has built, each with its wire name, the snapshot field its accepted value
 *  arrives in, and its words — spelled out, never a template key, so the catalogue scanners can
 *  see every one. Keyed by the registry id. */
const LEVELS: Record<
  string,
  { level: 'rf' | 'af' | 'sql'; field: 'rfGain' | 'afGain' | 'squelch'; aria: () => string; title: () => string }
> = {
  RF: { level: 'rf', field: 'rfGain', aria: () => t('phone.sub.rf.aria'), title: () => t('phone.sub.rf.title') },
  AF: { level: 'af', field: 'afGain', aria: () => t('phone.sub.af.aria'), title: () => t('phone.sub.af.title') },
  SQL: { level: 'sql', field: 'squelch', aria: () => t('phone.sub.sql.aria'), title: () => t('phone.sub.sql.title') },
}

export function SubReceiverStrip({
  radio,
  catOk,
  describedBy,
  onSnap,
  wheelStep,
}: {
  radio: RadioStatus
  catOk: boolean
  /** The pane's no-CAT banner, which a dead row points at rather than repeating it. */
  describedBy?: string
  onSnap?: (s: AppSnapshot) => void
  /** How far one mouse-wheel notch moves a row (#384), a wheel burst being a drag. Its host's
   *  choice: Phone passes one, CW none, so the wheel does nothing on CW's rows. */
  wheelStep?: number
}) {
  const receivers = radio.receivers
  const sub = receivers?.sub
  const state: SubState = { catOk, receivers }
  // No hooks above this line, and none in this component at all: the rows own theirs.
  if (!receivers || !sub || !subRowShown(state)) return null
  const rows = subChainControls(state)
  const unconfirmed = subUnconfirmedPlates(state)
  const dial = sub.dialMhz
  const route = receivers.subReadRoute ?? null
  // The operator's choice; absent from a station older than it, which read as Slowly does.
  const mode = receivers.subReadMode ?? null
  const off = mode === 'off'
  // The commanded sideband while a split rides the Sub; otherwise the mode the radio reports.
  const modeTag = sub.sideband ?? sub.rigMode ?? null
  const read = () => {
    void readSubReceiver()
      .then((s) => onSnap?.(s))
      .catch(() => pushToast(t('phone.sub.read.failed'), 'error'))
  }
  // That one setting, over the settings the station holds when it is saved (`patchSettings`).
  const choose = (next: SubReadMode) => {
    void patchSettings(() => ({ subReadMode: next }))
      .then((s) => onSnap?.(s))
      .catch(() => pushToast(t('settings.save.failed'), 'error'))
  }
  return (
    <div className="ph-chain ph-subrx" role="group" aria-label={t('phone.sub.aria')} data-receiver="sub">
      <span className="ph-chain-item ph-subrx-head">
        <span className="ph-dsplev-lbl">{SUB}</span>
        <span
          className="ph-subrx-dial mono"
          data-sub-dial
          title={
            dial != null
              ? undefined
              : off
                ? t('phone.sub.dial.off')
                : route
                  ? t('phone.sub.dial.notYet')
                  : t('phone.sub.dial.unread')
          }
        >
          {dial == null ? DASH : formatDialMhz(dial)}
        </span>
        {dial != null && sub.band ? <span className="ph-subrx-tag mono">{sub.band}</span> : null}
        {dial != null && modeTag ? <span className="ph-subrx-tag mono">{modeTag}</span> : null}
        {sub.smeterDb != null ? (
          <span className="ph-subrx-tag mono" data-sub-smeter aria-label={t('phone.sub.smeter.aria')}>
            {sLabel(sub.smeterDb)}
          </span>
        ) : null}
        {route === 'onRequest' && !off ? (
          <button
            type="button"
            className="settings-linkbtn"
            data-sub-read
            title={t('phone.sub.read.title')}
            disabled={!catOk || receivers.subReadPending === true}
            onClick={read}
          >
            {t('phone.sub.read')}
          </button>
        ) : null}
        {route != null && mode != null ? (
          <select
            className="theme-chip"
            data-sub-read-mode
            aria-label={t('phone.sub.readMode.aria')}
            title={t('phone.sub.readMode.title')}
            value={mode}
            onChange={(e) => choose(e.target.value as SubReadMode)}
          >
            <option value="off">{t('phone.sub.readMode.off')}</option>
            <option value="onRequest">{t('phone.sub.readMode.onRequest')}</option>
            <option value="slowly">{t('phone.sub.readMode.slowly')}</option>
          </select>
        ) : null}
      </span>
      {rows.map((c) => (
        <SubLevelRow
          key={c.id}
          control={c}
          sub={sub}
          dead={subCauseFor(c, state) === 'noCat'}
          describedBy={describedBy}
          onSnap={onSnap}
          wheelStep={wheelStep}
        />
      ))}
      {unconfirmed.length > 0 && (
        <p className="ph-chain-absent" role="note">
          {t('phone.sub.unconfirmed', { plates: unconfirmed.join(' · ') })}
        </p>
      )}
      {off ? (
        <p className="ph-chain-absent" role="note" data-sub-read-off>
          {t('phone.sub.readOff')}
        </p>
      ) : route === 'onRequest' ? (
        <p className="ph-chain-absent" role="note">
          {mode === 'onRequest' ? t('phone.sub.readOnRequestOnly') : t('phone.sub.readOnRequest')}
        </p>
      ) : route == null && rows.length > 0 ? (
        <p className="ph-chain-absent" role="note">
          {t('phone.sub.setNotRead')}
        </p>
      ) : null}
    </div>
  )
}

/** THE SUB ON THE PHONE AND CW SCOPES: its dial, the sideband commanded on it, and the width it
 *  reports (none is read today), for `PhoneScope`'s `subReceiver`. Null — nothing drawn — wherever
 *  no SUB row is (`subRowShown`: a Sub Nexus cannot command shows nothing new, the "Hide it" ruling)
 *  or the Sub's dial is not known. A width goes only with the side it sits on. Display only: the
 *  scope tunes nothing from it. */
export function subScopeMarker(
  radio: RadioStatus,
  catOk: boolean,
): { dialHz: number; sideband: string; widthHz: number | null } | null {
  const sub = radio.receivers?.sub
  if (!sub || !subRowShown({ catOk, receivers: radio.receivers })) return null
  const mhz = sub.dialMhz
  if (mhz == null || !(mhz > 0)) return null
  return { dialHz: Math.round(mhz * 1e6), sideband: sub.sideband ?? '', widthHz: sub.sideband ? (sub.filterWidthHz ?? null) : null }
}

/** MAIN, at the head of Main's controls — drawn exactly while a SUB row is (`subRowShown`), so a
 *  radio with one receiver, or a Sub Nexus cannot command, draws nothing here and its screen is
 *  unchanged. The plate is the rig's own word; the receiver it names is Main's. */
export function MainReceiverPlate({ radio, catOk }: { radio: RadioStatus; catOk: boolean }) {
  if (!subRowShown({ catOk, receivers: radio.receivers })) return null
  return (
    <span className="ph-chain-item" data-receiver-plate="main">
      <span className="ph-dsplev-lbl">{MAIN}</span>
    </span>
  )
}

/** One Sub level. The thumb follows the operator's hand; the READOUT is what the radio last
 *  reported or accepted — so a value the radio refused shows as the thumb and the readout
 *  disagreeing, which is the truth, rather than as a number nobody confirmed. */
function SubLevelRow({
  control,
  sub,
  dead,
  describedBy,
  onSnap,
  wheelStep,
}: {
  control: RigControl
  sub: ReceiverStatus
  dead: boolean
  describedBy?: string
  onSnap?: (s: AppSnapshot) => void
  wheelStep?: number
}) {
  const spec = LEVELS[control.id]
  const accepted = spec ? sub[spec.field] : null
  const [pct, setPct] = useState(accepted != null ? Math.round(accepted * 100) : 50)
  const dragging = useRef(false)
  useEffect(() => {
    if (accepted != null && !dragging.current) setPct(Math.round(accepted * 100))
  }, [accepted])
  // A row the table offers that this strip has no wiring for is a table/strip mismatch, and it
  // draws nothing rather than a control that commands nothing.
  if (!spec) return null
  const begin = () => {
    dragging.current = true
  }
  const finish = () => {
    dragging.current = false
  }
  const change = (value: number) => {
    setPct(value)
    void setSubLevel(spec.level, value / 100)
      .then((s) => onSnap?.(s))
      .catch(() => pushToast(t('phone.sub.failed', { plate: control.plate }), 'error'))
  }
  return (
    <div className="ph-chain-item" data-chain={control.id}>
      <label className="ph-dsplev" title={spec.title()}>
        <span>{control.plate}</span>
        <WheelRange
          wheelStep={wheelStep}
          {...(dead ? deadControlProps('input', describedBy) : {})}
          type="range"
          min={0}
          max={100}
          value={pct}
          aria-label={spec.aria()}
          aria-valuetext={accepted != null ? undefined : t('phone.sub.level.unknown')}
          onChange={(e) => change(Number(e.target.value))}
          onPointerDown={begin}
          onPointerUp={finish}
          onKeyDown={(e) => {
            if (!e.repeat && ADJUSTMENT_KEYS.has(e.key)) begin()
          }}
          onKeyUp={(e) => {
            if (ADJUSTMENT_KEYS.has(e.key)) finish()
          }}
        />
        <span className="ph-power-val">{accepted != null && !dead ? `${Math.round(accepted * 100)}%` : DASH}</span>
      </label>
    </div>
  )
}
