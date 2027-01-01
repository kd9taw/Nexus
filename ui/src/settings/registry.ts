// Settings registry — the single source of truth for WHERE a setting lives.
//
// WHY THIS EXISTS. Settings has been reorganised four times (0.8.2 sub-sections, 0.9.2
// mode-first, 0.17.0 fourteen→eight tabs, plus a stream of individual relocations), and each
// time the arrangement decayed again because nothing declared where a new field belonged. The
// panel refills at roughly three fields a day; the day before this registry was written, a
// global metric/imperial preference landed inside `<legend>Digital (FT8/FT4)</legend>`. A
// placement that lives only in the shape of an 8,000-line JSX file cannot be checked, searched,
// or documented — so it drifts, and the next reorg is the only tool anyone has.
//
// This module makes placement DECLARED data instead. Three things read it:
//   1. deep links  — `resolveTarget()` turns "Settings ▸ Audio" into a tab + an anchor, so the
//                    app's ~228 prose pointers can actually take an operator there.
//   2. the docs    — `docs/guide/settings-reference.md` is generated from these tables, so a
//                    move updates the manual instead of stranding it (the 0.17 consolidation
//                    left nineteen files pointing at tabs that no longer existed).
//   3. the guards  — registry.test.ts checks the panel renders exactly these sections, that the
//                    Advanced rule holds, and that no section grows past the density ceiling.
//
// It is pure data + pure helpers (no React, no storage), so it is fully unit-testable in node —
// the same shape as `features/registry.ts`, which has served the same purpose for 22 features.
//
// ⚠️ A SECTION'S `id` IS A PUBLIC NAME. It is the anchor in the manual, the target of every
// deep link, and the slug in `settings-reference.md`. Ids are deliberately INDEPENDENT of the
// tab a section currently sits on, so moving a section between tabs is a one-word data edit
// that breaks no link. Rename an id only with a matching entry in `SECTION_ALIASES`.

import { mailShown } from '../features/mailDev'

/** A tab of Settings. Labels stay short: they are a list down the panel's side. */
export type SettingsTabId =
  | 'home'
  | 'station'
  | 'radio'
  | 'power'
  | 'antenna'
  | 'ft'
  | 'phone'
  | 'cw'
  | 'keyboard'
  | 'js8'
  | 'sstv'
  | 'aprs'
  | 'weaksignal'
  | 'satellites'
  | 'contesting'
  | 'logbook'
  | 'uploads'
  | 'spots'
  | 'programs'
  | 'remote'
  | 'appearance'
  | 'maps'
  | 'app'

/** The four groups the tab list is drawn in. They are not tabs: not link targets, not headings
 * of the manual. */
export type SettingsTabGroup = 'station' | 'modes' | 'logging' | 'program'

export interface SettingsTabDef {
  id: SettingsTabId
  label: string
  group: SettingsTabGroup
}

/** The tab rail, in render order. `SettingsPanel.tsx` re-exports its own `SETTINGS_TABS`
 * from this list — `docs-match-code.test.ts` parses that declaration and asserts the manual's
 * `##` headings equal these labels IN ORDER, so this array and the manual move together. */
export const SETTINGS_TABS: SettingsTabDef[] = [
  // The station, in the order a signal passes through it: who, the radio with its sound, what it may send, the
  // antenna.
  { id: 'home', label: 'My station', group: 'station' },
  { id: 'station', label: 'You', group: 'station' },
  { id: 'radio', label: 'Radio', group: 'station' },
  { id: 'power', label: 'Power and safety', group: 'station' },
  { id: 'antenna', label: 'Antenna and rotator', group: 'station' },
  // One page per screen an operator works from.
  { id: 'ft', label: 'FT8 and FT4', group: 'modes' },
  { id: 'phone', label: 'Phone', group: 'modes' },
  { id: 'cw', label: 'CW', group: 'modes' },
  { id: 'keyboard', label: 'RTTY and PSK', group: 'modes' },
  { id: 'js8', label: 'JS8', group: 'modes' },
  { id: 'sstv', label: 'SSTV', group: 'modes' },
  { id: 'aprs', label: 'APRS', group: 'modes' },
  { id: 'weaksignal', label: 'Weak signal', group: 'modes' },
  { id: 'satellites', label: 'Satellites', group: 'modes' },
  { id: 'contesting', label: 'Contests', group: 'modes' },
  // The log and what Nexus connects to.
  { id: 'logbook', label: 'Logbook', group: 'logging' },
  { id: 'uploads', label: 'Uploads and lookups', group: 'logging' },
  { id: 'spots', label: 'Spots and alerts', group: 'logging' },
  { id: 'programs', label: 'Other programs', group: 'logging' },
  { id: 'remote', label: 'Remote', group: 'logging' },
  // The program itself.
  { id: 'appearance', label: 'Look', group: 'program' },
  { id: 'maps', label: 'Maps and waterfall', group: 'program' },
  { id: 'app', label: 'Nexus itself', group: 'program' },
]

export interface SettingsSectionDef {
  /** Stable public anchor. Never encodes the tab — see the header warning. */
  id: string
  /** Plain-text form of the `<legend>` the panel renders (no HTML entities). */
  label: string
  tab: SettingsTabId
  /** Words an operator would actually type or scan for, that the label does NOT contain.
   * Every persona walkthrough found the searchable vocabulary lives in hint text, not
   * labels — "COM port" and "sound card" appear in neither `Rig Control` nor `Audio`. */
  keywords: string[]
  /** Rendered inside a collapsed `SettingsGroup` disclosure. A deep link to anything in
   * here must expand it on the way — a target the operator cannot see has not been found. */
  advanced?: boolean
  /** The section id this is nested inside, for `SettingsGroup` disclosures. */
  parent?: string
  /** True when a first-hour operator needs this to get on the air. Paired with `advanced`
   * by the rule test below: nothing needed in hour one may hide in a disclosure. */
  neededInHourOne?: boolean
  /** The section's named groups, in render order, when it shows them as cards (the titled
   * `.settings-featgroup`s directly inside its fieldset). Each is a place in the section list and a
   * search result; registry.groups.test.tsx holds this list to what the panel draws. */
  groups?: SettingsGroupDef[]
}

/** A named group inside a section: a card of its own. Its id is `<section>--<slug of its label>`. */
export interface SettingsGroupDef {
  id: string
  /** Plain-text form of the group's title as the panel draws it in English. */
  label: string
}

/** A section's groups from their labels, each id `<section>--<slug>`. */
const groups = (section: string, ...labels: string[]): SettingsGroupDef[] =>
  labels.map((label) => ({ id: `${section}--${sectionSlug(label)}`, label }))

/**
 * Every named section of the Settings panel, in render order within its tab.
 *
 * ⚠️ THIS DESCRIBES THE PANEL AS IT IS, NOT AS IT SHOULD BE. It was written before the IA
 * restructure deliberately, so the guard tests could prove it matches today's panel first.
 * The restructure then edits the `tab` fields here and the JSX wrappers together.
 */
/** The words that name the ARRL section's box. It is one box, drawn in Field Day's card for the two
 *  Field Days (and for a contest that reads no section), and in Your station data for a contest that
 *  reads it; the panel sends a search hit on these words to whichever card holds the box. */
export const SECTION_BOX_KEYWORDS = ['section', 'arrl section']

