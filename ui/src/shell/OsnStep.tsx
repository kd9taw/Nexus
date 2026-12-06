// THE OPEN SPOTTING NETWORK STEP'S PAGE — what the network is, what taking part sends, and the one box
// that says yes or no to both settings (osnRule.ts has the rule; Welcome.tsx draws it in its dialog).
//
// The box is ticked as the page opens and stands near its top, before the detail: unticking it is one
// click on the box or its words, as easy as the Continue in the foot. Nothing here writes anything: the
// dialog's Continue answers, and only a Continue with the box ticked is a yes.
import { useCallback, useEffect, useRef } from 'react'
import { t } from '../i18n'

interface Props {
  join: boolean
  onJoin: (join: boolean) => void
  /** Draw the page's own heading: inside the welcome, where the dialog's title is the welcome's. */
  titled: boolean
}

export function OsnStepPage({ join, onJoin, titled }: Props) {
  // The keyboard starts on the box, not on Continue: Enter pressed without reading turns nothing on.
  // Taken as the box is drawn, and again after the tasks already queued and a frame: a dialog that
  // closed just before this one opened (the first run's walk-through) hands the keyboard back to where
  // it was opened from in a task of its own, queued before this page was drawn, and its hand-back may
  // leave the keyboard on the page itself, which no focus trap takes back.
  const box = useRef<HTMLInputElement | null>(null)
  const first = useCallback((el: HTMLInputElement | null) => {
    box.current = el
    el?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    let frame = 0
    const task = setTimeout(() => {
      frame = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }))
    }, 0)
    return () => {
      clearTimeout(task)
      cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <section aria-labelledby={titled ? 'shell-osn-title' : undefined} className="shell-osn">
      {titled && (
        <h3 className="shell-welcome-h" id="shell-osn-title">
          {t('osn.step.title')}
        </h3>
      )}
      {/* On its own, the dialog's description says this. */}
      {titled && <p>{t('osn.intro')}</p>}
      <label className="shell-osn-join">
        <input ref={first} type="checkbox" checked={join} onChange={(e) => onJoin(e.target.checked)} />
        <strong>{t('osn.step.join')}</strong>
      </label>
      <p>{t('osn.step.sent')}</p>
      <p>{t('osn.step.scores')}</p>
      <p>{t('osn.step.server')}</p>
      <p className="shell-osn-change">{t('osn.step.change')}</p>
    </section>
  )
}
