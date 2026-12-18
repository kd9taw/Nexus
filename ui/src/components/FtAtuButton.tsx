// FT'S ATU BUTTON AND THE STRIP'S FACES — the ARM cell's ATU (components/OperateQsoStrip) and, on FT's Guided board
// only, ⋯ Radio's (features/widgets/ft/RadioLine): one element, one rule, two places. A leaf module, so the radio line
// can draw it without importing the strip (which reaches the board machinery the radio line is part of).
// ⚠️ THIS FILE IS **PARTIAL** ON THE i18n LIST (i18n/hardcoded-strings.test.ts), for the strip's reason: ATU keys the
// rig's own tuning carrier, and its label and tooltips move with the transmit-path batch, with the stop-line sweeps
// re-run. It stops nothing.
import { t } from '../i18n'
import type { RadioStatus } from '../types'
import { AtuSwitchOutMenu, useAtuSwitchOutMenu } from './AtuSwitchOutMenu'
// The Guided board's own places for the strip's controls (the faces' one width there, the tucked controls' layout).
import './ftGuided.css'

/** Every face a control can show, stacked in one grid cell with only `shown` seen: the control is
 *  its widest face's width in every state (ftStrip.css `.ftstrip-faces`). The faces not shown are
 *  hidden from a screen reader, which hears the one shown. */
export function Faces({ faces, shown }: { faces: readonly string[]; shown: number }) {
  return (
    <span className="ftstrip-faces">
      {faces.map((f, i) => (
        <span key={i} className="ftstrip-face" data-shown={i === shown ? '' : undefined} aria-hidden={i === shown ? undefined : true}>
          {f}
        </span>
      ))}
    </span>
  )
}

/** THE ATU BUTTON of the ARM cell, and of ⋯ Radio on the Guided board (features/widgets/ft/RadioLine): one element, one
 *  rule. DISABLED, NOT HIDDEN, when this CAT path cannot START a tune — see the same button in `CockpitHeader` for why
 *  (Hamlib's Icom and Kenwood backends clamp `set_func TUNER 2` to "tuner in line"; `icom.c:7085`) — and when the radio
 *  reports no tuner at all, and it says why. ATU ON (#344) — `CockpitTxStrip`'s rule: a click always runs a tune-up;
 *  the menu (right-click / long press) switches the tuner out where that path can. */
export function FtAtuButton({ radio, noTx, onAtuTune, onAtuBypass }: { radio: RadioStatus; noTx: boolean; onAtuTune?: () => void; onAtuBypass?: () => void }) {
  const atuMenu = useAtuSwitchOutMenu(radio.atu === true && radio.atuSwitchOut === true && !!onAtuBypass)
  const noAtu = radio.atu == null || !onAtuTune
  const atuTuneBlocked = noAtu || noTx || !!radio.atuStartTuneUnsupported
  const noTxWhy = t('operate.strip.rxOnly.why')
  return (
    <button
      type="button"
      ref={atuMenu.buttonRef}
      className={`op-btn atu${radio.atu ? ' on' : ''}`}
      aria-pressed={radio.atu ?? false}
      aria-label={radio.atu ? 'ATU ON' : 'ATU'}
      aria-haspopup={atuMenu.offered ? 'menu' : undefined}
      onClick={atuMenu.click(atuTuneBlocked ? undefined : onAtuTune)}
      disabled={!atuMenu.offered && atuTuneBlocked}
      aria-disabled={atuMenu.offered && atuTuneBlocked ? true : undefined}
      {...atuMenu.handlers}
      title={
        noAtu
          ? 'No tuner reported by this radio.'
          : `${
              noTx
                ? noTxWhy
                : `${
                    radio.atuStartTuneUnsupported
                      ? "This CAT connection can't start the radio's tuner — press TUNER on the radio itself."
                      : "Run the radio's built-in antenna tuner (it transmits its own carrier for a second or two)."
                  } ${radio.atu ? 'The tuner is switched in.' : 'The tuner is currently bypassed.'}`
            }${atuMenu.offered ? ' Right-click or long-press to switch it out.' : ''}`
      }
    >
      <Faces faces={['ATU', 'ATU ON']} shown={radio.atu ? 1 : 0} />
      {atuMenu.offered && onAtuBypass && (
        <AtuSwitchOutMenu open={atuMenu.open} onOpenChange={atuMenu.setOpen} onSwitchOut={onAtuBypass} buttonRef={atuMenu.buttonRef} />
      )}
    </button>
  )
}
