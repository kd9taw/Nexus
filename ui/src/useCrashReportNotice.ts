// AFTER A CRASH, ONE QUIET LINE: "Nexus closed unexpectedly last time." with Report it… and Don't ask
// about this one (and the notice's own ✕, which is Not now).
//
//   · WHAT COUNTS AS A CRASH IS RUST'S ANSWER (`problemReportLastRun`): a panic line in the previous
//     session of the diagnostic log, or a native crash file newer than that session. A run that merely
//     lacks its `clean shutdown` line (a power cut, a killed task) is not one, and says nothing.
//   · ASKED ONCE A LAUNCH, and never about a crash already answered: "Report it…" and "Don't ask about
//     this one" both keep that crash's marker (features/problemReport `markCrashAnswered`), so it is
//     not raised for it again. ✕ keeps nothing: the next launch may ask again.
//   · NEVER WHILE THE RADIO IS KEYED, and never before the station is known. A notice up when an over
//     starts leaves the screen, and comes back when the radio unkeys, until it is answered.
//   · IT OPENS NOTHING BY ITSELF. "Report it…" opens the report dialog on the crash, the operator's click.
import { useEffect, useRef, useState } from 'react'
import { problemReportLastRun, type ReportLastRun } from './api'
import { crashAnswered, markCrashAnswered } from './features/problemReport'
import { t } from './i18n'
import { dismissToast, pushToast } from './toast'

export function useCrashReportNotice({
  ready,
  onAir,
  onReport,
}: {
  /** The station is known (the first snapshot is in) and this is the main window. */
  ready: boolean
  /** The radio is keyed (`isOnAir`): the notice waits. */
  onAir: boolean
  /** Open the report dialog on the crash. */
  onReport: () => void
}): void {
  const [pending, setPending] = useState<ReportLastRun | null>(null)
  const asked = useRef(false)
  const shown = useRef<number | null>(null)
  const latest = useRef(onReport)
  latest.current = onReport

  useEffect(() => {
    if (!ready || asked.current) return
    asked.current = true
    // A test host or a browser has no command: a refusal is "nothing to say".
    Promise.resolve()
      .then(() => problemReportLastRun())
      .then(
        (last) => {
          if (last?.crashed && last.marker && last.marker !== crashAnswered()) setPending(last)
        },
        () => {},
      )
  }, [ready])

  useEffect(() => {
    if (!pending?.marker) return
    if (onAir) {
      if (shown.current != null) dismissToast(shown.current)
      shown.current = null
      return
    }
    if (shown.current != null) return
    const marker = pending.marker
    const answered = () => {
      shown.current = null
      setPending(null)
    }
    shown.current = pushToast(t('report.notice'), 'info', 0, {
      action: () => {
        markCrashAnswered(marker)
        answered()
        latest.current()
      },
      actionLabel: t('report.notice.report'),
      secondaryAction: () => {
        markCrashAnswered(marker)
        answered()
      },
      secondaryLabel: t('report.notice.dontAsk'),
      onClose: answered,
    })
  }, [pending, onAir])

  useEffect(
    () => () => {
      if (shown.current != null) dismissToast(shown.current)
    },
    [],
  )
}
