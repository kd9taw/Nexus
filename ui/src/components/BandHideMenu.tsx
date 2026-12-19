// THE BAND'S OWN MENU (#588, "my bands"): right-click a band button or a band chip, press and hold it
// on a touch screen, or press the Menu key or Shift+F10 on it, for "Hide <band>" and "Show all bands".
// The list they edit is the station's (features/myBands.ts); Settings ▸ Station ▸ My bands edits the
// same one.
//
//     const bandMenu = useBandHideMenu(shownBands)   // the bands this surface shows now
//     <button data-band={band} {...bandMenu.on(band, () => pick(band))}>{band}{bandMenu.at(band)}</button>
//
// `on` gives the element its right-click, long press and menu keys, and wraps its own click so that
// the click a long press ends with does not also pick the band. `at` draws the menu's anchor INSIDE
// the element, only while that band's menu is open; the anchor stops every event from inside the
// menu, which React would otherwise bubble out of the portal into the element's own click.
//
// What it guarantees:
//   · THE BAND THE RADIO IS ON IS NEVER HIDDEN: its Hide is disabled and says why. Nor is the LAST
//     band the surface still shows: a grid or a row with no band left has nothing to right-click.
//     A surface left empty anyway (Settings can hide every band it offers) draws `AllBandsHidden`:
//     one line and a Show all bands button.
//   · OPENING IT PICKS NOTHING. The right-click, the long press and the menu keys are the menu's
//     alone. Nothing here tunes, keys or stops anything; a choice writes one display setting.
//   · THE KEYBOARD KEEPS ITS PLACE. On close it goes back to the element; when Hide took that
//     element away, to the one now standing in its place (CallRowMenu's `useMenuFocusReturn`).
//
// ⚠️ Born migrated (i18n/hardcoded-strings.test.ts): every word comes from the catalogs; a band name
// is an invariant token.
import * as RM from '@radix-ui/react-dropdown-menu'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { MenuContent, MenuRoot } from './ui/MenuParts'
import { isMenuKey, useAnchorOverHost, useMenuFocusReturn } from './CallRowMenu'
import { hideBand, showAllBands, useMyBands } from '../features/myBands'
import { pushToast } from '../toast'
import { t } from '../i18n'

/** How long a touch must be held on a band to open its menu. */
export const BAND_LONG_PRESS_MS = 500

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
const failed = () => pushToast(t('settings.save.failed'), 'error')

export interface BandHideMenu {
  /** The element's handlers. `click` is its own click (pick, toggle); absent, it has none. */
  on: (
    band: string,
    click?: () => void,
  ) => {
    onContextMenu: (e: MouseEvent<HTMLElement>) => void
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
    onPointerDown: (e: PointerEvent<HTMLElement>) => void
    onPointerUp: () => void
    onPointerCancel: () => void
    onPointerLeave: () => void
    onClick: (e: MouseEvent<HTMLElement>) => void
  }
  /** The menu for `band`, while it is open; else nothing. Render it inside the band's element. */
  at: (band: string) => ReactNode
}

