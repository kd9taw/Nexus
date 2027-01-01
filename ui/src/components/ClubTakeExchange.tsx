// The one press that puts this computer on the club's class and section, beside the line that says it is
// set to others (`clubLinkLines`, `take`): on the Contest screen and in Settings' club section. It is the
// log strip's "I moved" (`contestIMoved`), so a contact already logged keeps what it was sent with.
import { contestIMoved } from '../api'
import { t } from '../i18n'
import { pushToast, withErrorToast } from '../toast'

export function ClubTakeExchange({ take, onTaken }: { take: string; onTaken: (cls: string, section: string) => void }) {
  const press = async () => {
    const [cls, section] = take.split(' ')
    const moved = () => contestIMoved([['CLASS', cls], ['SECTION', section]])
    if (!(await withErrorToast(moved, t('logEntry.sent.moved.failed')))) return
    pushToast(t('logEntry.sent.moved.done'), 'success')
    onTaken(cls, section)
  }
  return (
    <button type="button" className="export-btn" onClick={() => void press()}>
      {t('fieldDay.club.link.otherExchange.take', { club: take })}
    </button>
  )
}
