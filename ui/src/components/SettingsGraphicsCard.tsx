// USE THE GRAPHICS CARD TO DRAW THE WINDOW (#670) — Settings ▸ App ▸ Performance, Linux desktop only.
// On Linux Nexus has the processor paint the window (WEBKIT_DISABLE_DMABUF_RENDERER=1), because the
// graphics card's path made many laptops crawl; on some computers it is the processor's path that
// crawls, a second or more per typed letter. Ticking this turns the graphics card's path back on.
// Off unless ticked. The choice is a file the backend reads before the window exists
// (`render_log::renderer_to_set`), so it applies at the next start and is saved on the click, with
// no Save. The variable set where Nexus was started decides that start; the box says so and stays
// clickable, because it is saved for starts without the variable (a blank window is undone that way).
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { getUseGraphicsCard, setUseGraphicsCard } from '../api'
import { withErrorToast } from '../toast'

/** What a blank window is undone with: the variable wins over the box, so this start draws as before. */
const UNDO_COMMAND = 'WEBKIT_DISABLE_DMABUF_RENDERER=1 Nexus'

export function SettingsGraphicsCard() {
  const [on, setOn] = useState(false)
  const [operatorSet, setOperatorSet] = useState(false)
  useEffect(() => {
    let live = true
    getUseGraphicsCard()
      .then((info) => {
        if (!live || !info) return
        setOn(info.on)
        setOperatorSet(info.operatorSet)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const choose = (next: boolean) =>
    void withErrorToast(async () => {
      await setUseGraphicsCard(next)
      setOn(next)
    }, t('settings.performance.graphicsCard.failed'))
  return (
    <label className="settings-field">
      <span className="settings-label">{t('settings.performance.graphicsCard.label')}</span>
      <span className="settings-input-row">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => choose(e.target.checked)}
          aria-label={t('settings.performance.graphicsCard.label')}
        />
        <span className="settings-hint">
          {t('settings.performance.graphicsCard.hint', { command: UNDO_COMMAND })}
        </span>
      </span>
      {operatorSet && (
        <span className="settings-hint" role="status">
          {t('settings.performance.graphicsCard.operatorSet')}
        </span>
      )}
    </label>
  )
}