/** `shownHere`: the bands the surface shows now, so its last one is never hidden from it. */
export function useBandHideMenu(shownHere: readonly string[]): BandHideMenu {
  const [open, setOpen] = useState<string | null>(null)
  const focus = useMenuFocusReturn('[data-band]')
  const timer = useRef<number | null>(null)
  const touching = useRef(false)
  const swallowClick = useRef(false)
  const clear = useCallback(() => {
    if (timer.current != null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])
  useEffect(() => clear, [clear])

  const start = (band: string, el: HTMLElement) => {
    focus.remember(el)
    setOpen(band)
  }
  const close = () => {
    setOpen(null)
    focus.returnFocus()
  }
  const release = () => {
    touching.current = false
    clear()
  }
  /** Not an event that bubbled out of the open menu's portal. */
  const own = (e: { currentTarget: EventTarget; target: EventTarget }) => (e.currentTarget as Node).contains(e.target as Node)

  const on: BandHideMenu['on'] = (band, click) => ({
    onContextMenu: (e) => {
      if (!own(e)) return
      e.preventDefault()
      e.stopPropagation()
      // A touch screen's own long-press menu event: the click that may follow is the press's.
      if (touching.current) swallowClick.current = true
      clear()
      start(band, e.currentTarget)
    },
    onKeyDown: (e) => {
      if (!own(e) || e.defaultPrevented || !isMenuKey(e)) return
      e.preventDefault()
      e.stopPropagation()
      start(band, e.currentTarget)
    },
    onPointerDown: (e) => {
      if (!own(e)) return
      swallowClick.current = false
      if (e.pointerType === 'mouse') return
      touching.current = true
      clear()
      const el = e.currentTarget
      timer.current = window.setTimeout(() => {
        timer.current = null
        swallowClick.current = true
        start(band, el)
      }, BAND_LONG_PRESS_MS)
    },
    onPointerUp: release,
    onPointerCancel: release,
    onPointerLeave: release,
    onClick: (e) => {
      if (!own(e)) return
      if (swallowClick.current) {
        swallowClick.current = false
        return
      }
      click?.()
    },
  })
  const at = (band: string) => (open === band ? <BandHideMenuCard band={band} shownHere={shownHere} onClose={close} /> : null)
  return { on, at }
}

function BandHideMenuCard({ band, shownHere, onClose }: { band: string; shownHere: readonly string[]; onClose: () => void }) {
  const my = useMyBands()
  const onIt = band === my.rigBand
  const last = !shownHere.some((b) => b !== band)
  const why = onIt ? t('myBands.menu.onIt', { band }) : last ? t('myBands.menu.last', { band }) : undefined
  // As tall as the band's own button, so the menu never stands over the point right-clicked (CallRowMenu says why).
  const anchor = useRef<HTMLSpanElement>(null)
  useAnchorOverHost(anchor, (a) => a.closest<HTMLElement>('[data-band]') ?? a.parentElement)
  return (
    <span ref={anchor} className="call-row-menu-anchor" onClick={stop} onDoubleClick={stop} onKeyDown={stop} onContextMenu={stop}>
      <MenuRoot open onOpenChange={(o) => !o && onClose()}>
        {/* The menu is named by this button (Radix points the menu at it), and the fit that keeps the menu clear of the
            stop controls finds the button the same way, so the button carries the menu's name. */}
        <RM.Trigger asChild>
          <span aria-hidden="true" aria-label={t('myBands.menu.aria', { band })} />
        </RM.Trigger>
        <RM.Portal>
          <MenuContent
            className="ui-menu box-menu band-hide-menu"
            aria-label={t('myBands.menu.aria', { band })}
            sideOffset={2}
            align="start"
            collisionPadding={8}
            // The anchor is not focusable; the hook puts the keyboard back on the band.
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            {/* The portal escapes `.app`'s zoom, so the content re-applies it (Menu.tsx's reason). */}
            <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
              <RM.Item
                className="ui-menu-item"
                disabled={why !== undefined}
                title={why}
                onSelect={() => void hideBand(band, shownHere).catch(failed)}
              >
                {why ?? t('myBands.menu.hide', { band })}
              </RM.Item>
              <RM.Item className="ui-menu-item" disabled={my.hidden.length === 0} onSelect={() => void showAllBands().catch(failed)}>
                {t('myBands.menu.showAll')}
              </RM.Item>
            </div>
          </MenuContent>
        </RM.Portal>
      </MenuRoot>
    </span>
  )
}

/** What a band grid or chip row draws when the station has hidden every band it offers: one line,
 *  and a Show all bands button (a real <button>, so the keyboard presses it as the mouse does). */
export function AllBandsHidden() {
  return (
    <span className="band-all-hidden">
      <span>{t('myBands.allHidden')}</span>
      <button type="button" className="settings-linkbtn" onClick={() => void showAllBands().catch(failed)}>
        {t('myBands.menu.showAll')}
      </button>
    </span>
  )
}
