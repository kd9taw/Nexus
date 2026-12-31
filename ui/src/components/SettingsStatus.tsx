// THE STATUS COLUMN'S SLOT (the redesign's Settings step): a tab's live read-outs (Radio's Setup health
// with its Test CAT and Prove TX, the receive level; Uploads and lookups' Connections) stand in the status column
// from lg, and where they always stood below it. ONE slot, so each read-out is drawn exactly once at
// every size: into the column when the panel has one, in place when it does not. Same component, same
// handlers, either way: moving it changes where it is drawn, never what it does.
import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SettingsPageContext } from './SettingsSection'

/** The status column's element while the panel draws one (lg and wider, on a tab with read-outs). */
export const SettingsStatusPane = createContext<HTMLElement | null>(null)

export function StatusSlot({ children }: { children: ReactNode }) {
  const pane = useContext(SettingsStatusPane)
  // A section in the column is out of the page's own order: without the page it draws where it stands, in the column.
  return pane ? (
    createPortal(<SettingsPageContext.Provider value={null}>{children}</SettingsPageContext.Provider>, pane)
  ) : (
    <>{children}</>
  )
}
