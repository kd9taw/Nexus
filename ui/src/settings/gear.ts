// THE GEAR: where the button in the shell's second row opens Settings, per screen. One pure table, so
// every screen's answer is tested in node (gear.test.ts) and no screen's landing is a prop someone
// forgot to pass.
//
// An answer is a SECTION ID, the stable public name every deep link uses (registry.ts header): the
// section lands on whichever tab holds it, so a later regroup moves the landing with it. `null` opens
// Settings plainly (its first tab), for a screen whose settings have no section of their own.
//
// On FT the answer follows the mode tier: an operator on Q65 wants Q65's settings, not FT8's. The
// gear opens a screen and sends nothing to the radio.
import type { View } from '../features/registry'
import type { Tier } from '../types'
import { t } from '../i18n'
import { SETTINGS_TABS, resolveTarget, type SettingsTabId } from './registry'

/** FT's tiers that have a section of their own; every other tier is FT8 and FT4's. */
const TIER_HOME: Partial<Record<Tier, string>> = {
  WSPR: 'beacons-wspr-fst4w',
  FST4W: 'beacons-wspr-fst4w',
  JT65: 'jt65',
  MSK144: 'msk144',
  FST4: 'fst4',
  Q65: 'q65',
  JS8: 'js8',
}

/** Each screen's settings, where the screen's own Settings links already go. */
const VIEW_HOME: Partial<Record<View, string>> = {
  // Tempo's four settings live with the quick replies (it has no tab of its own).
  chat: 'quick-reply-macros',
  phone: 'phone',
  cw: 'cw',
  rtty: 'rtty',
  psk: 'psk',
  // JTTY's one setting is in PSK's section.
  jtty: 'psk',
  js8: 'js8',
  sstv: 'sstv',
  aprs: 'aprs',
  sats: 'satellite-doppler',
  logbook: 'logbook-display',
  spots: 'alerts',
  needed: 'pounce',
  fieldDay: 'contest-pick',
  // Awards and Repeaters: their accounts and tokens, where their own links go.
  awards: 'confirmations',
  program: 'confirmations',
}

/** The section the gear opens on `view` (FT: on `tier`), or null for Settings plainly. */
export function settingsHomeFor(view: View, tier: Tier): string | null {
  if (view === 'operate') return TIER_HOME[tier] ?? 'digital-ft8-ft4'
  return VIEW_HOME[view] ?? null
}

/** The gear's name and tooltip: the tab it opens ("FT8 and FT4 settings"), or "Settings". */
export function gearLabel(section: string | null): string {
  const tab = section ? SETTINGS_TABS.find((x) => x.id === resolveTarget(section)?.tab) : undefined
  if (!tab) return t('shell.gear.plain')
  return t('shell.gear.tab', { tab: TAB_NAME[tab.id]?.() ?? tab.label })
}

/** The tabs whose names are translated, as the Settings panel draws them; a mode tab's name (JS8,
 *  Phone…) is the same word in every language and comes from the registry. */
const TAB_NAME: Partial<Record<SettingsTabId, () => string>> = {
  station: () => t('settings.tabs.station'),
  microphone: () => t('settings.tabs.microphone'),
  radio: () => t('settings.tabs.radio'),
  power: () => t('settings.tabs.power'),
  antenna: () => t('settings.tabs.antenna'),
  ft: () => t('settings.tabs.ft'),
  keyboard: () => t('settings.tabs.keyboard'),
  weaksignal: () => t('settings.tabs.weaksignal'),
  satellites: () => t('settings.tabs.satellites'),
  contesting: () => t('settings.tabs.contesting'),
  logbook: () => t('settings.tabs.logbook'),
  uploads: () => t('settings.tabs.uploads'),
  spots: () => t('settings.tabs.spots'),
  programs: () => t('settings.tabs.programs'),
  remote: () => t('settings.tabs.remote'),
  appearance: () => t('settings.tabs.appearance'),
  maps: () => t('settings.tabs.maps'),
  app: () => t('settings.tabs.app'),
}
