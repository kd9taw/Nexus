// THE HELP BEHIND THE "?" IN SETTINGS, and the switch that keeps it all open.
//
// A setting is its name, its control and one "?" button; its ordinary help text is on the page but `hidden` until the
// button is pressed. "Always show help" (settings/helpAlways.ts, the switch in the panel's header) shows every help
// text where it always stood, with no "?" at all.
//
// ⛔ WHAT NEVER GOES IN `<Help>`: a warning about transmitting, anything about safety, losing data, or what is sent to
// whom, where a password or key is kept, who else may command the radio, and any line that says how things stand now (a
// status, a reason a control is off). Those are plain `settings-hint` / `settings-note` / `settings-warn` elements, or
// `<Help stays>`, always on the page; a text that is only sometimes such a line `stays={when it is}`. In doubt: open.
// `settings/helpIndex.test.ts` holds the list of the ones that must stay open.
//
// WHY THE BUTTON IS OUTSIDE THE LABEL. A `<label>` names its control by everything inside it and hands a click to the
// first control inside it. A "?" within the label would be read out as part of every setting's name and could take the
// label's click, so `SettingsField` draws the button beside the label, and the help text itself stays where it was.
//
// OUTSIDE SETTINGS (a wizard, a section drawn alone) there is no provider, and help is simply shown.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { HTMLAttributes, ReactElement, ReactNode } from 'react'
import { t, type MessageKey, type Params } from '../i18n'
import { T } from '../i18n/T'
import { HelpWasUnder } from './SettingsWasUnder'

/** Whether every help text is shown (the switch). True where nothing provides it. */
export const SettingsHelpAlways = createContext(true)

/** The help text a search pick is pointing at, by its `Help` name; a new object for every pick. */
export const SettingsHelpTarget = createContext<{ name: string } | null>(null)

/** Opens whatever shut line this is drawn in (`ServiceLine`), so a help text found by search is on the page. */
export const SettingsReveal = createContext<() => void>(() => {})

interface FieldHelp {
  shown: boolean
  /** A help text joins its setting: the field draws its "?" while it has one, and names it in `aria-controls`. */
  join: (id: string, name?: string) => () => void
  open: () => void
}
const FieldHelpContext = createContext<FieldHelp | null>(null)

/** The words a "?" is named by: its setting's label, or the heading of the part it stands in. */
function nameNear(el: HTMLElement | null): string {
  const field = el?.closest('.settings-field')
  // Its own label, not that of a setting drawn inside it.
  const own = [...(field?.querySelectorAll('.settings-label') ?? [])].find((l) => l.closest('.settings-field') === field)
  const part = el?.closest('.settings-featgroup, .settings-group, .settings-section')
  const heading = part?.querySelector('.settings-featgroup-title, legend')
  // A field with no label is a button on its own: its words are its name.
  const button = field?.querySelector('button:not(.settings-help-btn)')
  return [own, button, heading].map((e) => e?.textContent?.trim()).find(Boolean) ?? ''
}

function HelpButton({ open, controls, onToggle, words }: { open: boolean; controls: string; onToggle: () => void; words?: string }) {
  const ref = useRef<HTMLButtonElement | null>(null)
  const [name, setName] = useState('')
  // Read after every draw: the label is the setting's own, and changes with the language.
  useLayoutEffect(() => {
    const now = nameNear(ref.current)
    if (now !== name) setName(now)
  })
  const label = name ? t('settings.help.for', { name }) : t('settings.help.word')
  return (
    <button
      ref={ref}
      type="button"
      className={`settings-help-btn${words ? ' settings-help-btn--words' : ''}`}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      {/* Drawn by the style sheet, so the page's text holds no stray "?". */}
      <span className="settings-help-mark" aria-hidden="true" />
      {words && <span aria-hidden="true">{words}</span>}
    </button>
  )
}

interface FieldProps extends HTMLAttributes<HTMLElement> {
  /** `label` (the default) wraps one control and names it; `div` holds a control that is named another way. */
  as?: 'label' | 'div'
  children: ReactNode
}

