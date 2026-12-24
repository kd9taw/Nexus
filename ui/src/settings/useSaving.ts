/** WHEN SETTINGS SAVES (which setting saves which way: `howSaves.ts`).
 *
 * The page keeps one form and the copy it was loaded from. After every change this asks what differs, leaves out what
 * waits for Apply or for its own Save, and hands the rest to the page's save, when the operator is done with it:
 *
 *   - a typed box: on Enter, or as it is left. Never a save per letter.
 *   - a slider: as it is let go.
 *   - anything else: at once, but never while a key is down. A list walked with a held arrow, or a switch with a key
 *     resting on it, saves where it ends up.
 *
 * One save at a time, in order; changes made while one is under way go in the next. A save that was refused is not
 * sent again until the operator changes it, presses Try again, or puts it back.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Settings } from '../types'
import { changedSince } from './patch'
import { LIVE, SECRET, waits } from './howSaves'

export interface Shown {
  name: string
  from: string | null
  to: string | null
}
/** What a save replaced and what it left, both read from the station: an Undo puts the first back only where the second
 *  still stands, on the radio and in the "My station" profile the save was for. */
export interface Undo {
  back: Partial<Settings>
  wrote: Partial<Settings>
  profile?: string
}
export interface Saved extends Shown {
  undo: Undo | null
  /** The radio whose own setting this was; null for the station's. */
  radio: number | null
}

/** What a save answered: done; `held`, with the reason said on the page; or `asked`, where a question on screen
 *  decides and saves by itself. */
export type SaveAnswer = 'saved' | 'held' | 'asked'

const TYPED = 'input:not([type]), input[type=text], input[type=number], input[type=password], input[type=search], input[type=email], input[type=url], input[type=tel], input[type=date], input[type=time], textarea'
/** A group of controls that make one value together (the frequency): saved as the group is left. */
const LEAVE = '[data-saves="leave"]'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const record = (s: Settings) => s as unknown as Record<string, unknown>

/** The setting's name as the page shows it, without the live figure some labels carry. */
function nameOf(el: Element): string {
  const field = el.closest('.settings-field')
  const label = field && [...field.querySelectorAll('.settings-label')].find((l) => l.closest('.settings-field') === field)
  const from = label ?? null
  if (from) {
    const copy = from.cloneNode(true) as Element
    copy.querySelectorAll('.settings-value').forEach((v) => v.remove())
    const text = copy.textContent?.trim()
    if (text) return text
  }
  return el.getAttribute('aria-label')?.trim() || el.closest('.settings-section')?.querySelector('legend')?.textContent?.trim() || ''
}

interface Args {
  form: Settings | null
  /** The form as it stands this instant, a save's own answer included, before it is drawn. */
  formRef: { current: Settings | null }
  baseline: { current: Settings | null }
  /** True once the operator, not a load, changed the form. */
  edited: { current: boolean }
  /** Save these settings and no others. Rejects with the reason where the station refuses. */
  save: (keys: string[]) => Promise<SaveAnswer>
  /** Filled in by `save`: what it replaced, and whose it was. */
  stood: { current: Pick<Saved, 'undo' | 'radio'> | null }
}

