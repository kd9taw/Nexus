/** WHAT THE OPERATOR CHANGED: every setting that is not as Nexus starts out, by the station's own defaults
 * (`defaults.json`, written from the program and held to it by a test there). What counts as a setting, and where each
 * one stands: `settingPlaces.ts`.
 *
 * Read from what is SAVED: a change still waiting for its Apply is not one yet.
 */
import { t } from '../i18n'
import type { Settings } from '../types'
import { predictionGainDbi } from './antenna'
import defaults from './defaults.json'
import { isSafety, SAFETY, SECRET } from './howSaves'
import { sectionById, type SettingsTabId } from './registry'
import { NOT_FROM_THE_LIST, SETTING_PLACES, type Place } from './settingPlaces'

type Values = Record<string, unknown>
export const DEFAULTS = defaults as unknown as Values

/** One line of the page: the settings that stand under one name in one place. */
export interface Line {
  id: string
  tab: SettingsTabId
  at: string
  /** Its name on its page. */
  name: string
  /** What the list calls it: one of several under that name says which it is. */
  called: string
  keys: (keyof Settings)[]
  /** False for what is never set from a list (settingPlaces.ts). */
  putBack: boolean
}

/** Switches named for being on whose setting says off. */
const SAYS_OFF: ReadonlySet<string> = new Set(['satDopplerOff', 'satPassAlertSoundOff'])

/** Shares of full power, which their pages show in percent. */
const PERCENT: ReadonlySet<string> = new Set(['maxPowerPhone', 'maxPowerCw', 'maxPowerDigital', 'txLevel'])

/** Nothing set, however the station writes it. */
const empty = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (typeof v === 'object' && Object.keys(v).length === 0)
export const isDefault = (key: string, v: unknown): boolean => {
  const d = DEFAULTS[key]
  // Not stated, as by a second radio from before it had its own: no difference to claim.
  if (v === undefined) return true
  // A switch the station leaves out while it is off.
  if (d === undefined && v === false) return true
  return sameValue(d, v)
}
/** The same value, whatever order its parts come in and however many digits a number was written with. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (empty(a) && empty(b)) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a))
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [x, y] = [a as Values, b as Values]
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameValue(x[k], y[k]))
}

const placeOf = (key: string): Place | null => {
  const p = SETTING_PLACES[key as keyof Settings]
  return p === undefined || typeof p === 'string' ? null : p
}
export const nameOf = (p: Pick<Place, 'name'>): string => (typeof p.name === 'string' ? t(p.name) : p.name.name)
export const tabOf = (at: string): SettingsTabId => sectionById(at.split('--')[0])!.tab

/** The lines of these settings, in the order of the pages. */
export function linesOf(keys: readonly string[]): Line[] {
  const lines = new Map<string, Line>()
  for (const key of keys as (keyof Settings)[]) {
    const p = placeOf(key)
    if (!p) continue
    const name = nameOf(p)
    const own = SAFETY[key]
    const called = own ? t(own) : name
    const id = `${p.at} ${called}`
    const free = !NOT_FROM_THE_LIST.has(key) && !isSafety(key) && !SECRET.includes(key)
    const line = lines.get(id)
    if (line) {
      line.keys.push(key)
      line.putBack &&= free
    } else lines.set(id, { id, tab: tabOf(p.at), at: p.at, name, called, keys: [key], putBack: free })
  }
  return [...lines.values()]
}

/** The antenna's one gain box, over the three figures it can be from: the page speaks of the one in use. All three are put
 *  back together, or an old RX gain would step in. */
const GAIN: ReadonlySet<string> = new Set(['antTxGainDbi', 'antRxGainDbi', 'antTypeGainDbi'])

export const changedKeys = (saved: Settings): string[] =>
  Object.entries(saved)
    .filter(([k, v]) => placeOf(k) && (GAIN.has(k) ? predictionGainDbi(saved) !== 0 : !isDefault(k, v)))
    .map(([k]) => k)

const figure = (n: number): string => String(Math.round(n * 1000) / 1000)

/** What a line's settings hold in `from`, in words; null where they are more than a line can say. */
export function wordsFor(line: Line, from: Values): string | null {
  if (line.keys.some((k) => GAIN.has(k))) return figure(predictionGainDbi(from as unknown as Settings))
  const parts = line.keys.map((key) => {
    const v = from[key]
    const words = placeOf(key)?.words
    if (typeof v === 'boolean' || (v === undefined && typeof DEFAULTS[key] === 'boolean'))
      return (v === true) !== SAYS_OFF.has(key) ? t('settings.saving.on') : t('settings.saving.off')
    if (empty(v)) return t('settings.saving.none')
    const word = words?.[String(v)]
    if (word) return t(word)
    if (typeof v === 'number' && PERCENT.has(key)) return `${Math.round(v * 100)} %`
    if (typeof v === 'number') return figure(v)
    if (typeof v === 'string') return v
    if (Array.isArray(v) && v.length <= 6 && v.every((x) => typeof x === 'string' || typeof x === 'number')) return v.join(', ')
    return null
  })
  return parts.includes(null) ? null : [...new Set(parts)].join(' / ')
}

/** These settings as Nexus starts out. */
export const startingValues = (keys: readonly string[]): Partial<Settings> =>
  Object.fromEntries(keys.map((k) => [k, DEFAULTS[k] ?? null])) as Partial<Settings>
