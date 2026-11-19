// Shared fixtures for the board tests: a catalogue built from the ids the app already has (the
// shared panes, features/sharedPanes), plus two senders that exist only here, and a seeded random
// source so a failing generated case can be run again.
import { SHARED_PANES } from '../sharedPanes'
import { boardCatalog, type BoardWidgetSpec } from './boardSchema'

export const SHARED_SPECS: BoardWidgetSpec[] = SHARED_PANES.map((p) => ({ id: p.id, role: p.role, frames: 'any', transmits: 'never' }))

/** Stand-ins for a section's own senders: allowed in their section's frame and nowhere else. */
export const SENDER_SPECS: BoardWidgetSpec[] = [
  { id: 'txmsgs', role: 'content', frames: ['ft'], transmits: 'starts' },
  { id: 'voiceKeyer', role: 'content', frames: ['phone'], transmits: 'starts' },
  { id: 'decodes', role: 'fill', frames: ['ft', 'tempo'], transmits: 'starts', minWidthEm: 24 },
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
