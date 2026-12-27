import { t } from '../i18n'
import type { RadioStatus } from '../types'

/** Whether `RadioTuneNote` draws anything for this radio: the radio's own tune readouts, or a refused
 *  tune. FT's transmit strip ranks it among its notes by this. */
export function tuneNoteShown(radio: RadioStatus): boolean {
  return (
    (radio.flexTune ?? radio.flexAtu?.tune) != null ||
    !!radio.tuneToneRefused ||
    !!radio.tuneOverRefused ||
    radio.tuneLeftAtPct != null ||
    !!radio.tunePowerNotSettable ||
    radio.atuCarrierRefusedMhz != null
  )
}

/**
 * BESIDE TUNE AND THE ATU, while Nexus's own Flex client tunes with the radio's own carrier or runs
 * the radio's own ATU (Beta, each off until a tester's bench: `radio.flexTune`, `radio.flexAtu`).
 * Both carriers key at the radio's tune power, which Nexus shows and never writes (operator ruling,
 * 2026-10-08, "Radio's, shown, nothing written"), and if Nexus or the network fails during one only
 * the radio's own transmit timeout ends it. So the timeout is shown when the radio reports one, and
 * when it reports none (0, or nothing yet) the signed warning, word for word: Tune and the ATU still
 * start ("Warn only", the same day). When the licence refuses the radio's carrier here
 * (`flexTuneRefused`, `flexAtuRefused`) the note says so, since that control then keys nothing.
 * The ATU line follows: why the last press started no cycle, in the station's words, or else the
 * radio's own word for its cycle (`TUNE_SUCCESSFUL`, `TUNE_FAIL`, …), as data. On every other
 * station it renders only why Tune keys nothing: the licence refuses Nexus's own tune tone where it
 * goes out (`tuneToneRefused`), or a press came while a slot over was on the air with Split
 * Operation on (`tuneOverRefused`); and why an ATU press keys nothing when the licence refuses the
 * radio's own ATU carrier at the dial on any CAT path (`atuCarrierRefusedMhz`); otherwise nothing.
 * And the Tune power a Tune left the radio on where its own could not be given back
 * (`tuneLeftAtPct`), or that a Tune went out at the power set on the radio, one Nexus cannot set
 * (`tunePowerNotSettable`).
 * All of these show beside the Flex readouts too, since a Flex running only its ATU natively still
 * tunes with Nexus's tone and still runs the CAT path's ATU judgement.
 *
 * Drawn AFTER a strip's controls, never between them: Tune, ATU and Stop TX keep their places.
 */
export function RadioTuneNote({ radio }: { radio: RadioStatus }) {
  const atu = radio.flexAtu
  const readouts = radio.flexTune ?? atu?.tune
  // Why Tune keys nothing, on any station: the licence refuses Nexus's own tone where it goes out,
  // or a press came while a slot over was on the air with Split Operation on.
  const tuneRefusals = [
    radio.tuneToneRefused && <span key="tone">{t('operate.strip.tune.toneRefused')}</span>,
    radio.tuneOverRefused && <span key="over">{t('operate.strip.tune.overRefused')}</span>,
    // Not a refusal: the last Tune went out, and the radio is still on its power.
    radio.tuneLeftAtPct != null && (
      <span key="left">{t('operate.strip.tune.leftAt', { pct: radio.tuneLeftAtPct })}</span>
    ),
    // Nor this: it goes out, at a power Nexus has no say in.
    radio.tunePowerNotSettable && (
      <span key="own">{t('operate.strip.tune.powerNotSettable')}</span>
    ),
    // #506: shown only while the current mode MAY key (engine: `tx_allowed()`), so it says the
    // refusal is the ATU's tune carrier alone, never the over — and on a 60 m channel, where a
    // carrier must sit on the centre, it says so: the line used to read like a licence refusal of FT8.
    radio.atuCarrierRefusedMhz != null && (
      <span key="atu">
        {onSixtyChannel(radio.atuCarrierRefusedMhz)
          ? t('operate.strip.atu.carrierRefused60', { mhz: radio.atuCarrierRefusedMhz.toFixed(4) })
          : t('operate.strip.atu.carrierRefused', { mhz: radio.atuCarrierRefusedMhz.toFixed(4) })}
      </span>
    ),
  ].filter(Boolean)
  if (!readouts) {
    return tuneRefusals.length > 0 ? (
      <span className="radio-tune-note warn" role="note">
        {tuneRefusals}
      </span>
    ) : null
  }
  const timeoutMs = readouts.txTimeoutMs ?? 0
  return (
    <span className={`radio-tune-note${timeoutMs > 0 ? '' : ' warn'}`} role="note">
      {readouts.powerPct != null && <span>{t('operate.strip.tune.radioPower', { pct: readouts.powerPct })}</span>}
      <span>{timeoutMs > 0 ? timeoutWords(timeoutMs) : t('operate.strip.tune.noRadioTimeout')}</span>
      {radio.flexTuneRefused && <span>{t('operate.strip.tune.radioRefused')}</span>}
      {tuneRefusals}
      {radio.flexAtuRefused && <span>{t('operate.strip.atu.radioRefused')}</span>}
      {atu?.refused ? (
        <span>{atu.refused}</span>
      ) : (
        atu?.status && atu.status !== 'NONE' && <span>{t('operate.strip.atu.radioStatus', { status: atu.status })}</span>
      )}
    </span>
  )
}

/** The US 60 m channel centres (47 CFR 97.303(h)), as `privileges.rs` SIXTY models them. */
const SIXTY_CHANNELS_MHZ = [5.332, 5.348, 5.373, 5.405]

/** On a US 60 m channel: from its phone carrier 1.5 kHz below the centre to the data edge 1.4 kHz
 *  above, mirroring the `SIXTY` rows. There the licence's rule for a carrier is the channel's
 *  centre; a dial off every channel (just outside the 5.3515–5.3665 segment) gets the general line.
 *  The 1e-7 slack absorbs float error at the two edges. */
function onSixtyChannel(mhz: number): boolean {
  return SIXTY_CHANNELS_MHZ.some((c) => mhz >= c - 0.0015 - 1e-7 && mhz <= c + 0.0014 + 1e-7)
}

/** The radio's transmit timeout in the unit it reads best in: whole minutes from two minutes up,
 *  seconds below (a fraction to one decimal place). */
function timeoutWords(ms: number): string {
  const sec = ms / 1000
  if (sec >= 120 && sec % 60 === 0) return t('operate.strip.tune.radioTimeoutMin', { min: sec / 60 })
  return t('operate.strip.tune.radioTimeoutSec', { sec: Number.isInteger(sec) ? sec : Number(sec.toFixed(1)) })
}
