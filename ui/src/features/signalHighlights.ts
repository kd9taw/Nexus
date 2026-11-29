// THE DECODE HIGHLIGHTING LIST (Settings ▸ Appearance ▸ Colours): the operator's own copy of the
// signal standard's highlight list (tokens/signals.ts), the WSJT-X way: a preset to start from, each
// meaning switched on or off, its colour, and the order that decides which one a row takes.
//
// What it guarantees:
//   · nothing stored is the standard exactly, so an operator who never opens the list follows the
//     standard as it is tuned, release to release;
//   · a stored list is read defensively: an unknown preset is the standard, an unknown meaning is
//     dropped, a meaning the stored order lacks (one added by a later release) joins at its preset's
//     place, and a colour that is not a plain #rrggbb is ignored;
//   · every write goes through `useSignalHighlights`, the list's one writer per document, and a write
//     tells every other window (the storage event), so a pop-out agrees;
//   · CLASSIC HIGHLIGHTING (`classic`) is kept with the list, one switch for every feed: the rows paint
//     their meaning's colour as a full-row fill, as WSJT-X does, instead of the calm bar and wash. Picking a
//     preset keeps it, as it is how the rows are drawn, not a colour.
//
// FT's feeds in its board frame render from the list (features/needSignals, features/signalTokens).
import { useSyncExternalStore } from 'react'
import { DEFAULT_PRESET, SIGNALS, SIGNAL_PRESETS, type SignalId, type SignalPreset } from '../tokens/signals'

// ⚠️ The localStorage calls name HIGHLIGHTS_KEY directly: storage-scope.test.ts resolves a key only
// when it is a literal or a same-file const at the call site.
const HIGHLIGHTS_KEY = 'nexus-signal-highlights'

export type PresetId = SignalPreset['id']

/** What is stored: the preset, and the operator's changes on top of it. */
export interface StoredHighlights {
  preset: PresetId
  order?: SignalId[]
  enabled?: SignalId[]
  /** Colours picked by hand, by meaning (the fill, #rrggbb). */
  colours?: Partial<Record<SignalId, string>>
  /** Classic highlighting: full-row fills (see the header). Absent is the calm look. */
  classic?: boolean
}

/** One row of the list as the operator sees it. */
export interface HighlightRow {
  id: SignalId
  enabled: boolean
  /** The colour it paints, or null for a meaning that is a tag in this preset (or the watch list's own). */
  colour: string | null
  /** Picked by hand rather than the preset's. */
  own: boolean
}

const IDS = SIGNALS.map((s) => s.id)
const isId = (x: unknown): x is SignalId => typeof x === 'string' && (IDS as string[]).includes(x)
const isHex = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)

export const presetOf = (id: string | undefined): SignalPreset => SIGNAL_PRESETS.find((p) => p.id === id) ?? DEFAULT_PRESET

/** The rows, highest priority first, for a stored list (null: the standard as it is). */
export function rowsOf(stored: StoredHighlights | null): HighlightRow[] {
  const preset = presetOf(stored?.preset)
  const listed = (stored?.order ?? []).filter(isId).filter((id, i, a) => a.indexOf(id) === i)
  // A meaning the stored order lacks joins after the meaning it follows in the preset.
  const order = [...listed]
  for (const id of preset.order) {
    if (order.includes(id)) continue
    const before = preset.order.slice(0, preset.order.indexOf(id)).reverse().find((p) => order.includes(p))
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
  }
  const enabled = stored?.enabled ? stored.enabled.filter(isId) : preset.enabled
  return order.map((id) => {
    const own = stored?.colours?.[id]
    const src = preset.colours[id]
    return { id, enabled: enabled.includes(id), colour: isHex(own) ? own.toLowerCase() : (src?.bg ?? src?.fg ?? null), own: isHex(own) }
  })
}

