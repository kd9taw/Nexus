// THE WINDOW'S TRANSMIT SURFACES, which nothing drawn over the cockpit may cover: the call card
// (CallCard.tsx) and the pop-up column (Toasts.tsx, features/toastRoom.ts) keep off them.
import { STOP_CONTROL } from '../components/stopControl'

/** The transmit surfaces by their classes: the TX strip under each cockpit's scope, the TX dock and its keep row,
 *  FT's QSO strip, SSTV's pinned transmit bar, the top bar's cluster and any Stop button. `TX_AVOID` below adds every
 *  stop control to these. */
export const TX_SURFACES = '.cockpit-txstrip, .cockpit-txdock, .cockpit-txdock-keep, .cockpit-qso, .sstv-tx-bar, .op-controls, .op-btn.stop'

/** Every transmit surface: the TX strip under each cockpit's scope, the TX dock, the dock's keep row,
 *  FT's QSO strip (its Stop TX and sequencer), SSTV's pinned transmit bar, any Stop button wherever it
 *  is drawn (the top bar's cluster, the log confirm), and EVERY STOP CONTROL. A hidden keep-alive
 *  cockpit's copies have no box and drop out (every reader keeps only boxes with a width and a height).
 *
 *  THE KEEP ROW IS NAMED ON ITS OWN. Where the dock does not fit it folds (cockpit-panes.css
 *  `.cockpit-txdock[data-fold='on']`): the dock becomes `display: contents` and has NO box, so measuring it
 *  finds nothing, and only its keep row — Send, PTT, Esc/Stop and the TX latch — stays parked at the foot.
 *  Unfolded, the row is inside the dock's box and naming it changes nothing. Its own box, not the boxes of
 *  every row of a folded dock: the other rows then scroll with the panes, and keeping off them would leave a
 *  pop-up no room at the end of the scroll.
 *
 *  EVERY STOP CONTROL BY ITS MARKER (stopControl.ts `STOP_CONTROL`, the one place the selector is written:
 *  Stop TX wherever it is drawn, the docks' Esc/Stop, RTTY's sequencer Abort, SSTV's Stop), wherever it sits. A RULE, not a list of the rows
 *  stops happen to sit in: RTTY's Abort stands in a dock row outside the keep row, and folded that row
 *  scrolls with the panes under no other surface here, so a pop-up stood over Abort. A stop added anywhere
 *  later is kept clear the day it carries the marker it must carry anyway (stop-line.test.tsx).
 *
 *  THE SATELLITE TRACK'S STOP IS ONE OF THEM since it took the marker (`sat-track-stop`, SatellitesView). It keys
 *  nothing, but every reader of the marker now keeps off it as off any stop: the pop-up column (Toasts), the call card
 *  (CallCard), the recall and best-times cards, and the prompt to log (LogConfirm), wherever they are drawn over
 *  Satellites. */
export const TX_AVOID = `${TX_SURFACES}, ${STOP_CONTROL}`
