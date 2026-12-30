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
// AND EVERY EXPORT IS CLASSIFIED, ONE WAY OR THE OTHER (features/boards/txApi.classified.test.ts): a function of
// the api module is either transmit-capable by this file, or on the checked-in list of the ones read and found
// not to be (`API_NOT_TRANSMIT`, features/boards/txApi.safe.testkit). A new api function is on neither, so a
// test is red until someone reads it and says which; nothing joins the safe side by default.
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
  // Found by reading every export of the api module against what it does on the air (the rule above reads
  // names, and these names carry none of its words).
  ['setRfPower', 'sets the transmit power'],
  ['saveDriveEdit', 'lowers the transmit audio drive when Settings is saved'],
  ['setRigFunc', 'switches a rig function, VOX and the speech processor among them'],
  ['setCompLevel', 'sets the speech processor on the transmit audio'],
  ['setBothOffsets', 'moves the transmit audio offset with the receive one'],
  ['setSplit', 'sets the transmit dial (split)'],
  ['setXit', 'sets the transmit incremental tuning'],
  ['setSkipTx1', 'changes which message the FT sequencer sends first'],
  ['clearDxCall', 'ends the contact in progress: nothing more is sent to that station'],
  ['rttySetAuto', 'turns the RTTY sequencer on; off aborts a session and stops its transmission'],
  ['rttySetLatched', 'continuous RTTY transmit on or off'],
  ['pskSetLatched', 'continuous PSK transmit on or off'],
  ['js8AnswerReply', 'a Yes sends the waiting JS8 auto-reply'],
  ['js8DropQueue', 'drops the JS8 messages waiting to be sent'],
  ['qsySetEnabled', 'turns coordinated QSY on, which announces moves on the air'],
  ['qsyMoveNow', 'announces a frequency move on the next over'],
  ['setContestEsm', 'turns Enter Sends Message on or off in a cockpit'],
  ['setCwMacros', 'writes the messages of the CW keys'],
  ['setPskMacros', 'writes the messages of the PSK keys'],
  ['setRttyMacros', 'writes the messages of the RTTY keys'],
  ['confirmSatUplink', 'confirms the satellite uplink the rig will transmit on'],
  ['ampCommand', 'puts the amplifier in operate or standby, or moves its band'],
  ['clientTakeControl', 'takes the station from another device, ending its over'],
  ['leaveClientMode', 'hands the station back, ending this device\'s over as its Stop would'],
  ['setLicenseClass', 'sets the licence class the transmit gate reads'],
  ['remoteStationAction', 'a press on the Remote settings: which devices may take the station, and which may transmit'],
  ['updateRadioProfile', "writes a radio's own configuration, its PTT method among it"],
  ['saveStationProfile', 'saving the profile the station is on applies its call, grid and power, as a switch does'],
  ['setActiveRadio', 'puts the station on another radio, dropping the carrier of the one it leaves'],
  ['tciServerDisconnect', 'ends what a connected program keyed, then closes its connection'],
  ['setMsk144Period', 'sets the MSK144 transmit/receive period: when the station transmits'],
  ['setEmeSubmode', 'sets the JT65 or Q65 submode: the tone spacing the next over is sent in'],
  ['js8SetSpeed', 'sets the JS8 transmit speed, and the slot clock with it'],
  ['js8StoreMessage', 'leaves a message this station sends when its addressee asks'],
  ['setCwWpm', 'sets the speed the CW keyer sends at'],
  ['setCwSpeedMatch', 'changes the speed an answer to a station keys at'],
  ['qsyConfigure', 'sets the channels and the cadence coordinated QSY announces on the air'],
  ['qsyPause', 'holds coordinated QSY, or resumes its announced moves'],
  ['qsyStop', 'ends coordinated QSY and returns to the home channel'],
  // The whole settings record, which holds the transmit gate's own keys (the licence class, the watchdog, the
  // PTT method, the power limits, the beacon, the JS8 auto-reply). A panel writes settings only through the
  // panel-side writer and its allow-list of keys (settings/panelSettings).
  ['setSettings', 'writes the whole settings record, the keys of the transmit gate included'],
  ['resetSettings', 'puts every setting back to its default, those of the transmit gate included'],
  ['importSettingsBundle', 'replaces the settings from a file, those of the transmit gate included'],
  ['switchStationProfile', 'puts the station on another profile: its call, grid and power'],
  // A self-update's hand-off: when nothing is on the air, it stops the transmitter as Stop TX does (TX off and
  // held off) and waits for the radio to unkey, before the installer or the relaunch.
  ['updateHandoff', 'stops the transmitter (TX off, as Stop TX) before a self-update hands over'],
  ['installBetaUpdate', 'stops the transmitter (TX off, as Stop TX) before the beta build installs'],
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
