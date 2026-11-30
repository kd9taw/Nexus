// THE LOGBOOK'S COLUMNS IN THE SIMPLE LAYOUT — Simple keeps its own column choice (features/layout), so the
// columns picked for a small screen are not the desk's and Full's choice is never written while Simple is on.
//
// Full's choice is the station's (`settings.json` → `logbookColumns`, features/logColumns). Simple's is a fact
// about this screen, like the layout itself: it is kept on this computer, in the same shape, and read through
// the same clamp (`clampLogColumns`, by the Logbook, against the window it is read on). With nothing saved
// Simple shows the default table, never the old "More columns" one.
import { DEFAULT_LOG_COLUMNS, type LogColumnsSaved } from './logColumns'

export const SIMPLE_LOG_COLUMNS_KEY = 'nexus.logbook.columns.simple'

/** Simple's saved choice, or the default table where nothing (or nothing readable) is saved. The Logbook clamps
 *  whatever this answers, so a damaged record can at worst read as the default. */
export function readSimpleLogColumns(): LogColumnsSaved {
  try {
    const raw = window.localStorage.getItem(SIMPLE_LOG_COLUMNS_KEY)
    const v: unknown = raw ? JSON.parse(raw) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as LogColumnsSaved) : DEFAULT_LOG_COLUMNS
  } catch {
    return DEFAULT_LOG_COLUMNS
  }
}

/** Save Simple's choice; null (a reset) forgets it. */
export function writeSimpleLogColumns(columns: LogColumnsSaved | null): void {
  try {
    if (columns == null) window.localStorage.removeItem(SIMPLE_LOG_COLUMNS_KEY)
    else window.localStorage.setItem(SIMPLE_LOG_COLUMNS_KEY, JSON.stringify(columns))
  } catch {
    /* storage blocked: the choice still holds for this run */
  }
}
