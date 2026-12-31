// WHERE THINGS WERE. The Settings of eighteen pages, by the names an operator remembers: each page and section, and the
// sections that hold it now. Read by the search ("Services was a page of the old Settings. It is now in: …") and by the
// "Was under" lines. Which page a section is on today is the registry's to say, so a section that moves again takes
// its old names with it. An old name is a catalogue entry, so it is known in every language Nexus speaks.
//
// `registry.oldNames.test.ts` holds this against the names the eighteen pages had.
import { textInEveryLocale, t, type MessageKey } from '../i18n'
import { sectionById, type SettingsTabId } from './registry'

/** A name in the catalogue, or one that is the same in every language. */
type Name = MessageKey | { name: string }
interface OldPage {
  id: string
  name: Name
  /** Its sections, by the ids they had, each with its name. */
  sections: Record<string, Name>
}

export const OLD_PAGES: readonly OldPage[] = [
  {
    id: 'station',
    name: 'settings.old.station',
    sections: { 'operator-radio': 'settings.station.legend' },
  },
  { id: 'remote', name: 'settings.tabs.remote', sections: { 'remote-access': 'remote.settingsLegend' } },
  {
    id: 'radio',
    name: 'settings.tabs.radio',
    sections: {
      radios: 'settings.radios.legend',
      profiles: 'settings.profiles.legend',
      'rig-control': 'settings.rigControl.legend',
      'rig-advanced': 'settings.rigControl.advanced.title',
      audio: 'settings.audio.legend',
      'headphone-monitor': 'settings.headphoneMonitor.legend',
      'scope-source': 'settings.scopeSource.legend',
      rotator: 'settings.rotator.legend',
      amplifier: 'settings.amplifier.legend',
      'transmit-limits': 'settings.old.transmitLimits',
    },
  },
  {
    id: 'satellites',
    name: 'settings.tabs.satellites',
    sections: {
      'satellite-doppler': 'settings.satelliteDoppler.legend',
      'orbital-elements': 'settings.orbitalElements.legend',
    },
  },
  { id: 'phone', name: { name: 'Phone' }, sections: { phone: 'settings.phone.legend' } },
  { id: 'cw', name: { name: 'CW' }, sections: { cw: 'settings.cw.legend' } },
  {
    id: 'ft',
    name: { name: 'FT8 / FT4' },
    sections: {
      'digital-ft8-ft4': 'settings.digital.legend',
      'quick-reply-macros': 'settings.quickReply.legend',
      'working-frequencies': 'settings.workingFrequencies.legend',
    },
  },
  {
    id: 'weaksignal',
    name: 'settings.old.weaksignal',
    sections: {
      'weak-signal': 'settings.weakSignal.legend',
      jt65: 'settings.jt65.legend',
      msk144: 'settings.msk144.legend',
      'beacons-wspr-fst4w': 'settings.beacons.legend',
      fst4: 'settings.fst4.legend',
      q65: 'settings.q65.legend',
    },
  },
  {
    id: 'keyboard',
    name: 'settings.old.keyboard',
    sections: { rtty: 'settings.rtty.legend', psk: 'settings.psk.legend' },
  },
  { id: 'js8', name: { name: 'JS8' }, sections: { js8: 'settings.js8.legend' } },
  { id: 'sstv', name: { name: 'SSTV' }, sections: { sstv: 'settings.sstv.legend' } },
  { id: 'aprs', name: { name: 'APRS' }, sections: { aprs: 'settings.aprs.legend' } },
  {
    id: 'spots',
    name: 'settings.old.spots',
    sections: {
      pounce: 'settings.pounce.legend',
      alerts: 'settings.alerts.legend',
      'alert-sounds': 'settings.sounds.legend',
    },
  },
  {
    id: 'logbook',
    name: 'settings.tabs.logbook',
    sections: {
      'logbook-display': 'settings.logbookDisplay.legend',
      'log-line': 'settings.logLine.legend',
      'logbook-history': 'settings.logbookHistory.legend',
      'log-copy': 'settings.logCopy.legend',
      callbook: 'settings.callbook.legend',
      'connections-b4': 'settings.b4.legend',
      'lotw-users': 'settings.lotwUsers.legend',
      'callsign-state': 'settings.callsignState.legend',
      'country-file': 'settings.countryFile.legend',
      'iota-list': 'settings.iotaList.legend',
    },
  },
  {
    id: 'services',
    name: 'settings.old.services',
    sections: {
      connections: 'settings.connections.legend',
      'integrations-feeds': 'settings.old.integrations',
      'antenna-gain': 'settings.old.antennaGain',
      dxkeeper: { name: 'DXKeeper (DXLab Suite)' },
      'adif-tcp': 'settings.adifTcp.legend',
      n3fjp: 'settings.n3fjp.legend',
      n1mm: 'settings.n1mm.legend',
      confirmations: 'settings.confirmations.legend',
    },
  },
  {
    id: 'contesting',
    name: 'settings.old.contesting',
    sections: {
      'contest-pick': 'settings.contestPick.legend',
      'field-day': 'settings.fieldDay.legend',
      'contest-station': 'settings.contestStation.legend',
      'contest-category': 'settings.contestCategory.legend',
      'scp-call-history': 'settings.contestAids.legend',
      'contest-keys': 'settings.contestKeys.legend',
      'field-day-identity': 'settings.fdWho.legend',
      'field-day-club': 'settings.fdClub.legend',
      'contest-rules-updates': 'settings.contestRules.legend',
    },
  },
  {
    id: 'appearance',
    name: 'settings.old.appearance',
    sections: {
      workspace: 'settings.workspace.legend',
      theme: 'settings.theme.legend',
      colours: 'settings.colours.legend',
      highlighting: 'signals.list.label',
      'waterfall-scopes': 'settings.waterfallScopes.legend',
      'map-globe': 'settings.mapGlobe.legend',
      windows: 'settings.windows.legend',
      'connect-web': 'settings.connectWeb.legend',
      accessibility: 'settings.old.accessibility',
    },
  },
  {
    id: 'app',
    name: 'settings.old.app',
    sections: {
      features: 'settings.features.legend',
      'app-updates': 'settings.betaUpdates.legend',
      'open-spotting-network': 'osn.settings.legend',
      'start-at-sign-in': 'settings.launchAtLogin.legend',
      'this-computer': 'settings.thisComputer.legend',
      performance: 'settings.performance.legend',
      'data-folder': 'settings.dataFolder.legend',
      'shared-log': 'settings.sharedLog.legend',
      configurations: 'settings.configurations.legend',
    },
  },
]

