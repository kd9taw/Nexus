/** THE SETTINGS PATCH SEAM — how a surface saves the settings fields it owns, and only those.
 *
 * `set_settings` takes a WHOLE settings struct and makes it the truth for every field in it. It
 * cannot take a partial: a missing field deserialises to its default. So every writer sends a whole
 * struct, and what decides whether a save is correct is where the fields it does NOT own come from.
 *
 * They must come from the backend at save time, never from a copy the surface has been holding. A
 * view that read the settings when it opened and later saved `{ ...itsCopy, ...change }` wrote its
 * copy's value of every other field back over whatever had changed since, silently: the Contest
 * view's scoring chips turned simultaneous radios back on after "use one radio" in the launch
 * picker, handed the log back to the operator from before a seat swap, and sent the dial back to
 * where the rig was when the view opened — which the radio loop then commands, because a saved dial
 * that differs from the rig's is a retune. The CW cockpit's macro-set switch did the same from the
 * copy it reads when the CW view opens, and the Settings form's own Save did it for every field the
 * operator had not touched.
 *
 * `patchSettings(edit)` reads the settings the backend holds NOW and saves them with `edit`'s fields
 * applied. `edit` is handed that read, so a change that depends on the current value (one id toggled
 * in a list, one key inside `macros`) is made against the live value, not against a copy.
 *
 * `changedSince(baseline, form)` is the Settings form's side of it: the fields the form changed
 * since it loaded or last saved, which is what its Save sends. It compares what the form would send
 * with what the form loaded, so every field the form writes counts — an edit, and anything the form
 * or its save rewrites.
 *
 * Patches from this window run one after another, each reading only once the one before it has
 * been written. Two made back to back (a quick tick, tick down the Field Day bonus list) would
 * otherwise both read before either wrote, and the second would write the first away. A narrow
 * save that reads before it writes joins the same queue (`inSettingsQueue`), so a whole-struct
 * patch read before it cannot write its old copy back over it.
 *
 * ⚠️ The read and the write are two calls. A change from elsewhere that lands between them — a
 * window of milliseconds — is still overwritten. Closing it needs the backend to apply the fields
 * under its own lock.
 *
 * `setSettings` is imported directly only by the modules `writers.test.ts` lists, each of which
 * reads the settings immediately before it writes; every other writer goes through here.
 */
import { getSettings, setSettings, updateRadioProfile, type RadioProfilePatch } from '../api'
import type { AppSnapshot, OsnSettings, RadioProfile, Settings } from '../types'

/** The last patch this window started: the next one reads only after it has been written. */
let previous: Promise<unknown> = Promise.resolve()

/** Run `save` (a read of the settings and a write made from it) in this window's queue: only once
 *  every save started before it has been written, and before any started after it. A failed save
 *  rejects for its caller and does not hold up the next one. `patchSettings` and `patchRadio` run
 *  through it, and so does a narrow save that reads before it writes (the CW dock's key save), so
 *  a whole-struct patch read before that save cannot write its old copy back over it. */
export function inSettingsQueue<T>(save: () => Promise<T>): Promise<T> {
  const write = previous.then(save)
  previous = write.catch(() => undefined)
  return write
}

/** Save `edit`'s fields over the settings the backend holds now. */
export function patchSettings(edit: (current: Settings) => Partial<Settings>): Promise<AppSnapshot> {
  return inSettingsQueue(async () => {
    const current = await getSettings()
    return setSettings({ ...current, ...edit(current) })
  })
}

/** Save `edit`'s fields over ONE radio as the backend holds it now, through the per-radio verb
 *  (`update_radio_profile`), which takes a radio's every field. The same rule as `patchSettings`, for
 *  a radio's own settings: the fields a writer did not change come from the radio as it is now, never
 *  from a copy, so a sound card or keying method set elsewhere since (the radio setup, Settings' Edit
 *  of that radio) is kept. In the same queue as `patchSettings`. Nothing is written for a radio the
 *  station no longer has. */
export function patchRadio(id: number, edit: (current: RadioProfile) => RadioProfilePatch): Promise<AppSnapshot | null> {
  return inSettingsQueue(async () => {
    const current = (await getSettings()).radios?.find((r) => r.id === id)
    return current ? updateRadioProfile(id, edit(current)) : null
  })
}

