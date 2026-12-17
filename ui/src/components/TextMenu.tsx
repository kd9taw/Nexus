// RIGHT-CLICK TO COPY, FOR THOSE NOT USING CTRL+C (operator, 2026-12-16). One per window: main.tsx mounts it in
// the main window and in every pop-out. It owns the right-click of the whole page:
//
//   · Highlighted text, anywhere outside a text box: a small menu at the pointer with Copy, which puts exactly
//     that text on the clipboard.
//   · A text box (an input that takes text, a textarea): Cut, Copy, Paste and Select all, acting on the box. Cut
//     and Copy are off with nothing selected in it (and in a password box, so a password is never copied out); Cut
//     and Paste are off in a read-only box, and a disabled box gets no menu. Cut takes the text out only once the
//     clipboard has it; Paste puts the clipboard's text at the caret or over the selection, within the box's
//     maxLength (a one-line box drops line breaks, as its value would). Either way the box hears it as typing (its
//     `input` event), so a React-controlled box's onChange runs.
//   · A place with a right-click of its own (a call row's menu, a JS8 list's, a band chip's Hide, the waterfall's
//     TX click, the band map's mark…): untouched. Its handler cancels the event, and that is how it is told apart.
//     A menu it opens on that right-click offers Copy first while text is highlighted (MenuContent reads it from
//     rightClickCopy.tsx).
//   · Anything else: nothing.
//
// THE WEBVIEW'S OWN MENU NEVER OPENS. Every right-click's default is cancelled here, in the capture phase on
// `window`, before any handler of the page runs, so a handler that stops the event is no gap. That menu offers
// Back and Reload, and either in the main window restarts the app in the middle of a contact (the same reason
// the webview's browser keys are off: src-tauri/src/browser_keys.rs). Since every right-click is now cancelled,
// a page handler's own cancel is recorded on the event instead (`claimed`), which is what decides whether the
// event was the page's.
//
// Paste reads the clipboard in Rust (api.clipboardReadText, src-tauri/src/clipboard.rs), not from the page:
// reading it from the page asks the operator for permission in WebView2 (Windows), and Linux's and macOS's
// webviews refuse it or ask likewise. The text goes into the box and nowhere else; nothing here logs it.
// Ctrl+V pastes as before.
//
// Stop TX: this menu is a MenuContent like every other, so it lays itself out clear of the stop controls and is
// not modal (MenuParts.tsx): a click on Stop TX with it open lands. Esc closes it and still reaches the screen's
// Esc stop on the same press (useEscStop listens in the capture phase and cancels nothing). A right-click over
// the Remote stream (remote-native/stream-input) opens none of this: its Copy would fill the shack's clipboard,
// not the remote operator's.
//
// ⚠️ Migrated from birth (i18n/hardcoded-strings.test.ts): every word arrives from the catalog.
import * as RM from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clipboardReadText } from '../api'
import { t } from '../i18n'
import { isStreamInput } from '../remote-native/stream-input'
import { MenuContent, MenuRoot } from './ui/MenuParts'
import { copyText, CopyRow, holdRightClickText } from './ui/rightClickCopy'

type TextBox = HTMLInputElement | HTMLTextAreaElement

/** The input types that hold a line of text. */
const TEXT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number'])

/** `target` when it is a text box the operator can use; else null. */
function textBoxOf(target: EventTarget | null): TextBox | null {
  if (target instanceof HTMLTextAreaElement) return target.disabled ? null : target
  if (target instanceof HTMLInputElement && TEXT_TYPES.has(target.type)) return target.disabled ? null : target
  return null
}

/** The selected part of `box`, or null where there is none (or the box's type keeps it to itself: number, email). */
function selectionOf(box: TextBox): [number, number] | null {
  const { selectionStart: s, selectionEnd: e } = box
  return s != null && e != null && e > s ? [s, e] : null
}

/** Write `value` into `box` as typing would: through the element's own setter (React's tracker then sees a
 *  change) and an `input` event, so the box's onChange runs. */
