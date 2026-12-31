/** WHAT WAS TYPED AND NEVER SAVED. The names (never the values: some are logins) of the changes that are typed in
 *  Settings and that the station does not have, kept on this computer for as long as that is so. Nexus closed, restarted
 *  or crashed with some of them: the next start says which, once. Nothing is ever sent from here. */
const KEY = 'nexus.settings.waiting'

/** Whose names: the page's own, or those of an editor on it that has its own Save. */
const noted = new Map<string, readonly string[]>()

export function noteWaiting(mine: readonly string[], who = 'page'): void {
  if (mine.length > 0) noted.set(who, mine)
  else noted.delete(who)
  const names = [...new Set([...noted.values()].flat())]
  try {
    if (names.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(names))
  } catch {
    // Storage refused: the bar on the page still says what waits.
  }
}

/** The names left by a Nexus that closed with changes not saved, and forget them. */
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
