// The devices the plug-in message is not shown for any more ("Never for this one", and a plain cable
// asked about once), under Detect in Settings, each with the way back. Not drawn while there is none,
// nor on a computer driving another station: the list stays at the shack.
import { useEffect, useState } from 'react'
import { askAgainAboutUsbDevice, quietUsbDevices, type QuietUsbDevice } from '../api'
import { t } from '../i18n'
import { withErrorToast } from '../toast'

export function QuietUsbDevices() {
  const [quiet, setQuiet] = useState<QuietUsbDevice[]>([])
  useEffect(() => {
    void Promise.resolve()
      .then(() => quietUsbDevices())
      .then(
        (q) => setQuiet(Array.isArray(q) ? q : []),
        () => {},
      )
  }, [])
  if (quiet.length === 0) return null
  const askAgain = async (row: number) => {
    const left = await withErrorToast(() => askAgainAboutUsbDevice(row), t('settings.rigControl.quiet.failed'))
    if (left) setQuiet(left)
  }
  return (
    <div role="group" aria-label={t('settings.rigControl.quiet.label')}>
      <span className="settings-hint">{t('settings.rigControl.quiet.label')}</span>
      <ul className="rig-detect-list">
        {quiet.map((d) => {
          const words = d.name
            ? t('plugIn.listed', { device: d.name, port: d.port })
            : t('plugIn.listed.plain', { port: d.port })
          return (
            <li className="rig-detect" key={d.row}>
              <div className="rig-detect-main">
                <span className="rig-detect-name">{words}</span>
              </div>
              <button
                type="button"
                className="settings-refresh"
                aria-label={t('settings.rigControl.quiet.askAgain.aria', { device: words })}
                onClick={() => void askAgain(d.row)}
              >
                {t('settings.rigControl.quiet.askAgain')}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
