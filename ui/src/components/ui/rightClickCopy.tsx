// COPY ON A RIGHT-CLICK, IN EVERY MENU THE RIGHT-CLICK OPENS. What TextMenu (the one right-click listener of a
// window) hands every Radix menu: the text that was highlighted when the right-click came, and the Copy row that
// puts it on the clipboard.
//
// The text is held for the task the right-click is dispatched in and no longer: a menu that opens on that
// right-click mounts its content within it (React flushes a right-click's update before the next task), so it
// sees the text; a menu opened later, by a left click, a key or a hover, never does, and offers no Copy.
// `MenuContent` reads it as it mounts (MenuParts.tsx), so a row's own menu (the call menu, a JS8 list's, a band
// chip's…) gains Copy without knowing about it.
//
// ⚠️ Migrated from birth (i18n/hardcoded-strings.test.ts): the one word arrives from the catalog.
import * as RM from '@radix-ui/react-dropdown-menu'
import { t } from '../../i18n'

let held: { text: string } | null = null

/** What was highlighted when this right-click came ('' for nothing, or for a right-click in a text box, whose
 *  menu is its own). Held until the right-click's task is over. */
export function holdRightClickText(text: string): void {
  const mine = text.trim() ? { text } : null
  held = mine
  setTimeout(() => {
    if (held === mine) held = null
  })
}

/** The text highlighted at the right-click now being handled; '' when there is none. */
export function rightClickText(): string {
  return held?.text ?? ''
}

/** Put `text` on the clipboard, the way the app's other Copy buttons do. Resolves false when it could not. */
export function copyText(text: string): Promise<boolean> {
  const clip = navigator.clipboard
  if (!clip?.writeText) return Promise.resolve(false)
  return clip.writeText(text).then(
    () => true,
    () => false,
  )
}

/** The Copy row at the top of a right-click's menu, and the rule under it when the menu has more. */
export function CopyRow({ text, rule }: { text: string; rule: boolean }) {
  return (
    <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
      <RM.Item className="ui-menu-item" onSelect={() => void copyText(text)}>
        {t('textMenu.copy')}
      </RM.Item>
      {rule && <RM.Separator className="ui-menu-sep" />}
    </div>
  )
}
