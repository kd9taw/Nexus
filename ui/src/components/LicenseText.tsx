// The license texts this program carries, read from its own files (vite.config.ts, `desktop-license-texts`,
// which takes each from the repository's one copy). They are inside the program with the rest of its
// interface, so there is no path to find on any system and no network. Shown only whole: part of them would
// read as all, and a text that is not there is said (`missing`), never an empty page.
import { useEffect, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { LICENSE_NAME } from '../legalNotices'

export function LicenseText({ files, missing }: { files: readonly string[]; missing: ReactNode }) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    // A dev server answers a path it lacks with the page itself, so only a text file is the text.
    Promise.all(files.map(file => fetch(file)
      .then(response => response.ok && response.headers.get('content-type')?.startsWith('text/plain')
        ? response.text() : Promise.reject(new Error(`${file}: ${response.status}`)))
      .then(body => body.trim() ? body : Promise.reject(new Error(`${file}: empty`)))))
      .then(bodies => { if (live) setText(bodies.join('\n\n')) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [files])
  return text !== null
    ? <pre className="licenses-text">{text}</pre>
    : <p className="settings-note" role="status">{failed ? missing : t('settings.licenses.loading')}</p>
}

// Under assets/: all that the Stations on this network page is served (src-tauri/src/lan_client/origin.rs).
const LICENSE_FILES = ['assets/COPYING.txt']
const LICENSE_ONLINE = 'https://www.gnu.org/licenses/gpl-3.0.txt'

/** The GPL, whole. */
export function License() {
  return <LicenseText files={LICENSE_FILES} missing={t('about.licenseMissing', { license: LICENSE_NAME, url: LICENSE_ONLINE })} />
}

const NOTICE_FILES = ['NOTICE.txt', 'THIRD-PARTY.txt', 'rust/THIRD-PARTY.txt']

/** Every notice: the two credits that must be seen, Nexus's NOTICE, then the texts of the npm packages and
 *  the Rust crates the app is built from. */
export function AllNotices() {
  return <>
    {/* The app's credits page: PSK Reporter's live feed asks for one visible line naming it. */}
    <p className="settings-note">{t('credit.pskReporter')}</p>
    {/* CC BY 4.0 asks for a credit where the pictures are: this one is the operator's to read. */}
    <p className="settings-note">{t('credit.twemoji')}</p>
    <p className="settings-note">{t('credit.freedv')}</p>
    <LicenseText files={NOTICE_FILES} missing={t('settings.licenses.unavailable')} />
  </>
}
