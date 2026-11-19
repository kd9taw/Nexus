// Shared fixtures for the board tests: a catalogue built from the ids the app already has (the
// shared panes, features/sharedPanes), plus two senders that exist only here, and a seeded random
// source so a failing generated case can be run again.
import { SHARED_PANES } from '../sharedPanes'
import type { BoardCell } from './boardGrid'
import { boardCatalog, type BoardWidgetSpec } from './boardSchema'

export const SHARED_SPECS: BoardWidgetSpec[] = SHARED_PANES.map((p) => ({ id: p.id, role: p.role, frames: 'any', transmits: 'never' }))

/** Stand-ins for a section's own senders: allowed in their section's frame and nowhere else. */
export const SENDER_SPECS: BoardWidgetSpec[] = [
  { id: 'txmsgs', role: 'content', frames: ['ft'], transmits: 'starts' },
  { id: 'voiceKeyer', role: 'content', frames: ['phone'], transmits: 'starts' },
  { id: 'decodes', role: 'fill', frames: ['ft', 'tempo'], transmits: 'starts', minWidthEm: 24 },
  { id: 'rxfreq', role: 'fill', frames: ['ft'], transmits: 'starts', minHeightEm: 8, usefulWidthEm: 40 },
]

export const CATALOG = boardCatalog([...SHARED_SPECS, ...SENDER_SPECS])

export const FILL_IDS = SHARED_PANES.filter((p) => p.role === 'fill').map((p) => p.id)
export const STRIP_IDS = SHARED_PANES.filter((p) => p.role === 'content').map((p) => p.id)

/** mulberry32: a small seeded generator, so every generated case is reproducible from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A cell holding one widget, or a stack of them, each keyed by its id. */
export function cell(widgets: string | readonly string[], x: number, y: number, w = 1, h = 1): BoardCell {
  return { x, y, w, h, items: (typeof widgets === 'string' ? [widgets] : widgets).map((widget) => ({ key: widget, widget })) }
}

/**
 * TEST NOTATION: a raw board whose cells are written flat, one widget each (`{ widget, x, y, … }`),
 * as the format's own cells (`{ x, y, …, items: [{ key, widget }] }`). Anything that is not such a
 * cell is passed through untouched, junk included, so hostile cases still reach the gate as written.
 */
export function stacked<T>(raw: T): T {
  const obj = raw as { layouts?: unknown }
  if (!obj || typeof obj !== 'object' || !obj.layouts || typeof obj.layouts !== 'object') return raw
  const layouts: Record<string, unknown> = {}
  for (const [tier, layout] of Object.entries(obj.layouts as Record<string, unknown>)) {
    const l = layout as { cells?: unknown }
    if (!l || typeof l !== 'object' || !Array.isArray(l.cells)) {
      layouts[tier] = layout
      continue
    }
    layouts[tier] = {
      ...l,
      cells: l.cells.map((c: unknown) => {
        if (!c || typeof c !== 'object' || !('widget' in c) || 'items' in c) return c
        const { key, widget, ...box } = c as Record<string, unknown>
        return { ...box, items: [key === undefined ? { widget } : { key, widget }] }
      }),
    }
  }
  return { ...raw, layouts }
}
