// THE ONE ROOT AND CONTENT EVERY RADIX MENU IN THE APP OPENS THROUGH, and why they are not modal.
//
//   STOP TX MUST WORK ON THE FIRST CLICK, WHATEVER IS OPEN.
//
// A Radix DropdownMenu is `modal` unless told otherwise, and a modal menu locks the page's pointer events
// (`pointer-events: none` on <body>) while it is open: a click anywhere outside it only closes it and reaches
// nothing. With the Help menu open, one click on Stop TX closed the menu and never stopped the transmission
// (measured in real Chrome: halts +0; the same click with the menu not modal: halts +1). Six of the app's
// twelve menus were modal, each by default, so the fix is the default, made here once: a press outside a
// menu closes it AND lands where it was aimed.
//
// `MenuRoot` takes no `modal` prop, so a modal menu cannot be written by passing one, and
// `menu-stop-click.test.tsx` holds every Radix menu in ui/src to these two parts.
//
// What not being modal changes, and what it keeps:
//   · The rest of the page stays live while a menu is open: a press elsewhere closes the menu and does what it
//     does with no menu open (a decode row's double-click calls that station, exactly as it would without one).
//   · The page is not marked aria-hidden behind the menu, nor its scroll locked.
//   · Keyboard: unchanged. Arrows, Home/End, typeahead and submenus are the menu's own and do not depend on
//     modality; Esc closes it.
//   · Focus on close (`MenuContent`): after Esc or a chosen item, the keyboard goes back to the menu's button
//     with `preventScroll` and `scrollIntoView({ block: 'nearest' })` (Radix's own return is a bare `focus()`,
//     which may scroll a shell to bring the button into view); after a press or focus outside, it stays where
//     the operator put it (on Stop TX, say), and so it does wherever anything else has taken it by the time the
//     return runs. A content's own `onCloseAutoFocus` runs first and, by preventing
//     the event, takes the return over, as the ATU and JS8 menus do.
//
// What this does NOT settle: a click reaches Stop TX only where no menu is DRAWN over it. That is stacking, not
// modality. Nothing draws Stop TX through a menu or a dialog (the operator's ruling): where one covers it, Esc or a
// press outside closes it, and Stop TX is there again.
//
// AND EVERY MENU KEEPS CLEAR OF THE STOP CONTROLS: `MenuContent` and `MenuSubContent` lay themselves out round every
// stop control's box (menuClear.ts), so Stop TX is never drawn on a menu's row. `menu-stop-click.test.tsx` holds every
// submenu in ui/src to `MenuSubContent` too.
//
// TWO MENUS OPEN OVER THEM INSTEAD, BY THE OPERATOR'S RULINGS (2026-12-05), both in FT's radio line
// (features/widgets/ft/RadioLine.tsx): the mode menu (More modes ▾) and the band menu (its band picker, FrequencyControl
// → BandMenu, given `overStops` by the radio line alone). "I want to go back to the FT mode dropdown that goes below the
// dropdown bar. I don't care if it covers the stop tx button, that is fine." and then the same for the band list. Their
// `MenuContent` takes `overStops`: no fit (it drops straight below its button, as Radix places it, with no shift, cap or
// pointer) and `data-over-stops`, which marks it for the probes. Where it covers Stop TX, Stop TX is covered: nothing is
// drawn through it. Esc or a press outside closes it and Stop TX is back. No other menu takes `overStops` (every other band picker draws FrequencyControl or BandMenu without it); the menu-stop
// and board-safety probes allow these two buttons alone.
//
// AND A MENU A RIGHT-CLICK OPENS OVER HIGHLIGHTED TEXT OFFERS COPY FIRST (operator, 2026-12-16): `MenuContent` reads,
// as it mounts, the text the page's right-click listener (TextMenu.tsx) held for that right-click (rightClickCopy.tsx),
// and draws a Copy row above the menu's own. A menu opened any other way finds nothing held and is as it was.
import * as RM from '@radix-ui/react-dropdown-menu'
import { forwardRef, useCallback, useRef, useState, type MutableRefObject, type Ref } from 'react'
import { keepClearOfStops } from './menuClear'
import { CopyRow, rightClickText } from './rightClickCopy'

