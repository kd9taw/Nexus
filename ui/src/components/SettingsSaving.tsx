// WHAT THE OPERATOR SEES OF SAVING: the bar at the foot of Settings, a transmit safety value's own Save under its row,
// and the settled line a group that waits for Apply shows until Change is pressed. Which setting saves which way is
// settings/howSaves.ts; when, settings/useSaving.ts. Outside Settings there is no provider and these draw nothing.
import { createContext, useContext, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import type { Settings } from '../types'
import { APPLY_GROUPS, LIVE, SECRET, groupOf, isSafety, labelKeyOf, type ApplyGroup, type SettingKey } from '../settings/howSaves'
import { osnOn, type OsnSwitch } from '../settings/patch'
import type { Line, Press, Saved, Shown } from '../settings/useSaving'

export interface SavingView {
  form: Settings
  saved: Settings
  /** Every changed setting that waits, for its Apply or its own Save. */
  waiting: string[]
  shownOf: (key: string) => Shown | undefined
  status: 'idle' | 'saving' | 'saved' | 'loading'
  /** An OFF of the network is on its way to the station: said, and holds up nothing. */
  storing: boolean
  last: Saved | null
  /** A save the station or a check refused: its settings, still as typed on the page. */
  held: string[]
  apply: (group: ApplyGroup) => void
  /** Whether applying these also asks the radio (Test CAT). */
  asksRadio: (keys: string[]) => boolean
  /** The radio the page shows, with two or more. */
  radioName: string | null
  saveSafety: (keys: string[]) => void
  putBack: (keys: string[]) => void
  undo: () => void
  retry: () => void
  go: (group: ApplyGroup) => void
  /** Groups opened by Change, and those a fault or a first start keeps open. */
  open: ReadonlySet<ApplyGroup>
  setOpen: (group: ApplyGroup, open: boolean) => void
}
export const SettingsSaving = createContext<SavingView | null>(null)

export function waitingName(key: string, shown?: Shown): string {
  const k = labelKeyOf(key)
  return k ? t(k) : shown?.name || key
}

/** A stored value in words: a switch is On or Off, an empty box "none". Lists show their own option's words where the
 *  page has seen them. */
function inWords(key: string, value: unknown, s: Settings, seen?: string | null): string {
  if (key === 'rigModel') return s.rigModelName || (value ? String(value) : t('settings.saving.none'))
  if (key === 'maxPowerPhone' || key === 'maxPowerCw' || key === 'maxPowerDigital') {
    return value == null ? t('settings.saving.none') : `${Math.round(Number(value) * 100)}%`
  }
  if (typeof value === 'boolean') return value ? t('settings.saving.on') : t('settings.saving.off')
  if (seen) return seen
  return value == null || value === '' ? t('settings.saving.none') : String(value)
}

function change(v: SavingView, key: string): string {
  const name = waitingName(key, v.shownOf(key))
  const seen = v.shownOf(key)
  const was = (v.saved as unknown as Record<string, unknown>)[key]
  const now = (v.form as unknown as Record<string, unknown>)[key]
  // A secret shows no value, and a table of several settings has none to show.
  if (SECRET.includes(key as SettingKey) || (now !== null && typeof now === 'object')) return name
  return t('settings.saving.change', { name, from: inWords(key, was, v.saved, seen?.from), to: inWords(key, now, v.form, seen?.to) })
}

const titleOf = (g: ApplyGroup): string => {
  const title = APPLY_GROUPS[g].title
  return typeof title === 'string' ? t(title) : title.name
}

/** The network's switches as they are named where they are turned on. */
const osnNames = (): Record<OsnSwitch, string> => ({
  takePart: t('osn.settings.takePart.label'),
  showScores: t('osn.settings.showScores.label'),
  sendHeard: t('osn.settings.heard.label'),
  figures: t('osn.settings.figures.use'),
  notices: t('osn.settings.notices.label'),
})

/** What the bar says of an Apply or a limit's Save once it is done: one setting with its new value, several by their
 *  group. An Undo for a limit only: what was applied together (a connection, a login, a yes to sharing) is not taken
 *  back with one press. */
export function savedLine(press: Press, was: Settings, form: Settings, radioName: string | null): Line | null {
  const keys = Object.keys(press.values).filter((k) => !LIVE.includes(k as SettingKey))
  const group = keys.map(groupOf).find((g) => g !== null)
  if (keys.length === 0) return null
  const line = (name: string, to: string | null = null, from: string | null = null): Line => ({ name, from, to, undo: keys.every(isSafety) })
  if (press.values.osn) {
    const osn = press.values.osn as Settings['osn']
    const name = osnNames()
    const turned = (Object.keys(name) as OsnSwitch[]).filter((k) => osnOn(osn, k) !== osnOn(was.osn, k))
    if (turned.length === 0) return line(titleOf('osn'))
    const names = turned.map((k) => name[k]).join(', ')
    return line(names, turned.length > 1 || turned[0] === 'figures' ? null : osnOn(osn, turned[0]) ? t('settings.saving.on') : t('settings.saving.off'))
  }
  const named = keys.filter((k) => labelKeyOf(k) || (groupOf(k) === null && press.shown.get(k)?.name))
  if (group && named.length !== 1) return line(group === 'radio' && radioName ? `${titleOf(group)}: ${radioName}` : titleOf(group))
  const key = named[0] ?? keys[0]
  const seen = press.shown.get(key)
  const value = press.values[key]
  const plain = SECRET.includes(key as SettingKey) || (value !== null && typeof value === 'object')
  const now = { ...form, ...press.values }
  return plain
    ? line(waitingName(key, seen))
    : line(waitingName(key, seen), inWords(key, value, now, seen?.to), inWords(key, (was as unknown as Record<string, unknown>)[key], was, seen?.from))
}

/** A pressed button goes with the line it stood on, and the keyboard with it: it is put on `next` then. One greyed while
 *  its save runs has it back after; one the operator took elsewhere is left there. */
function useKeepsKeyboard(next: (from: string) => HTMLElement | null) {
  const at = useRef<{ el: HTMLButtonElement; from: string } | null>(null)
  useLayoutEffect(() => {
    if (!at.current) return
    const { el, from } = at.current
    if (el.isConnected && (el.disabled || el === document.activeElement)) return
    at.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    ;(el.isConnected ? el : next(from))?.focus({ preventScroll: true })
  })
  return (from = '') => ({
    onFocusCapture: (e: FocusEvent) => {
      at.current = e.target instanceof HTMLButtonElement ? { el: e.target, from } : null
    },
    onBlurCapture: (e: FocusEvent) => {
      if (e.target.isConnected && !(e.target as HTMLButtonElement).disabled) at.current = null
    },
  })
}

/** The bar's words: what waits (one line per group), what was refused, or what was saved last, with Undo. */
export function SaveBar() {
  const v = useContext(SettingsSaving)
  const said = useRef<HTMLSpanElement>(null)
  const keyboard = useKeepsKeyboard(() => said.current)
  if (!v) return null
  const groups = (Object.keys(APPLY_GROUPS) as ApplyGroup[]).filter((g) => v.waiting.some((k) => groupOf(k) === g))
  const safety = v.waiting.filter(isSafety)
  const held = v.held.length > 0
  const saving = !held && (v.status === 'saving' || v.storing)
  const last = held || saving ? null : v.last
  const words = held
    ? t('settings.saving.refused', { names: v.held.map((k) => v.shownOf(k)?.name || waitingName(k)).join(', ') }) +
      // An OFF of the network on its way is said here too: until it is stored, the station still shares.
      (v.storing ? ` ${t('settings.panel.saving')}` : '')
    : saving
      ? t('settings.panel.saving')
      : last?.back
        ? t('settings.saving.wasPutBack', { names: last.name })
        : last
          ? !last.name
            ? t('settings.panel.saved')
            : last.to === null
              ? t('settings.saving.saved', { name: last.name })
              : t('settings.saving.savedAs', { name: last.name, value: last.to })
          : groups.length === 0 && safety.length === 0
            ? t('settings.saving.how')
            : ''
  return (
    <div className="settings-savebar" {...keyboard()}>
      {groups.map((g) => {
        // A key that only moves with another is not named: "Rig Model" says it.
        const keys = v.waiting.filter((k) => groupOf(k) === g)
        const named = keys.filter((k) => APPLY_GROUPS[g].keys[k as SettingKey] !== null || v.shownOf(k)?.name)
        const lines = [...new Set((named.length > 0 ? named : keys).map((k) => change(v, k)))]
        const radio = APPLY_GROUPS[g].reaches === 'radio'
        return (
          <div className="settings-waits" role="status" key={g} data-group={g}>
            <span className="settings-waits-words">
              <button type="button" className="settings-linkbtn" onClick={() => v.go(g)}>
                {g === 'radio' && v.radioName ? `${titleOf(g)}: ${v.radioName}` : titleOf(g)}
              </button>{' '}
              <strong>{t('settings.saving.notApplied')}</strong> {lines.join(' · ')}.{' '}
              {radio ? t('settings.saving.nothingSent') : t('settings.saving.oldInUse')}
            </span>
            <button type="button" className="settings-save" disabled={v.status === 'saving'} onClick={() => v.apply(g)}>
              {g === 'radio' && v.asksRadio(keys) ? t('settings.saving.applyTest') : t('settings.saving.apply')}
            </button>
            <button type="button" className="settings-refresh" onClick={() => v.putBack(keys)}>
              {t('settings.saving.discard')}
            </button>
          </div>
        )
      })}
      {safety.length > 0 && (
        <div className="settings-waits">
          <span className="settings-waits-words" role="status">
            {t('settings.saving.safetyWaits', { names: safety.map((k) => waitingName(k, v.shownOf(k))).join(', ') })}
          </span>
        </div>
      )}
      {/* One line, never drawn anew: a screen reader reads out what changes in it. */}
      <div className="settings-waits" data-empty={words === '' ? '' : undefined}>
        <span
          ref={said}
          role="status"
          tabIndex={-1}
          className={`settings-saveline ${held ? 'settings-waits-words' : last && !last.back ? 'settings-ok' : 'settings-hint'}`}
        >
          {words}
        </span>
        {held && (
          <button type="button" className="settings-save" onClick={v.retry}>
            {t('settings.saving.retry')}
          </button>
        )}
        {held && (
          <button type="button" className="settings-refresh" onClick={() => v.putBack(v.held)}>
            {t('settings.saving.putBack')}
          </button>
        )}
        {last?.undo && (
          <button type="button" className="settings-refresh" onClick={v.undo}>
            {t('settings.saving.undo')}
          </button>
        )}
      </div>
    </div>
  )
}

/** Under a transmit safety value while it is typed and not saved: what Nexus still uses, Save and Keep. */
export function SafetySave({ keys }: { keys: SettingKey[] }) {
  const v = useContext(SettingsSaving)
  const keyboard = useKeepsKeyboard((key) => document.querySelector<HTMLElement>(`[data-setting="${key}"]`))
  return (
    <>
      {keys
        .filter((k) => v?.waiting.includes(k))
        .map((k) => {
          const old = inWords(k, v!.saved[k], v!.saved, v!.shownOf(k)?.from)
          const now = inWords(k, v!.form[k], v!.form, v!.shownOf(k)?.to)
          const name = keys.length > 1 ? waitingName(k, v!.shownOf(k)) : ''
          return (
            <span className="settings-notsaved" role="status" key={k} {...keyboard(k)}>
              <span>
                {name && <strong>{name}: </strong>}
                {t('settings.saving.notSavedYet', { value: old })}
              </span>
              <button type="button" className="settings-save" onClick={() => v!.saveSafety([k])}>
                {t('settings.saving.saveValue', { value: now })}
              </button>
              <button type="button" className="settings-refresh" onClick={() => v!.putBack([k])}>
                {t('settings.saving.keepValue', { value: old })}
              </button>
            </span>
          )
        })}
    </>
  )
}

/** Whether a group's boxes are on the page: changed, opened by Change, or kept open by a fault or a first start. */
function useOpen(group: ApplyGroup): boolean {
  const v = useContext(SettingsSaving)
  return !v || v.open.has(group) || v.waiting.some((k) => groupOf(k) === group)
}

/** A settled group: one line of what is in use, never of a change that waits, with Change. */
export function SettledLine({ group, values, more }: {
  group: ApplyGroup
  values: (inUse: Settings) => (string | null | undefined | false)[]
  /** A second line under the first, for a group of two parts. */
  more?: (inUse: Settings) => string
}) {
  const v = useContext(SettingsSaving)
  const open = useOpen(group)
  if (!v || (open && !v.open.has(group))) return null
  const words = values(v.saved).filter((x): x is string => typeof x === 'string' && x.trim() !== '')
  return (
    <div className="settings-settled" data-group={group}>
      <span className="settings-settled-values">
        <span>{words.length > 0 ? words.join(' · ') : t('settings.saving.notSet')}</span>
        {more && <span>{more(v.saved)}</span>}
      </span>
      <button
        type="button"
        className="settings-refresh"
        aria-expanded={open}
        aria-label={open ? t('settings.saving.doneFor', { name: titleOf(group) }) : t('settings.saving.changeFor', { name: titleOf(group) })}
        onClick={() => v.setOpen(group, !open)}
      >
        {open ? t('settings.saving.done') : t('settings.saving.changeIt')}
      </button>
    </div>
  )
}

/** The boxes of a group that waits for Apply: on the page always, `hidden` while the group is settled, so a search, a
 *  link and a screen reader's list find them where they stand. */
export function Waits({ group, children }: { group: ApplyGroup; children: ReactNode }) {
  const open = useOpen(group)
  return (
    <div className="settings-waitsfor" data-waits={group} hidden={!open}>
      {children}
    </div>
  )
}

/** The groups opened by hand, forgotten when Settings closes. */
export function useOpenGroups(): [ReadonlySet<ApplyGroup>, (g: ApplyGroup, open: boolean) => void] {
  const [open, setOpen] = useState<ReadonlySet<ApplyGroup>>(new Set())
  return [
    open,
    (g, on) =>
      setOpen((prev) => {
        if (prev.has(g) === on) return prev
        const next = new Set(prev)
        if (on) next.add(g)
        else next.delete(g)
        return next
      }),
  ]
}