export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  // ---- My station, the front page --------------------------------------------------
  // Read-outs and links, no setting of its own. Every one is `neededInHourOne`, so none starts folded.
  {
    id: 'home-chain',
    label: 'Your station, from you to the antenna',
    tab: 'home',
    neededInHourOne: true,
    keywords: ['front page', 'overview', 'status', 'health', 'lights', 'is it working', 'station check'],
  },
  {
    id: 'home-needs',
    label: 'What needs you',
    tab: 'home',
    neededInHourOne: true,
    keywords: ['no decodes', 'not working', 'fault', 'problem', 'trouble', 'why'],
  },
  {
    id: 'home-safety',
    label: 'Transmit safety',
    tab: 'home',
    neededInHourOne: true,
    keywords: ['safety values', 'limits as set'],
  },
  {
    id: 'home-checks',
    label: 'Also checked',
    tab: 'home',
    neededInHourOne: true,
    keywords: ['clock offset', 'uploads working', 'feeds connected', 'remote connected'],
  },

  // ---- You -------------------------------------------------------------------------
  {
    id: 'operator-radio',
    label: 'Operator & Radio',
    tab: 'station',
    groups: groups('operator-radio', 'My station profiles'),
    neededInHourOne: true,
    // Units (#248) lives here because it is app-wide: distances, temperature and wind speed.
    keywords: ['callsign', 'call sign', 'grid', 'maidenhead', 'locator', 'license', 'licence',
      'class', 'extra', 'general', 'technician', 'novice', 'advanced',
      'operator name', 'state', 'my call',
      'units', 'miles', 'km', 'kilometres', 'kilometers', 'imperial', 'metric', 'distance',
      'temperature', 'fahrenheit', 'celsius', 'wind speed',
      'experience', 'new to the hobby', 'new ham', 'beginner', 'new to digital', 'experienced',
      // "My station" profiles: named setups switched from the top bar.
      'station profile', 'my station', 'portable', 'home', 'club call', 'county', 'cq zone',
      'itu zone', 'iota', 'antenna', 'rig', 'tqsl station location', 'lotw location',
      // #588: "my bands", the bands hidden from the band buttons, menus and filters.
      'my bands', 'hide band', 'hidden bands', 'show all bands', 'band buttons', 'unused bands'],
  },

  // ---- Radio -----------------------------------------------------------------------
  {
    id: 'radios',
    label: 'Radios',
    tab: 'radio',
    neededInHourOne: true,
    keywords: ['roster', 'second radio', 'two radios', 'dual radio', 'so2r', 'add radio'],
  },
  {
    id: 'radio-routing',
    label: 'Which radio for which band',
    tab: 'radio',
    parent: 'radios',
    advanced: true,
    keywords: ['routing', 'band routing', 'which radio', 'covers bands', 'routing rules'],
  },
  {
    // ⚠️ THE NAME CARRIES AN EXCLUSION CRITERION, DELIBERATELY: if it is not a model, port,
    // baud, framing or keying line, it does not belong here. "Rig Control" had none — a
    // subsystem heading in a radio app admits anything rig-adjacent — so it accreted the
    // rotator, band-edge tones, per-mode power caps, the setup backup, rig sharing and
    // foreign-PTT permission until it was 1,011 lines and the audio settings had been pushed
    // over a thousand lines away from the COM port they belong beside. Keep the boundary.
    id: 'rig-control',
    label: 'Rig & CAT',
    tab: 'radio',
    neededInHourOne: true,
    keywords: ['cat', 'com port', 'serial port', 'usb', 'baud', 'ptt', 'rig model', 'hamlib',
      'rigctld', 'flex', 'smartsdr', 'icom', 'ci-v', 'civ', 'yaesu', 'kenwood', 'detect',
      'test cat', 'stop bits', 'parity', 'handshake', 'data bits', 'rig control',
      // The rig's RATED OUTPUT — full scale for the Phone meter's power arc. An operator who
      // wants it will search for what they call it, and none of those words is "rated".
      'rated power', 'watts', 'power scale', 'meter scale', 'qrp', '100w', 's meter', 'meter',
      // The Icom network connection (Beta), under the words an operator brings from the radio's
      // own menus and from the programs that reach it over the network today.
      'icom network', 'lan', 'wi-fi', 'wifi', 'ip address', 'network control', 'network user',
      'rs-ba1', 'wfview', 'vpn', 'ic-7760', 'ic-7300mk2',
      // The TCI connection (Beta), under the protocol's name and the programs and radios that
      // serve it: an SDR owner searches for the program they run, or for the box in its settings.
      'tci', 'tci server', 'find tci server', 'expertsdr', 'expertsdr3', 'sunsdr', 'thetis',
      'pihpsdr', 'anan', 'hermes lite', 'sdr program', 'websocket', '50001', '40001',
      // Expert Electronics' radios run ExpertSDR, which serves TCI (#568): the maker, the MB1 and the
      // program's short name an owner types.
      'expert electronics', 'mb1', 'eesdr', 'colibri'],
  },
  {
    id: 'audio',
    label: 'Audio',
    tab: 'radio',
    neededInHourOne: true,
    keywords: ['sound card', 'soundcard', 'audio device', 'input', 'output', 'codec',
      'speaker', 'usb audio', 'cm108', 'dax', 'tx level', 'rx gain', 'drive',
      'alc', 'power', 'levels',
      // #381's "Transmit audio source (CAT PTT)", under the words of its symptom and its cure: an
      // interface on the rear jack transmitting nothing when CAT keys the radio.
      'transmit audio source', 'rear/data', 'front/mic', 'signalink', 'acc2', 'data jack',
      'no tx audio', 'no audio on transmit'],
  },
  {
    id: 'scope-source',
    label: 'Scope source',
    tab: 'radio',
    // An operator with an SDRplay receiver searches for the hardware or the program, not for
    // "scope source".
    keywords: ['sdrplay', 'sdrconnect', 'rsp', 'rspduo', 'rsp1a', 'rsp1b', 'rspdx', 'sdr',
      'panadapter', 'rx out', 'external receiver', 'second receiver', 'waterfall source'],
  },
  {
    id: 'rig-more',
    label: 'More radio settings',
    tab: 'radio',
    // "Follow the radio's split" under what an operator calls it, a split set at the radio's own front panel; and
    // "Read the sub receiver" under what an IC-9700 owner sees, the panel flicking to Sub.
    keywords: ['split', 'fake it', 'follow split', 'radio split', 'rig split', 'front panel split', 'split detection',
      'sub receiver', 'read the sub receiver', 'second receiver', 'dual receiver', 'sub band', 'flicker', 'ic-9700',
      'wheel tuning', 'mouse wheel', 'zero digits', 'lower digits'],
  },
  {
    id: 'rig-advanced',
    label: 'Advanced',
    tab: 'radio',
    parent: 'rig-more',
    advanced: true,
    keywords: ['rigctld port', 'cat broker', 'sharing port', 'native ci-v', 'flex ip',
      'panadapter', 'dax', 'diagnostic log', 'plain ssb', 'data modes', 'no rf', 'red light',
      'rigblaster', 'mic jack', 'pktusb', 'data-u', 'usb-d',
      // #130: the words the reporter used were the RIG's, not ours — "FM-D", "reverts to FM".
      'fm-d', 'fmd', 'data-fm', 'pktfm', 'fm data', 'data submode', 'sstv fm', 'hold mode',
      // #191 is that same switch's HF half, and these are the only three of that thread's
      // vocabulary that returned NOTHING (the rest already landed here — measured, not
      // guessed). 'lsb-d' was the asymmetry: 'usb-d' above was a keyword and the sideband the
      // reporter named for 80 m was not. The other two are the SYMPTOM, which is what an
      // operator types when they have never seen the switch: "the icom are back in USB mode".
      'lsb-d', 'back to usb', 'stays in usb',
      // #393: APRS in DATA-FM on the FT-991A, under the words its menu and the report use.
      'aprs data-fm', 'aprs fm-data', 'fm pkt port', 'menu 077', 'aprs silent',
      // The #145 declarations. The words here are the SYMPTOM, not the setting name — an
      // operator whose rig keys the moment Nexus opens does not search for "handshake".
      'serial handshake', 'flow control', 'xonxoff', 'rts state', 'dtr state', 'keying line',
      'keys at launch', 'transmits at startup', 'stuck ptt', 'stuck transmit',
      // The Flex client's Beta setting for CW, Tune and the ATU, under the words for what it
      // switches on: an operator looking for it asks how to get CW or the tuner through the client.
      'flex cw', 'cwx', 'flex tune', 'flex atu',
      // #417: the waterfall source, under what the operator sees — a coarse Icom scope waterfall.
      'waterfall source', 'audio waterfall', 'icom scope', 'scope resolution',
      // #528: the CI-V address, under the radio menu's own words and the symptom of a changed one.
      'ci-v address', 'civ address', 'civaddr', 'transceiver address', 'icom address', '0x94'],
  },
  {
    id: 'profiles',
    label: 'Profiles',
    tab: 'radio',
    keywords: ['home', 'field', 'portable', 'saved setup', 'preset'],
  },

  // At the foot of Radio: what this computer hears and plays, not a radio's own sound card.
  {
    id: 'computer-sound',
    label: 'This computer: microphone and headphones',
    tab: 'radio',
    keywords: ['microphone and headphones', 'computer sound'],
  },
  {
    id: 'computer-microphone',
    label: 'Computer microphone (Phone)',
    tab: 'radio',
    parent: 'computer-sound',
    keywords: ['mic', 'microphone', 'pc mic', 'headset', 'voice', 'mic gain', 'radev2 microphone', 'freedv microphone'],
  },
  {
    id: 'headphone-monitor',
    // The ID stays `headphone-monitor` — it is a deep-link target and renaming it breaks links
    // that already exist. The LABEL is what the operator reads, and "monitor" told them the
    // opposite of what this does; see the note beside these strings in en.ts.
    label: 'Receive audio on this computer',
    tab: 'radio',
    parent: 'computer-sound',
    // 'monitor' stays a KEYWORD even though it left the label: an operator who learned the old
    // name, or who reasons from the rig's MONI control, must still land here — and landing here is
    // how they discover it is the receive side. Searching for the wrong word is not a wrong search.
    keywords: ['headphones', 'monitor', 'listen', 'receive audio', 'rx audio', 'speakers',
      'sidetone out', 'passthrough'],
  },

  // ---- Power and safety ------------------------------------------------------------
  {
    id: 'transmit-limits',
    label: 'What stops a transmission',
    tab: 'power',
    // Backup, restore and reset all MOVED to the Config tab, so their keywords went with them —
    // a search term that lands the operator on a section no longer holding the control is worse
    // than no keyword at all. What stays here is what this section still does.
    keywords: ['band edge', 'edge tone', 'max power', 'power limit', 'watts', 'safety',
      // The high-SWR cutoff. NOT the bare word 'swr' — that belongs to the amplifier
      // section's own SWR read-out, and one term cannot land the operator on two sections.
      'high swr', 'swr cutoff', 'stop on swr', 'antenna fault',
      // The Tune timeout, the auto-release on a key-down tune carrier, beside the SWR cutoff
      // (#487: moved here from Digital, as it applies to Tune on every screen). `tuner`… is the
      // same control as an operator names it, the tuner's time limit; "tuner" is not a substring
      // of "tune", so without it the search found nothing.
      'tune timeout', 'tune carrier', 'key down', 'tuner', 'tuner timeout', 'tuner time limit',
      'atu timeout', 'atu time limit',
      // Parsec presence mode: the words an operator running the shack over Parsec reaches for.
      'parsec', 'remote desktop', 'dropped session', 'lost connection', 'stuck ptt',
      'watchdog', 'tx watchdog', 'time limit'],
  },
  // The two switches that let another program key this radio, side by side. Each is drawn while its own
  // sharing is on.
  {
    id: 'who-may-transmit',
    label: 'Who else may transmit',
    tab: 'power',
    keywords: ['foreign ptt', 'other programs may key', 'programs on tci may transmit',
      'tci transmit', 'safety'],
  },
  // The radio's rated output and the power Tune uses: what a transmission is sent with, whatever the mode.
  {
    id: 'power',
    label: 'Power',
    tab: 'power',
    keywords: ['rated power', 'watts', 'full scale', 'qrp', 'tune', 'tune power', 'low power tune',
      'atu power', 'loop antenna'],
  },
  {
    id: 'amplifier',
    label: 'Amplifier',
    tab: 'power',
    // Top-level on the Radio tab, NOT nested under rig-control: an amplifier is a per-radio
    // EXTERNAL DEVICE on its own serial port, exactly the shape of the rotator above, and
    // rig-control's own header states the exclusion — "if it is not a model, port, baud,
    // framing or keying line, it does not belong here".
    //
    // Keywords are ENGLISH-ONLY DATA and are never translated (the search matches these
    // strings, not the rendered legend), and at least one must be a word the label does not
    // already contain — 'amp' alone is a substring of 'amplifier' and the registry guard
    // rejects a section whose every keyword is.
    keywords: ['linear', 'spe', 'expert', '1.3k-fa', '1.5k-fa', '2k-fa', 'elecraft',
      'kpa500', 'kpa1500', 'swr', 'pa temp', 'watts out', 'network', 'ip address', 'udp'],
  },

  // ---- Antenna and rotator ---------------------------------------------------------
  {
    id: 'antenna-gain',
    label: 'Antenna',
    tab: 'antenna',
    keywords: ['gain', 'dbi', 'p.533', 'prediction', 'antenna gain', 'antenna type', 'dipole', 'station power'],
  },
  {
    id: 'rotator',
    label: 'Rotator',
    tab: 'antenna',
    keywords: ['rotor', 'rotator', 'azimuth', 'elevation', 'park', 'beam', 'antenna turn',
      'rotctld', 'yaesu g-5500'],
  },

  // ---- FT8 and FT4 -----------------------------------------------------------------
  {
    id: 'digital-ft8-ft4',
    // "Digital (FT8/FT4)" until the Digital tab split: the label named a tab that no longer
    // exists. The id is a public name and stays; the old heading's slug is in SECTION_ALIASES.
    label: 'FT8 and FT4',
    tab: 'ft',
    groups: groups('digital-ft8-ft4', 'Transmit & Sequencing', 'Auto-CQ & Caller Selection', 'Logging Behavior', 'Decoder', 'Station Housekeeping'),
    neededInHourOne: true,
    keywords: ['ft8', 'ft4', 'auto sequence', 'sequencing', 'tx enable', 'decode',
      'depth', 'deep', 'auto cq', 'cq', 'hound', 'fox', 'dxpedition', 'auto log', 'blocked',
      'ap decode', 'f low', 'f high',
      'tx period', 't/r period', 'disable tx after 73',
      'db reports', 'comments', 'reports to comments',
      // WSJT-X 3.0.2's "Alternate Erase button behavior", in the Decoder group.
      'erase', 'alternate erase', 'erase button', 'clear band activity', 'clear rx frequency'],
  },
  {
    id: 'quick-reply-macros',
    label: 'Quick-reply macros',
    tab: 'ft',
    keywords: ['macro', 'quick reply', 'canned', 'message', 'chat', 'shortcut'],
  },
  {
    id: 'working-frequencies',
    label: 'Working Frequencies',
    tab: 'ft',
    keywords: ['frequency', 'dial', 'band plan', 'override', 'calling frequency', 'mhz',
      'ft8 frequency', 'ft4 frequency'],
  },

  // ---- Phone -----------------------------------------------------------------------
  {
    id: 'phone',
    label: 'Phone (SSB / FM)',
    tab: 'phone',
    groups: groups('phone', 'Mode', 'Microphone'),
    neededInHourOne: true,
    keywords: ['ssb', 'usb', 'lsb', 'voice', 'fm', 'repeater', 'shift', 'offset', 'ctcss',
      'pl tone', 'tone', 'mic', 'microphone', 'voice keyer'],
  },

  // ---- CW --------------------------------------------------------------------------
  {
    id: 'cw',
    label: 'CW',
    tab: 'cw',
    groups: groups('cw', 'Keyer', 'Macros (F-key profiles)'),
    neededInHourOne: true,
    keywords: ['morse', 'keyer', 'winkeyer', 'paddle', 'straight key', 'wpm', 'speed',
      'sidetone', 'pitch', 'keyline', 'f-key', 'macro', 'iambic',
      // Reverse CW (2026-09-11). A findability entry as much as a keyword list: an operator
      // whose rig shows CW-R searches for what the RADIO says, not for what Nexus calls it.
      'reverse', 'cw-r', 'cwr', 'cw-l', 'sideband',
      // CW speed match: answer a station at the speed the decoder measured for it.
      'speed match', 'match speed'],
  },

  // ---- RTTY and PSK ----------------------------------------------------------------
  {
    id: 'rtty',
    label: 'RTTY',
    tab: 'keyboard',
    groups: groups('rtty', 'Keying', 'Signal', 'Auto call'),
    keywords: ['rtty', 'baudot', 'fsk', 'afsk', 'shift', 'baud', '45.45', '50 baud', '170', 'reverse',
      'mark', 'space', 'low tone', 'tone pair', '1275', '2125', 'sideband', 'usb', 'lsb', 'upside down', 'auto arm', 'start receiving', 'not decoding', 'macro',
      // #304 asked for a "timer" and neither the control nor this section is called one.
      // The rest are what the cadence is called out loud — the reporter wrote "cq, 15s rx,
      // cq", not "listen window".
      'timer', 'auto call', 'auto cq', 'cq repeat', 'repeat cq', 'listen', 'unattended',
      'calling interval', 'give up', 'sequencer',
      // Every over on its own line (`rttyOverNewlines`): what loggers and fldigi call it.
      'new line', 'newline', 'line feed', 'crlf', 'cr lf', 'carriage return',
      // The tab RTTY and PSK share, by its name.
      'keyboard modes'],
  },
  {
    id: 'psk',
    label: 'PSK',
    tab: 'keyboard',
    groups: groups('psk', 'JTTY'),
    keywords: ['psk31', 'psk63', 'bpsk', 'varicode', 'keyboard', 'ragchew', 'warble', '14.070',
      'afc', 'auto arm', 'start receiving', 'narrow band', 'digipan',
      // JTTY, the Keyboard section's other modem, keeps its one setting here.
      'jtty', 'wsjt-x keyboard', '14.090', 'keyboard modes'],
  },

  // ---- JS8 -------------------------------------------------------------------------
  {
    id: 'js8',
    label: 'JS8',
    tab: 'js8',
    groups: [
      ...groups('js8', 'Speed & receiving', 'Frequencies', 'Automatic transmissions', 'Station text', 'Sending', 'Composing', 'Spotting and APRS-IS', 'Lists and marks', 'Sounds'),
      // Its id is a public name and keeps the spelling it was given.
      { id: 'js8--colours-and-fonts', label: 'Colors and fonts' },
      ...groups('js8', 'JS8Call API'),
    ],
    keywords: ['js8', 'js8call', 'heartbeat', 'hb', 'autoreply', 'relay', 'inbox',
      'store and forward', 'slow', 'normal', 'fast', 'turbo', 'js8 40', 'js8 60', 'ultra', '7.078', '14.078',
      'cq message', 'reply message', 'saved messages', 'macros', 'send at once', 'immediately transmit',
      'pills', 'word suggestions', 'spellcheck',
      'idle watchdog', 'allcall', 'callsign aging', 'aging', 'confirmation', 'confirm', 'allow list', 'deny list',
      'only autoreply', 'never autoreply', 'band activity aging', 'activity aging',
      'heartbeat networking', 'hb net', 'qso pause', 'heartbeat acknowledgement', '55 minutes',
      'outside 500', 'do not participate',
      'hold ptt', 'ptt between frames', 'tx offset', 'offset while sending', 'tx delay', 'ptt delay',
      'js8 frequencies', 'frequency list', 'calling frequencies', '1.8435', '5.363', 'last used frequency',
      'band schedule', 'frequency schedule', 'switch bands', 'band hopping',
      'spot', 'spotting', 'js8net', 'aprsis', 'aprs-is', 'never spot', 'aprs relay',
      'rx block list', 'block list', 'hide callsigns', 'highlight', 'end of transmission', 'missing frame',
      'js8 sounds', 'notifications', 'wav', 'sound file', 'sound output', 'output device',
      'reset activity', 'reset at startup', 'clear lists at startup',
      'colours', 'colors', 'fonts', 'font', 'font size', 'background colour', 'text colour', 'highlight colour',
      'js8call api', 'api', 'tcp', 'udp', '2442', '2242', 'accept requests'],
  },

  // ---- SSTV ------------------------------------------------------------------------
  {
    id: 'sstv',
    label: 'SSTV',
    tab: 'sstv',
    groups: groups('sstv', 'Receiving', 'Transmitting'),
    // 'fsk id' and its neighbours are the words an operator types looking for the
    // callsign burst (#FSK-ID) — it is a toggle inside this section, not a section of
    // its own, so search has to reach it through these. 'wraase' and 'pasokon' likewise
    // for the modes added in #264.
    keywords: ['slow scan', 'slow-scan', 'television', 'picture', 'image', 'photo', 'scottie',
      'martin', 'robot', 'pd120', 'iss', 'ariss', '145.800', '14.230', 'gallery',
      'fsk id', 'fsk', 'callsign id', 'ident', 'id burst', 'wraase', 'pasokon', 'rf power',
      'transmit power', 'sstv power'],
  },

  // ---- APRS ------------------------------------------------------------------------
  {
    id: 'aprs',
    label: 'APRS',
    tab: 'aprs',
    groups: groups('aprs', 'Over the air', 'APRS-IS (internet feed)'),
    keywords: ['aprs', 'aprs-is', 'igate', 'beacon', 'symbol', 'digipeater', 'path', 'wide1-1',
      'ssid', 'position', 'weather', 'packet', 'tnc', '144.390', '144.800', 'channel',
      'frequency', 'comment', 'symbol table', 'over the air'],
  },

  // ---- Weak signal -----------------------------------------------------------------
  // The weak-signal modes and the beacons, under one heading (2026-10, the Settings regroup):
  // five sections an operator rarely needs, so the page scans as one row until they are wanted.
  // Each keeps its own legend and id, nested in this one's fieldset.
  {
    id: 'weak-signal',
    label: 'Weak-signal and beacons',
    tab: 'weaksignal',
    // Never a mode's own name or a word its label carries: an exact keyword here would outrank
    // that mode's own section in search.
    keywords: ['weak signal', 'eme', 'moonbounce', 'propagation beacon', 'rare modes', 'lf', 'vhf'],
  },
  {
    id: 'jt65',
    label: 'JT65 — classic EME',
    tab: 'weaksignal',
    parent: 'weak-signal',
    keywords: ['jt65', 'eme', 'moonbounce', 'submode'],
  },
  {
    id: 'msk144',
    label: 'MSK144 — meteor scatter',
    tab: 'weaksignal',
    parent: 'weak-signal',
    keywords: ['msk144', 'meteor', 'scatter', 'ping', 'six metres', '6m'],
  },
  {
    id: 'beacons-wspr-fst4w',
    label: 'Beacons — WSPR & FST4W',
    tab: 'weaksignal',
    parent: 'weak-signal',
    keywords: ['wspr', 'whisper', 'fst4w', 'beacon', 'propagation report', 'tx percent',
      'dbm', 'round robin'],
  },
  {
    id: 'fst4',
    label: 'FST4 (QSO) / FST4W (beacon)',
    tab: 'weaksignal',
    parent: 'weak-signal',
    keywords: ['fst4', 'fst4w', 'lf', 'mf', '2200m', '630m', 'period'],
  },
  {
    id: 'q65',
    label: 'Q65 — EME / VHF+ scatter',
    tab: 'weaksignal',
    parent: 'weak-signal',
    keywords: ['q65', 'eme', 'moonbounce', 'aircraft scatter', 'submode', 'vhf', 'uhf'],
  },

  // ---- Satellites ------------------------------------------------------------------
  {
    id: 'satellite-doppler',
    label: 'Satellite Doppler',
    tab: 'satellites',
    keywords: ['satellite', 'sat', 'bird', 'doppler', 'vfo map', 'uplink', 'downlink',
      'full duplex', 'linear', 'transponder'],
  },
  {
    id: 'orbital-elements',
    label: 'Orbital elements',
    tab: 'satellites',
    keywords: ['tle', 'keps', 'keplerian', 'celestrak', 'satnogs', 'orbit', 'satellite'],
  },

  // ---- Contests --------------------------------------------------------------------
  // In the order an entry is set up: the contest and the switch that starts it, what the station
  // sends, what the log declares, the aids, Field Day's own fields, the club, then the rules data
  // behind all of it.
  //
  // The contest itself comes FIRST on this tab: it decides the exchange, the dupe rule, the
  // multiplier universe and the Cabrillo headers, so every section under it belongs to whichever
  // contest is picked. It also holds the Contest mode switch that starts that contest, which
  // moved here from Field Day's section, which is now Field Day's alone. The families in later
  // batches land in this picker rather than beside it. The card is headed "Event" (it was
  // "Contest", a word the tab, the picker's own label and the screen all use too); the id is a
  // public name and stays, and the old heading's slug is in SECTION_ALIASES.
  {
    id: 'contest-pick',
    label: 'Event',
    tab: 'contesting',
    neededInHourOne: true,
    keywords: ['contest', 'field day', 'winter field day', 'arrl', 'wfd', 'event',
      'which contest', 'role', 'in state', 'out of state', 'contest mode', 'field day mode',
      'start the contest', 'start contest', 'stop contest', 'set up a contest', 'contest setup',
      'wizard', 'switch', 'picker', 'search contests', 'choose a contest'],
  },
  // FIELD DAY'S OWN FIELDS — the class (or WFD's class and category), the ARRL section, and ARRL
  // Field Day's power multiplier — shown only while one of the two Field Days is picked. It was
  // "Field Day Setup", then "Contest mode" while it also held the switch and the rules data; the
  // id stays `field-day` (a public name), and the old labels are in SECTION_ALIASES.
  {
    id: 'field-day',
    label: 'Field Day',
    tab: 'contesting',
    keywords: ['arrl', 'winter field day', 'wfd', 'class', 'fd class', 'wfd category',
      ...SECTION_BOX_KEYWORDS, 'exchange', 'power multiplier', 'battery', 'natural power'],
  },
  // The station data a SENT exchange needs (spec §3.4). It sits under the contest
  // picker because WHICH of these fields goes on the air is the contest's business —
  // a QSO party sends the county or the state, Sweepstakes sends the check — and
  // above the entry, which is what the log declares rather than what the station sends.
  {
    id: 'contest-station',
    label: 'Your station data',
    tab: 'contesting',
    neededInHourOne: true,
    keywords: ['county', 'state', 'province', 'qth', 'check', 'first licensed',
      'cq zone', 'itu zone', 'zone', 'power sent', 'exchange', 'qso party',
      'sweepstakes', 'my county', 'my state', 'station data', 'what i send',
      'rst sent', 'snt', 'sent report'],
  },
  // What the entry's Cabrillo log declares: the category, the power, the assistance, the station
  // type, the email, the sponsor's entry class, the club and the other operators, the band
  // category, a multi-operator entry's class, the overlay, the mailing address and the soapbox —
  // and the Unassisted switch, the other half of "assisted", which turns the aids below off. It was
  // "Contest Category" while it held that switch alone; the id is a public name and stays.
  {
    id: 'contest-category',
    label: 'Your entry',
    tab: 'contesting',
    keywords: ['category', 'entry category', 'cabrillo', 'category-operator', 'single-op',
      'multi-op', 'checklog', 'single op', 'multi op', 'check log', 'power category', 'qrp',
      'low power', 'high power', 'assisted', 'unassisted', 'spotting assistance',
      'assistance record', 'station type', 'school', 'operators', 'email', 'e-mail',
      'cabrillo email', 'entry class', 'entry-class', 'unlimited', 'club', 'contest club',
      'qrp-competition', 'transmitter', 'category-transmitter', 'multi-one', 'multi-two',
      'multi-multi', 'multi-single', 'overlay', 'category-overlay', 'rookie', 'classic', 'youth',
      'address', 'mailing address', 'soapbox', 'band category', 'category-band', 'single band',
      'all band'],
  },
  // The contest strip's two aids: the Super Check Partial list Nexus downloads and the
  // call-history file the operator imports. After Your entry, whose Unassisted switch turns
  // both off. Both serve every contest.
  {
    id: 'scp-call-history',
    label: 'Super Check Partial and call history',
    tab: 'contesting',
    keywords: ['super check partial', 'scp', 'master.scp', 'supercheckpartial.com', 'w9kkn',
      'call history', 'callhistory', 'n1mm call history', 'history file', 'prefill',
      'exchange fill', 'partial match'],
  },
  // Enter Sends Message: a switch per cockpit (CW, RTTY, Phone), off until the operator turns it
  // on, and the steps each cockpit's macro set sends. With the contest's own sections: it works
  // in every contest the picker runs.
  {
    id: 'contest-keys',
    label: 'Enter Sends Message',
    tab: 'contesting',
    keywords: ['esm', 'n1mm esm', 'enter key', 'run', 's&p', 'search and pounce', 'call once',
      'role picker', 'steps', 'next message', 'his call', 'tu'],
  },
  // A club site answers "who are you?" three different ways — the call that goes on the air,
  // the tent you are sitting in, and the person at the key — and all three already existed as
  // settings (`mycall`, `fd_position_name`, `fd_operator`). What did not exist was one place
  // that showed them as a set: two lived on Station, the third sat under a networking heading
  // on Contesting, and the club report that produced this section is an operator asking what
  // the position name was even for. So this is a VIEW of three existing fields, deliberately
  // not new state, placed where a Field Day operator meets them.
  {
    id: 'field-day-identity',
    label: "Who's who at this event",
    tab: 'contesting',
    keywords: ['callsign', 'club call', 'position name', 'position', 'tent', 'trailer',
      'operator', 'operator at the key', 'multi-op', 'multiop', 'swap seats', 'who is operating',
      'station name', 'my call'],
  },
  // Headed "Club Sync": it runs any contest club sync can run, not Field Day alone. It was "Field
  // Day Club Sync"; the id stays and the old heading's slug is in SECTION_ALIASES.
  {
    id: 'field-day-club',
    label: 'Club Sync',
    tab: 'contesting',
    // 'position' and 'tent' moved to `field-day-identity` with the control they name. Search
    // scores an exact keyword above everything but a label, and ties break alphabetically, so
    // leaving either word here would have kept sending "position"/"tent" to the networking
    // section — which is exactly the section the operator could not make sense of.
    keywords: ['club', 'sync', 'host', 'join', 'multi-op', 'multiop', 'lan',
      'network', 'band board', 'scoreboard', 'dupe sharing', 'discover', 'find club events',
      'club log', 'spectator', 'tv', 'projector', 'big screen', 'firewall', 'windows firewall'],
  },
  // The rules data every contest on the list reads (dates, exchanges, scoring, multipliers): which
  // data is in use, when it was last checked, and the button that checks. Last on the tab: it is
  // upkeep, not part of setting up an entry. Its row was the last one of the first card, and its
  // words ('rules', 'rules update'…) came here with it, because search scores an exact keyword
  // above everything but a label and they would otherwise keep landing on the card it left.
  {
    id: 'contest-rules-updates',
    label: 'Contest list and rules updates',
    tab: 'contesting',
    keywords: ['rules', 'rules year', 'rules update', 'rules data', 'new contests',
      'check now', 'check for rules updates', 'last checked'],
  },

  // ---- Logbook ---------------------------------------------------------------------
  // The logbook's own settings (operator, 2026-10-25). The callbook lookups, worked-before and the
  // three reference lists came from Logging & Connectors; the columns and the station card from
  // Appearance; the deleted-contact retention from Config's Data & log folder. Every control kept
  // its setting, so a stored choice is untouched; the moved sections kept their ids.
  {
    id: 'logbook-display',
    label: 'Logbook display',
    tab: 'logbook',
    keywords: ['logbook columns', 'columns', 'column width', 'more columns', 'reset columns',
      'table', 'station card', 'callsign card', 'call card', 'hover', 'pointer',
      // Logging the space weather on each contact (K_INDEX / A_INDEX / SFI).
      'space weather', 'k index', 'a index', 'sfi', 'solar flux'],
  },
  {
    // How the cockpits' log line behaves: the QSY wipe (features/qsyWipe), N1MM's "QSYing wipes
    // the call".
    id: 'log-line',
    label: 'Log line',
    tab: 'logbook',
    keywords: ['qsy', 'wipe', 'clear call', 'unlogged', 'log strip', 'move up the band', 'tune away',
      'band change', 'set aside', 'n1mm', 'ctrl+w', 'alt+w'],
  },
  {
    id: 'connections-b4',
    label: 'Worked-before (B4) & dupes',
    tab: 'logbook',
    keywords: ['b4', 'worked before', 'dupe', 'duplicate', 'match mode', 'band', 'highlight',
      'wsjt-x', 'already worked'],
  },
  {
    // The log's ADIF copy in a folder the operator picks (#700). "Cloud" and the sync programs' names
    // are here because that is what an operator who wants one looks for.
    id: 'log-copy',
    label: 'Automatic log copy',
    tab: 'logbook',
    keywords: ['log copy', 'log backup', 'back up my log', 'automatic backup', 'automatic export', 'auto export',
      'adif backup', 'cloud', 'cloud backup', 'sync folder', 'copy now'],
  },
  {
    // The shared station log: several computers logging into one log, one of them holding it. Beside
    // the data folder, because the operators who look for "a log on two computers" land there, and
    // its keywords send them here.
    id: 'shared-log',
    label: 'Shared station log',
    tab: 'logbook',
    keywords: ['shared log', 'shared station log', 'two computers', 'several computers', 'multi op',
      'multi-op', 'one log', 'log from another computer', 'home', 'client', 'sync my log', 'second pc',
      'laptop', 'outbox'],
  },
  {
    // How long the log's history keeps a deleted contact for Recently deleted and Undo.
    id: 'logbook-history',
    label: 'Deleted contacts',
    tab: 'logbook',
    keywords: ['recently deleted', 'undo', 'history', 'keep deleted', 'retention', 'purge',
      'restore a contact'],
  },
  {
    id: 'lotw-users',
    label: 'LoTW users list',
    tab: 'logbook',
    keywords: ['lotw', 'logbook of the world', 'users', 'marks', 'known users'],
  },
  {
    id: 'callsign-state',
    label: 'Callsign → state database',
    tab: 'logbook',
    keywords: ['fcc', 'state', 'was', 'callsign database', 'us states'],
  },
  {
    id: 'country-file',
    label: 'Country file (DXCC)',
    tab: 'logbook',
    keywords: ['cty', 'cty.dat', 'dxcc', 'country file', 'entities', 'ad1c', 'prefix',
      'country'],
  },
  {
    id: 'iota-list',
    label: 'IOTA island list',
    tab: 'logbook',
    keywords: ['iota', 'islands on the air', 'island', 'island group', 'island names', 'download'],
  },
  // Backup and Restore previously sat under Radio -> "Transmit limits & sharing", which is why
  // no one found them: backing up a whole station has nothing to do with transmit limits. The
  // keywords are deliberately wide because this is what an operator searches for in a panic.
  {
    // #289. Filed beside Backup & reset for the same reason those moved here: this is about the
    // station's FILES, not about any one mode or radio. The keywords are what an operator types
    // when they cannot find their log, or want it on a NAS the whole shack can reach.
    id: 'data-folder',
    label: 'Data & log folder',
    tab: 'logbook',
    keywords: ['data folder', 'log folder', 'logbook location', 'log.adi', 'where is my log',
      'move my log', 'nas', 'network drive', 'dropbox', 'onedrive', 'google drive', 'synced folder',
      'shared log', 'two computers', 'storage', 'path', 'folder'],
  },
  {
    id: 'qso-recording',
    label: 'Recordings of contacts',
    tab: 'logbook',
    keywords: ['wav', 'recording', 'save audio', 'record'],
  },

  // ---- Uploads and lookups ---------------------------------------------------------
  {
    id: 'connections',
    label: 'Connections',
    tab: 'uploads',
    // 'services' and 'logging & connectors': names the page had before.
    keywords: ['services', 'logging & connectors', 'status', 'connector', 'health', 'log', 'connection log', 'test', 'upload',
      'not uploading', 'last upload', 'failing', 'revoked', 'wrong password', 'green'],
  },
  {
    id: 'confirmations',
    label: 'Confirmations',
    tab: 'uploads',
    groups: groups('confirmations', 'LoTW', 'eQSL', 'QRZ', 'ClubLog', 'HRDLog', 'World Radio League', 'RepeaterBook', 'Cloudlog / Wavelog'),
    neededInHourOne: true,
    keywords: ['lotw', 'eqsl', 'qrz', 'clublog', 'club log', 'hrdlog', 'cloudlog', 'wavelog',
      'hamqth', 'qsl', 'upload', 'auto-upload', 'password', 'api key', 'credential', 'login',
      'repeaterbook', 'tqsl', 'station location',
      'wrl', 'world radio league', 'qth nickname', 'nickname',
      'download everything again', 're-download', 'whole history', 'missing confirmations',
      'qrz logbook', 'logbook api key'],
  },
  {
    // QRZ's callbook sign-in (the XML lookup, not the Logbook API key, which uploads and stays with
    // the uploads), HamQTH, callook.info and the answers kept on this computer.
    id: 'callbook',
    label: 'Callbook lookups',
    tab: 'uploads',
    groups: groups('callbook', 'QRZ', 'HamQTH', 'Callbook cache'),
    neededInHourOne: true,
    keywords: ['qrz', 'qrz lookup', 'qrz xml', 'qrz password', 'qrz username', 'hamqth', 'callook',
      'callook.info', 'name lookup', 'autofill', 'name and grid', 'callbook cache', 'lookup cache',
      'offline lookup', 'clear cache', 'refresh', 'refresh a call', 'update from callbook', 'update from qrz',
      'lookups per day', 'daily limit', 'lookup pace'],
  },

  // ---- Spots and alerts ------------------------------------------------------------
  {
    id: 'spot-sources',
    label: 'Where spots come from, and who hears you',
    tab: 'spots',
    keywords: ['psk', 'pskreporter', 'cluster', 'rbn', 'reverse beacon', 'spot source',
      'cluster node', 'dxspider', 'cc cluster', 'cluster login', 'freedv'],
  },
  {
    id: 'pounce',
    label: 'Pounce — new-one alert',
    tab: 'spots',
    keywords: ['pounce', 'atno', 'new one', 'alert', 'needed', 'threshold'],
  },
  {
    id: 'alerts',
    label: 'Alerts',
    tab: 'spots',
    keywords: ['alert', 'notify', 'my call', 'cq', 'new dxcc', 'new grid', 'rare', 'watch list',
      'watch list notes', 'wanted', 'sound', 'lotw', 'confirm', 'confirmation', 'confirm tier',
      // The geographic alert scope (#174). An operator narrowing their alerts searches for the
      // PLACE ("europe", "country"), never for the word the label uses.
      'continent', 'europe', 'country', 'entity', 'dxcc', 'region', 'only',
      // The pop-up switch (#391), in the words of the report: "how do I turn off the popup
      // notifications in the bottom right". The search is punctuation-blind, so 'popup' covers
      // 'pop-up' too.
      'popup', 'popups', 'notification', 'notifications', 'toast', 'toasts', 'bottom right',
      // …and how long they stay (#321): "I look over sometimes and miss a notification".
      'dwell', 'how long', 'seconds', 'miss',
      // The new DXCC / grid alert's own switch, and the three band menus the Needed boards
      // follow. Searched for by what they do: the beep, or what the board lists.
      'beep', 'needed board',
      // The board's opt-in WPX and WAE chips, by the awards' names and by what they mark.
      'wpx', 'prefix', 'wae', 'worked all europe',
      // …and the county chip, by the award's name and the county hunter's.
      'county', 'counties', 'usa-ca',
      // …and what a new mode is: each mode on its own, or by DXCC class.
      'new mode', 'by class', 'mode class', 'mixed digital'],
  },
  {
    // How the alert sounds and the cues play (#637): one volume, a beep switch per alert, a tone
    // per sound. Whether a sound is on stays with its own switch, in Alerts and in Accessibility.
    id: 'alert-sounds',
    label: 'Alert sounds',
    tab: 'spots',
    keywords: ['volume', 'loud', 'louder', 'quiet', 'quieter', 'mute', 'silent', 'tone', 'pitch',
      'beep', 'buzzer', 'earcon', 'tick', 'chirp', 'change sound',
      'wav', 'sound file', 'my own sound', 'voice', 'speech', 'spoken', 'speak', 'talk',
      // The four sounds that were under Accessibility.
      'earcon', 'turn cue', 'chirp', 'decode tick', 'eyes-free sounds'],
  },
  {
    id: 'propagation',
    label: 'Propagation',
    tab: 'spots',
    keywords: ['opening watch', 'band opening', 'prediction engine', 'p.533', 'forecast'],
  },
  {
    id: 'open-spotting-network',
    label: 'Open Spotting Network',
    tab: 'spots',
    keywords: ['osn', 'score', 'scores', 'chance of a contact', 'share how my calls end', 'show scores',
      'outbox', 'unsent records', 'delete unsent records', 'what is sent', 'research', 'data sharing',
      'privacy', 'telemetry'],
  },

  // ---- Other programs --------------------------------------------------------------
  {
    id: 'wsjtx-udp',
    label: 'WSJT-X and programs that speak its UDP',
    tab: 'programs',
    keywords: ['udp api', 'gridtracker', 'jtalert', 'accept requests', 'other computers',
      'another computer', 'reply', 'free text', 'companion'],
  },
  {
    id: 'hrd-logging',
    label: 'Ham Radio Deluxe logging',
    tab: 'programs',
    keywords: ['hrd', 'logbook program', 'udp address'],
  },
  {
    id: 'dxkeeper',
    label: 'DXKeeper (DXLab Suite)',
    tab: 'programs',
    keywords: ['dxkeeper', 'dxlab', 'commander', 'logger'],
  },
  {
    id: 'n3fjp',
    label: 'N3FJP Integration (club master log)',
    tab: 'programs',
    keywords: ['n3fjp', 'club log', 'field day', 'master log', 'amateur contact log'],
  },
  {
    id: 'n1mm',
    label: 'N1MM+ Integration',
    tab: 'programs',
    keywords: ['n1mm', 'contest logger', 'broadcast', 'contactinfo'],
  },
  {
    id: 'adif-tcp',
    label: 'TCP ADIF output (JTDX-style)',
    tab: 'programs',
    keywords: ['tcp', 'adif', 'jtdx', 'radioges', 'rg40', 'logger', 'log output', 'send to logger'],
  },
  {
    id: 'rig-sharing',
    label: 'Programs that use this radio (rigctld)',
    tab: 'programs',
    keywords: ['share rig', 'share this radio', 'rigctld address', 'rigctld port', 'sharing port',
      'other programs', 'wsjt-x share', 'n1mm share', 'varac', 'net rigctl'],
  },
  // Not the bare 'tci' or 'tci server': those are Rig & CAT's, for an SDR program's own server.
  {
    id: 'tci-share',
    label: 'Share by TCI',
    tab: 'programs',
    keywords: ['nexus tci server', 'programs on tci', 'tci client rx1', 'jtdx', 'mshv', 'log4om',
      'macloggerdx', 'rf2k', 'tci keyer', 'tci spots'],
  },
  {
    id: 'other-logs',
    label: 'Contacts other programs log',
    tab: 'programs',
    keywords: ['accept contacts', 'contact port', 'log intake', 's.a.t.', 'adif over udp',
      'freedv', 'freedv log', 'qso logging', 'digital voice'],
  },

  // ---- Remote ----------------------------------------------------------------------
  // The one core Remote card, on its own tab (operator, 2026-10-23). The id stays `remote-access`
  // — it is a public deep-link anchor and the manual's slug — so every existing pointer still
  // lands; only the tab it sits on changed.
  {
    id: 'remote-access', label: 'Remote access', tab: 'remote',
    keywords: ['browser', 'shack', 'pairing', 'account', 'device approval', 'observation', 'internet',
      // Remote as a stream: the words for sending this window to a browser.
      'stream', 'streaming', 'screen sharing', 'video',
      // The other end: this PC opening the Remote page in a Nexus window of its own.
      'connect to my station', 'remote stations', 'operate remotely', 'remote window', 'full screen',
      // Remote over this network: another computer on the same network, no internet.
      'this network', 'local network', 'lan', 'pair a computer', 'no internet'],
  },
  {
    // The read-only LAN page. Filed under Appearance because it is a way of LOOKING at
    // Connect, not a station or contest setting — and the keywords carry the words an
    // operator would actually search for ("tv", "chromecast", "cast", "browser").
    id: 'connect-web',
    label: 'Conditions on a TV',
    tab: 'remote',
    // 'connect': the view's name until step 5, so a search by the old name still finds it.
    keywords: ['connect', 'tv', 'television', 'big screen', 'wall display', 'browser', 'lan',
      'network', 'web page', 'cast', 'chromecast', 'firestick', 'fire stick', 'tablet',
      'phone', 'remote view', 'read only', 'shack tv'],
  },

  // ---- Look ------------------------------------------------------------------------
  // The DISPLAY SECTIONS (2026-09-26, the look-and-feel redesign): Workspace keeps the one-tap
  // looks and the sizes; Theme, Waterfall & scopes and Map & globe each hold what their name
  // says (Performance went to App in the 2026-10 regroup). The theme, contrast, Night and Field words moved to Theme with their rows.
  {
    id: 'workspace',
    label: 'Workspace',
    tab: 'appearance',
    // #215: the words an operator actually types when the screen is hard to read. The size
    // half lives here ('text size', 'zoom'); the contrast half moved to Theme with its row. NOT
    // bare 'field' — the configurations section already owns that word for home/field station
    // presets, and an exact keyword outranks everything but a label.
    keywords: ['look', 'looks', 'one tap', 'preset', 'shack', 'big and clear', 'big & clear',
      'ui scale', 'text size', 'font size', 'zoom', 'accessibility', 'large text', 'readable',
      'larger text', 'bigger text',
      'density', 'compact', 'comfortable', 'touch', 'touchscreen',
      'pane', 'layout', 'clock', 'local time', 'time zone', 'utc',
      // #554: the date format beside Language.
      'date format', 'date', 'dd-mm-yyyy', 'mm-dd-yyyy', 'yyyy-mm-dd', 'iso date',
      // The layout, Full or Simple (features/layout): the words for a screen that shows too much.
      'simple layout', 'full layout', 'simple', 'small screen', 'laptop',
      // #343: the TX meters' look, Bars or Needle.
      'needle', 'needle meter', 'analog meter', 'analogue meter', 'peak hold', 'meter style',
      // #586: the frequency scale's digits under the waterfalls and scopes.
      'scale digits', 'scale digits size', 'frequency scale', 'waterfall numbers', 'waterfall digits',
      'scope numbers', 'bigger numbers'],
  },
  {
    // The theme cards and the rows that change how the theme paints: High contrast, Night and
    // Field mode. #215's contrast words, and Night's (useNight.ts) for a dimmer screen after dark.
    // The eleven built-in themes by name (features/skins.ts), and the words for wanting one. Never
    // bare 'amber' or 'green': Colours owns those, and an exact keyword outranks all but a label.
    // Silver's names still lead here: its look is the Light card's now.
    id: 'theme',
    label: 'Theme',
    tab: 'appearance',
    keywords: ['dark', 'light', 'system theme', 'dark mode', 'light mode', 'follow system',
      'contrast', 'high contrast', 'field mode', 'daylight', 'sunlight',
      'night', 'night mode', 'dim', 'dimmer', 'dusk', 'after dark', 'dark adaptation', 'night vision',
      'themes', 'skin', 'skins', 'rig look', 'rig looks', 'lcd', 'vfd', 'amber lcd', 'green lcd',
      'blue vfd', 'silver', 'silver chassis', 'midnight', 'oled', 'true black', 'slate', 'lagoon',
      'ember', 'sepia', 'nebula', 'console', 'paper', 'cream', 'bright'],
  },
  {
    // The colour roles (features/paletteRoles.ts): a few pre-checked presets for the accent, the
    // frequency digits and the OK / amber / info colours. Both spellings, and the words an
    // operator reaches for when a colour is the thing they want to change.
    id: 'colours',
    label: 'Colors',
    tab: 'appearance',
    keywords: ['color', 'colors', 'colour', 'accent', 'palette', 'readout', 'frequency digits',
      'vfo colour', 'vfo color', 'digits colour', 'chip colour', 'personalise', 'personalize',
      'customise', 'customize', 'violet', 'purple', 'teal', 'amber'],
  },
  {
    // The decode highlighting list (components/SettingsHighlights.tsx, tokens/signals.ts): which
    // meanings colour a decode row, in what colour and priority, from a preset (the Nexus standard,
    // WSJT-X's two tables, GridTracker's colours, the Nexus colours of before), and Classic
    // highlighting, the full-row fills.
    id: 'highlighting',
    label: 'Decode highlighting',
    tab: 'appearance',
    keywords: ['decode highlighting', 'highlighting', 'highlight list', 'decode colours', 'decode colors',
      'wsjt-x colours', 'wsjt-x colors', 'gridtracker', 'new dxcc colour', 'cq colour', 'colour vision',
      'classic highlighting', 'row fill'],
  },
  {
    id: 'screen-reader',
    label: 'Screen reader',
    tab: 'appearance',
    keywords: ['accessibility', 'eyes-free', 'announce', 'blind', 'a11y', 'speech', 'eyes free'],
  },
  {
    // Motion: animations and fades, and the switch for a slow computer. On Linux, the graphics card
    // choice too (#670).
    id: 'performance',
    label: 'Performance',
    tab: 'appearance',
    keywords: ['motion', 'reduce motion', 'reduced motion', 'animation', 'animations', 'fade',
      'slow computer', 'raspberry pi', 'battery', 'cpu', 'smooth', 'graphics card', 'gpu',
      'hardware acceleration', 'slow typing', 'lag', 'webkit', 'linux'],
  },

  // ---- Maps and waterfall ----------------------------------------------------------
  {
    // The waterfall and scope palettes, the same two settings the pickers in the cockpit headers
    // write: the one Phone, CW, RTTY and SSTV share, and the FT waterfall's own.
    id: 'waterfall-scopes',
    label: 'Waterfall & scopes',
    tab: 'maps',
    keywords: ['palette', 'waterfall palette', 'colour map', 'color map', 'colormap', 'turbo',
      'cividis', 'viridis', 'inferno', 'colour blind', 'color blind', 'colorblind', 'cvd',
      'spectrum', 'panadapter', 'wide graph', 'scope colours', 'scope colors'],
  },
  {
    // The Logbook's globe, and where the Connect map's own choices live. The Logbook's columns
    // moved to Settings ▸ Logbook with their Reset.
    id: 'map-globe',
    label: 'Map & globe',
    tab: 'maps',
    keywords: ['globe', 'logbook globe', '3d globe', 'map', 'world map', 'projection', 'layers',
      'greyline', 'grayline'],
  },

  // ---- Nexus itself ----------------------------------------------------------------
  // The app and this computer rather than the look (2026-10, the Settings regroup): Features, the
  // update channel, starting at sign-in, this computer's audio and motion came from Appearance;
  // the data folder and Backup & reset from the Config tab, which merged into this one.
  {
    id: 'features',
    label: 'Features',
    tab: 'app',
    // System holds only Mail's switch, so it goes while Mail is hidden (features/mailDev).
    get groups() {
      return groups('features', 'Core — always on', 'Operate', 'DX & Awards', 'Propagation', 'Contesting', 'POTA/SOTA', ...(mailShown() ? ['System'] : []))
    },
    // Not 'contest mode': the switch is on the Contesting tab (`field-day`) and the Contest
    // screen only, so a search for it lands there.
    keywords: ['sections', 'enable', 'disable', 'turn off', 'hide', 'profile', 'goal',
      'pota', 'setup wizard'],
  },
  {
    id: 'app-updates',
    label: 'App updates',
    tab: 'app',
    keywords: ['app settings', 'beta', 'update', 'pre-release', 'prerelease', 'channel', 'stable',
      'auto update', 'early access'],
  },
  {
    // The legal notices the GPL asks for (components/AboutNexus.tsx), also in the Help menu.
    id: 'about-nexus',
    label: 'About Nexus',
    tab: 'app',
    keywords: ['about', 'version', 'copyright', 'license', 'licence', 'gpl', 'legal', 'legal notices', 'warranty',
      'notice', 'credits', 'source code', 'wsjt-x'],
  },
  {
    id: 'start-at-sign-in',
    label: 'Start at sign-in',
    tab: 'app',
    keywords: ['autostart', 'auto start', 'launch at login', 'startup', 'start up', 'boot',
      'reboot', 'log in', 'login', 'sign in', 'run at startup', 'remote'],
  },
  {
    // The pop-outs open at the last quit, opened again at start, each in its place (features/windowReopen).
    // Desktop only. Places are remembered either way; this decides only whether they reopen.
    id: 'windows',
    label: 'Windows',
    tab: 'app',
    keywords: ['windows', 'pop-out', 'pop out', 'popout', 'reopen', 'restore windows', 'remember windows',
      'window position', 'monitor', 'second monitor', 'multi monitor', 'start up', 'startup'],
  },
  {
    id: 'configurations',
    label: 'Backup & reset',
    tab: 'app',
    keywords: ['backup', 'back up', 'restore', 'reset', 'factory', 'defaults', 'start over',
      'export', 'import', 'export settings', 'new computer', 'migrate', 'move to a new laptop',
      'wipe', 'clean slate', 'start again', 'settings file'],
  },
  {
    id: 'fault-logs',
    label: 'Logs for fault finding',
    tab: 'app',
    keywords: ['all.txt', 'directed.txt', 'diagnostic log', 'nexus-diag.log', 'log file',
      'debug log', 'troubleshooting', 'bug report', 'crash', 'cat traffic', 'save received audio'],
  },
  {
    // Shown only while this computer drives a station over this network (client mode).
    id: 'this-computer',
    label: 'This computer',
    tab: 'app',
    keywords: ['audio', 'headset', 'headphones', 'speakers', 'microphone', 'mic', 'sound card',
      'meter', 'test tone', 'volume', 'loudness', 'operate from this computer', 'remote audio',
      'client mode'],
  },
]

