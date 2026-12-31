// A LoTW upload with "Sign from ADIF location" on, holding contacts that record no station call.
// TQSL signs each contact under the call in the file, so Nexus would have to put one there, and
// only the operator knows whether the call in Settings today is the one those contacts were made
// under (an old call, a club's, a holiday one). The station sends nothing and answers with the
// question; this asks it, once for the upload, and sends the answer: sign them all, or leave them
// out and upload the rest. Esc, a click outside or another question in its place is no answer:
// nothing is sent, and every contact stays owed.

import { chooseDialog } from '../confirm'
import { t } from '../i18n'
import type { LotwNoCallAnswer, UploadReport } from '../types'
import type { UploadYes } from './ownLogbook'

/** Run a LoTW upload, putting the station's question about contacts with no call to the operator;
 *  null when it was not answered. It is asked again only where the answer no longer fits: another
 *  call or grid in Settings by then, or a contact that was not asked about. `yes`: the operator's yes to the upload
 *  itself (features/ownLogbook), which goes with every try. */
export async function askingForCall(
  upload: (...say: [noCall?: LotwNoCallAnswer, logbook?: string]) => Promise<UploadReport>,
  yes: UploadYes = [],
): Promise<UploadReport | null> {
  let r = await (yes.length ? upload(undefined, ...yes) : upload())
  while (r?.outcome === 'askCall' && r.noCall) {
    const { count, operators, call, grid } = r.noCall
    const rest = t('logbook.lotw.noCall.leave')
    const answer = await chooseDialog({
      title: t('logbook.lotw.noCall.title', { count, call }),
      body:
        t('logbook.lotw.noCall.body', {
          call,
          rest,
          tool: `${t('logbook.tools.title')} ▸ ${t('logbook.tools.tab.bulk')}`,
        }) +
        (operators > 0 ? t('logbook.lotw.noCall.operators', { count: operators, call }) : '') +
        (grid ? t('logbook.lotw.noCall.grid', { grid }) : ''),
      confirmLabel: t('logbook.lotw.noCall.send', { count, call }),
      otherLabel: rest,
      cancelLabel: t('logbook.lotw.noCall.cancel'),
    })
    if (answer === false) return null
    r = await upload({ ...r.noCall, send: answer === true }, ...yes)
  }
  return r
}
