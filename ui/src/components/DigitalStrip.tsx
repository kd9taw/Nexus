// THE DIGITAL TRANSMIT STRIP — the keyboard and image cockpits' strip in their board frames (RTTY, PSK, JTTY, JS8,
// Tempo, SSTV, APRS): every operating screen's transmit cluster (CockpitTxStrip, its handlers and its sticky parking
// unchanged) with the cockpit's own cells round it, in one fixed order.
//
// WHAT IT GUARANTEES
//   · THE CELLS STAND IN ONE ORDER, AND A COCKPIT ONLY LEAVES ONE OUT: ARM (TX On, Tune, ATU, Stop TX, then the mode's
//     fifth button) · MODE (the mode's arming switches) · STATE (the lamp and word, the mode's status, a stop that
//     belongs to the status at its right edge) · GOING OUT (what is being sent or is queued) · NOTE (the transmitter
//     alarm, else the mode's advisory) · METERS (Power or Drive, then the bars) · ROTOR. The cluster is drawn first by
//     CockpitTxStrip itself, so TX On, Tune, ATU and Stop TX stand at the same left edges on every screen.
//   · ATU IS ALWAYS IN ITS SLOT (`atuAlways`): greyed with the reason where the radio has no tuner, as wide as its widest
//     face, so Stop TX's left edge depends on nothing the radio says.
//   · NO CELL'S WIDTH DEPENDS ON STATE. The MODE and STATE cells are drawn whole in every state (each control greyed
//     with its reason when it cannot act; digitalStrip.css gives each its floor); GOING OUT and NOTE share the line's
//     room on zero bases and are cut at their ends; METERS has CockpitTxStrip's own cell. So nothing the radio, the
//     decoder or a contact does wraps the strip or moves a control.
//   · THE NOTE IS THE TRANSMITTER ALARM CELL (`TxAlarmBanner`, always drawn); the mode's advisory stands in it only while
//     the alarm cell has nothing to say, so an alarm always outranks it.
//   · THE ROTOR: in the strip from lg; at md, the window's 1366-class width where the strip has no room for it, in the
//     shell's second row (its `modeTools` slot) while this screen is the one on screen. Its ■ stops the rotator, never
//     a transmission. One home at a time.
//   · THE AMPLIFIER'S CONTROLS head the METERS cell (AmpStrip, the cockpit header's own), drawing nothing where no amplifier
//     is configured, so no frame can leave them out.
//   · Nothing here keys or stops anything that the cockpit did not hand it: every control is the cockpit's own element
//     or CockpitTxStrip's, on the cockpit's handlers.
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CockpitTxStrip, type CockpitTxStripProps } from './CockpitTxStrip'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { useShellSlot } from '../shell/shellSlots'
import { AmpStrip } from './AmpStrip'
import { isOnAir } from '../types'
import { t } from '../i18n'
import { formatDialMhz } from './FrequencyReadout'
import { AlarmWords } from './TxAlarmBanner'
import { noPowerWords } from '../features/noPower'
import './digitalStrip.css'

export interface DigitalStripProps extends Pick<CockpitTxStripProps, 'radio' | 'onSetTxEnabled' | 'onTune' | 'onAtuTune' | 'onAtuBypass' | 'onStopTx' | 'hold' | 'metersPane'> {
  /** Which screen: the strip's own class names it (`data-strip`), for the screen's own cell floors. */
  screen: string
  /** Whether the screen is the one on screen (only then may it draw into the shell's row). */
  active: boolean
  /** THE TRANSMITTER ALARM CELL (`TxAlarmBanner`): the NOTE cell's first claim. Required, as on every screen. */
  alarm: ReactNode
  /** MODE: the mode's arming switches. */
  mode?: ReactNode
  /** STATE: the mode's status after the lamp and word, and its own stop at the cell's right edge. */
  state?: ReactNode
  /** GOING OUT: what is being sent or queued. */
  out?: ReactNode
  /** NOTE: the mode's advisory, drawn while the alarm cell is empty. */
  note?: ReactNode
  /** METERS: Power or Drive, before the bars. */
  power?: ReactNode
  /** METERS: the bars (TxMeters `strip digital`). */
  meters?: ReactNode
  /** ROTOR: the rotor strip. Absent where the screen has no rotor. */
  rotor?: ReactNode
  /** BELOW MD, WHERE THE METERS AND THE ROTOR STAND: in the strip (SSTV, whose transmit bar has no row for them), or in
   *  the dock (the keyboard screens: FT's rule, `dockHasMeters`), where the folded dock's rows scroll with the canvas.
   *  Every strip line below md is a line less between Stop TX and the dock's parked keep row: with them in the strip
   *  the two met at 400x457 and 514x342 (measured), and the keep row's stops fell into its own scroll. */
  narrowExtras?: 'strip' | 'dock'
}

