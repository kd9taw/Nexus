// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog. What does NOT: the band names, which are both the option LABEL
// and the option VALUE here — the value is what `pickBand` sends the engine, so neither may move.
//
// The 🔒 chip is a READOUT of `txAllowed`, not a transmit control: it says the engine is already
// blocking transmit here. Nothing on this surface keys, unkeys or stops a transmission. The amber
// band-plan chip is advice and nothing more (`bandPlanAdvice.ts`): no transmit path reads it.
import { useEffect, useState } from 'react'
import type { AppSnapshot, BandChannel } from '../types'
import { getLicensedBandPlan, pickBand } from '../api'
import { bandChipInk, bandColor } from '../bandColors'
import { BandMenu, type BandMenuChannel, type BandMenuItem } from './BandMenu'
import { t } from '../i18n'
import { showWhenDriving } from '../features/drivingRefusal'
import { phoneOutsideBandPlan } from '../bandPlanAdvice'
import { txOtherDialWords } from '../features/txOtherDial'

interface Props {
  snap: AppSnapshot
  /** The cockpit's operating mode ('phone' | 'cw') — drives which licensed segments/bands to
   * show. Passed explicitly so it can't race the async engine operating-mode set on entry. */
  mode: string
  /** Apply the snapshot returned by the QSY immediately (else it lands on the next poll). */
  onSnap?: (snap: AppSnapshot) => void
  /** Open the Satellites screen on the bird with this NORAD id. Given, the menu ends with a
   * QO-100 row; absent (Satellites switched off, a window with no Satellites screen), it does not. */
  onOpenSatellite?: (norad: number) => void
  /** The channels to list under a band (RADEV2's, on Phone). */
  channels?: (band: string) => BandMenuChannel[]
}

/** QO-100 (Es'hail-2). Its row OPENS THE SATELLITES SCREEN on the bird rather than tuning here:
 * that screen already works its narrowband transponder (linear, the 13 cm / 3 cm licence gate,
 * the uplink left alone unless the operator mapped one, the contact logged as a satellite one),
 * and a second copy of that state in a band list would drift from it. */
export const QO100_NORAD = 43700
const QO100_ITEM = 'sat:QO-100'

/** THE LICENSED BAND PICK, one handler for every band control of a cockpit (this menu, and the Phone and CW band
 *  grid): the bands this licence may use in `mode` (asked again for another radio), and the pick that names a band
 *  of that plan to the engine. A band outside the plan is not picked: the gate is the same wherever the pick is made. */
export function useLicensedBandPick(mode: string, radioId: AppSnapshot['activeRadioId'], onSnap?: (snap: AppSnapshot) => void) {
  const [plan, setPlan] = useState<BandChannel[]>([])
  // Re-read on a radio switch too: a row's dial follows the radio the pick lands on (the 3 cm
  // home differs between an IC-905 and SDR Console).
  useEffect(() => {
    let live = true
    getLicensedBandPlan(mode)
      .then((next) => { if (live) setPlan(next) })
      // A read that failed is not a licence change: KEEP the last answer.
      .catch(() => {})
    return () => { live = false }
  }, [mode, radioId])
  const licensed = (band: string) => plan.some((c) => c.band === band)
  const pick = (band: string) => {
    if (!licensed(band)) return
    void pickBand(band, mode)
      .then((s) => onSnap?.(s))
      .catch(showWhenDriving)
  }
  return { plan, licensed, pick }
}

/**
 * Licensed-band dropdown for the CW/Phone cockpits: lists only the bands the operator may use
 * in the current mode (per their license class). Selecting one names the BAND to the engine
 * (pickBand) rather than computing a dial here, so the pick can consult the per-(band, mode)
 * dial memory: the VFO lands on the last dial used on that band in this mode THIS SESSION,
 * and on the START of the licensed segment (CW-segment start in CW, phone-segment start in
 * Phone) when there is none — the same dial this dropdown always sent. The band the radio is
 * already on is left alone, with nothing sent (`Engine::band_pick_stays`). Explicit MHz entry
 * (setFrequency) stays authoritative. Plus a TX-LOCK chip when the current dial/mode is
 * outside privileges (transmit hard-blocked by the engine). Open-mode operators see all bands
 * and never the lock.
 */
