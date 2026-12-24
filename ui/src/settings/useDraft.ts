import { useEffect, useId, useRef } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { noteWaiting } from './waitingNote'

/** An editor in Settings with a Save of its own, outside the page's form. `name` is what it holds typed and not saved,
 *  or '' for nothing: named when the editor goes with it unsaved, and kept for a Nexus that closes, like the page's own.
 *  `value` is what is typed. Its Save goes through `send`: an editor that goes before the answer has sent what it held
 *  then, and the answer says what became of it. */
export function useDraft(name: string, value: string): { send: <R>(job: () => Promise<R>) => Promise<R>; lost: () => void } {
  const who = useId()
  const held = useRef({ name, value })
  const sent = useRef<{ value: string; done: Promise<unknown> } | null>(null)
  const lost = () => {
    if (sent.current?.value !== held.current.value) sayDraftLost(held.current.name)
  }
  const send = <R,>(job: () => Promise<R>): Promise<R> => {
    const p = job()
    const mine = { value, done: p.catch(() => undefined) }
    sent.current = mine
    void mine.done.then(() => {
      if (sent.current === mine) sent.current = null
    })
    return p
  }
  useEffect(() => {
    held.current = { name, value }
    noteWaiting(name ? [name] : [], who)
  }, [name, value, who])
  useEffect(
    () => () => {
      lost()
      void Promise.resolve(sent.current?.done).then(() => noteWaiting([], who))
    },
    [who],
  )
  return { send, lost }
}

export function sayDraftLost(name: string): void {
  if (name) pushToast(t('settings.saving.notSent', { names: name }), 'info', 12000)
}