export function useSaving({ form, formRef, baseline, edited, save, stood }: Args) {
  const saveRef = useRef(save)
  useLayoutEffect(() => {
    formRef.current = form
    saveRef.current = save
  })
  const typing = useRef<Element | null>(null)
  const sliding = useRef(false)
  const keysDown = useRef(new Set<string>())
  const lastControl = useRef<Element | null>(null)
  const seen = useRef(form)
  const shown = useRef(new Map<string, Shown>())
  // Drawn again once a change's name and words are known: they are read off the page after it is drawn.
  const [, setNamed] = useState(0)
  const refused = useRef(new Map<string, unknown>())
  // Changes made in a box that does not take what is in it (its min, max, step or kind), with the box.
  const wrong = useRef(new Map<string, HTMLInputElement>())
  const [held, setHeld] = useState<string[]>([])
  const [last, setLast] = useState<Saved | null>(null)
  const wheel = useRef<number | undefined>(undefined)
  const running = useRef<Promise<void> | null>(null)
  // What was not to wait for the save under way (`beside`), until it is answered.
  const besides = useRef<Promise<void> | null>(null)

  const changed = (): string[] =>
    formRef.current && baseline.current ? Object.keys(changedSince(baseline.current, formRef.current)) : []

  const due = (): string[] => {
    const now = formRef.current && record(formRef.current)
    if (!now || !edited.current) return []
    return changed().filter(
      (k) => !waits(k) && !(refused.current.has(k) && same(refused.current.get(k), now[k])),
    )
  }

  const refusedNow = (): string[] => {
    const open = changed()
    return [...refused.current].filter(([k, v]) => open.includes(k) && same(v, record(formRef.current!)[k])).map(([k]) => k)
  }

  const run = async () => {
    for (let keys = due(); keys.length > 0; keys = due()) {
      const sent = record(formRef.current!)
      stood.current = null
      const values = new Map(keys.map((k) => [k, sent[k]]))
      let answer: SaveAnswer
      try {
        answer = await saveRef.current(keys)
      } catch {
        answer = 'held'
      }
      if (answer === 'saved') {
        keys.forEach((k) => refused.current.delete(k))
        const named = keys.map((k) => shown.current.get(k)).find((s) => s !== undefined)
        if (keys.some((k) => !LIVE.includes(k as keyof Settings))) {
          setLast({ name: named?.name ?? '', from: named?.from ?? null, to: named?.to ?? null, undo: null, radio: null, ...(stood.current ?? {}) })
        }
      } else {
        // Not asked again until it changes: the page says why.
        values.forEach((v, k) => refused.current.set(k, v))
      }
      setHeld([...refused.current.keys()])
    }
  }

  /** Save what is due, unless a box is being typed in, a slider is held or a key is down. */
  const flush = (): Promise<void> => {
    if (running.current) return running.current
    if (typing.current || sliding.current || keysDown.current.size > 0 || due().length === 0) return Promise.resolve()
    const p = run().finally(() => {
      running.current = null
      // A change made as the last one was being answered.
      if (!typing.current && !sliding.current && keysDown.current.size === 0 && due().length > 0) void flush()
    })
    running.current = p
    return p
  }
  const flushRef = useRef(flush)
  useLayoutEffect(() => {
    flushRef.current = flush
  })

  /** Everything typed so far is meant: save it, and wait until every save under way has been answered. */
  const settle = async (): Promise<void> => {
    typing.current = null
    sliding.current = false
    keysDown.current.clear()
    do {
      await flushRef.current()
      await besides.current
    } while (running.current || besides.current)
  }

  /** Run `job` now, whatever else is being saved. All that asks for a page with nothing under way waits for it too. */
  const beside = (job: () => Promise<void>): Promise<void> => {
    const p = Promise.all([besides.current, job()]).then(() => {}, () => {}).finally(() => {
      if (besides.current === p) besides.current = null
    })
    besides.current = p
    return p
  }

  /** The end of the save under way, if there is one. Starts none. */
  const answered = async (): Promise<void> => {
    while (running.current) await running.current
  }

  /** What `read` answers with no save under way: one that ended meanwhile is in the answer. Saves nothing itself. */
  const quiet = async <R,>(read: () => Promise<R>): Promise<R> => {
    for (;;) {
      await besides.current
      await answered()
      const got = await read()
      if (!running.current && !besides.current) return got
    }
  }

  /** What `read` answers once nothing changed on the page while it was read: a page about to show something else (another
   *  radio) has nothing left to save, and no save of the old one ends after it. */
  const settled = async <R,>(read: () => Promise<R>): Promise<R> => {
    for (;;) {
      await settle()
      const got = await read()
      if (!running.current && !besides.current && due().length === 0) return got
    }
  }

  /** Run `job` with no other save under way, everything typed so far saved first. */
  const alone = async <R,>(job: () => Promise<R>): Promise<R> => {
    // Asked again after each wait: two presses waiting on one save go one after the other.
    do await settle()
    while (running.current || besides.current)
    const p = job()
    const mine = p.then(() => {}, () => {}).finally(() => {
      if (running.current === mine) running.current = null
      void flushRef.current()
    })
    running.current = mine
    return p
  }

  useLayoutEffect(() => {
    const was = seen.current && record(seen.current)
    seen.current = form
    if (!form || !was) return
    const now = record(form)
    const el = lastControl.current
    if (el && edited.current) {
      const name = nameOf(el)
      // A setting put back from the list: the list says the words, and the raw value is none.
      const plain = el.closest('[data-saves="plain"]') !== null
      const say = (v: unknown): string | null =>
        plain ? null : el instanceof HTMLSelectElement
          ? [...el.options].find((o) => o.value === String(v ?? ''))?.text.trim() ?? null
          : typeof v === 'string' || typeof v === 'number' ? String(v) : null
      for (const k of Object.keys(now)) {
        if (same(now[k], was[k])) continue
        const secret = SECRET.includes(k as keyof Settings) || (el instanceof HTMLInputElement && el.type === 'password')
        const saved = baseline.current && record(baseline.current)[k]
        // Undo is no setting's own control: the name the page had for it stays, without a value.
        const before = name ? '' : (shown.current.get(k)?.name ?? '')
        if (before) shown.current.set(k, { name: before, from: null, to: null })
        else shown.current.set(k, { name, from: secret ? null : say(saved), to: secret ? null : say(now[k]) })
        if (el instanceof HTMLInputElement && !el.validity.valid) wrong.current.set(k, el)
        else wrong.current.delete(k)
        if (waits(k)) setNamed((n) => n + 1)
      }
    }
    const still = [...refused.current].filter(([k, v]) => same(v, now[k])).map(([k]) => k)
    if (still.length !== refused.current.size) {
      refused.current = new Map(still.map((k) => [k, refused.current.get(k)]))
      setHeld(still)
    }
    void flushRef.current()
  }, [form])

  // The box typed in went with its page: that is leaving it too, and a browser may say nothing of it.
  useEffect(() => {
    if (!typing.current || typing.current.isConnected) return
    typing.current = null
    void flushRef.current()
  })

  // A key let go outside the page, or the window left with one down, ends the hold.
  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (!keysDown.current.delete(e.code || e.key)) return
      sliding.current = false
      queueMicrotask(() => void flushRef.current())
    }
    const away = () => {
      keysDown.current.clear()
      sliding.current = false
      void flushRef.current()
    }
    const pointerUp = () => {
      if (!sliding.current) return
      sliding.current = false
      // After the slider's own handlers have had the release.
      queueMicrotask(() => void flushRef.current())
    }
    window.addEventListener('keyup', up)
    window.addEventListener('blur', away)
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerUp)
    return () => {
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', away)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerUp)
      // The page is gone with a box still open: what was typed in an ordinary box is saved, as leaving it does.
      // What waits for Apply or its own Save is not (`due` never holds it).
      typing.current = null
      keysDown.current.clear()
      sliding.current = false
      void flushRef.current()
    }
  }, [])

  const formEvents = {
    onChangeCapture: (e: React.SyntheticEvent) => {
      const el = e.target as Element
      lastControl.current = el
      if (el.matches(TYPED)) typing.current = el
      else if (el.closest(LEAVE)) typing.current = el.closest(LEAVE)
      else if (el.matches('input[type=range]')) sliding.current = true
    },
    onClickCapture: (e: React.SyntheticEvent) => {
      const el = (e.target as Element).closest('button, input[type=checkbox], input[type=radio]')
      if (!el) return
      lastControl.current = el
      const leave = el.closest(LEAVE)
      if (leave) typing.current = leave
    },
    // A wheel over a slider moves it a step at a time: one save when it rests.
    onWheelCapture: (e: React.WheelEvent) => {
      if (!(e.target as Element).matches('input[type=range]')) return
      lastControl.current = e.target as Element
      sliding.current = true
      window.clearTimeout(wheel.current)
      wheel.current = window.setTimeout(() => {
        sliding.current = false
        void flushRef.current()
      }, 400)
    },
    onBlurCapture: (e: React.FocusEvent) => {
      const t = typing.current
      sliding.current = false
      if (t && !(e.relatedTarget && t.contains(e.relatedTarget as Node))) typing.current = null
      // After the box's own handlers have put its last value in the form.
      queueMicrotask(() => void flushRef.current())
    },
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      const el = e.target as Element
      // ⛔ A key held on a switch presses it again and again: only the first press counts.
      if (e.repeat && (e.key === 'Enter' || e.key === ' ') && el.closest('button, [role=switch]')) {
        e.preventDefault()
        return
      }
      if (e.key === 'Enter' && el.matches(TYPED) && !el.matches('textarea')) {
        typing.current = null
        queueMicrotask(() => void flushRef.current())
        return
      }
      if (!el.matches(TYPED)) keysDown.current.add(e.code || e.key)
    },
  }

  return {
    formEvents,
    settle,
    settled,
    quiet,
    alone,
    beside,
    answered,
    changed,
    /** Everything typed on the page that the station does not have: what waits, what was refused, a box still open, and
     *  what is being saved this moment. */
    unsent: (): string[] => {
      const lost = refusedNow()
      return changed().filter((k) => edited.current || waits(k) || lost.includes(k))
    },
    held,
    last,
    clearLast: () => setLast(null),
    shownOf: (key: string): Shown | undefined => shown.current.get(key),
    /** The first of these settings whose box does not take what is in it, asked as a form asks before it is sent (which
     *  opens the shut line that holds it): its name and the box's own words. */
    wrongIn: (keys: readonly string[]): { name: string; why: string } | null => {
      const key = keys.find((k) => wrong.current.has(k))
      if (key === undefined) return null
      const el = wrong.current.get(key)!
      el.checkValidity()
      return { name: shown.current.get(key)?.name || key, why: el.validationMessage }
    },
    /** What was refused and still stands on the page as typed. */
    refused: refusedNow,
    /** Ask again for what was refused. */
    retry: () => {
      // Another radio on the page since does not make a station's setting any less asked for.
      edited.current = true
      refused.current.clear()
      setHeld([])
      return settle()
    },
    /** These are settled another way (put back, or saved by a question's answer). */
    release: (keys: string[]) => {
      keys.forEach((k) => refused.current.delete(k))
      setHeld([...refused.current.keys()])
    },
  }
}