/** Tab names that USED to exist, mapped to where their content lives now. A prose pointer or a
 * doc link written against an older layout must still land somewhere sensible — the 0.17
 * consolidation left nineteen files citing dead tabs, and four of those names are STILL live in
 * the tree today (`Features` ×11, `Logbook & QSL` ×6, `Integrations` ×4, `Connections` ×3).
 * Lower-cased on lookup. */
export const TAB_ALIASES: Record<string, SettingsTabId> = {
  // `Modes` was one page holding eleven fieldsets; it became Phone, CW and Digital, and Digital
  // then split into the six tabs from FT8 / FT4 to APRS. A bare "Settings ▸ Modes" or "Settings ▸
  // Digital" can no longer name one page, so both land on FT8 / FT4: it holds the sections the old
  // names most often meant (the FT8 and FT4 decoder and sequencing, the working frequencies). A
  // pointer that also names its section ("Settings ▸ Digital ▸ JS8", "Settings ▸ Modes ▸ CW") never
  // reaches this line: `resolveTarget` matches the section first and lands exactly.
  modes: 'ft',
  digital: 'ft',
  // Folded into Digital as "Working frequencies (FT8/FT4)", which now sits on FT8 / FT4 — the
  // table only ever held FT8/FT4 rows (`FREQ_MODES`), while its top-level name promised park, net
  // and repeater frequencies it does not have.
  frequencies: 'ft',
  // 0.17 consolidation (fourteen → eight). "Logbook & QSL" goes to Services even though a
  // Logbook tab exists again (2026-10-25): what that old tab held was the service accounts and
  // uploads, which are there. A pointer that names a moved section ("Logbook & QSL ▸ HamQTH")
  // lands on it by the section, never by this line.
  'logbook & qsl': 'uploads',
  'logbook and qsl': 'uploads',
  integrations: 'uploads',
  'integrations & feeds': 'uploads',
  connections: 'uploads',
  qsl: 'uploads',
  // The 2026-10 regroup. Logging & Connectors became Services, under a name that says what it
  // holds; Config merged into App. Both old ids and both old labels land on the new tab, so a
  // stored deep link or a pointer written before the regroup never opens a blank panel.
  logging: 'uploads',
  'logging & connectors': 'uploads',
  'logging and connectors': 'uploads',
  configurations: 'app',
  config: 'app',
  features: 'app',
  rig: 'radio',
  'rig / cat': 'radio',
  'rig control': 'radio',
  cat: 'radio',
  audio: 'radio',
  sound: 'radio',
  alerts: 'spots',
  'watch list': 'spots',
  'spot sources': 'spots',
  'field day': 'contesting',
  workspace: 'appearance',
  appearance: 'appearance',
  // The pages' names before the 2026-12 rebuild. Services held the uploads and the logging programs; it lands
  // on the uploads, and a pointer that names one of its sections lands on that section.
  services: 'uploads',
  'keyboard modes': 'keyboard',
  'weak-signal': 'weaksignal',
  'ft8 / ft4': 'ft',
  'spots & alerts': 'spots',
}

