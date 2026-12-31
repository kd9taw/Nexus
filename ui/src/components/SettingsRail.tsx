// SETTINGS' LEFT SIDE: the list of pages, and at its foot what stands on every page ("What I changed", "Always show help").
// On a phone there is no room beside the page: there the whole of it waits behind "All settings", above the page, and takes
// the page's place until one is picked. Which of the two is drawn is the style sheet's, by the viewport tier; the button
// and what it opens are always here, so turning a phone on its side loses nothing.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'

export function SettingsRail({ here, children }: { /** The open page's name. */ here: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  // The keys go where the operator is sent: into the list as it opens, back to the button as it shuts.
  useLayoutEffect(() => {
    if (!moved.current) return
    moved.current = false
    if (open) rail.current?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]')?.focus({ preventScroll: true })
    else button.current?.focus({ preventScroll: true })
  }, [open])
  const show = (to: boolean) => {
    moved.current = true
    setOpen(to)
  }
  return (
    <>
      <button ref={button} type="button" className="settings-all" aria-expanded={open} aria-controls="settings-rail" onClick={() => show(!open)}>
        <span className="settings-all-name">{t('settings.list.all')}</span>
        <span className="settings-all-here">{here}</span>
      </button>
      <div
        ref={rail}
        id="settings-rail"
        className="settings-rail"
        data-open={open ? '' : undefined}
        onClick={(e) => {
          // A page picked, not walked to with the arrows: the list has done its work.
          if (open && (e.target as Element).closest('.settings-tab')) show(false)
        }}
      >
        {children}
      </div>
    </>
  )
}
