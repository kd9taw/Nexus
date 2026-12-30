// About Nexus at the foot of the two pages a Nexus serves outside its own window: the TV page (tv/ConnectTv.tsx)
// and Stations on this network (lan/LanApp.tsx). Closed until it is pressed; the same words as Help ▸ About Nexus.
// The license opens inside the page: the station window has no Back button. Its text is one of the bundle's own
// files, asked for only then, so it needs no internet.
import { useState } from 'react'
import { t } from '../i18n'
import { HOW_TO_READ, LICENSE_NAME } from '../legalNotices'
import { LegalNotices } from './LegalNotices'
import { License } from './LicenseText'

const NEXUS = 'Nexus'

export function AboutFoot({ className }: { className: string }) {
  const [reading, setReading] = useState(false)
  return (
    <details className={className}>
      <summary>{t('about.title')}</summary>
      <div className="about-foot-text">
        <LegalNotices name={NEXUS} version="" read={HOW_TO_READ} />
        <details onToggle={() => setReading(true)}>
          <summary>{LICENSE_NAME}</summary>
          {reading && <License />}
        </details>
      </div>
    </details>
  )
}