function read(): StoredHighlights | null {
  try {
    const raw = localStorage.getItem(HIGHLIGHTS_KEY)
    if (!raw) return null
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    // Each field is kept only in the shape this build writes; anything else falls back to the preset.
    const o = v as Record<string, unknown>
    const colours = o.colours && typeof o.colours === 'object' && !Array.isArray(o.colours) ? (o.colours as Record<string, unknown>) : null
    return {
      preset: presetOf(typeof o.preset === 'string' ? o.preset : undefined).id,
      order: Array.isArray(o.order) ? o.order.filter(isId) : undefined,
      enabled: Array.isArray(o.enabled) ? o.enabled.filter(isId) : undefined,
      colours: colours ? Object.fromEntries(Object.entries(colours).filter(([id, c]) => isId(id) && isHex(c))) : undefined,
      ...(o.classic === true ? { classic: true } : {}),
    }
  } catch {
    return null
  }
}

function write(next: StoredHighlights | null): void {
  try {
    if (next) localStorage.setItem(HIGHLIGHTS_KEY, JSON.stringify(next))
    else localStorage.removeItem(HIGHLIGHTS_KEY)
  } catch {
    /* storage unavailable: the change holds for this session */
  }
}

export interface SignalHighlights {
  preset: PresetId
  rows: HighlightRow[]
  /** Classic highlighting is on (see the header). */
  classic: boolean
  setClassic: (on: boolean) => void
  /** Start again from a preset: its order, its switches, its colours. The standard stores nothing. */
  pickPreset: (id: PresetId) => void
  setEnabled: (id: SignalId, on: boolean) => void
  /** Move a meaning one place up (-1) or down (+1). */
  move: (id: SignalId, by: -1 | 1) => void
  /** A colour by hand; null puts the preset's back. */
  setColour: (id: SignalId, hex: string | null) => void
}

// ONE LIST PER DOCUMENT. Every reader in this window (the Settings section, the feeds, the token writer) shares
// one copy, so a change made in Settings reaches the feeds at once; another window's change arrives by the
// storage event. Read when the first reader subscribes, and forgotten when the last one goes.
let cached: StoredHighlights | null | undefined
const readers = new Set<() => void>()
const snapshot = (): StoredHighlights | null => {
  if (cached === undefined) cached = read()
  return cached
}
const tell = () => {
  for (const r of readers) r()
}
const onStorage = (e: StorageEvent) => {
  if (e.key !== HIGHLIGHTS_KEY) return
  cached = read()
  tell()
}
function subscribe(r: () => void): () => void {
  readers.add(r)
  if (readers.size === 1) window.addEventListener('storage', onStorage)
  return () => {
    readers.delete(r)
    if (readers.size > 0) return
    window.removeEventListener('storage', onStorage)
    cached = undefined
  }
}
function commit(next: StoredHighlights | null): void {
  write(next)
  cached = next
  tell()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  cached = undefined
})

export function useSignalHighlights(): SignalHighlights {
  const stored = useSyncExternalStore(subscribe, snapshot, () => null)

  const rows = rowsOf(stored)
  const preset = presetOf(stored?.preset).id
  const classic = stored?.classic === true
  const base = (): StoredHighlights => ({
    preset,
    order: rows.map((r) => r.id),
    enabled: rows.filter((r) => r.enabled).map((r) => r.id),
    colours: { ...(stored?.colours ?? {}) },
    ...(classic ? { classic: true } : {}),
  })

  return {
    preset,
    rows,
    classic,
    setClassic: (on) => {
      const { classic: _was, ...rest } = stored ?? { preset }
      const next: StoredHighlights = on ? { ...rest, classic: true } : rest
      // The standard with nothing changed stores nothing, as a preset pick does.
      commit(next.preset === DEFAULT_PRESET.id && Object.values(next).filter((v) => v !== undefined).length === 1 ? null : next)
    },
    pickPreset: (id) => commit(id === DEFAULT_PRESET.id && !classic ? null : { preset: id, ...(classic ? { classic: true } : {}) }),
    setEnabled: (id, on) => {
      const next = base()
      next.enabled = on ? [...next.enabled!, id] : next.enabled!.filter((x) => x !== id)
      commit(next)
    },
    move: (id, by) => {
      const next = base()
      const order = next.order!
      const i = order.indexOf(id)
      const j = i + by
      if (i < 0 || j < 0 || j >= order.length) return
      ;[order[i], order[j]] = [order[j], order[i]]
      commit(next)
    },
    setColour: (id, hex) => {
      const next = base()
      if (hex && isHex(hex)) next.colours![id] = hex.toLowerCase()
      else delete next.colours![id]
      commit(next)
    },
  }
}
