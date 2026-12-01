// THE LAYOUT SWITCH — Full or Simple (features/layout), at the right end of the global bar on every screen.
//
// WHAT IT GUARANTEES
//   · ONE PRESS, ONE KEY. The press writes the layout's one key and nothing else; each layout then shows the
//     boards, the UI scale and the Logbook columns it kept for itself.
//   · REFUSED ON THE AIR AND UNDER A CONTEST'S LOCK, WITH THE REASON. A layout shows other boards, and the board
//     under a transmission never changes. The lock is read when the control is PRESSED (`switchLayout`), so a
//     press offered before a transmission began is refused once it has; while it is locked the control also
//     says why in its tooltip and reads as unavailable, and it stays in the tab order so the reason can be read.
//   · IT NEVER LEAVES THE BAR. Where the bar is tight it is its icon alone (`compact`), with the same name,
//     tooltip and press; no fit level and no size class hides it (shell-sheet.test.ts).
//   · IT IS NOT A TRANSMIT CONTROL and stands in no frame: it keys, arms, tunes, sends and stops nothing.
import { useSyncExternalStore } from 'react'
import { LayoutPanelTop } from 'lucide-react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { layoutLock, switchLayout, useLayout } from '../features/layout'
import { subscribePlaceLocks, type BoardLock } from '../features/widgets/boardLocks'

/** Why the layout cannot switch now, in the operator's words. */
export function layoutLockReason(lock: Exclude<BoardLock, null>): string {
  return lock === 'air' ? t('layout.lock.air') : t('layout.lock.contest')
}

export function LayoutSwitch({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const layout = useLayout()
  const lock = useSyncExternalStore(subscribePlaceLocks, layoutLock, () => null)
  const simple = layout === 'simple'
  const press = () => {
    const res = switchLayout(simple ? 'full' : 'simple')
    if (!res.ok) pushToast(layoutLockReason(res.lock), 'info')
  }
  return (
    <button
      type="button"
      className={`shell-layout nb-chip${compact ? ' shell-layout-compact' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={simple}
      aria-label={t('layout.switch.aria')}
      aria-disabled={lock ? true : undefined}
      data-layout-lock={lock ?? undefined}
      onClick={press}
      title={lock ? layoutLockReason(lock) : simple ? t('layout.switch.toFull.title') : t('layout.switch.toSimple.title')}
    >
      <LayoutPanelTop size={13} aria-hidden="true" />
      {!compact && <span className="nb-k">{t('layout.simple')}</span>}
    </button>
  )
}
