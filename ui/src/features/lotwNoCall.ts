// A LoTW upload with "Sign from ADIF location" on, holding contacts that record no station call.
// TQSL signs each contact under the call in the file, so Nexus would have to put one there, and
// only the operator knows whether the call in Settings today is the one those contacts were made
// under (an old call, a club's, a holiday one). The station sends nothing and answers with the
// question; this asks it, once for the upload, and sends the answer. Anything but a yes leaves
// those contacts out and uploads the rest.

import { confirmDialog } from '../confirm'
import { t } from '../i18n'
import type { LotwNoCallAnswer, UploadReport } from '../types'

/** Run a LoTW upload, putting the station's question about contacts with no call to the operator.
 *  It is asked again only where the answer no longer fits: another call or grid in Settings by
 *  then, or more such contacts. */
export async function askingForCall(
  upload: (...answer: [] | [LotwNoCallAnswer]) => Promise<UploadReport>,
): Promise<UploadReport> {
  let r = await upload()
  while (r?.outcome === 'askCall' && r.noCall) {
    const { count, call, grid } = r.noCall
    const send = await confirmDialog({
      title: t('logbook.lotw.noCall.title', { count, call }),
      body:
        t('logbook.lotw.noCall.body', {
          call,
          tool: `${t('logbook.tools.title')} ▸ ${t('logbook.tools.tab.bulk')}`,
        }) + (grid ? t('logbook.lotw.noCall.grid', { grid }) : ''),
      confirmLabel: t('logbook.lotw.noCall.send', { call }),
      cancelLabel: t('logbook.lotw.noCall.leave'),
    })
    r = await upload({ count, call, grid, send })
  }
  return r
}