function typeInto(box: TextBox, value: string, caret: number) {
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(box, value)
  // A number or email box has no caret to place (and throws if asked to).
  if (box.selectionStart != null) box.setSelectionRange(caret, caret)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

/** What a number box takes: HTML's valid floating-point number. */
const NUMBER = /^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/

interface Open {
  x: number
  y: number
  /** The text box right-clicked, with what was selected in it and where its caret was; or the highlighted text
   *  outside one. */
  box: TextBox | null
  range: [number, number] | null
  caret: number
  text: string
}

export function TextMenu() {
  const [open, setOpen] = useState<Open | null>(null)
  const outside = useRef(false)
  useEffect(() => {
    // The right-click a handler of the page cancelled (it had its own use for it).
    let claimed: Event | null = null
    // What was highlighted outside a text box as the right-click came.
    let text = ''
    const capture = (e: MouseEvent) => {
      Event.prototype.preventDefault.call(e)
      e.preventDefault = () => {
        claimed = e
      }
      text = isStreamInput() || textBoxOf(e.target) ? '' : (document.getSelection()?.toString() ?? '')
      holdRightClickText(text)
    }
    const bubble = (e: MouseEvent) => {
      if (claimed === e || isStreamInput()) return
      const box = textBoxOf(e.target)
      if (!box && !text.trim()) return
      // This menu draws its own Copy; the held text would give it a second.
      holdRightClickText('')
      outside.current = false
      setOpen({
        x: e.clientX,
        y: e.clientY,
        box,
        range: box ? selectionOf(box) : null,
        caret: box ? (box.selectionStart ?? box.value.length) : 0,
        text,
      })
    }
    window.addEventListener('contextmenu', capture, true)
    window.addEventListener('contextmenu', bubble)
    return () => {
      window.removeEventListener('contextmenu', capture, true)
      window.removeEventListener('contextmenu', bubble)
    }
  }, [])
  if (!open) return null
  const { box, range } = open
  const picked = box && range ? box.value.slice(range[0], range[1]) : ''
  const secret = box instanceof HTMLInputElement && box.type === 'password'
  const canCopy = !!range && !secret
  const cut = () => {
    if (!box || !range) return
    const [s, e] = range
    void copyText(picked).then((ok) => {
      if (ok && box.isConnected) typeInto(box, box.value.slice(0, s) + box.value.slice(e), s)
    })
  }
  const paste = () => {
    if (!box) return
    const [s, e] = range ?? [open.caret, open.caret]
    void clipboardReadText().then(
      (clip) => {
        let text = clip.replace(/\r\n?/g, '\n')
        if (box instanceof HTMLInputElement) text = text.replace(/\n/g, '')
        if (box.maxLength >= 0) text = text.slice(0, Math.max(0, box.maxLength - (box.value.length - (e - s))))
        const next = box.value.slice(0, s) + text + box.value.slice(e)
        // A number box would take anything else as empty, and its onChange would clear the box.
        if (box.type === 'number' && !NUMBER.test(next)) return
        if (text && box.isConnected) typeInto(box, next, s + text.length)
      },
      () => {},
    )
  }
  return createPortal(
    // The menu's button is the pointer's pixel: one px, not zero, because the fit that keeps every menu clear of the
    // stop controls (menuClear.ts) measures the button, and leaves a menu whose button has no width where Radix put it,
    // which on a right-click over Stop TX is over Stop TX. It takes no press: a click on that very pixel (Stop TX's,
    // after a right-click on it) lands on what is under it.
    <span className="text-menu-anchor" style={{ position: 'fixed', left: open.x, top: open.y, width: 1, height: 1, pointerEvents: 'none' }}>
      <MenuRoot open onOpenChange={(o) => !o && setOpen(null)}>
        <RM.Trigger asChild>
          <span aria-hidden="true" style={{ display: 'block', width: 1, height: 1 }} />
        </RM.Trigger>
        <RM.Portal>
          <MenuContent
            className="ui-menu box-menu text-menu"
            aria-label={t('textMenu.aria')}
            sideOffset={2}
            align="start"
            collisionPadding={8}
            onInteractOutside={() => {
              outside.current = true
            }}
            onCloseAutoFocus={(e) => {
              // Back to the box the menu was about, with its selection, unless a press outside put the keyboard
              // somewhere else (on Stop TX, say).
              if (!box || outside.current || !box.isConnected) return
              e.preventDefault()
              box.focus({ preventScroll: true })
            }}
          >
            {box ? (
              <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
                <RM.Item className="ui-menu-item" disabled={!canCopy || box.readOnly} onSelect={cut}>
                  {t('textMenu.cut')}
                </RM.Item>
                <RM.Item className="ui-menu-item" disabled={!canCopy} onSelect={() => void copyText(picked)}>
                  {t('textMenu.copy')}
                </RM.Item>
                <RM.Item className="ui-menu-item" disabled={box.readOnly} onSelect={paste}>
                  {t('textMenu.paste')}
                </RM.Item>
                <RM.Item
                  className="ui-menu-item"
                  onSelect={() => {
                    box.focus({ preventScroll: true })
                    box.select()
                  }}
                >
                  {t('textMenu.selectAll')}
                </RM.Item>
              </div>
            ) : (
              <CopyRow text={open.text} rule={false} />
            )}
          </MenuContent>
        </RM.Portal>
      </MenuRoot>
    </span>,
    document.body,
  )
}
