// #618 — CQ DX FROM MY OWN COUNTRY: a Band Activity filter, chosen from a row's right-click menu
// (CallRowMenu), that hides — or keeps only — the stations calling "CQ DX" from the operator's own
// DXCC entity. A station calling CQ DX from your own country is not calling you, and on a busy band
// those rows are the ones a mistimed double-click lands on.
//
// DISPLAY ONLY, like the rest of the row menu (features/hideCalls, features/countryExclude): it
// thins what Band Activity draws and nothing else. It never reaches the decoder, the sequencer, the
// auto-responder, what is transmitted, or what a double-click answers — a row still on screen is the
// same entry it was, and a row taken away cannot be clicked at all.
//
// ## Generic, not one country's
//
// "My country" is the cty.dat entity the operator's own callsign resolves to (api `resolveEntity`,
// the backend's cty.dat — the same table that puts `DecodeRow.country` on every decode), never a
// prefix test on the text: `VE3XYZ/W1` is United States and `W1ABC/VE3` is Canada. When the
// operator's call resolves to nothing (no callsign set yet), there is no "my country" to compare,
// so the menu offers the choice disabled, saying why, and nothing is hidden.
//
// ## …or from my own continent
//
// The same choice can be scoped to the operator's CONTINENT (a European operator hides CQ DX from all
// of Europe). The continent is cty.dat's own, from the table the country exclusion's continent ticks
// already expand through (`dxccContinentTable`, the backend's `dxcc_entity_continents`): the
// operator's entity is looked up there, and so is each decode's `country`. That table carries the
// WAE areas too, so a Sicily caller (IT9) is on Europe like an Italy one — which also closes, for the
// continent scope, the country scope's one blind spot: the operator's entity is the DXCC entity their
// call COUNTS as (IT9 is Italy), while a decode is labelled as its call PLACES it (Sicily), so by
// country an IT9 operator's "my country" is Italy and a fellow IT9's CQ DX is not matched. While the
// table is not there (or names no continent for the operator's entity), the continent scope hides
// nothing and the menu does not offer it.
//
// ## What "calling CQ DX" is
//
// A CQ decode (`isCq`, the engine's parse-typed flag) whose word after CQ is DX: `CQ DX K1ABC FN42`,
// the directed CQ WSJT-X's CQ-type box generates (`cqTypeFromTx6`). `CQ K1ABC FN42` and
// `CQ NA K1ABC FN42` are not CQ DX.
//
// ## Never hidden
//
// The country exclusion's protections, for the same reasons: my own overs, a message addressed to
// me, and the station I am working always show, in "Hide" and in "Only" alike. Unlike the country
// exclusion a need does NOT outrank it: a station calling CQ DX from your own country is not asking
// for you, needed or not.
//
// ## Storage
//
// One bare app-global key (not per surface), like the country exclusion: a standing statement about
// how this operator reads the band, so every window and both Band Activity copies move together.
// Its values: `show`, `hide`, `only` (by country, exactly as first written, so a stored choice keeps
// its meaning with no migration) and `hide-continent`, `only-continent`. One value, so the country and
// the continent choice can never both be on. Anything unreadable (an older build reading a continent
// value included) resolves to SHOWING EVERYTHING.

import { useCallback, useEffect, useState } from 'react'
import { resolveEntity } from '../api'
import { dxccContinentTable } from './countryExclude'

/** Show every decode (the default), hide home CQ DX, or keep only home CQ DX. */
export type CqDxHomeMode = 'show' | 'hide' | 'only'
/** What "home" is: the operator's own DXCC entity, or every entity on its continent. */
export type CqDxHomeScope = 'country' | 'continent'
export interface CqDxHomeChoice {
  mode: CqDxHomeMode
  /** Meaningless while `mode` is `show`, which is stored and read back as `country`. */
  scope: CqDxHomeScope
}

export const CQ_DX_HOME_KEY = 'nexus.decodes.cqDxHome'
/** Same-window broadcast: the native `storage` event does not fire in the window that wrote. */
const CQ_DX_HOME_EVENT = 'nexus:cq-dx-home'

const SHOW_ALL: CqDxHomeChoice = { mode: 'show', scope: 'country' }

export function loadCqDxHome(): CqDxHomeChoice {
  try {
    switch (window.localStorage.getItem(CQ_DX_HOME_KEY)) {
      case 'hide':
        return { mode: 'hide', scope: 'country' }
      case 'only':
        return { mode: 'only', scope: 'country' }
      case 'hide-continent':
        return { mode: 'hide', scope: 'continent' }
      case 'only-continent':
        return { mode: 'only', scope: 'continent' }
      default:
        return SHOW_ALL
    }
  } catch {
    return SHOW_ALL
  }
}

export function saveCqDxHome(mode: CqDxHomeMode, scope: CqDxHomeScope = 'country'): void {
  try {
    window.localStorage.setItem(CQ_DX_HOME_KEY, mode !== 'show' && scope === 'continent' ? `${mode}-continent` : mode)
  } catch {
    /* full/unavailable — applies this session via the event */
  }
  window.dispatchEvent(new Event(CQ_DX_HOME_EVENT))
}

