/** THE PANEL-SIDE SETTINGS WRITER — the only way code a board can place may write the station's settings.
 *
 * The settings record holds the transmit path's own keys: the licence class the transmit gate reads, the
 * watchdog, the PTT method, the power limits, the beacon, the JS8 auto-reply, the macros. A panel (a
 * registered widget, or anything it imports) must not be able to write one, whatever it is called and
 * wherever a board puts it. So a panel cannot import the settings seam (settings/patch) or the api module's
 * `setSettings` at all: features/widgets/txSeam.test.ts walks every module a panel can reach and fails on
 * either. It may import THIS module, which writes only the keys listed below.
 *
 * WHAT IT GUARANTEES
 *   · AN ALLOW-LIST, BY TYPE AND AT RUN TIME. `PANEL_SETTINGS_KEYS` is the closed list of keys a panel may
 *     write. A patch that names another key does not compile, and one that reaches here anyway (a cast, a
 *     spread of something wider) has that key DROPPED and reported before anything is saved: the write never
 *     carries it.
 *   · NOTHING ELSE RIDES ALONG. The write goes through the patch seam (read the settings the backend holds
 *     now, apply the listed keys, save), so every key not named keeps the backend's own value.
 *   · A NEW KEY IS A VISIBLE CHANGE HERE. Adding one is a one-line edit to this file, which is read for
 *     transmit safety; panelSettings.test.ts holds the list apart from the transmit path's keys by name.
 *
 * What is on the list today: the satellite Doppler switch, which the Satellites view's readiness rail turns
 * back ON in place (it steers the rig for a pass; it keys nothing); and "my bands", the list of bands the
 * station has hidden from its band buttons, band menus and band filters, and the list of bands it added to
 * its band buttons and band filters (features/myBands: display only, nothing the licence gate or the
 * transmit path reads).
 */
import { patchSettings } from './patch'
import type { AppSnapshot, Settings } from '../types'

/** The settings keys a panel may write (see the header). */
export const PANEL_SETTINGS_KEYS = ['satDopplerOff', 'hiddenBands', 'addedBands'] as const satisfies readonly (keyof Settings)[]
export type PanelSettingsKey = (typeof PANEL_SETTINGS_KEYS)[number]
export type PanelSettingsPatch = Partial<Pick<Settings, PanelSettingsKey>>

/** A patch with every key off the allow-list taken out, and the keys that were. */
export function panelSettingsOnly(patch: object): { kept: PanelSettingsPatch; refused: string[] } {
  const kept: Record<string, unknown> = {}
  const refused: string[] = []
  for (const [k, v] of Object.entries(patch)) {
    if ((PANEL_SETTINGS_KEYS as readonly string[]).includes(k)) kept[k] = v
    else refused.push(k)
  }
  return { kept: kept as PanelSettingsPatch, refused }
}

/** Save `edit`'s keys over the settings the backend holds now: the allow-listed ones, and no other. */
export function patchPanelSettings(edit: (current: Settings) => PanelSettingsPatch): Promise<AppSnapshot> {
  return patchSettings((current) => {
    const { kept, refused } = panelSettingsOnly(edit(current))
    if (refused.length > 0) console.error(`a panel tried to write settings it may not: ${refused.join(', ')} (settings/panelSettings)`)
    return kept
  })
}
