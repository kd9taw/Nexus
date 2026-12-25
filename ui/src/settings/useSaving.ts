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
 *
 * ⛔ A SAVE WRITES A PRESS, NEVER THE PAGE. A save can wait for the one before it, and the page goes on being used
 * meanwhile. So what is to be written is taken down as the button is pressed, the box left or the slider let go
 * (`Press`), and that is what `save` is handed. Whatever is changed after it differs from what was saved, so it waits
 * for its own press and is shown as waiting, with nothing more to do. A new writer in Settings takes a `press` as it is
 * pressed and hands it to `send`; `panelWriters.test.ts` fails for one that does not.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Settings } from '../types'
import { TOGETHER, changedSince } from './patch'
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
  /** Not saved: put back as it was, by Discard, Keep or Put back. */
  back?: true
}
/** What the bar says of a press once it is saved, and whether it offers an Undo. */
export type Line = Shown & { undo: boolean }

/** What a save answered: done; `held`, with the reason said on the page; or `asked`, where a question on screen
 *  decides and saves by itself. */
export type SaveAnswer = 'saved' | 'held' | 'asked'

/** What a button, a box or a switch asked for at the moment it was used: these settings with the values they had then,
 *  and the radio the page showed. */
export interface Press {
  /** The settings it named. One struck out since (put back, or a page that took their place) is in `values` no more. */
  readonly keys: readonly string[]
  values: Record<string, unknown>
  readonly radio: number | undefined
  /** The first of them whose box did not take what was in it. */
  readonly wrong: { name: string; why: string } | null
  /** Their names and words on the page then. */
  readonly shown: ReadonlyMap<string, Shown>
}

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
  /** Save what was pressed and nothing else. Rejects with the reason where the station refuses. */
  save: (press: Press) => Promise<SaveAnswer>
  /** Filled in by `save`: what it replaced, and whose it was. */
  stood: { current: Pick<Saved, 'undo' | 'radio'> | null }
  /** The radio the page shows. */
  shows: { current: number | undefined }
  /** What the bar says of this press; null where it changes nothing. Asked before it is saved. */
  lineOf: (press: Press) => Line | null
}