/** A list the backend adds to while a form that edits it is open — the JS8 55-minute rule puts
 *  the stations it stops on "Never acknowledge heartbeats from these callsigns", as JS8Call's
 *  `addToHbBlacklist` does. The form's own edit of the list — calls it took out since `baseline`,
 *  calls it put in — made against the list as `live` holds it now, never the form's copy, so a call
 *  added since the form loaded is kept. Calls compare upper-cased and trimmed, as the lists hold
 *  them; the live order is kept and the form's new calls follow it. */
export function mergeListEdit(baseline: readonly string[], form: readonly string[], live: readonly string[]): string[] {
  const key = (c: string) => c.trim().toUpperCase()
  const was = new Set(baseline.map(key))
  const now = new Set(form.map(key))
  const out = live.filter((c) => !(was.has(key(c)) && !now.has(key(c))))
  const have = new Set(out.map(key))
  for (const c of form) {
    if (!was.has(key(c)) && !have.has(key(c))) {
      out.push(c)
      have.add(key(c))
    }
  }
  return out
}

/** A table of settings other writers change while a form that edits some of it is open (the Open Spotting
 *  Network's: its watch list, its answer to the band figures): the table as `live` holds it now, with only the
 *  keys the form changed since `baseline`. */
export function mergeKeyEdits<T extends object>(baseline: T | undefined, form: T, live: T | undefined): T {
  const was = (baseline ?? {}) as Record<string, unknown>
  const changed = Object.entries(form).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(was[key]))
  return { ...(live ?? form), ...(Object.fromEntries(changed) as Partial<T>) }
}

/** The Open Spotting Network's own switches, each of which sends something while it is on. */
const OSN_SWITCHES = ['takePart', 'showScores', 'sendHeard', 'figures', 'notices'] as const
export type OsnSwitch = (typeof OSN_SWITCHES)[number]
/** The notices are on until they are turned off; the others are off until they are turned on. */
export const osnOn = (osn: OsnSettings | undefined, key: OsnSwitch): boolean =>
  key === 'notices' ? osn?.notices !== false : osn?.[key] === true
/** The switches that are off in `now` and on in one of the others: without the network's consent none of them is. */
export const osnTurnedOff = (now: OsnSettings, ...were: (OsnSettings | undefined)[]): OsnSwitch[] =>
  OSN_SWITCHES.filter((k) => !osnOn(now, k) && were.some((was) => was?.consented === true && osnOn(was, k)))
/** `osn` with these switches off. With neither of the two main ones left on, the yes to the band figures and to the
 *  decodes ends too. */
export function withOsnOff(osn: OsnSettings, off: readonly OsnSwitch[]): OsnSettings {
  const next = { ...osn }
  for (const key of off) if (osnOn(next, key)) next[key] = false
  if (!next.takePart && !next.showScores) {
    if (next.figures) next.figures = false
    if (next.sendHeard) next.sendHeard = false
  }
  return next
}

/** ⛔ Turn these switches off at the station NOW: asked of the settings as they are when its turn comes, so an Apply
 *  under way that turns one on is followed by this. Answers the settings after it, or null where all were off already
 *  (a save empties the messages waiting to go out: none is made for nothing). */
export function switchOsnOff(off: readonly OsnSwitch[]): Promise<Settings | null> {
  return inSettingsQueue(async () => {
    const live = await getSettings()
    const osn = live.osn && withOsnOff(live.osn, off)
    if (!osn || JSON.stringify(osn) === JSON.stringify(live.osn)) return null
    await setSettings({ ...live, osn })
    return getSettings()
  })
}

/** Fields that describe ONE thing: a form that changed any of them saves all of them. The tune is
 *  the one another writer moves constantly (the rig's knob), and a dial typed in Settings saved
 *  beside the band the knob has since moved to would put that dial on the wrong band. */
const TOGETHER: readonly (keyof Settings)[][] = [['dialMhz', 'band', 'sideband']]

/** The fields of `form` that differ from `baseline`: what a form changed since `baseline` was read.
 *  Compared as JSON because that is what `set_settings` receives — two values that serialise alike
 *  send the same thing. With no baseline every field counts as changed, which is the whole form. */
export function changedSince(baseline: Settings | null, form: Settings): Partial<Settings> {
  if (!baseline) return form
  const was = baseline as unknown as Record<string, unknown>
  const now = form as unknown as Record<string, unknown>
  const changed: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (JSON.stringify(now[key]) !== JSON.stringify(was[key])) changed[key] = now[key]
  }
  for (const unit of TOGETHER) {
    if (unit.some((key) => key in changed)) for (const key of unit) changed[key] = now[key]
  }
  return changed as Partial<Settings>
}
