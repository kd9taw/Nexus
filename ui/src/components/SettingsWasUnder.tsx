// "Was under: Services ▸ Integrations & Feeds": where a page, or one setting, was before Settings was sorted anew. A page
// says it at its head; a setting says it under its help, while that is open. What was where: settings/oldPlaces.ts.
import { createContext, useContext } from 'react'
import { t } from '../i18n'
import type { SettingsTabId } from '../settings/registry'
import { pageWasUnder, sectionWasUnder } from '../settings/oldPlaces'

/** The registry id of the section or fold this is drawn in; null outside one. */
export const SettingsSectionId = createContext<string | null>(null)

export function PageWasUnder({ page }: { page: SettingsTabId }) {
  const names = pageWasUnder(page)
  if (names.length === 0) return null
  return <p className="settings-was">{t('settings.wasUnder', { places: names.join(', ') })}</p>
}

/** `help`: the help text it stands under, by its name. */
export function HelpWasUnder({ help }: { help?: string }) {
  const section = useContext(SettingsSectionId)
  const place = section && sectionWasUnder(section, help)
  return place ? <span className="settings-hint settings-was">{t('settings.wasUnder', { places: place })}</span> : null
}
