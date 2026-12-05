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
// Anything unreadable resolves to SHOWING EVERYTHING.

import { useCallback, useEffect, useState } from 'react'
import { resolveEntity } from '../api'

/** Show every decode (the default), hide home-country CQ DX, or keep only home-country CQ DX. */
export type CqDxHomeMode = 'show' | 'hide' | 'only'

export const CQ_DX_HOME_KEY = 'nexus.decodes.cqDxHome'
/** Same-window broadcast: the native `storage` event does not fire in the window that wrote. */
const CQ_DX_HOME_EVENT = 'nexus:cq-dx-home'

export function loadCqDxHome(): CqDxHomeMode {
  try {
    const v = window.localStorage.getItem(CQ_DX_HOME_KEY)
    return v === 'hide' || v === 'only' ? v : 'show'
  } catch {
    return 'show'
  }
}

export function saveCqDxHome(mode: CqDxHomeMode): void {
  try {
    window.localStorage.setItem(CQ_DX_HOME_KEY, mode)
  } catch {
    /* full/unavailable — applies this session via the event */
  }
  window.dispatchEvent(new Event(CQ_DX_HOME_EVENT))
}

/** The persisted choice, live across every mounted pane and window. */
export function useCqDxHome(): { mode: CqDxHomeMode; setMode: (mode: CqDxHomeMode) => void } {
  const [mode, setState] = useState<CqDxHomeMode>(loadCqDxHome)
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
  const setMode = useCallback((m: CqDxHomeMode) => saveCqDxHome(m), [])
  return { mode, setMode }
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
 * Should this row be hidden by the CQ DX choice? `home` is the operator's own entity; null (not
 * known) hides nothing. `keep` names the calls that always show: the station being worked and the
 * one selected in the Tx panel (the country exclusion's `qsoPartner`).
 */
export function isHiddenByCqDxHome(
  d: CqDxHomeRow,
  mode: CqDxHomeMode,
  home: string | null,
  keep: readonly (string | null | undefined)[] = [],
): boolean {
  if (mode === 'show' || !home) return false
  if (d.mine || d.directedToMe) return false
  const from = d.from?.trim().toUpperCase()
  if (from && keep.some((k) => k?.trim().toUpperCase() === from)) return false
  const fromHome = isCqDx(d) && !!d.country && d.country === home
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
