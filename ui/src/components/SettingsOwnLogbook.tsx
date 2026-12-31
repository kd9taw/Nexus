// Settings ▸ Logbook ▸ Data & log folder, in a window of a profile the operator named (#738): which logbook
// that profile keeps. The main window and the radio windows have no such choice and draw nothing here.
//
// The choice is kept in the profile's folder at the press, never by the form's Save, and applies at the
// profile's next start; until then the window goes on with the logbook it opened. A refusal is said
// here, in the station's own words.
import { type ReactNode, useEffect, useState } from 'react'
import { getOwnLogbook, setOwnLogbook } from '../api'
import type { OwnLogbook } from '../types'
import { t } from '../i18n'
import { failureText } from '../toast'
import { useOwnLogbook, waitingWords } from '../features/ownLogbook'

/** `children`, or `instead` in a window on a profile's own logbook. */
export function UnlessOwnLogbook({ instead, children }: { instead: ReactNode; children: ReactNode }) {
  return <>{useOwnLogbook() !== null ? instead : children}</>
}

export function SettingsOwnLogbook() {
  const [own, setOwn] = useState<OwnLogbook | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let gone = false
    getOwnLogbook().then(
      (v) => { if (!gone) setOwn(v ?? null) },
      () => {},
    )
    return () => { gone = true }
  }, [])
  if (!own) return null

  const choose = (on: boolean) => {
    setBusy(true)
    setRefused(null)
    setOwnLogbook(on)
      .then(
        (v) => { if (v) setOwn(v) },
        (err: unknown) => setRefused(failureText(t('settings.ownLogbook.failed'), err)),
      )
      .finally(() => setBusy(false))
  }
  const option = (on: boolean, words: string) => (
    <label>
      <input type="radio" name="own-logbook" checked={own.next === on} disabled={busy} onChange={() => choose(on)} />
      {words}
    </label>
  )
  return (
    <div className="settings-field own-logbook" data-open={own.open || undefined}>
      <span className="settings-label" id="own-logbook-label">
        {t('settings.ownLogbook.label', { name: own.profile })}
      </span>
      <div className="own-logbook-choice" role="radiogroup" aria-labelledby="own-logbook-label">
        {option(false, t('settings.ownLogbook.station'))}
        {option(true, t('settings.ownLogbook.own'))}
      </div>
      <span className="settings-input mono">{own.next ? own.folder : own.stationFolder}</span>
      {own.next !== own.open && (
        <span className="settings-warn" role="status">
          {own.open ? t('settings.ownLogbook.pending.station') : t('settings.ownLogbook.pending.own')}
        </span>
      )}
      {own.waiting && (
        <span className="settings-warn" role="status">
          {waitingWords(own, own.waiting)}
        </span>
      )}
      {refused && <span className="settings-warn" role="alert">{refused}</span>}
      <span className="settings-hint">{t('settings.ownLogbook.uploads')}</span>
      {own.next && (
        <span className="settings-hint">
          {own.stationPort === null
            ? t('settings.ownLogbook.programs.off')
            : t('settings.ownLogbook.programs', { port: own.stationPort })}
        </span>
      )}
      <span className="settings-hint">{t('settings.ownLogbook.merge')}</span>
    </div>
  )
}
