// THE PALETTE MODULE — one of the four token modules (palette, signals, finish, modes).
//
// A palette is the surfaces, the text inks, the lines, the ONE accent (selection and focus, never a
// status), the frequency readout, the display wells and the map's basemap. Every built-in theme is a
// palette (features/skins.ts holds their values: the values are the spec, styles.css's THEMES blocks
// are the implementation, and styles-skins.test.ts holds the two together), and so are the standard
// Dark and Light, whose values are the sheet's own :root and [data-theme='light'] blocks.
//
// What this module guarantees (tokens/modules.test.ts):
//   · `PALETTE_TOKENS` is every token a palette owns, and no other module owns one of them;
//   · a theme block declares palette and finish tokens only, never a signal: a palette can never
//     change what a colour MEANS (the spec's rule for the four modules);
//   · `PALETTES` is every palette the operator can pick, each on its base, which is the list the
//     signal guards fit and measure the signals against.

import { MAP_TOKENS, SKINS, SKIN_TOKENS, type SkinId } from '../features/skins'

/** Every token a palette owns. A theme declares a subset (features/skins.ts SKIN_TOKENS, MAP_TOKENS);
 *  the standard themes also derive these from their own inks. */
export const PALETTE_TOKENS: readonly string[] = [
  ...SKIN_TOKENS,
  ...MAP_TOKENS,
  // Derived in the standard blocks from the inks above, so every theme has its own.
  '--text-sample',
  '--cw-unconfirmed',
]

export interface Palette {
  /** 'dark' and 'light' are the standard themes (no data-skin); the rest are features/skins.ts ids. */
  id: 'dark' | 'light' | SkinId
  base: 'dark' | 'light'
}

/** Every palette the operator can pick: the two standard themes, then each built-in theme on its base. */
export const PALETTES: readonly Palette[] = [
  { id: 'dark', base: 'dark' },
  { id: 'light', base: 'light' },
  ...SKINS.map((s): Palette => ({
    id: s.id,
    base: s.base === 'light' ? 'light' : 'dark',
  })),
]
