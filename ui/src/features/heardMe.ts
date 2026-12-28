// WHO REPORTED HEARING ME, as a decode row and a Call Roster row are marked with it (#714;
// components/HeardMeMark.tsx).
//
// The reports are Getting Out's own: the same feed, the same poll, the same Start fresh time
// (features/getoutSince), so a mark never says something the Getting Out box does not. The station's
// answer keeps them apart by band and mode (`GettingOut.marks`).
//
// What it guarantees:
//   · BAND- AND MODE-MATCHED ONLY. A report speaks for the band and mode it was made on: a station
//     that heard me on 40 m is not marked on 20 m, nor an FT4 report on an FT8 row.
//   · THE CALLSIGN AS SENT. DL1AA's report never marks DL1AA/P, which may be another station in
//     another place. Only the `<>` of a hashed call are taken off.
//   · NEVER OLDER THAN GETTING OUT'S 30 MINUTES. A mark goes when its report reaches that age, by a
//     timer of its own, whether or not another answer comes.
//   · THE TIME IS THE REPORT'S. It is when the report reached Nexus, often a minute or more after the
//     station heard me, so the words say "report received at" and never that they heard me then.
//   · NO REPORT IS NOTHING. Most stations never report, so a row without a mark carries no sign, no
//     title and no word about it: absence is not "does not hear you".
import { useEffect, useMemo, useState } from 'react'
import type { HeardMeOn } from '../types'
import { t } from '../i18n'
import { gettingOutFeed, useFeed } from './connectFeeds'
import { GETOUT_WINDOW_SECS, useGetoutSince } from './getoutSince'

export type HeardMeBook = ReadonlyMap<string, HeardMeOn>

const key = (call: string, band: string, mode: string) => `${call.replace(/[<>]/g, '').trim().toUpperCase()}|${band}|${mode.toUpperCase()}`

const live = (m: HeardMeOn, nowMs: number) => nowMs / 1000 - m.time < GETOUT_WINDOW_SECS

/** The reports this window may mark rows with, re-rendering on an answer, on Start fresh and when a
 *  report reaches the end of the window. */
export function useHeardMe(): HeardMeBook {
  const marks = useFeed(gettingOutFeed(useGetoutSince())).value?.marks
  const book = useMemo(() => new Map((marks ?? []).map((m) => [key(m.call, m.band, m.mode), m])), [marks])
  const [woken, wake] = useState(0)
  useEffect(() => {
    const now = Date.now()
    const ends = [...book.values()].filter((m) => live(m, now)).map((m) => (m.time + GETOUT_WINDOW_SECS) * 1000 - now)
    if (ends.length === 0) return
    // Capped, so a report dated in the future cannot overflow the timer; it simply re-arms.
    const timer = setTimeout(() => wake((n) => n + 1), Math.min(...ends, GETOUT_WINDOW_SECS * 1000))
    return () => clearTimeout(timer)
  }, [book, woken])
  return book
}

/** What a row's mark says (`title`) and what the row read aloud adds for it (`aria`), or null for no
 *  mark: `call` reported hearing me on `band` in `mode`. Strings, so a memoised row given the two is
 *  redrawn only when its words change. */
export function heardMeWords(book: HeardMeBook, call: string | null | undefined, band: string | undefined, mode: string | undefined): { title: string; aria: string } | null {
  if (!call || !band || !mode || book.size === 0) return null
  const m = book.get(key(call, band, mode))
  if (!m || !live(m, Date.now())) return null
  const time = new Date(m.time * 1000).toISOString().slice(11, 16)
  return {
    title:
      m.snr == null
        ? t('operate.heardMe.title.noSnr', { band: m.band, mode: m.mode, time })
        : t('operate.heardMe.title', { band: m.band, mode: m.mode, time, snr: `${m.snr > 0 ? '+' : ''}${m.snr}` }),
    aria: t('operate.heardMe.aria', { time }),
  }
}
