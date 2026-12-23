/** WHAT WAITED AND NEVER WENT OUT. The names (never the values: some are logins) of the changes that are typed in
 *  Settings and not sent, kept on this computer while they wait. Nexus closed or crashed with some of them: the next
 *  start says which, once. Nothing is ever sent from here. */
const KEY = 'nexus.settings.waiting'

export function noteWaiting(names: readonly string[]): void {
  try {
    if (names.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(names))
  } catch {
    // Storage refused: the bar on the page still says what waits.
  }
}

/** The names left by a Nexus that closed with changes waiting, and forget them. */
export function takeLeftWaiting(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    localStorage.removeItem(KEY)
    const names: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string').slice(0, 40) : []
  } catch {
    return []
  }
}
