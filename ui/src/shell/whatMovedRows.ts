// WHERE THINGS WENT — the table of the welcome screen (Welcome.tsx): one row per move an operator who
// knew the previous layout meets, each with where the thing was and where it is now, grouped by the
// screen the operator is looking at.
//
// What it guarantees:
//   · EVERY MOVE HAS A ROW. The redesign's moves ledger (ui/census/ledger.json) records each control
//     that changed place; whatMovedRows.ledger.test.ts holds every reason in it to a row here, or to a
//     stated reason it needs none, so a control moved later without a row is a red test.
//   · A CONTROL IS NAMED AS IT READS ON SCREEN, in every language: a row's sentence takes the control's
//     own catalogue word (`words`), never a second translation of it.
//   · THE KEYBOARD CHANGE IS FIRST IN ITS GROUP: Ctrl+1 to Ctrl+6 is the one move that sends something.
import { t, type MessageKey } from '../i18n'
import type { View } from '../features/registry'

export type MovedGroupId = 'frame' | 'ops' | 'ft' | 'voice' | 'settings' | 'other'

export interface MovedRow {
  id: string
  group: MovedGroupId
  /** What moved. */
  whatKey: MessageKey
  /** Where it was, and where it is now. */
  fromKey: MessageKey
  toKey: MessageKey
  /** The on-screen words the row's sentences name, by placeholder. */
  words?: () => Record<string, string>
}

const settingsWord = () => ({ settings: t('nav.settings.label') })

/** The groups, in the order they are listed when no screen is put first. */
export const MOVED_GROUPS: readonly { id: MovedGroupId; label: () => string }[] = [
  { id: 'frame', label: () => t('frame.welcome.group.frame') },
  { id: 'ops', label: () => t('frame.welcome.group.ops') },
  { id: 'ft', label: () => t('frame.welcome.group.ft') },
  { id: 'voice', label: () => t('frame.welcome.group.voice') },
  { id: 'settings', label: () => t('frame.welcome.group.settings', { settings: t('nav.settings.label'), dashboard: t('dashRail.title') }) },
  { id: 'other', label: () => t('frame.welcome.group.other') },
]

