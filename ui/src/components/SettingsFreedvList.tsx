import { useEffect, useState } from 'react'
import { getFreedvListStatus } from '../api'
import { t } from '../i18n'
import type { FreedvListStatus } from '../types'
import { SettingsField } from './SettingsHelp'

/** How the connection stands, in words. Nothing while it is off: a box ticked and not saved yet. */
function standing(s: FreedvListStatus | null): string | null {
  switch (s?.state) {
    case 'connecting':
      return t('settings.integrations.freedvList.connecting')
    case 'connected':
      return t('settings.integrations.freedvList.connected', { count: s.stations, sending: s.sending })
    case 'waiting':
      return s.retrySecs < 60
        ? t('settings.integrations.freedvList.waiting.secs', { secs: s.retrySecs })
        : t('settings.integrations.freedvList.waiting.mins', { mins: Math.round(s.retrySecs / 60) })
    default:
      return null
  }
}

/** "Show stations from the FreeDV list": the switch, what it connects to and what that server sees,
 *  always in view beside it, and how the connection stands while it is on. */
export function SettingsFreedvList({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [status, setStatus] = useState<FreedvListStatus | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    const load = () => void getFreedvListStatus().then((s) => live && setStatus(s)).catch(() => {})
    load()
    const id = window.setInterval(load, 2_000)
    return () => {
      live = false
      window.clearInterval(id)
      setStatus(null)
    }
  }, [on])
  const line = on ? standing(status) : null
  return (
    <SettingsField as="div">
      <label className="settings-toggle">
        <span className="settings-label">{t('settings.integrations.freedvList.label')}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={`toggle${on ? ' on' : ''}`}
          onClick={() => onChange(!on)}
        >
          <span className="toggle-knob" />
        </button>
      </label>
      <span className="settings-hint">{t('settings.integrations.freedvList.hint')}</span>
      {line && (
        <span className="settings-hint" role="status">
          {line}
        </span>
      )}
    </SettingsField>
  )
}
