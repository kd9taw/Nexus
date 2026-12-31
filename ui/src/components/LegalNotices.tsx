// The text of About Nexus (AboutNexus.tsx), which the Nexus Remote page shows in its footer too: the legal
// notices (legalNotices.ts, English in every language), where the source code of this version is, and the
// thanks. No dialog and no command here, so the hosted page can carry it.
import type { ReactNode } from 'react'
import { t } from '../i18n'
import { BUILT_FROM, COPYRIGHT, MAY_CONVEY, MODIFIED_WORK, NO_WARRANTY, sourceUrl, WSJTX_NOTICE } from '../legalNotices'

/** `read` is how to view the license from here. */
export function LegalNotices({ name, version, read }: { name: string; version: string; read: ReactNode }) {
  const source = sourceUrl(__BUILD_ID__, version)
  return (
    <div className="legal-notices">
      <div lang="en">
        <p>
          <strong>{`${name} ${version}`.trim()}</strong> · {COPYRIGHT}
        </p>
        <p>{MODIFIED_WORK}</p>
        <blockquote>{WSJTX_NOTICE}</blockquote>
        <p>
          <strong>{NO_WARRANTY}</strong> {MAY_CONVEY} {read}
        </p>
      </div>
      <p>
        {t('about.source')}{' '}
        <a href={source} target="_blank" rel="noopener noreferrer">
          {source}
        </a>
      </p>
      <p>{t('about.thanks', { names: BUILT_FROM.join('; ') })}</p>
    </div>
  )
}
