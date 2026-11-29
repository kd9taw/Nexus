// WHICH BACKEND CALLS CAN TRANSMIT — the set the generated-board safety tests hold at ZERO calls while a
// board is drawn, pressed and opened: the jsdom half reads it over the mocked api module's functions
// (features/boards/boards.safety.test.tsx), the Chrome half over the commands the probe page's backend
// stub was asked for (src/probe/boardsafety.tsx, ui/probe/boardsafety-probe.mjs). A widget that keys,
// tunes, arms, sends or stops a transmitter by calling the backend itself, rather than through a control
// the operator can see, is caught by this and not by any name a control carries.
//
// WHY A RULE AND NOT AN ALLOW-LIST OF EVERY CALL A WIDGET MAY MAKE. The widgets read dozens of things on
// mount and on a press (outlooks, spots, the rotator, the callbook), and that list grows with every feed:
// an allow-list of reads would go red on each new read-only fetch and teach whoever meets it to append to
// the list without reading. The transmit surface is the part that must never grow unseen, so it is the
// part named here, by a rule over the WHOLE api module (a new `fooTx` or `sendBar` joins it with no edit),
// plus a reviewed list of the transmit calls whose names the rule cannot see.
//
// The rule: a call is transmit-capable when one of its words (camelCase or snake_case, split, lower-cased)
// is in TX_WORDS, unless it only READS (its first word is in READ_WORDS). Nothing here imports the app, so
// the probe page bundles it.

/** Words that name keying, arming, sending, tuning or stopping a transmitter. */
export const TX_WORDS: readonly string[] = [
  'tx', 'ptt', 'tune', 'atu', 'cq', 'send', 'resend', 'freetext', 'beacon', 'key', 'keyer', 'halt', 'abort',
  'transmit', 'arm', 'mic', 'voice', 'heartbeat', 'fkey', 'broadcast', 'enable',
]

/** First words of calls that only read: never transmit-capable, whatever else they name. */
export const READ_WORDS: readonly string[] = ['get', 'read', 'list', 'is', 'fetch', 'lookup', 'search', 'preview', 'check']

/** Transmit calls the rule misses, each reviewed by name: what it does on the air. */
export const TX_CALLS_REVIEWED: ReadonlyArray<[name: string, why: string]> = [
  ['stopCw', 'aborts the CW being sent'],
  ['rttyStop', 'stops the RTTY transmission'],
  ['pskStop', 'stops the PSK transmission'],
  ['jttyStop', 'stops the JTTY transmission'],
  ['sstvStop', 'stops the SSTV image being sent'],
  ['callStation', 'starts calling a station (FT sequencer)'],
  ['startRunning', 'starts a CQ run'],
  ['startSearchAndPounce', 'starts calling a spotted station'],
  ['rttyType', 'types into the RTTY transmit buffer'],
  ['pskType', 'types into the PSK transmit buffer'],
  ['jttyLiveStart', 'starts a live JTTY over'],
  ['jttyLiveCommit', 'commits live JTTY text to the air'],
  ['jttySignOff', 'sends the JTTY sign-off'],
  ['js8Typeahead', 'queues JS8 text to send'],
  ['rttyAutoAnswer', 'answers a caller automatically on the air'],
  ['rttyNet', 'moves the RTTY transmit frequency to the caller'],
  ['pskNet', 'moves the PSK transmit frequency to the caller'],
]

const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean)

const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const REVIEWED = new Set(TX_CALLS_REVIEWED.map(([n]) => squash(n)))

/** Whether a backend call (an api function's name, or the command it invokes) can transmit. */
export function isTransmitCall(name: string): boolean {
  if (REVIEWED.has(squash(name))) return true
  const w = words(name)
  if (w.length === 0 || READ_WORDS.includes(w[0])) return false
  return w.some((x) => TX_WORDS.includes(x))
}
