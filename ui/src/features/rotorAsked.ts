// Which of the rotator's hand moves and STOPs in this window came last.
//
// ⚠️ THIS DECIDES WHAT IS SAID, NEVER WHAT IS SENT. A STOP pressed anywhere (this window, another one, a
// second computer, Stop TX on Nexus Remote) ends every move asked for before it, and only the station sees
// them all: it takes the moment of a press when its command arrives. So a press must be ONE command.
// A screen that first sends something else and waits for the answer makes its move younger than a STOP
// pressed during that wait, and the antenna then starts after the STOP.
//
// The station refuses such a move, and one a newer move has replaced, with the reason. In the window where
// the operator pressed that STOP, or that newer move, they know: the refusal is no failure to show there.
let last = 0

/** The operator pressed a control that stops the rotator, or what steers it. */
export function rotorStopPressed(): void {
  last += 1
}

/** The operator asked for a hand move. The answer says whether it still stands: false once a STOP
 *  was pressed, or another move asked for, after it. */
export function rotorMoveAsked(): () => boolean {
  const mine = ++last
  return () => mine === last
}
