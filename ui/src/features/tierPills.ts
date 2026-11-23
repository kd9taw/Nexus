// THE TIER PILLS — the modes a digital screen can be put in, their tags and their tooltips: one list for
// every place that draws them (the shell's second row, FT's radio line). Moved out of shell/ShellBars
// unchanged.
import type { Tier } from '../types'
import { isRxOnly } from '../types'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'

/** The tier pills in the top bar. Order is deliberate: the two Tempo tiers, then the
 *  production FT modes, then the other WSJT-X modes roughly by how often they get used.
 *  A tier that cannot transmit (`isRxOnly`, the one list mirroring the modes' declared
 *  capability) is marked RX with a receive-only style and tooltip, so that is visible before
 *  the operator tries to call CQ rather than after. The mark is read from that list, never
 *  set per pill: a per-pill flag kept JT65 marked receive-only long after it could transmit.
 *
 *  Where a title points into Settings it names the SECTION, never the tab: a pill is a tier
 *  selector, so these five cannot become deep links, and a tab name in a sentence nobody can
 *  click goes stale the next time the rail is rearranged (this said "Settings ▸ Modes").
 *
 *  The NAMES are the modes' and tiers' own — tokens, and they stay written here. The titles are
 *  prose and resolve through the catalog when the pill renders (a resolved constant would
 *  freeze the first locale loaded). */
/** A pill's tooltip, read where it renders: the pill's own, and its item in the folded menu. */
export const tierTitle = (p: { tier: Tier; titleKey: MessageKey }) => {
  const title = t(p.titleKey)
  return isRxOnly(p.tier) ? `${title}\n${t('topbar.rxOnly.why')}` : title
}
/** A pill's tag: RX on a tier that cannot transmit, else its own. */
export const pillSmall = (p: { tier: Tier; small?: string }) => (isRxOnly(p.tier) ? 'RX' : p.small)

export const TIER_PILLS: {
  tier: Tier
  small?: string
  name: string
  titleKey: MessageKey
}[] = [
  { tier: 'TempoFast', small: 'Tempo', name: 'Fast', titleKey: 'topbar.tier.tempoFast.title' },
  { tier: 'TempoDeep', small: 'Tempo', name: 'Deep', titleKey: 'topbar.tier.tempoDeep.title' },
  { tier: 'FT4', name: 'FT4', titleKey: 'topbar.tier.ft4.title' },
  { tier: 'FT8', name: 'FT8', titleKey: 'topbar.tier.ft8.title' },
  { tier: 'FT2', name: 'FT2', titleKey: 'topbar.tier.ft2.title' },
  { tier: 'WSPR', name: 'WSPR', small: 'BCN', titleKey: 'topbar.tier.wspr.title' },
  { tier: 'Q65', name: 'Q65', titleKey: 'topbar.tier.q65.title' },
  { tier: 'MSK144', name: 'MSK144', titleKey: 'topbar.tier.msk144.title' },
  { tier: 'JT65', name: 'JT65', titleKey: 'topbar.tier.jt65.title' },
  { tier: 'FST4', name: 'FST4', titleKey: 'topbar.tier.fst4.title' },
  { tier: 'FST4W', name: 'FST4W', small: 'BCN', titleKey: 'topbar.tier.fst4w.title' },
]