/** The sections that held several subjects, and the ones that hold them now, the largest part first. Any other section
 *  kept its id. */
export const DIVIDED: Record<string, string[]> = {
  'transmit-limits': ['transmit-limits', 'who-may-transmit', 'rig-sharing', 'tci-share', 'other-logs'],
  'digital-ft8-ft4': ['digital-ft8-ft4', 'transmit-limits', 'power', 'amplifier'],
  'integrations-feeds': ['wsjtx-udp', 'hrd-logging', 'spot-sources', 'propagation', 'antenna-gain', 'fault-logs',
    'qso-recording', 'logbook-display'],
  accessibility: ['screen-reader', 'alert-sounds'],
  radios: ['radios', 'radio-routing'],
  audio: ['audio', 'computer-microphone'],
  'rig-control': ['rig-control', 'rig-more', 'rig-advanced', 'power', 'audio', 'rig-sharing'],
  'rig-advanced': ['rig-advanced', 'rig-sharing', 'fault-logs'],
}

const heirsOf = (oldSection: string): string[] => DIVIDED[oldSection] ?? [oldSection]
const wordsOf = (name: Name): string => (typeof name === 'string' ? t(name) : name.name)
const everyWord = (name: Name): string[] => (typeof name === 'string' ? textInEveryLocale(name) : [name.name])

export interface Heir {
  tab: SettingsTabId
  /** The section to land on: for an old page, the first of that page's sections it holds. */
  section: string
}
/** The pages these old sections stand on now, each once, with the section to land on. */
function heirs(oldSections: readonly string[]): Heir[] {
  const out: Heir[] = []
  for (const id of oldSections.flatMap(heirsOf)) {
    const s = sectionById(id)
    if (s && !out.some((h) => h.tab === s.tab)) out.push({ tab: s.tab, section: s.id })
  }
  return out
}