/** Every move, in the order its group lists it. */
export const MOVED_ROWS: readonly MovedRow[] = [
  // ── the frame ──
  { id: 'nav', group: 'frame', whatKey: 'frame.moved.nav.what', fromKey: 'frame.moved.nav.from', toKey: 'frame.moved.nav.to' },
  { id: 'now', group: 'frame', whatKey: 'frame.moved.now.what', fromKey: 'frame.moved.now.from', toKey: 'frame.moved.now.to' },
  { id: 'badge', group: 'frame', whatKey: 'frame.moved.badge.what', fromKey: 'frame.moved.badge.from', toKey: 'frame.moved.badge.to' },
  { id: 'help', group: 'frame', whatKey: 'frame.moved.help.what', fromKey: 'frame.moved.help.from', toKey: 'frame.moved.help.to' },
  { id: 'timing', group: 'frame', whatKey: 'frame.moved.timing.what', fromKey: 'frame.moved.help.from', toKey: 'frame.moved.help.to' },
  // ── every operating screen ──
  { id: 'strip', group: 'ops', whatKey: 'frame.moved.strip.what', fromKey: 'frame.moved.strip.from', toKey: 'frame.moved.strip.to' },
  { id: 'tx', group: 'ops', whatKey: 'frame.moved.tx.what', fromKey: 'frame.moved.tx.from', toKey: 'frame.moved.tx.to' },
  {
    id: 'ritxit',
    group: 'ops',
    whatKey: 'frame.moved.ritxit.what',
    fromKey: 'frame.moved.ritxit.from',
    toKey: 'frame.moved.ritxit.to',
    words: () => ({ more: t('radioLine.more.label') }),
  },
  // ── FT8 and FT4 ──
  // FT's keyboard took Ctrl+1–6 (WSJT-X's Tx rows), so the memory recall moved to Ctrl+Shift. First:
  // it is the one move that sends something.
  { id: 'memKeys', group: 'ft', whatKey: 'frame.moved.memKeys.what', fromKey: 'frame.moved.memKeys.from', toKey: 'frame.moved.memKeys.to' },
  {
    id: 'tiers',
    group: 'ft',
    whatKey: 'frame.moved.tiers.what',
    fromKey: 'frame.moved.ft.from',
    toKey: 'frame.moved.tiers.to',
    words: () => ({ moreModes: t('radioLine.moreModes.label') }),
  },
  { id: 'txcycle', group: 'ft', whatKey: 'frame.moved.txcycle.what', fromKey: 'frame.moved.help.from', toKey: 'frame.moved.txcycle.to' },
  { id: 'txrows', group: 'ft', whatKey: 'frame.moved.txrows.what', fromKey: 'frame.moved.txrows.from', toKey: 'frame.moved.txrows.to' },
  {
    id: 'radioTools',
    group: 'ft',
    whatKey: 'frame.moved.radioTools.what',
    fromKey: 'frame.moved.radioTools.from',
    toKey: 'frame.moved.radioTools.to',
    words: () => ({ radio: t('radioLine.radio.label') }),
  },
  // ── Phone and CW ──
  {
    id: 'arrangement',
    group: 'voice',
    whatKey: 'frame.moved.arrangement.what',
    fromKey: 'frame.moved.arrangement.from',
    toKey: 'frame.moved.arrangement.to',
    words: () => ({ console: t('radio.arrangement.console.label'), strip: t('radio.arrangement.strip.label') }),
  },
  { id: 'bandact', group: 'voice', whatKey: 'frame.moved.bandact.what', fromKey: 'frame.moved.bandact.from', toKey: 'frame.moved.bandact.to' },
  // ── Settings and the Dashboard ──
  { id: 'tabs', group: 'settings', whatKey: 'frame.moved.tabs.what', fromKey: 'frame.moved.tabs.from', toKey: 'frame.moved.tabs.to', words: settingsWord },
  {
    id: 'pages',
    group: 'settings',
    whatKey: 'frame.moved.pages.what',
    fromKey: 'frame.moved.pages.from',
    toKey: 'frame.moved.pages.to',
    words: () => ({ ...settingsWord(), home: t('settings.tabs.home'), antenna: t('settings.tabs.antenna'), power: t('settings.tabs.power'), uploads: t('settings.tabs.uploads') }),
  },
  {
    id: 'digital',
    group: 'settings',
    whatKey: 'frame.moved.digital.what',
    fromKey: 'frame.moved.digital.from',
    toKey: 'frame.moved.digital.to',
    words: () => ({ ...settingsWord(), weak: t('settings.tabs.weaksignal'), keyboard: t('settings.tabs.keyboard') }),
  },
  { id: 'dash', group: 'settings', whatKey: 'dashRail.title', fromKey: 'frame.moved.dash.from', toKey: 'frame.moved.dash.to' },
  // ── the other screens ──
  { id: 'conditions', group: 'other', whatKey: 'nav.connect.label', fromKey: 'frame.moved.conditions.from', toKey: 'frame.moved.conditions.to' },
  {
    id: 'logtools',
    group: 'other',
    whatKey: 'frame.moved.logtools.what',
    fromKey: 'frame.moved.logtools.from',
    toKey: 'frame.moved.logtools.to',
    words: () => ({
      logbook: t('nav.logbook.label'),
      imp: t('logbook.group.import'),
      exp: t('logbook.group.export'),
      sync: t('logbook.group.sync'),
      tools: t('logbook.group.tools'),
      upload: t('logbook.lotw.upload.label'),
      logQso: t('logbook.form.open'),
    }),
  },
  // Satellites is an area of its own once a satellite is starred (shell/areas.ts); its word is the section's.
  { id: 'sats', group: 'other', whatKey: 'nav.sats.label', fromKey: 'frame.moved.sats.from', toKey: 'frame.moved.sats.to' },
  { id: 'sked', group: 'other', whatKey: 'sat.sked.head', fromKey: 'frame.moved.sked.from', toKey: 'frame.moved.sked.to' },
  { id: 'dxped', group: 'other', whatKey: 'frame.moved.dxped.what', fromKey: 'frame.moved.dxped.from', toKey: 'frame.moved.dxped.to' },
  {
    id: 'beacon',
    group: 'other',
    whatKey: 'frame.moved.beacon.what',
    fromKey: 'frame.moved.beacon.from',
    toKey: 'frame.moved.beacon.to',
    words: () => ({ edit: t('aprs.dock.edit.label') }),
  },
]

/** The group that speaks of the screen `view` is, or null where none does more than another. */
export function groupOfScreen(view: View | undefined): MovedGroupId | null {
  switch (view) {
    case 'operate':
      return 'ft'
    case 'phone':
    case 'cw':
      return 'voice'
    case 'rtty':
    case 'psk':
    case 'jtty':
    case 'sstv':
    case 'aprs':
    case 'js8':
    case 'chat':
      return 'ops'
    case 'settings':
      return 'settings'
    case 'connect':
    case 'logbook':
    case 'sats':
    case 'dxped':
      return 'other'
    default:
      return null
  }
}

/** The groups as listed: the screen's own first, the rest in their order. */
export function groupsInOrder(here: MovedGroupId | null): MovedGroupId[] {
  const all = MOVED_GROUPS.map((g) => g.id)
  return here ? [here, ...all.filter((g) => g !== here)] : all
}
