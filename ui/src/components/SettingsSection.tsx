// ONE SECTION OF SETTINGS, drawn where the registry says.
//
// A section's page and its place on that page are data (`settings/registry.ts`), not the shape of the
// panel's code: this asks the registry which page the section is on, draws nothing while another page is
// open, and otherwise draws into that section's own slot. The slots (`SettingsSlots`) are always there,
// one per section in the registry's order, and take no room of their own, so moving a section to another
// page, or up its page, is an edit to the registry and nothing else.
//
// OUTSIDE THE PANEL (a section drawn alone, in a test or a wizard) there is no page: it draws in place.
import { createContext, useContext, type HTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SETTINGS_SECTIONS, sectionById } from '../settings/registry'
import { SettingsSectionId } from './SettingsWasUnder'

export interface SettingsPage {
  /** The open page's tab id. */
  tab: string
  /** The element holding the slots; null until it is on the page. */
  slots: HTMLElement | null
}

/** The head's place; no section has this id. */
const HEAD = 'page-head'

export const SettingsPageContext = createContext<SettingsPage | null>(null)

/** The places the open page's sections are drawn in: every top-level section's, in the registry's order,
 *  after the page's own head. */
export function SettingsSlots() {
  return (
    <>
      <div className="settings-slot" data-slot={HEAD} />
      {SETTINGS_SECTIONS.filter((s) => !s.parent).map((s) => (
        <div key={s.id} className="settings-slot" data-slot={s.id} />
      ))}
    </>
  )
}

/** What stands above every section of a page and is no section: which radio is being edited, Setup health. */
export function SettingsPageHead({ children }: { children: ReactNode }) {
  const slot = useContext(SettingsPageContext)?.slots?.querySelector(`:scope > [data-slot="${HEAD}"]`)
  return slot ? createPortal(children, slot) : null
}

interface Props extends HTMLAttributes<HTMLFieldSetElement> {
  /** The registry's id. The element's own is `settings-<id>`, the anchor of every link to it. */
  id: string
  children: ReactNode
}

export function SettingsSection({ id, children, ...rest }: Props) {
  const page = useContext(SettingsPageContext)
  const def = sectionById(id)
  if (page && def?.tab !== page.tab) return null
  const box = (
    <fieldset className="settings-section" id={`settings-${id}`} {...rest}>
      <SettingsSectionId.Provider value={id}>{children}</SettingsSectionId.Provider>
    </fieldset>
  )
  // A nested section stands inside its parent, which has the slot.
  if (!page || def?.parent) return box
  const slot = page.slots?.querySelector(`:scope > [data-slot="${id}"]`)
  return slot ? createPortal(box, slot) : null
}
