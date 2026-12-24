import { useEffect, useId, useRef } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { noteWaiting } from './waitingNote'

/** An editor in Settings with a Save of its own, outside the page's form. `name` is what it holds typed and not saved,
 *  or '' for nothing: named when the editor goes with it unsaved, and kept for a Nexus that closes, like the page's own. */
export function useDraft(name: string): void {
  const who = useId()
  const held = useRef(name)
  useEffect(() => {
    held.current = name
    noteWaiting(name ? [name] : [], who)
  }, [name, who])
  useEffect(
    () => () => {
      sayDraftLost(held.current)
      noteWaiting([], who)
    },
    [who],
  )
}

export function sayDraftLost(name: string): void {
  if (name) pushToast(t('settings.saving.notSent', { names: name }), 'info', 12000)
}
