// STOP TX WHERE THE SCREEN HAS NO TRANSMIT STRIP: one button, one set of words, in the shell's second row (among the
// four transmit buttons, and alone on Satellites: shell/ShellBars) and in the header of the Satellites window
// (SatellitesView). It takes no `disabled`: stopping is always allowed.
//
// ⚠️ Its two strings are written here and not catalogued, like every Stop TX: they move with the transmit-path batch
// (i18n/hardcoded-strings.test.ts).
export function StopTxButton({ onStop }: { onStop: () => void }) {
  return (
    <button
      type="button"
      className="op-btn stop"
      data-stop-control="stop-tx"
      onClick={onStop}
      title="Stop transmitting immediately — cuts even an over already in flight"
    >
      Stop TX
    </button>
  )
}