export interface OldName {
  kind: 'page' | 'section' | 'subject'
  name: string
  now: Heir[]
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

interface Candidate {
  kind: OldName['kind']
  name: Name
  now: () => Heir[]
  /** Whether there is anything to say: not of a page or section that is where it was, under its old name. */
  moved: (now: Heir[]) => boolean
}
const CANDIDATES: readonly Candidate[] = [
  ...OLD_PAGES.map((p): Candidate => ({
    kind: 'page',
    name: p.name,
    now: () => heirs(Object.keys(p.sections)),
    moved: (now) => now.length !== 1 || now[0].tab !== p.id || (typeof p.name === 'string' ? p.name.startsWith('settings.old.') : p.id === 'ft'),
  })),
  // The radio's sound: a page of its own never shipped, and it is the word people look for.
  { kind: 'subject', name: 'settings.tabs.sound', now: () => heirs(['audio']).slice(0, 1), moved: () => true },
  ...OLD_PAGES.flatMap((p) =>
    Object.entries(p.sections).map(([id, name]): Candidate => ({
      kind: 'section',
      name,
      // The radio's sound first and alone under "Audio": the computer's microphone was never looked for there.
      now: () => (id === 'audio' ? heirs([id]).slice(0, 1) : heirs([id])),
      moved: (now) => now.length !== 1 || now[0].tab !== p.id || (typeof name === 'string' && name.startsWith('settings.old.')) || id === 'audio',
    })),
  ),
]

/**
 * What `query` was the name of in the old Settings, in any language, and where that is now. A whole name first, then
 * names that begin with what is typed (three letters of an alphabet, two characters otherwise). At most three.
 */
export function searchOldNames(query: string, limit = 3): OldName[] {
  const q = fold(query)
  if (!q) return []
  const starts = q.length >= (/^[\u3040-\u30ff\u3400-\u9fff]/.test(q) ? 2 : 3)
  const found: { rank: number; hit: OldName }[] = []
  for (const c of CANDIDATES) {
    const words = everyWord(c.name).map(fold)
    const rank = words.includes(q) ? 0 : starts && words.some((w) => w.startsWith(q)) ? 1 : 2
    if (rank === 2) continue
    const now = c.now()
    if (now.length > 0 && c.moved(now)) found.push({ rank, hit: { kind: c.kind, name: wordsOf(c.name), now } })
  }
  // A page and a section of one name say it once: the page's answer.
  return found
    .sort((a, b) => a.rank - b.rank)
    .map((f) => f.hit)
    .filter((h, i, all) => all.findIndex((x) => fold(x.name) === fold(h.name)) === i)
    .slice(0, limit)
}

/** The old pages whose settings stand on `tab` now, by their old names; empty for a page that is new. */
export function pageWasUnder(tab: SettingsTabId): string[] {
  return OLD_PAGES.filter((p) => heirs(Object.keys(p.sections)).some((h) => h.tab === tab)).map((p) => wordsOf(p.name))
}

/** Single settings that stand now in a section that mostly came from elsewhere, by the name of their help. */
const CAME_FROM: Record<string, string> = {
  'settings.integrations.logSpaceWeather.hint': 'integrations-feeds',
  'settings.rigControl.txAudio.hint': 'rig-control',
  'settings.digital.stationPower.hint': 'digital-ft8-ft4',
  'settings.digital.stationPowerWithAmp.hint': 'digital-ft8-ft4',
  'settings.rigControl.rigctldPort.hint': 'rig-advanced',
  'settings.rigControl.sharingPort.hint': 'rig-advanced',
  'settings.accessibility.txRxEarcon.hint': 'accessibility',
  'settings.accessibility.decodeTick.hint': 'accessibility',
  'settings.accessibility.cwTurnSound.hint': 'accessibility',
  'settings.accessibility.logPromptSound.hint': 'accessibility',
}

/** The old place ("Services ▸ Integrations & Feeds") of what `section` holds, or of the one setting in it whose help is
 *  named; null for a section that is new. */
export function sectionWasUnder(section: string, help?: string): string | null {
  const old = (id: string) => OLD_PAGES.find((p) => id in p.sections)
  const from =
    (help && CAME_FROM[help]) || (old(section) ? section : Object.keys(DIVIDED).find((id) => DIVIDED[id].includes(section)))
  const page = from && old(from)
  if (!from || !page) return null
  const under = wordsOf(page.name)
  const name = wordsOf(page.sections[from])
  return under === name ? under : `${under} ▸ ${name}`
}
