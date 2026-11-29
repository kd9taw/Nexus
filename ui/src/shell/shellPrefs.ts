// What the shell remembers for this window: the section each area was last on, and whether the
// "what moved" guide has been read. Both are conveniences, so a blocked or unwritable store reads as
// "nothing remembered" and never throws.
import { useEffect, useRef } from 'react'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import type { View } from '../features/registry'
import { areaOf, type LastSections } from './areas'

// PER WINDOW, as the section on screen is (App's `nexus.view`): two windows on two radios each
// reopen an area where THAT window left it.
const LAST_KEY = 'nexus.shell.last'

function readLast(): LastSections {
  try {
    const raw = surfaceGet(LAST_KEY)
    const v: unknown = raw ? JSON.parse(raw) : null
    if (v == null || typeof v !== 'object' || Array.isArray(v)) return {}
    // Only strings survive; whether one still names a section that is on is asked where it is used
    // (areas.ts `sectionToOpen`), on every press, so a stale value can never open a dead screen.
    return Object.fromEntries(Object.entries(v).filter(([, s]) => typeof s === 'string')) as LastSections
  } catch {
    return {}
  }
}

/** The section each area was last on, kept current as the operator moves. */
export function useLastSections(view: View | undefined): LastSections {
  const last = useRef<LastSections | null>(null)
  last.current ??= readLast()
  useEffect(() => {
    if (!view) return
    const area = areaOf(view)
    if (last.current![area] === view) return
    last.current = { ...last.current, [area]: view }
    surfaceSet(LAST_KEY, JSON.stringify(last.current))
  }, [view])
  return view ? { ...last.current, [areaOf(view)]: view } : last.current
}
