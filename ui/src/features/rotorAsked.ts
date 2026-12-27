// Which of the rotator's hand moves and STOPs in this window came last.
//
// ⭐ A MOVE ASKED FOR BEFORE A STOP NEVER GOES AFTER IT. A hand move is two calls: the tracker that may be
// steering the mast is stopped first, which waits for the rotator's answer, and only then is the point sent.
// A STOP pressed during that wait used to be followed by the point. The station refuses a move that was
// asked of it before a STOP, but it is only asked once the wait is over, so the wait is looked after here.
//
// A newer hand move takes the older one's place in the same way: each one stops the tracker first, and the
// station reads that as a STOP to the move before it, which the operator must not be shown as a failure.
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