/** One setting, with the "?" for the help text in it. Draws no "?" when it holds none, or when help is always shown. */
export function SettingsField({ as = 'label', className = 'settings-field', children, ...rest }: FieldProps) {
  const always = useContext(SettingsHelpAlways)
  const [open, setOpen] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  // The names of the help texts in it: the last one says where the setting was.
  const [named, setNamed] = useState<string | undefined>()
  const api = useMemo<FieldHelp>(
    () => ({
      shown: always || open,
      join: (id, name) => {
        setIds((prev) => [...prev, id])
        setNamed(name)
        return () => setIds((prev) => prev.filter((x) => x !== id))
      },
      open: () => setOpen(true),
    }),
    [always, open],
  )
  const asks = !always && ids.length > 0
  return (
    <FieldHelpContext.Provider value={api}>
      <div className={className} data-help={asks ? '' : undefined} {...rest}>
        {as === 'label' ? <label className="settings-field-in">{children}</label> : children}
        {asks && open && <HelpWasUnder help={named} />}
        {asks && <HelpButton open={open} controls={ids.join(' ')} onToggle={() => setOpen((v) => !v)} />}
      </div>
    </FieldHelpContext.Provider>
  )
}

interface HelpProps {
  /** Its catalogue key, or keys where the text is chosen from several: what the search reads (settings/helpIndex.ts). */
  k?: MessageKey | readonly MessageKey[]
  /** The name of a help text that is not in the catalogue yet (its English is written in the page). */
  id?: string
  vals?: Params
  tags?: Record<string, ReactElement>
  /** A paragraph under a heading, instead of a line under a setting. */
  note?: boolean
  /** On the page whatever the switch says: just now it tells how things stand (why a control is off), or its row's
   *  help is one that never shuts (the head of this file). */
  stays?: boolean
  className?: string
  /** The text itself, where it is more than the one key. */
  children?: ReactNode
}

/** An ordinary help text: shut behind its setting's "?", or behind one of its own where it belongs to no setting. */
export function Help({ k, id, vals, tags, note = false, stays = false, className = '', children }: HelpProps) {
  const domId = useId()
  const always = useContext(SettingsHelpAlways)
  const target = useContext(SettingsHelpTarget)
  const reveal = useContext(SettingsReveal)
  const inField = useContext(FieldHelpContext)
  const field = stays ? null : inField
  const [ownOpen, setOwnOpen] = useState(false)
  const names: readonly string[] = id ? [id] : k === undefined ? [] : typeof k === 'string' ? [k] : k
  const join = field?.join
  // Joined by the field's own `join`, which is remade when it opens: only the field itself matters here.
  const joinRef = useRef(join)
  joinRef.current = join
  const name = names[0]
  useLayoutEffect(() => joinRef.current?.(domId, name), [domId, stays, name])
  const wanted = target !== null && names.includes(target.name)
  useEffect(() => {
    if (!wanted) return
    reveal()
    if (field) field.open()
    else setOwnOpen(true)
    // One pick, one opening: `target` is a new object for each, and nothing else may open it again.
  }, [target, wanted])
  const shown = stays || (field ? field.shown : always || ownOpen)
  const Tag = note ? 'p' : 'span'
  const text = (
    <Tag
      id={domId}
      className={`${note ? 'settings-note' : 'settings-hint'}${className ? ` ${className}` : ''}`}
      hidden={!shown}
      data-help-name={names.join(' ') || undefined}
      data-help-found={wanted ? '' : undefined}
    >
      {children ?? (typeof k === 'string' ? <T k={k} tags={tags} vals={vals} /> : null)}
    </Tag>
  )
  if (field || always || stays) return text
  return (
    <>
      <span className="settings-help-line">
        <HelpButton open={ownOpen} controls={domId} onToggle={() => setOwnOpen((v) => !v)} words={t('settings.help.about')} />
      </span>
      {text}
      {ownOpen && <HelpWasUnder help={names[0]} />}
    </>
  )
}