/** A Radix DropdownMenu root that is never modal. */
export function MenuRoot(props: Omit<RM.DropdownMenuProps, 'modal'>) {
  return <RM.Root {...props} modal={false} />
}

/** The ref of a menu's content that keeps it clear of the stop controls while it is open (menuClear.ts), handing the
 *  node on to the caller's own ref.
 *
 *  ONE FIT PER NODE, for as long as the node is on screen. Radix's popper composes the content's ref afresh on every
 *  render, so React calls this ref with null and then with the SAME node each time an open menu re-renders (a busy
 *  screen re-renders several times a second). A fit started again on a menu it has already moved would take that
 *  place for Radix's, write its translate away and drop the menu back over Stop TX until the next frame. So a null
 *  only lets the fit go once the commit is over and the node has not come back (a microtask: React detaches and
 *  re-attaches refs in one synchronous commit); the same node back keeps the fit it has, a new node gets a new one. */
function useClearOfStops(ref: Ref<HTMLDivElement>, off = false) {
  const held = useRef<{ el: HTMLDivElement; release: () => void; gone: boolean } | null>(null)
  return useCallback(
    (el: HTMLDivElement | null) => {
      const had = held.current
      if (off) {
        // A menu that opens over the stops (`overStops`) is never fitted.
      } else if (el == null) {
        if (had) {
          had.gone = true
          queueMicrotask(() => {
            if (!had.gone || held.current !== had) return
            held.current = null
            had.release()
          })
        }
      } else if (had?.el === el) {
        had.gone = false
      } else {
        had?.release()
        held.current = { el, release: keepClearOfStops(el), gone: false }
      }
      if (typeof ref === 'function') ref(el)
      else if (ref) (ref as MutableRefObject<HTMLDivElement | null>).current = el
    },
    [ref, off],
  )
}

/** A Radix DropdownMenu submenu's content, kept clear of the stop controls like every menu's. */
export const MenuSubContent = forwardRef<HTMLDivElement, RM.DropdownMenuSubContentProps>(function MenuSubContent(props, ref) {
  return <RM.SubContent ref={useClearOfStops(ref)} {...props} />
})

/** A Radix DropdownMenu content whose close gives the keyboard back without scrolling anything. `overStops`: FT's mode
 *  menu and FT's band menu alone, by the operator's rulings (the header): not kept clear of the stop controls. */
export const MenuContent = forwardRef<HTMLDivElement, RM.DropdownMenuContentProps & { overStops?: boolean }>(function MenuContent(
  { onCloseAutoFocus, onInteractOutside, overStops = false, children, ...props },
  ref,
) {
  // Fresh per opening: the content unmounts when the menu closes.
  const outside = useRef(false)
  // A menu opened by a right-click over highlighted text offers Copy first (rightClickCopy.tsx); read once, as it opens.
  const [copy] = useState(rightClickText)
  const clearRef = useClearOfStops(ref, overStops)
  return (
    <RM.Content
      ref={clearRef}
      {...props}
      data-over-stops={overStops ? '' : undefined}
      onInteractOutside={(e) => {
        onInteractOutside?.(e)
        if (!e.defaultPrevented) outside.current = true
      }}
      onCloseAutoFocus={(e) => {
        onCloseAutoFocus?.(e)
        if (e.defaultPrevented) return
        e.preventDefault()
        if (outside.current) return
        // The return runs a tick after the close: a control or another menu that has the keyboard by then keeps it.
        // (Taking it back closed a menu opened in that tick, which a menu that is not modal lets focus leave.)
        const at = document.activeElement
        const content = e.currentTarget instanceof Element ? e.currentTarget : null
        if (at && at !== document.body && at.isConnected && !content?.contains(at)) return
        // The content is labelled by its trigger (Radix sets both ids), and the event is dispatched on it.
        const id = content?.getAttribute('aria-labelledby')
        const trigger = id ? document.getElementById(id) : null
        if (!trigger?.isConnected) return
        trigger.focus({ preventScroll: true })
        trigger.scrollIntoView?.({ block: 'nearest' })
      }}
    >
      {copy && <CopyRow text={copy} rule={children != null} />}
      {children}
    </RM.Content>
  )
})