/** Section ids that have been renamed. Same contract as `TAB_ALIASES`, one level down. */
export const SECTION_ALIASES: Record<string, string> = {
  // Split in the 2026-12 rebuild. Integrations & Feeds lands on its larger part; Accessibility on the
  // screen reader's section, where the same word lands in search (its four sounds are in Alert sounds).
  'integrations-feeds': 'spot-sources',
  'integrations-feeds--local-apis-loggers': 'wsjtx-udp',
  'integrations-feeds--spot-sources': 'spot-sources',
  'integrations-feeds--propagation': 'propagation',
  accessibility: 'screen-reader',
  'accessibility-eyes-free': 'screen-reader',
  'transmit-limits-sharing': 'transmit-limits',
  'antenna-gain-advanced': 'antenna-gain',
  'rig-cat': 'rig-control',
  'rig--cat': 'rig-control',
  'audio-devices': 'audio',
  'sound-card': 'audio',
  // The Sound page: the radio's own sound stands with its radio, the computer's microphone has a section.
  sound: 'audio',
  'audio--computer-microphone-phone': 'computer-microphone',
  'logbook-qsl': 'confirmations',
  'qsl-services': 'confirmations',
  // Settings ▸ Logbook (2026-10-25). These were headings and rows inside other sections, never
  // sections of their own: the callbook cache and the HamQTH sign-in sat in Confirmations, the
  // Logbook columns in Appearance ▸ Map & globe. A pointer that names one lands on the section
  // that holds it now.
  'callbook-cache': 'callbook',
  hamqth: 'callbook',
  'logbook-columns': 'logbook-display',
  'setup-health': 'radios',
  // Field Day's section by its old LABELS (its id never changed). "Field Day Setup" was the
  // whole section, whose class and section are still there; "Contest mode" was the name it had
  // while it also held the switch, which now sits under the picker. The docs guard and the
  // manual's generator read both names as dead.
  'field-day-setup': 'field-day',
  'contest-mode': 'contest-pick',
  // The first card on Contesting by the label it had, "Contest" (it is "Event" now), and the
  // club's by "Field Day Club Sync" (now "Club Sync"). The ids never changed, and the new labels
  // land by themselves.
  contest: 'contest-pick',
  'field-day-club-sync': 'field-day-club',
  // "Check for rules updates" was a row of the first card, never a section; it has its own now.
  'rules-updates': 'contest-rules-updates',
  'rules-data': 'contest-rules-updates',
  'check-for-rules-updates': 'contest-rules-updates',
  // "Digital (FT8/FT4)", the FT8 and FT4 section's label (and the manual's heading anchor) until
  // the Digital tab split; the id never changed.
  'digital-ft8ft4': 'digital-ft8-ft4',
}

