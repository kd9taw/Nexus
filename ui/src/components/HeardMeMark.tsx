// THE "HEARD ME" MARK (#714) — on a Band Activity or Call Roster row whose station reported hearing
// me on this band and in this mode (features/heardMe.ts holds the reports and the rules).
//
// INFORMATION ONLY: a span with no handler, so a click, a double-click or a right-click on it is the
// row's. No report draws nothing at all: not a dash, not an empty box, not a title. The tooltip ends
// with the credit the reception reports' feed asks for, as the Getting Out box carries it.
import { t } from '../i18n'

/** Never translated: a mark like the LoTW `L`; its tooltip says it in words. */
const HEARD_ME = 'H'

export function HeardMeMark({ words }: { words: string | null | undefined }) {
  if (words == null) return null
  return (
    <span className="heard-me-mark" title={`${words}\n${t('credit.pskReporter')}`}>
      {HEARD_ME}
    </span>
  )
}
