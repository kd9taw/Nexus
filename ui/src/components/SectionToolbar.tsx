// THE SECTION TOOLBAR — the Logbook's toolbar, lifted so every section's table carries the same one: finding
// on the left (the search box, the filter button and its chips), the section's work on the right, and the
// open tray on a line of its own under the button that opened it.
//
// WHAT IT GUARANTEES
//   · ONE TOOLBAR, ONE DOM. The Logbook draws its toolbar through this component, and the markup is the one
//     it always had (`.log-toolbar` › `.log-searchbar` + `.log-actions`; a tray is `.log-tray`), so the
//     Logbook's sheet (components/Logbook.css) still reaches every part of it and the Logbook does not change.
//   · A SECTION NAMES ITSELF ON IT. A section's toolbar (`className="section-toolbar"`, styled by
//     components/sections.css) leads with the section's title, its count and its hint (`title`), then the
//     finding half and the work half. The Logbook names itself on its summary line instead and passes none.
//   · A TRAY CLOSES ON ESC, and its opener takes the focus back (`onClose` does that): Esc in a tray never
//     reaches the window's own Esc.
//   · NOTHING HERE SIZES A PANE OR TRANSMITS. It is a line of a table's head; what the buttons do is the
//     section's own handlers, passed in unchanged.
import type { ReactNode } from 'react'
import './sections.css'

export function SectionToolbar({
  title,
  find,
  work,
  className,
}: {
  /** The section's name, count and hint, ahead of the finding half (a section's toolbar only). */
  title?: ReactNode
  /** The finding half: search, filter, the chips beside them. */
  find: ReactNode
  /** The work half: the section's tools, each tray right after its own button, Pop out last. */
  work: ReactNode
  /** A section's toolbar says so (`section-toolbar`); the Logbook passes nothing. */
  className?: string
}) {
  return (
    <div className={className ? `log-toolbar ${className}` : 'log-toolbar'}>
      {title != null && <div className="section-title">{title}</div>}
      <div className="log-searchbar">{find}</div>
      <div className="log-actions">{work}</div>
    </div>
  )
}

/** A toolbar group's tray: a named group of the buttons it opened, which closes on Esc. It stands right after
 *  its own button, so Tab runs from the button into the tray; the sheet draws it on a line of its own. */
export function SectionTray({ id, label, onClose, children }: { id: string; label: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      id={id}
      className="log-tray"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onClose()
      }}
    >
      {children}
    </div>
  )
}