export function useSaving({ form, formRef, baseline, edited, save, stood, shows, lineOf }: Args) {
  const saveRef = useRef(save)
  const lineRef = useRef(lineOf)
  useLayoutEffect(() => {
    formRef.current = form
    saveRef.current = save
    lineRef.current = lineOf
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
  // The last job that asked to run alone: the next one goes after it, so presses are answered in the order they came.
  const turn = useRef<Promise<void> | null>(null)
  // Pressed, and its turn not come yet.
  const pending = useRef(new Set<Press>())
  /** Every press sent and not answered yet, the one being saved among them. */
  const underWay = useRef(new Set<Press>())
  // Which change of the page each setting was last part of: what one control moved together is saved together.
  const moved = useRef(new Map<string, number>())
  const moves = useRef(0)
  // The settings of a box being typed in, a slider or a key held, each with the value it was last left with.
  const open = useRef(new Map<string, unknown>())

  const busy = () => typing.current !== null || sliding.current || keysDown.current.size > 0
  /** Everything typed so far is meant. */
  const close = () => {
    typing.current = null
    sliding.current = false
    keysDown.current.clear()
    open.current.clear()
  }

  const changed = (): string[] =>
    formRef.current && baseline.current ? Object.keys(changedSince(baseline.current, formRef.current)) : []

  /** The page as the operator is done with it: what is open as it was last left. */
  const meant = (): Record<string, unknown> => {
    const [now, was] = [record(formRef.current!), record(baseline.current!)]
    return { ...now, ...Object.fromEntries([...open.current].filter(([k]) => !same(now[k], was[k]))) }
  }

  const due = (): string[] => {
    if (!formRef.current || !baseline.current || !edited.current) return []
    const now = meant()
    return Object.keys(changedSince(baseline.current, now as unknown as Settings)).filter(
      (k) => !waits(k) && !(refused.current.has(k) && same(refused.current.get(k), now[k])),
    )
  }

  /** The first of these settings whose box does not take what is in it, asked as a form asks before it is sent (which
   *  opens the shut line that holds it): its name and the box's own words. */
  const wrongIn = (keys: readonly string[]): { name: string; why: string } | null => {
    const key = keys.find((k) => wrong.current.has(k))
    if (key === undefined) return null
    const el = wrong.current.get(key)!
    el.checkValidity()
    return { name: shown.current.get(key)?.name || key, why: el.validationMessage }
  }
  const take = (keys: readonly string[], from: Record<string, unknown>): Press => ({
    keys: [...keys],
    values: Object.fromEntries(keys.map((k) => [k, from[k]])),
    radio: shows.current,
    wrong: wrongIn(keys),
    shown: new Map(keys.flatMap((k) => { const s = shown.current.get(k); return s ? [[k, s] as const] : [] })),
  })

  const refusedNow = (): string[] => {
    const open = changed()
    return [...refused.current].filter(([k, v]) => open.includes(k) && same(v, record(formRef.current!)[k])).map(([k]) => k)
  }

  /** Of these settings, one press: what one control moved, and with it whatever no control did (a value put right as
   *  the page loaded). */
  const onePress = (keys: string[]): string[] => {
    const first = keys.find((k) => moved.current.has(k))
    const mine = keys.filter((k) => !moved.current.has(k) || moved.current.get(k) === moved.current.get(first!))
    const units = TOGETHER.filter((unit) => unit.some((k) => mine.includes(k))).flat() as string[]
    return keys.filter((k) => mine.includes(k) || units.includes(k))
  }

  const run = async () => {
    // One refused among several: they go press by press from then on, and only the one at fault is held.
    let apart = false
    // Refused on its own meanwhile. Asked again once another is in: it may have needed that one.
    const failed = new Set<string>()
    for (let all = due(); all.length > 0; all = due()) {
      const alike = onePress(all)
      const keys = apart ? alike : all
      const press = take(keys, meant())
      stood.current = null
      const values = new Map(Object.entries(press.values))
      let answer: SaveAnswer
      try {
        answer = await saveRef.current(press)
      } catch {
        answer = 'held'
      }
      if (answer !== 'saved' && keys.length > alike.length) {
        apart = true
        continue
      }
      if (answer === 'saved') {
        for (const k of [...keys, ...failed]) refused.current.delete(k)
        failed.clear()
        // Every one of them is named: one Undo puts all of them back.
        const said = keys.flatMap((k) => shown.current.get(k) ?? [])
        const names = [...new Set(said.map((s) => s.name).filter(Boolean))]
        const [from, to] = names.length > 1 ? [null, null] : [said[0]?.from ?? null, said[0]?.to ?? null]
        if (keys.some((k) => !LIVE.includes(k as keyof Settings))) {
          setLast({ name: names.join(', '), from, to, undo: null, radio: null, ...(stood.current ?? {}) })
        }
      } else {
        // Not asked again until it changes: the page says why.
        values.forEach((v, k) => refused.current.set(k, v))
        if (answer === 'held') keys.forEach((k) => failed.add(k))
      }
      setHeld([...refused.current.keys()])
      // Answered: a box typed in again meanwhile has nothing left to send until it is left.
      values.forEach((v, k) => {
        if (open.current.has(k) && same(open.current.get(k), v)) open.current.set(k, record(baseline.current!)[k])
      })
    }
  }

  /** Something to save now. With a box open only what a control was used for starts a save: a value put right as the page
   *  loaded goes along with the next one, and a save of its own would empty the messages waiting to go out. */
  const ready = (): boolean => {
    const keys = due()
    return busy() ? keys.some((k) => shown.current.has(k)) : keys.length > 0
  }

  /** Save what is due: never a box being typed in, a slider held or what a held key goes through. */
  const flush = (): Promise<void> => {
    if (!busy()) open.current.clear()
    if (running.current) return running.current
    if (!ready()) return Promise.resolve()
    const p = run().finally(() => {
      running.current = null
      // A change made as the last one was being answered.
      if (ready()) void flush()
    })
    running.current = p
    return p
  }
  const flushRef = useRef(flush)
  useLayoutEffect(() => {
    flushRef.current = flush
  })

  /** Until no save is under way, what is due saved first. */
  const idle = async (): Promise<void> => {
    do {
      await flushRef.current()
      await besides.current
    } while (running.current || besides.current)
  }

  /** Everything typed so far is meant: save it, and wait until everything pressed has been answered. Never from inside a
   *  job of `alone`, which it would wait for. */
  const settle = async (): Promise<void> => {
    close()
    do {
      await turn.current
      await idle()
    } while (turn.current)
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

  /** Run `job` with no other save under way: after everything typed so far, and after every job asked for before it. */
  const alone = <R,>(job: () => Promise<R>): Promise<R> => {
    close()
    const before = turn.current
    const p = (async () => {
      await before
      await idle()
      const work = job()
      const mine = work.then(() => {}, () => {}).finally(() => {
        if (running.current === mine) running.current = null
        void flushRef.current()
      })
      running.current = mine
      return work
    })()
    const over = p.then(() => {}, () => {}).then(() => {
      if (turn.current === over) turn.current = null
    })
    turn.current = over
    return p
  }

  /** What these settings are at this moment: called as the button is pressed, before anything is awaited. */
  const press = (keys: readonly string[]): Press => {
    const p = take(keys, record(formRef.current!))
    pending.current.add(p)
    return p
  }
  /** Save a press whose turn has come, and say it on the bar. An older save's line, and its Undo, go either way. */
  const store = async (p: Press): Promise<SaveAnswer> => {
    const line = lineRef.current(p)
    stood.current = null
    let answer: SaveAnswer = 'held'
    try {
      answer = await saveRef.current(p)
      return answer
    } finally {
      const { undo, radio } = (stood.current as Pick<Saved, 'undo' | 'radio'> | null) ?? { undo: null, radio: null }
      if (line) setLast(answer === 'saved' ? { ...line, undo: line.undo ? undo : null, radio } : null)
    }
  }
  /** Save `press` (or do `job` with it) once its turn has come. */
  /** What the presses not answered yet will leave at the station. */
  const sentNow = (): Record<string, unknown> => Object.assign({}, ...[...underWay.current].map((p) => p.values))
  const send = <R = SaveAnswer,>(p: Press, job?: (press: Press) => Promise<R>): Promise<R> => {
    underWay.current.add(p)
    return alone(() => {
      pending.current.delete(p)
      return job ? job(p) : (store(p) as Promise<R>)
    }).finally(() => underWay.current.delete(p))
  }

  useLayoutEffect(() => {
    const was = seen.current && record(seen.current)
    seen.current = form
    if (!form || !was) return
    const now = record(form)
    // Typed on, a box takes along what its first letter moved with it and is not saved yet.
    const news = Object.keys(now).filter((k) => !same(now[k], was[k]))
    const before = new Set(news.map((k) => moved.current.get(k)).filter((n) => n !== undefined))
    const stored = baseline.current && record(baseline.current)
    const along = [...moved.current].filter(([k, n]) => before.has(n) && stored && !same(now[k], stored[k])).map(([k]) => k)
    moves.current++
    for (const k of [...news, ...along]) moved.current.set(k, moves.current)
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
    if (busy()) {
      for (const k of Object.keys(now)) {
        if (same(now[k], was[k]) || open.current.has(k)) continue
        // What was refused is not asked for again by typing on.
        const no = refused.current.has(k) && same(refused.current.get(k), was[k])
        open.current.set(k, no && baseline.current ? record(baseline.current)[k] : was[k])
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
      close()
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
    press,
    send,
    store,
    /** Say this on the bar: something saved, or put back, on a road of its own. */
    say: (line: Saved) => setLast(line),
    /** Change what was pressed and not sent yet: `edit` returns the values it still stands for. */
    revise: (edit: (values: Record<string, unknown>) => Record<string, unknown>) => {
      for (const p of pending.current) p.values = edit(p.values)
    },
    beside,
    answered,
    changed,
    /** Pressed, not answered yet, and changed on the page since: put back to what the station has now, it is no change
     *  yet, and is one as soon as that press is saved. */
    changedSincePress: (): string[] => {
      // Each press by itself: the later of two can be refused, and then what the earlier one left stands.
      const now = record(formRef.current!)
      return [...new Set([...underWay.current].flatMap((p) => Object.keys(p.values).filter((k) => !same(now[k], p.values[k]))))]
    },
    sentNow,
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