/** Where a deep link should land: a tab, and optionally a section to scroll to. */
export interface SettingsTarget {
  tab: SettingsTabId
  /** A `SETTINGS_SECTIONS` id. The panel scrolls it into view and expands it if collapsed. */
  section?: string
  /** One of that section's named groups (`groups`): the panel scrolls to its card. */
  group?: string
}

const norm = (s: string) => s.trim().toLowerCase()

/** Slug used for anchors and for the generated manual's heading ids. Mirrors the `slug()` in
 * `docs-match-code.test.ts` so a section's DOM anchor and its doc anchor agree. */
export function sectionSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
}

export function tabById(id: string): SettingsTabDef | undefined {
  return SETTINGS_TABS.find((t) => t.id === id)
}

export function sectionById(id: string): SettingsSectionDef | undefined {
  // Normalise on BOTH sides. Ids are lowercase by convention, but callers pass the operator's
  // own spelling — prose says "Settings ▸ Q65", "MSK144", "JT65", never "q65". Comparing a raw
  // caller string against a lowercase id silently returned undefined for every mode written the
  // way a ham writes it, which is precisely the dead end this module exists to prevent.
  // An alias is keyed by its slug, and prose writes the name ("Callbook cache"), so try both.
  const resolved = norm(SECTION_ALIASES[norm(id)] ?? SECTION_ALIASES[sectionSlug(id)] ?? id)
  return SETTINGS_SECTIONS.find((s) => s.id === resolved)
}