/** The persisted choice, live across every mounted pane and window. */
export function useCqDxHome(): CqDxHomeChoice & { set: (mode: CqDxHomeMode, scope?: CqDxHomeScope) => void } {
  const [choice, setState] = useState<CqDxHomeChoice>(loadCqDxHome)
  useEffect(() => {
    const reread = () => setState(loadCqDxHome())
    const onStorage = (e: StorageEvent) => {
      if (e.key === CQ_DX_HOME_KEY) reread()
    }
    window.addEventListener(CQ_DX_HOME_EVENT, reread)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CQ_DX_HOME_EVENT, reread)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const set = useCallback((m: CqDxHomeMode, scope?: CqDxHomeScope) => saveCqDxHome(m, scope), [])
  return { ...choice, set }
}

/** Is this decode a CQ DX? `isCq` and DX as the word after CQ. */
export function isCqDx(d: { isCq: boolean; message: string }): boolean {
  if (!d.isCq) return false
  const words = d.message.trim().toUpperCase().split(/\s+/)
  return words[0] === 'CQ' && words[1] === 'DX'
}

export interface CqDxHomeRow {
  isCq: boolean
  message: string
  /** The caller's cty.dat entity (`DecodeRow.country`). */
  country?: string | null
  from?: string | null
  mine?: boolean
  directedToMe: boolean
}

/**
 * Should this row be hidden by the CQ DX choice? `home` is the set of entity names that count as
 * home — the operator's own entity, or every entity on its continent (`homeEntities`); null (not
 * known) hides nothing. `keep` names the calls that always show: the station being worked and the
 * one selected in the Tx panel (the country exclusion's `qsoPartner`).
 */
export function isHiddenByCqDxHome(
  d: CqDxHomeRow,
  mode: CqDxHomeMode,
  home: ReadonlySet<string> | null,
  keep: readonly (string | null | undefined)[] = [],
): boolean {
  if (mode === 'show' || !home) return false
  if (d.mine || d.directedToMe) return false
  const from = d.from?.trim().toUpperCase()
  if (from && keep.some((k) => k?.trim().toUpperCase() === from)) return false
  const fromHome = isCqDx(d) && !!d.country && home.has(d.country)
  return mode === 'hide' ? fromHome : !fromHome
}

// One answer per callsign for the session: the operator's call changes rarely, and every pane asks.
const homeCache = new Map<string, Promise<string | null>>()

;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => homeCache.clear())

/**
 * The operator's own DXCC entity, from their callsign: a string once known, null when the call is
 * empty or resolves to no entity (and while the answer is on its way). A failed ask is not cached,
 * so the next mount asks again.
 */
export function useHomeEntity(myCall: string | undefined): string | null {
  const call = (myCall ?? '').trim().toUpperCase()
  const [answer, setAnswer] = useState<{ call: string; entity: string | null } | null>(null)
  useEffect(() => {
    if (!call) return
    let live = true
    let ask = homeCache.get(call)
    if (!ask) {
      // Through a promise, so a resolver that throws as it is called is a failed ask too.
      ask = Promise.resolve()
        .then(() => resolveEntity(call))
        .catch(() => {
          homeCache.delete(call)
          return null
        })
      homeCache.set(call, ask)
    }
    void ask.then((entity) => {
      if (live) setAnswer({ call, entity })
    })
    return () => {
      live = false
    }
  }, [call])
  return call && answer?.call === call ? answer.entity : null
}

/**
 * The cty.dat entity → continent table (the country exclusion's, fetched once per session), or null
 * until it has arrived and while `want` is false. A failed fetch reads as an empty table: the
 * continent then stays unknown, so nothing is hidden by it and the menu does not offer it.
 */
export function useContinentTable(want: boolean): ReadonlyMap<string, string> | null {
  const [table, setTable] = useState<ReadonlyMap<string, string> | null>(null)
  useEffect(() => {
    if (!want || table) return
    let live = true
    // Through a promise, so a fetch that throws as it is called is a failed fetch too.
    void Promise.resolve()
      .then(() => dxccContinentTable())
      .catch(() => new Map<string, string>())
      .then((m) => {
        if (live) setTable(m)
      })
    return () => {
      live = false
    }
  }, [want, table])
  return want ? table : null
}

/**
 * The entity names that count as home for `scope`: the operator's entity alone, or every entity the
 * table puts on its continent (WAE areas included). Null when that cannot be said — no entity yet,
 * or by continent with no table or no continent for the entity — and null hides nothing.
 */
export function homeEntities(
  scope: CqDxHomeScope,
  entity: string | null,
  table: ReadonlyMap<string, string> | null,
): ReadonlySet<string> | null {
  if (!entity) return null
  if (scope === 'country') return new Set([entity])
  const cont = table?.get(entity)
  if (!table || !cont) return null
  const out = new Set<string>()
  for (const [name, c] of table) if (c === cont) out.add(name)
  return out
}
