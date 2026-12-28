// THE LOGBOOK'S OWN WINDOW ASKS BEFORE IT CLOSES while it holds something typed that is not in the log.
//
// The page tells the shell whether it holds any (`windowUnsaved`). The shell then holds that window's close and sends
// ASK, and the page puts the question: keep editing, or discard and close. With nothing typed the shell never holds
// anything, and Nexus quitting is never held at all (src-tauri/src/ask_before_close.rs).
import { useEffect, useRef } from 'react'
import { closePanelWindow, windowUnsaved } from '../api'
import { confirmDialog } from '../confirm'
import { t } from '../i18n'

/** The shell's word that the operator closed this window and it is being held (`ask_before_close.rs`). */
const ASK = 'ask-before-close'

/**
 * In the Logbook's own window (`on`), have it ask before it closes while `unsaved`. `onKeep` runs when the operator
 * chooses to keep editing.
 */
export function useAskBeforeClose(on: boolean, unsaved: boolean, onKeep: () => void) {
  const now = useRef({ unsaved, onKeep })
  now.current = { unsaved, onKeep }
  useEffect(() => {
    if (on) void windowUnsaved(unsaved).catch(() => {})
  }, [on, unsaved])
  useEffect(() => {
    const listen = window.__TAURI__?.event?.listen
    if (!on || !listen) return
    let asking = false
    const close = async () => {
      await windowUnsaved(false).catch(() => {})
      await closePanelWindow('logbook').catch(() => {})
    }
    const ask = async () => {
      // Saved in the moment the window was closed: there is nothing left to ask about.
      if (!now.current.unsaved) return close()
      // Answered at once: a page that says nothing has no question up, and the shell lets the next close go.
      void windowUnsaved(true).catch(() => {})
      if (asking) return
      asking = true
      const discard = await confirmDialog({
        title: t('logbook.closeWindow.title'),
        body: t('logbook.closeWindow.body'),
        confirmLabel: t('logbook.closeWindow.confirm'),
        cancelLabel: t('contactCard.discard.keep'),
      })
      asking = false
      if (discard) await close()
      else now.current.onKeep()
    }
    const stop = listen(ASK, () => void ask())
    return () => void Promise.resolve(stop).then((off) => off()).catch(() => {})
  }, [on])
}