/** Whether a frame width class is below md (sm, xs), where `narrowExtras` decides. Pure. */
export const isNarrowTier = (tier: string | null): boolean => tier === 'sm' || tier === 'xs'

/** THE METERS CELL'S CONTENT, wherever it stands (the strip, or a keyboard dock below md): the amplifier's controls,
 *  then Power or Drive, then the bars. Not a stop control; nothing here keys. */
export function DigitalMeters({ radio, power, meters }: { radio: CockpitTxStripProps['radio']; power?: ReactNode; meters?: ReactNode }) {
  return (
    <div className="dstrip-meters">
      {/* The amplifier's own controls, as every cockpit header drew them: nothing where no amplifier is configured; its
          buttons lock on the ON AIR sign's answer. Not a stop control. */}
      <AmpStrip amp={radio.amp ?? null} radioTransmitting={isOnAir(radio)} />
      {power}
      {meters}
    </div>
  )
}

/** Where the rotor stands at a frame width class (see the header). Pure. */
export function rotorHome(tier: string | null): 'strip' | 'shell' {
  return tier === 'md' ? 'shell' : 'strip'
}

export function DigitalStrip({ screen, active, alarm, mode, state, out, note, power, meters, rotor, narrowExtras = 'strip', ...cluster }: DigitalStripProps) {
  const { tier } = useFrameInfo()
  // Below md a keyboard screen's dock draws the meters and the rotor (see `narrowExtras`): the strip draws neither.
  const inDock = narrowExtras === 'dock' && isNarrowTier(tier)
  const home = rotorHome(tier)
  // The radio does not hold the shift and tone shown (an FM picture or packet): where it transmits, ahead of the mode's advisory.
  const { repeaterNotTaken, txEmissionMhz } = cluster.radio
  const notTaken = !repeaterNotTaken
    ? null
    : repeaterNotTaken === 'holds' && txEmissionMhz != null
      ? t('strip.notTaken.words', { mhz: formatDialMhz(txEmissionMhz) })
      : t('strip.notTakenUnknown.words')
  // Nothing goes out at all: ahead of where it would have gone.
  const noPower = noPowerWords(cluster.radio)
  const slot = useShellSlot('modeTools', rotor != null && home === 'shell' && active)
  return (
    <>
      <CockpitTxStrip
        {...cluster}
        atuAlways
        tuneAlways
        lead={mode != null ? <div className="dstrip-mode" data-strip={screen}>{mode}</div> : undefined}
        extras={state != null ? <div className="dstrip-state" data-strip={screen}>{state}</div> : undefined}
        readoutHoldsAlarm
        readout={
          <div className="dstrip-line" data-strip={screen}>
            {out != null && <div className="dstrip-out">{out}</div>}
            <div className="dstrip-note">
              {alarm}
              {noPower ? (
                <span className="dstrip-advice warn" role="status" title={noPower.title}>
                  <AlarmWords item={{ id: 'nopower', tier: 'warning', message: noPower.text }} short={noPower.short} />
                </span>
              ) : notTaken ? (
                <span className="dstrip-advice" title={notTaken}>{notTaken}</span>
              ) : (
                note != null && <span className="dstrip-advice">{note}</span>
              )}
            </div>
          </div>
        }
        meters={!inDock && (power != null || meters != null) ? <DigitalMeters radio={cluster.radio} power={power} meters={meters} /> : undefined}
        tail={!inDock && rotor != null && home === 'strip' ? <div className="dstrip-rotor">{rotor}</div> : undefined}
      />
      {rotor != null && home === 'shell' && slot.el ? createPortal(<div className="dstrip-rotor dstrip-rotor-shell">{rotor}</div>, slot.el) : null}
    </>
  )
}
