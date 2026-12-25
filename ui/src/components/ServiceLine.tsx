// ONE SERVICE OR PROGRAM, ONE LINE in Settings: its name, a light and its state in words, opening to its
// settings. The name is the heading the page already draws (a card's title, a section's legend); this draws the rest
// of the line and holds the settings under it.
//
// ⛔ THE LIGHT CLAIMS ONLY WHAT WAS CHECKED. An account's comes from its last round trip (settings/connHealth.ts, the
// same words as its Connections row). A program's is green only where Nexus knows it answered; "on" with nothing to
// tell is grey and says so.
//
// SHUT, THE SETTINGS ARE HIDDEN, NOT GONE: half-typed text stays, and a control that a Save finds out of range opens
// its line, because the browser cannot show its message on a hidden box and the Save would stop without a word.
import { createContext, useContext, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import { t } from '../i18n'
import { connState, dotClass, stateLabel, whenText } from '../settings/connHealth'
import type { CredStatus } from '../types'
import { ChangedCount } from './SettingsChanged'
import { SettingsOpenTarget } from './SettingsGroup'
import { SettingsHelpAlways, SettingsReveal } from './SettingsHelp'

/** Where a link or a search has just brought the operator, a new object each time. Brought to a whole section, its lines
 *  open: what they came for is behind one of them, and it is on the page, as it was when nothing was shut. A press on
 *  the section list only goes there. */
export const SettingsLanding = createContext<{ at: string } | null>(null)

export interface LineState {
  dot: 'on' | 'bad' | 'warn' | 'off'
  words: string
}

/** An account's light: its Connections row's, or "not known" until that has been read. */
export function accountState(creds: CredStatus[], id: string): LineState {
  const c = creds.find((x) => x.id === id)
  if (!c) return { dot: 'off', words: t('settings.serviceLine.unknown') }
  const s = connState(c)
  const when = whenText(c, s)
  return { dot: dotClass(s), words: when ? `${stateLabel(s)} · ${when}` : stateLabel(s) }
}

/** A plain http address: the API key travels to it unencrypted. */
export const plainHttp = (url: string | null | undefined): boolean => /^http:\/\//i.test((url ?? '').trim())

/** Cloudlog's light: its account's, and while its address is plain http that the key is not encrypted, because the
 *  note that says so stands behind the line. Never better than amber then, and a failure stays red. */
export function cloudlogState(creds: CredStatus[], url: string | null | undefined): LineState {
  const s = accountState(creds, 'cloudlog')
  if (!plainHttp(url)) return s
  return { dot: s.dot === 'bad' ? 'bad' : 'warn', words: `${s.words} · ${t('settings.serviceLine.plainHttp')}` }
}

/** A program Nexus sends to: off, or on with whether it answered where that is known (`up`). */
export function programState(on: boolean, up?: boolean | null): LineState {
  if (!on) return { dot: 'off', words: t('settings.serviceLine.off') }
  if (up === true) return { dot: 'on', words: t('settings.serviceLine.answers') }
  if (up === false) return { dot: 'bad', words: t('settings.serviceLine.silent') }
  return { dot: 'off', words: t('settings.serviceLine.unchecked') }
}

interface Props {
  /** The name on the line, for a screen reader: the heading beside it. */
  name: string
  /** The registry id a deep link or a search uses for this card (`<section>--<group>`, or a section): pointed at, the
   *  line opens. */
  target: string
  state: LineState
  children: ReactNode
}

export function ServiceLine({ name, target, state, children }: Props) {
  // Outside Settings nothing provides the switch, and everything is open; with "Always show help" on, the page is as
  // it was, every service open, until one is shut by hand.
  const always = useContext(SettingsHelpAlways)
  const aim = useContext(SettingsOpenTarget)
  const landing = useContext(SettingsLanding)
  const outer = useContext(SettingsReveal)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? always
  const id = useId()
  // Opened in the very draw that brings the operator here, not after it: the panel scrolls to the section as it then
  // stands, and a line that opened later would leave the page hundreds of pixels past it.
  const [seen, setSeen] = useState<{ aim: string | null; landing: { at: string } | null }>({ aim: null, landing: null })
  if (seen.aim !== aim || seen.landing !== landing) {
    setSeen({ aim, landing })
    const aimed = seen.aim !== aim && aim === target
    const landed = seen.landing !== landing && (landing?.at === target || landing?.at === target.split('--')[0])
    if (aimed || landed) setChosen(true)
  }
  return (
    <>
      <button
        type="button"
        className="service-line"
        aria-expanded={open}
        aria-controls={id}
        aria-label={t('settings.serviceLine.aria', { name, state: state.words })}
        onClick={() => setChosen(!open)}
      >
        <span className={`conn-dot ${state.dot}`} aria-hidden="true" />
        <span className={`service-line-state ${state.dot}`}>{state.words}</span>
        <ChangedCount at={target} />
        <ChevronRight size={13} className="service-line-chevron" aria-hidden="true" />
      </button>
      <div
        id={id}
        className="service-line-body"
        hidden={!open}
        onInvalidCapture={() => {
          if (!open) flushSync(() => setChosen(true))
        }}
      >
        <SettingsReveal.Provider
          value={() => {
            outer()
            setChosen(true)
          }}
        >
          {children}
        </SettingsReveal.Provider>
      </div>
    </>
  )
}
