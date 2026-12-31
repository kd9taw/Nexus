// WHAT A WINDOW THAT SHOWS THE LOGBOOK HOLDS FOR IT, the main window and the Logbook's own window alike: the mode a
// contact typed by hand starts on, and the table's columns.
//
// TWO LOGBOOKS CAN BE OPEN, AND NEITHER WRITES AN OLDER CHOICE OVER THE OTHER'S. The columns and the saved filters are
// each saved whole, from the copy the window holds, so a window that did not know of the other's change would put its own
// older one back at its next. So each save leaves a stamp (`LOGBOOK_CHANGED_KEY`), which every OTHER window hears as a
// `storage` event and reads the station's settings again. Simple's columns are this computer's own key, heard the same way.
import { useCallback, useEffect, useState } from 'react'
import { getSettings, setLogbookColumns } from '../api'
import { t } from '../i18n'
import { withErrorToast } from '../toast'
import type { AppSnapshot, Settings } from '../types'
import { useLayout } from './layout'
import { DEFAULT_LOG_COLUMNS, type LogColumnsSaved } from './logColumns'
import { SIMPLE_LOG_COLUMNS_KEY, readSimpleLogColumns, writeSimpleLogColumns } from './simpleLogColumns'

/** "The Logbook's saved columns or filters changed", for the other windows. SHARED (storage-scope.test.ts). */
export const LOGBOOK_CHANGED_KEY = 'nexus.logbook.changed'

/** After a save of the columns or the filters: tell the other windows. */
export function announceLogbookChanged(): void {
  try {
    localStorage.setItem(LOGBOOK_CHANGED_KEY, String(Date.now()))
  } catch {
    /* storage off: the other window reads them when it is next opened */
  }
}

/** Told when ANOTHER window wrote `key`. */
export function onOtherWindow(key: string, fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === key) fn()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/** The Logbook's column props: the choice, whose it is, and its save. `setSettings` is the window's own mirror. */
export function useLogbookColumns(
  settings: Settings | null,
  setSettings: (change: (prev: Settings | null) => Settings | null) => void,
): { columnsOf: string; columns: LogColumnsSaved | null | undefined; onColumnsChange: (columns: LogColumnsSaved | null) => void } {
  // Simple keeps its own choice, on this computer (features/simpleLogColumns): Full's is not read or written while
  // Simple is on.
  const layout = useLayout()
  const [simple, setSimple] = useState(readSimpleLogColumns)
  // One more each time another window's choice is taken up: the Logbook then drops the choice it made itself
  // (`columnsOf`) and nothing else, so a contact being typed and the search stay.
  const [taken, setTaken] = useState(0)
  useEffect(() => {
    let live = true
    const offFull = onOtherWindow(LOGBOOK_CHANGED_KEY, () => {
      void getSettings()
        .then((s) => {
          if (!live || !s) return
          setSettings((prev) => (prev ? { ...prev, logbookColumns: s.logbookColumns } : prev))
          setTaken((n) => n + 1)
        })
        .catch(() => {})
    })
    const offSimple = onOtherWindow(SIMPLE_LOG_COLUMNS_KEY, () => {
      setSimple(readSimpleLogColumns())
      setTaken((n) => n + 1)
    })
    return () => {
      live = false
      offFull()
      offSimple()
    }
  }, [setSettings])
  const onColumnsChange = useCallback(
    (columns: LogColumnsSaved | null) => {
      if (layout === 'simple') {
        setSimple(columns ?? DEFAULT_LOG_COLUMNS)
        writeSimpleLogColumns(columns)
        return
      }
      setSettings((prev) => (prev ? { ...prev, logbookColumns: columns } : prev))
      void withErrorToast(() => setLogbookColumns(columns).then(announceLogbookChanged), t('logbook.columns.saveFailed'))
    },
    [layout, setSettings],
  )
  return { columnsOf: `${layout}.${taken}`, columns: layout === 'simple' ? simple : settings?.logbookColumns, onColumnsChange }
}

const voiceMode = (mode: string | undefined): string =>
  mode?.toLowerCase() === 'fm' ? 'FM' : mode?.toLowerCase() === 'am' ? 'AM' : 'SSB'

/** `RadioStatus.heldLogMode` as the log writes it. */
const heldMode = (held: string): string => (held === 'cw' ? 'CW' : voiceMode(held))

/** The mode a contact typed by hand starts on, from the section the radio was last operated in: a hand-logged SSB or CW
 *  contact must not start on the digital tier (that silently wrote "FT8" on phone contacts and corrupted awards).
 *
 *  'keyboard' is the PSK cockpit's section (rigModeForView.ts); missing here, a PSK31 contact came up as FT8 (#159).
 *  PSK31 is the sub-mode the cockpit opens on; a QPSK31 contact is one pick away in the Mode field.
 *
 *  `phoneMode` is the status's (`RadioStatus.phoneMode`): SSB, FM or AM as Nexus has the radio. The saved setting
 *  stands in only for a station too old to say it.
 *
 *  `held` is the status's too (`RadioStatus.heldLogMode`) and comes first: a repeater, a bird or APRS has the radio, or
 *  a bird had it until its pass ended, while the section is still the one operated before. */
export function handLogMode(section: string | undefined, phoneMode: string | undefined, tier: string, held?: string): string {
  if (held) return heldMode(held)
  switch (section) {
    case 'phone':
      return voiceMode(phoneMode)
    case 'cw':
      return 'CW'
    case 'rtty':
      return 'RTTY'
    case 'keyboard':
      return 'PSK31'
    case 'jtty':
      return 'JTTY'
    default:
      return tier
  }
}

/** [`handLogMode`] for the section the RADIO is in, which the Keyboard section's own mode names (PSK31, QPSK31, JTTY):
 *  the Logbook's own window and the Satellites screen's log strip. */
export function radioLogMode(radio: AppSnapshot['radio'], tier: string, savedPhoneMode?: string): string {
  const { operatingMode, keyboardMode, phoneMode, heldLogMode } = radio
  if (!heldLogMode && operatingMode === 'keyboard' && keyboardMode) return keyboardMode
  return handLogMode(operatingMode, phoneMode || savedPhoneMode, tier, heldLogMode)
}

/** The frequency a contact is on `offsetHz` from the dial, to the hertz: the screens' log lines and the form take it here. */
export const offDialMhz = (dialMhz: number, offsetHz: number | undefined): number =>
  offsetHz == null ? dialMhz : Math.round(dialMhz * 1e6 + offsetHz) / 1e6

/** The frequency a contact typed by hand in the Logbook starts on, beside its `mode`: the dial, and on RTTY the mark, as
 *  the RTTY screen's log line logs it. By the mode, not the section: a repeater can hold the radio in FM meanwhile. */
export const handLogFreqMhz = (radio: AppSnapshot['radio'], mode: string): number =>
  offDialMhz(radio.dialMhz, mode === 'RTTY' ? radio.rttyMarkOffsetHz : undefined)