/** A section by its id, an old name, its label or its label's slug. */
const sectionNamed = (name: string): SettingsSectionDef | undefined =>
  sectionById(name) ?? SETTINGS_SECTIONS.find((s) => norm(s.label) === norm(name) || sectionSlug(s.label) === norm(name))

export function sectionsForTab(tab: SettingsTabId): SettingsSectionDef[] {
  return SETTINGS_SECTIONS.filter((s) => s.tab === tab)
}

/**
 * Resolve a human or legacy reference into a landing place.
 *
 * Accepts, in order of precision: a section id (`'audio'`), a tab id (`'radio'`), a tab LABEL
 * (`'Logging & Connectors'`), a legacy tab name (`'Logbook & QSL'`), or a path
 * (`'Radio ▸ Audio'`, `'Settings > Modes > CW'`). Returns `null` only when nothing matches,
 * so a caller can fall back to opening Settings plainly rather than doing nothing.
 *
 * A stale pointer MUST degrade to a landing, never to a dead end — that is the whole reason
 * the alias tables exist.
 */
/** `target` with the group of its section (or, with no section, of its tab's sections) that `words`
 *  names, if any: "JS8 ▸ Lists and marks" lands on that card. */
function withGroup(target: SettingsTarget, words: string | undefined): SettingsTarget {
  if (!words) return target
  const pool = target.section ? SETTINGS_SECTIONS.filter((s) => s.id === target.section) : sectionsForTab(target.tab)
  for (const s of pool) {
    const g = s.groups?.find((x) => norm(x.label) === norm(words) || x.id === norm(words) || x.id === `${s.id}--${sectionSlug(words)}`)
    if (g) return { tab: s.tab, section: s.id, group: g.id }
  }
  return target
}

