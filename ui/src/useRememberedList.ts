// A filter list that outlives the app: the Spots view's hidden modes and picked bands, and a cockpit pane's picked
// bands and allowed modes, each pane its own copy (`<key>.<scope>`). Kept per window (`surfaceGet`/`surfaceSet`, as
// the Needed board's filter record is), so the Pop out has a copy of its own and neither window moves the other's.
// `useRememberedChoice` is the same for one pick from a list: how far back Hide worked reaches.
// storage-scope.test.ts classifies every key as this seam's.
import { useEffect, useState } from 'react'
import { surfaceGet, surfaceSet } from './features/windowScope'
import { useSessionState } from './useSessionState'

/** What is stored for `key`, checked item by item, or `null` when nothing (or nothing that reads as a list) is. A
 *  stored list only ever narrows the board, so anything that fails the check is dropped rather than kept to empty
 *  the board later: junk reads as "not picked". */
function loadList(key: string, isValid: (item: string) => boolean): string[] | null {
  let raw = surfaceGet(key)
  // An older build kept this list in the session. It moves across once, and never over a remembered one. Written
  // here, not left to the effect, so that a second call of this initializer reads the same answer.
  try {
    const old = sessionStorage.getItem(key)
    if (old != null) {
      if (raw == null) {
        raw = old
        surfaceSet(key, old)
      }
      sessionStorage.removeItem(key)
    }
  } catch {
    /* storage refused: what localStorage answered stands */
  }
  if (raw == null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string' && isValid(item)))]
  } catch {
    return null
  }
}

/** The view (`host` omitted) remembers its list across restarts under `base`; a pane (`host` its scope) remembers
 *  its own under `<base>.<scope>` when `remember` is set, and otherwise keeps a session copy; `null` is a host that
 *  keeps no such list. `useSessionState` has the session and `null` rules. `init` is the list while nothing is
 *  stored (a pane's allowed modes open on the modes it names). */
export function useRememberedList(
  base: string,
  host: string | null | undefined,
  isValid: (item: string) => boolean,
  { remember = false, init = [] }: { remember?: boolean; init?: readonly string[] } = {},
): [string[], React.Dispatch<React.SetStateAction<string[]>>] {
  const remembered = host === undefined || (host !== null && remember)
  const key = host ? `${base}.${host}` : base
  const session = useSessionState<string[]>(base, [...init], remembered ? null : host)
  const [list, setList] = useState<string[]>(() => (remembered ? (loadList(key, isValid) ?? [...init]) : []))
  useEffect(() => {
    if (remembered) surfaceSet(key, JSON.stringify(list))
  }, [remembered, key, list])
  return remembered ? [list, setList] : session
}

/** One choice that outlives the app, for the view (`host` omitted) and for every pane, each its own copy under
 *  `<base>.<scope>`. Written when it is picked and not before, so a window nobody picked in has nothing of its own.
 *  Anything stored that `isValid` refuses reads as `init`. */
export function useRememberedChoice<T>(
  base: string,
  host: string | undefined,
  isValid: (value: unknown) => value is T,
  init: T,
): [T, (value: T) => void] {
  const key = host ? `${base}.${host}` : base
  const [choice, setChoice] = useState<T>(() => {
    try {
      const stored: unknown = JSON.parse(surfaceGet(key) ?? 'null')
      return isValid(stored) ? stored : init
    } catch {
      return init
    }
  })
  return [
    choice,
    (value) => {
      setChoice(value)
      surfaceSet(key, JSON.stringify(value))
    },
  ]
}
