// THE FT WATERFALL HOLDS STILL THROUGH OUR OWN OVER, AS WSJT-X'S WIDE GRAPH DOES (#727).
//
// WSJT-X 3.0.2 stops listening at the key down and starts again at the key up (`transmitDisplay` → `monitor (false)`,
// `stopTx` → `monitor (true)`, widgets/mainwindow.cpp 12986 and 8577), and its Wide Graph draws a line only while it listens
// (2290), Tune included. So its picture stands still, nothing is drawn over it, and it scrolls on from there.
//
// The end of the over is read off the ROWS. The station's word (`radio.transmitting`) stays up to the end of the PERIOD,
// seconds after the over has played out; but while the key is down it drops what the muted receiver hears and serves the
// last real row again and again (`SpectrumFeed::tx_hold`). So under the word, a row identical to the one before it is the
// key being down, and the first one after those that differs is the key up. A source that never repeats a row under the
// word (a Remote link sends none twice) is held until the word falls.
//
// Display only: it answers whether a row is drawn, and nothing that transmits, tunes or decodes reads it.

/** How long after the key up rows are still left out, ms. The first ones hold the radio's muted receiver: each is a
 *  171 ms window of audio, and the radio takes its own moment to switch back. Drawn, they are dark lines, and the
 *  contrast follows them down. */
export const TX_HOLD_SETTLE_MS = 500

export class TxHold {
  private last: readonly number[] = []
  private wasOnAir = false
  private held = false
  /** The station has been seen to repeat a row under the word: from here a new one is the key up. */
  private repeated = false
  private upAt: number | null = null

  /** A row was served at `now`, with the station's word that it transmits: is it left out of the picture? */
  holds(row: readonly number[], onAir: boolean, now: number): boolean {
    const repeat = row.length === this.last.length && row.every((v, i) => v === this.last[i])
    if (onAir && (repeat || !this.wasOnAir)) {
      this.held = true
      this.repeated = repeat
      this.upAt = null
    } else if (this.held && this.upAt === null && (this.repeated || !onAir)) {
      this.upAt = now
    }
    this.last = row
    this.wasOnAir = onAir
    if (this.upAt !== null && now - this.upAt >= TX_HOLD_SETTLE_MS) {
      this.held = false
      this.upAt = null
    }
    return this.held
  }
}
