// THE MODES MODULE — one of the four token modules (palette, signals, finish, modes).
//
// A mode is a TRANSFORM applied on top of a palette and the signals: it never names a colour of its
// own choosing, it retunes what the other modules declare. Each one is an attribute on <html>, set by
// exactly one hook, and the sheet's blocks for it outrank the palette's by specificity (two attribute
// selectors beat one), so a mode always wins over the palette it transforms.
//
// What this module guarantees: the list below is every mode the colour guards sweep. A guard that
// walks `COLOUR_MODES` (tokens/signals.test.ts) covers every combination the operator can produce,
// because each mode here is an independent on/off axis.
//
// Not colour modes, and so not swept by the colour guards: density and touch (sizes), text size
// (type), reduced motion (transitions). They are listed for completeness in `LAYOUT_MODES`.

export interface ModeAxis {
  /** The invariant id. */
  id: 'night' | 'high-contrast' | 'colour-vision'
  /** The attribute on <html> while the mode is on, and its value. */
  attr: string
  value: string
  /** The hook that is the attribute's only writer. */
  writer: string
  /** What it transforms: the palette's surfaces and inks, the signals, or both. */
  transforms: readonly ('palette' | 'signals')[]
}

export const COLOUR_MODES: readonly ModeAxis[] = [
  // Night (useNight.ts): dimmer and warmer, for dark adaptation. Every theme has its own night look.
  {
    id: 'night',
    attr: 'data-night',
    value: '1',
    writer: 'useNight.ts',
    transforms: ['palette', 'signals'],
  },
  // High contrast, and Field mode, which asks for the same attribute (useFieldMode.ts is its only writer).
  {
    id: 'high-contrast',
    attr: 'data-contrast',
    value: 'high',
    writer: 'useFieldMode.ts',
    transforms: ['palette', 'signals'],
  },
  // Colour vision: the four signal hues a red-green deficiency confuses most, remapped (tokens/signals.ts
  // COLOUR_VISION says to what, and exactly what its test holds the remap to). Signals only; the text
  // tags carry every meaning anyway.
  // Its attribute is reserved here and has no writer yet: the Colours settings own it when they ship.
  {
    id: 'colour-vision',
    attr: 'data-colour-vision',
    value: '1',
    writer: '(none yet)',
    transforms: ['signals'],
  },
]

/** The modes that change size or motion, never colour. */
export const LAYOUT_MODES: readonly { attr: string; writer: string }[] = [
  { attr: 'data-density', writer: 'useDensity.ts' },
  { attr: 'data-touch', writer: 'useDensity.ts' },
  { attr: 'data-text-size', writer: 'useTextSize.ts' },
  { attr: 'data-motion', writer: 'useMotion.ts' },
]