export function resolveTarget(raw: string): SettingsTarget | null {
  if (!raw) return null
  // A group by its own id ("js8--lists-and-marks").
  for (const s of SETTINGS_SECTIONS) {
    const g = s.groups?.find((x) => x.id === norm(raw))
    if (g) return { tab: s.tab, section: s.id, group: g.id }
  }
  // Strip a leading "Settings" and split on the separators the app and docs actually use.
  const parts = raw
    .split(/[▸>›»→]|->/)
    .map((p) => p.trim())
    .filter((p) => p && norm(p) !== 'settings')
  if (!parts.length) return null

  // Walk right-to-left: the most specific trailing part wins, so "Radio ▸ Audio" lands on the
  // Audio section rather than merely the Radio tab.
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]
    // A name right after a section that has a group of that name is the group ("Features ▸ Propagation"),
    // even where a section somewhere else has the same name.
    const within = i > 0 ? sectionNamed(parts[i - 1]) : undefined
    if (within) {
      const at = withGroup({ tab: within.tab, section: within.id }, p)
      if (at.group) return at
    }
    // …and a group of a section since split lands where that part went.
    const moved = i > 0 ? sectionById(`${sectionSlug(parts[i - 1])}--${sectionSlug(p)}`) : undefined
    if (moved) return { tab: moved.tab, section: moved.id }
    const section = sectionNamed(p)
    if (section) return withGroup({ tab: section.tab, section: section.id }, parts[i + 1])
  }
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const tab = SETTINGS_TABS.find((t) => t.id === norm(p) || norm(t.label) === norm(p))
    if (tab) {
      // A tab matched; see whether a later part names one of ITS sections.
      const rest = parts.slice(i + 1)
      for (const r of rest) {
        const sec = sectionsForTab(tab.id).find(
          (s) => norm(s.label) === norm(r) || s.id === norm(r),
        )
        if (sec) return withGroup({ tab: tab.id, section: sec.id }, rest[rest.indexOf(r) + 1])
      }
      return withGroup({ tab: tab.id }, rest[0])
    }
    const alias = TAB_ALIASES[norm(p)]
    if (alias) {
      // A legacy name may ALSO be a live section id (e.g. "Audio", "CW") — prefer the section
      // so the operator lands on the control, not merely the page that now contains it.
      const sec = SETTINGS_SECTIONS.find((s) => norm(s.label) === norm(p) || s.id === norm(p))
      return sec ? { tab: sec.tab, section: sec.id } : { tab: alias }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Search — 0.17's item B6, three batches late.
//
// The audit that produced the 0.17 plan called 230 controls without search
// "disqualifying"; it is 280-odd now. Two prior reorganisations shipped instead, and each
// decayed, because rearranging is a way of hoping the operator guesses the same shape you did,
// while search lets them say what they want in their own words.
//
// ⚠️ IT SEARCHES `keywords`, NOT JUST LABELS, AND THAT IS THE WHOLE POINT. Every persona
// walkthrough found the vocabulary operators actually type lives in HINT text, not in headings:
// nothing in "Rig & CAT" or "Audio" contains "COM port" or "sound card", and issue #62 was an
// operator who could not find a toggle that had already shipped. The keyword lists exist to carry
// those words, and `registry.test.ts` refuses a keyword that merely repeats its own label.
// ---------------------------------------------------------------------------

export interface SettingsHit {
  section: SettingsSectionDef
  /** A named group of the section the query names (its card), when the hit is the group's. */
  group?: SettingsGroupDef
  /** What actually matched — the UI shows it so a result never looks arbitrary ("Audio —
   * matched 'sound card'"). */
  matched: string
  /** Higher is better. Only the ordering matters; the numbers are not an API. */
  score: number
}

/** Lowercase, with punctuation reduced to single spaces — the form used for word splitting. */
const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Lowercase with punctuation REMOVED, so a hyphen the operator did or did not type stops
 * mattering: `wsjt-x` ⇄ `wsjtx`, `ci-v` ⇄ `civ`, `pl-tone` ⇄ `pl tone`.
 *
 * ⚠️ BOTH FORMS ARE NEEDED, and the first version of this shipped only the space form while its
 * comment claimed this behaviour. `fold('wsjt-x')` is `'wsjt x'`, which does NOT contain
 * `'wsjtx'` — so the hyphen-insensitivity was a comment, not a feature. The test that was
 * supposed to cover it passed anyway, because both spellings happened to be listed as keywords;
 * it proved nothing until a deliberately-broken `fold` failed to break it. */
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * Rank the settings sections against what the operator typed.
 *
 * Scoring, highest first: an exact label; a label that starts with the query; an exact keyword;
 * a keyword that starts with the query; a label containing it; a keyword containing it. A
 * multi-word query must match every word somewhere in the section (label, id or keywords), so
 * "audio device" finds Audio while "audio contest" finds nothing rather than both.
 *
 * Returns `[]` for a blank query — the caller shows nothing rather than the whole panel.
 */
export function searchSettings(query: string, limit = 8): SettingsHit[] {
  const q = fold(query)
  if (!q) return []
  const words = q.split(' ').filter(Boolean)

  const hits: SettingsHit[] = []
  for (const section of SETTINGS_SECTIONS) {
    const label = fold(section.label)
    const id = fold(section.id)
    const keywords = section.keywords.map((k) => ({ raw: k, folded: fold(k), squashed: squash(k) }))
    const labelSquashed = squash(section.label)
    const qs = squash(query)
    // Every word must land somewhere, or a two-word query would match on its weakest half.
    const everyWordLands = words.every(
      (w) =>
        label.includes(w) ||
        id.includes(w) ||
        labelSquashed.includes(squash(w)) ||
        keywords.some((k) => k.folded.includes(w) || k.squashed.includes(squash(w))),
    )
    if (!everyWordLands) continue

    let score = 0
    let matched = section.label
    if (label === q) score = 100
    else if (label.startsWith(q)) score = 90
    else {
      // Each tier checks the spaced form first, then the punctuation-free one, so a query
      // typed with or without the hyphen lands identically.
      const exactKw = keywords.find((k) => k.folded === q || k.squashed === qs)
      const prefixKw = keywords.find((k) => k.folded.startsWith(q) || k.squashed.startsWith(qs))
      const containsKw = keywords.find((k) => k.folded.includes(q) || k.squashed.includes(qs))
      if (exactKw) {
        score = 80
        matched = exactKw.raw
      } else if (label.includes(q) || labelSquashed.includes(qs)) score = 70
      else if (prefixKw) {
        score = 60
        matched = prefixKw.raw
      } else if (containsKw) {
        score = 50
        matched = containsKw.raw
      } else {
        // Only the all-words-land path got us here — name the keyword carrying the first word
        // so the row still explains itself.
        score = 40
        matched = keywords.find((k) => k.folded.includes(words[0]))?.raw ?? section.label
      }
    }
    // A first-hour setting outranks a tie, and something buried in a disclosure is nudged UP:
    // being hard to see by eye is precisely why someone is searching for it.
    if (section.neededInHourOne) score += 3
    if (section.advanced) score += 2
    hits.push({ section, matched, score })
  }

  // The named groups, by their labels: "Lists and marks" lands on JS8's card. A group ranks under a
  // section of the same words (a section's exact label scores 100, a group's 85), and only on its
  // own label, never on its section's keywords (the section's own hit carries those).
  for (const section of SETTINGS_SECTIONS) {
    for (const group of section.groups ?? []) {
      const label = fold(group.label)
      const labelSquashed = squash(group.label)
      const qs = squash(query)
      let score = 0
      if (label === q || labelSquashed === qs) score = 85
      else if (label.startsWith(q)) score = 75
      else if (label.includes(q) || labelSquashed.includes(qs)) score = 55
      else continue
      hits.push({ section, group, matched: group.label, score })
    }
  }
  return hits
    .sort((a, b) => b.score - a.score || (a.group?.label ?? a.section.label).localeCompare(b.group?.label ?? b.section.label))
    .slice(0, limit)
}
