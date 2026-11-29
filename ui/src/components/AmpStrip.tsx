import { t } from '../i18n'
import { T } from '../i18n/T'
import type { AmpStatus } from '../types'
import { useAmpControl } from './useAmpControl'

/**
 * The amplifier's own controls, in every cockpit header that has an amplifier behind it.
 *
 * ⛔ NONE OF THIS IS A STOP CONTROL, and it must never be added to a cockpit's stop-line
 * census. Putting an amplifier in standby does NOT end a transmission — the exciter keeps
 * keying and the drive passes straight through — so a control that looks like a kill switch
 * and is not one is worse than no control at all.
 *
 * Three properties this component exists to hold:
 *
 * 1. **Invisible unless an amplifier is configured.** `amp == null` renders nothing, which is
 *    the state of almost every station. Same rule the Connect pane follows.
 * 2. **Operate is driven by the AMPLIFIER, never by what we just sent.** `OPERATE` is a toggle
 *    with no idempotent "set" in the protocol, so a lost or duplicated frame inverts it. The
 *    chip reads `amp.operate` from the last status frame and nothing else; clicking sets no
 *    local state and the next poll (≤1 s) is what moves it.
 * 3. **Disabled while keyed.** Stepping band under drive pits relays and can take a PA out.
 *    This disabling is a COURTESY, not the protection — the poll thread refuses to send while
 *    the amplifier reports transmitting, and that is what actually guards the hardware.
 *
 * Properties 2 and 3 and the refused note are `useAmpControl` (./useAmpControl.ts), the one
 * copy the Amplifier box's Operate/Standby button uses too.
 */
export function AmpStrip({
  amp: snapshotAmp,
  radioTransmitting = false,
  caption = false,
}: {
  amp: AmpStatus | null | undefined
  /** The RADIO's transmit state, used when the amplifier does not report its own. */
  radioTransmitting?: boolean
  /** Name the group on screen (the Phone and CW tuning row, where it stands among other groups and Operate must
   *  read as the amplifier's state). Off by default: a cockpit header above Stop TX keeps the strip's width. */
  caption?: boolean
}) {
  // The command rules (live, keyed, usable, the refused note) are useAmpControl's, shared with
  // the Amplifier box's Operate/Standby button so the two cannot drift apart.
  const amp = snapshotAmp
  const { keyed, usable, refused, send } = useAmpControl(amp, radioTransmitting)

  // Almost every station. No amplifier configured → this surface does not exist.
  if (amp == null) return null

  // Configured but not answering: the readings are gone and the controls would be sending into
  // the dark. The strip STAYS (so the operator can see the link is down where they expect the
  // amplifier to be) but nothing is clickable — `usable` is false on a dead link.
  const bandUsable = usable

  return (
    <div
      className="amp-strip"
      // Not `alert`: this is a standing readout, and an assertive role would interrupt a
      // screen-reader mid-over every time the wattage changed.
      role="group"
      aria-label={t('amp.strip.aria')}
    >
      {caption && (
        <span className="amp-strip-cap" aria-hidden="true">
          <T k="amp.strip.cap" />
        </span>
      )}
      <button
        type="button"
        className={`amp-op${amp.operate ? ' on' : ''}`}
        disabled={!usable}
        aria-label={amp.operate == null ? t('amp.strip.statusUnknown') : undefined}
        onClick={() => void send('operate')}
        title={
          keyed
            ? t('amp.strip.keyed.title')
            : amp.operate
              ? t('amp.strip.toStandby.title')
              : t('amp.strip.toOperate.title')
        }
      >
        {/* ALL THREE WORDS, STACKED (2026-11-07): the button is the widest one's width in every state, so
            Operate → Standby → — never re-wraps the cockpit header it rides in, which stands above Stop
            TX (CW 1024x768 moved 26.6 px). Only the current word is seen and named. */}
        <span className="amp-op-face">
          {(['op', 'stby', 'none'] as const).map((w) => {
            const on = (amp.operate == null ? 'none' : amp.operate ? 'op' : 'stby') === w
            return (
              <span key={w} className={on ? 'amp-op-word' : 'amp-op-word amp-op-word-off'} aria-hidden={on ? undefined : true}>
                {w === 'none' ? '—' : w === 'op' ? <T k="amp.operate" /> : <T k="amp.standby" />}
              </span>
            )
          })}
        </span>
      </button>

      <div className="amp-band">
        <button
          type="button"
          className="amp-band-step"
          disabled={!bandUsable}
          onClick={() => void send('bandDown')}
          // A bare "◀" names nothing to a screen reader, and this one moves a kilowatt.
          aria-label={t('amp.strip.bandDown.aria')}
          title={keyed ? t('amp.strip.keyed.title') : t('amp.strip.bandDown.aria')}
        >
          ◀
        </button>
        {/* An index outside the ladder is unnamed rather than guessed — a wrong band name in
            front of a kilowatt is worse than an honest blank. */}
        <span className="amp-band-label">{amp.bandLabel ?? '—'}</span>
        <button
          type="button"
          className="amp-band-step"
          disabled={!bandUsable}
          onClick={() => void send('bandUp')}
          aria-label={t('amp.strip.bandUp.aria')}
          title={keyed ? t('amp.strip.keyed.title') : t('amp.strip.bandUp.aria')}
        >
          ▶
        </button>
      </div>

      {/* Watts, or an em dash. Never a stale number: the backend clears every reading on the
          first missed poll, because a wattage beside a dead link is a fabricated one. */}
      <span className="amp-watts">
        {amp.outputWatts != null ? `${amp.outputWatts} W` : '—'}
      </span>

      {refused && (
        <span className="amp-strip-refused" role="status">
          <T k="amp.strip.refused" />
        </span>
      )}
    </div>
  )
}
