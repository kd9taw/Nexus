// WHAT THE FLAT MAPS AND THE 3-D GLOBE SHOW ALIKE about a station's mark. Both call these, so the two cannot drift.
import type { Presence } from '../types'

/** How much of its light a decoded station keeps by when it was last heard. */
export const presenceFade = (p: Presence) => (p === 'idle' ? 0.75 : p === 'stale' ? 0.5 : 1)
/** The same for a live spot, by its age. */
export const spotFade = (ageSecs: number) => (ageSecs < 600 ? 1 : ageSecs < 1800 ? 0.75 : 0.5)
