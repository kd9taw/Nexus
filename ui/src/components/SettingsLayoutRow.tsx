// SETTINGS ▸ APPEARANCE ▸ WORKSPACE ▸ LAYOUT — Full or Simple (features/layout), the same switch as the global
// bar's (shell/LayoutSwitch), with what each one is said in a line. Applied at once, like every Workspace row.
//
// Refused on the air and under a contest's lock, with the reason beside the row: a layout shows other boards,
// and the board under a transmission never changes. The lock is read when a choice is pressed.
import { useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { LAYOUTS, layoutLock, switchLayout, useLayout, type Layout } from '../features/layout'
import { subscribePlaceLocks } from '../features/widgets/boardLocks'
import { layoutLockReason } from '../shell/LayoutSwitch'
import { Help, SettingsField } from './SettingsHelp'

export function SettingsLayoutRow() {
  const layout = useLayout()
  const lock = useSyncExternalStore(subscribePlaceLocks, layoutLock, () => null)
  const pick = (next: Layout) => {
    if (next === layout) return
    const res = switchLayout(next)
    if (!res.ok) pushToast(layoutLockReason(res.lock), 'info')
  }
  return (
    <SettingsField as="div" className="settings-field settings-layout-field">
      <span className="settings-label">{t('settings.workspace.layout.label')}</span>
      <div className="theme-switcher" role="group" aria-label={t('settings.workspace.layout.label')}>
        {LAYOUTS.map((l) => (
          <button
            key={l}
            type="button"
            className={`theme-chip${layout === l ? ' active' : ''}`}
            aria-pressed={layout === l}
            aria-disabled={lock && layout !== l ? true : undefined}
            title={lock && layout !== l ? layoutLockReason(lock) : undefined}
            onClick={() => pick(l)}
          >
            {l === 'simple' ? t('layout.simple') : t('layout.full')}
          </button>
        ))}
      </div>
      <Help k="settings.workspace.layout.hint" stays={lock !== null}>{lock ? layoutLockReason(lock) : t('settings.workspace.layout.hint')}</Help>
    </SettingsField>
  )
}