export function BandPicker({ snap, mode, onSnap, onOpenSatellite, channels }: Props) {
  const { plan, pick } = useLicensedBandPick(mode, snap.activeRadioId, onSnap)

  const onPick = (band: string) => {
    if (band === QO100_ITEM) {
      onOpenSatellite?.(QO100_NORAD)
      return
    }
    pick(band)
  }

  // If the operator has manually tuned to a band that's not a licensed jump target (or off
  // the plan), still show it as the selected option so the control reflects the real dial.
  const known = plan.some((c) => c.band === snap.radio.band)

  // The band is a PRIMARY operating fact — color the control with the active band's color
  // (shared with the map's spot dots) so "what band am I on" reads across the room.
  const col = bandColor(snap.radio.band)

  // The transmit frequency, when the rig has ACKNOWLEDGED a split that differs from the dial.
  // Null on simplex (or on an old snapshot), where the dial IS the emission and the existing
  // wording needs no change.
  const em = snap.radio.txEmissionMhz
  const splitTx =
    em != null && Math.abs(em - snap.radio.dialMhz) > 1e-6 ? em : null

  // Phone outside the usual band plan (30 m phone, say): an amber note, never a block. Judged at
  // the transmit carrier, and only while transmit is allowed — a locked station already has the
  // 🔒 chip, which says more.
  const offPlanBand =
    mode === 'phone' && snap.radio.txAllowed
      ? phoneOutsideBandPlan(splitTx ?? snap.radio.dialMhz, snap.radio.sideband ?? '')
      : null

  return (
    <div className="band-picker">
      <span className="band-picker-dot" style={{ background: col }} aria-hidden="true" />
      {/* A Nexus menu, not the system select: each band carries its condition (BandMenu.tsx). */}
      <BandMenu
        triggerClassName="band-picker-trigger"
        value={snap.radio.band}
        onPick={onPick}
        title={t('bandPicker.select.title')}
        ariaLabel={t('bandPicker.menu.aria', { band: snap.radio.band || '—' })}
        triggerLabel={snap.radio.band || '—'}
        triggerStyle={{ color: bandChipInk(snap.radio.band), borderColor: col, boxShadow: `0 0 0 1px ${col}55, 0 0 10px ${col}33` }}
        items={[
          ...(!known && snap.radio.band ? [snap.radio.band] : []),
          ...plan.map((c) => c.band),
        ].map((band): BandMenuItem => ({ value: band, label: band, conditionBand: band, channels: channels?.(band) })).concat(
          onOpenSatellite
            ? [{ value: QO100_ITEM, label: t('bandPicker.qo100.label'), conditionBand: '3cm', title: t('bandPicker.qo100.title') }]
            : [],
        )}
      />
      {!snap.radio.txAllowed && (
        <span
          className="tx-lock"
          title={
            // NAME THE FREQUENCY BEING JUDGED. Every path said the same sentence and never said
            // which frequency — and under split that sentence was about the RX dial, a
            // frequency the operator is NOT transmitting on (field report 2026-08-25). When a
            // confirmed split TX differs from the dial, say so explicitly; otherwise the plain
            // sentence is still exactly right. Where the phone MODE is the whole reason (LSB,
            // AM or FM on 60 m, where USB would key) the frequency is fine, so name the rule.
            txOtherDialWords(snap.radio) ??
            (snap.radio.phoneModeRefused
              ? t('bandPicker.txLock.usbOnlyTitle')
              : splitTx != null
                ? t('bandPicker.txLock.splitTitle', {
                    tx: splitTx.toFixed(4),
                    rx: snap.radio.dialMhz.toFixed(4),
                  })
                : t('bandPicker.txLock.title'))
          }
        >
          {t('bandPicker.txLock.label')}
        </span>
      )}
      {offPlanBand && (
        <span className="band-plan-advice" title={t('bandPicker.planAdvice.title', { band: offPlanBand })}>
          {t('bandPicker.planAdvice.label')}
        </span>
      )}
    </div>
  )
}
