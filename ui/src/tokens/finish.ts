// THE FINISH MODULE — one of the four token modules (palette, signals, finish, modes).
//
// The finish is how the shared primitives are DRAWN (corners, border weight, label style, how a chip
// looks at rest and when selected, the readout's face), as opposed to what colour they are (the
// palette, features/skins.ts) or what a colour MEANS (the signals, tokens/signals.ts). It guarantees:
//   · a finish token is declared by a theme block alone (styles-skins.test.ts, with a planted control);
//   · with none declared, every primitive draws its own standing look, because each reads a finish
//     token as `var(--token, <its own value>)`;
//   · a SELECTED control has one look in every palette (the selection tokens below): a step-lighter
//     fill, full-strength ink and the accent as a thin underline. The accent marks a selection, it never
//     fills one; a signal colour (TX red, receive green, caution amber) is never a selection;
//   · a finish value changes paint, never geometry (see below).

/** THE FINISH: how the shared primitives are drawn, as opposed to what colour they are. None of these is
 *  declared anywhere but a theme block: every primitive reads one as `var(--token, <its own value>)`, so with
 *  the token unset each primitive draws exactly as it did before the token existed (one radius on a pane, 999px
 *  on a filter chip, var(--radius-sm) on a segmented control), and a theme that declares one unifies them. A
 *  value may name another token (`var(--accent)`): it resolves where it is declared, the page or a well, so a
 *  theme block declares the finish beside its palette in both.
 *
 *  GEOMETRY NEVER MOVES: a finish token changes paint only. The border weight stays the primitives' 1px in
 *  every theme so far, because a wider border would resize every box that has one; a selected mark is an
 *  inset box-shadow, never a border; the label keeps its size, so no head grows or shrinks.
 *    --hairline              the border weight of the panes, panels and segmented controls
 *    --radius-panel          a pane frame's and a panel's corner
 *    --radius-pill           a chip's or a segmented control's corner
 *    --label-transform, --label-tracking, --label-size, --label-weight, --label-color
 *                            a group label: a pane's title and a panel's heading
 *    --pill-bg, --pill-border
 *                            a chip or a segment at rest (the border's colour; its weight is --hairline)
 *    --pill-sel-bg, --pill-sel-border, --pill-sel-ink, --pill-sel-mark
 *                            a selected one; the mark is a box-shadow (an underline, say)
 *    --seg-border            the outline round a segmented control, and the rule between its segments
 *    --font-readout          the frequency readout's face */
export const FINISH_TOKENS = [
  '--hairline',
  '--radius-panel',
  '--radius-pill',
  '--label-transform',
  '--label-tracking',
  '--label-size',
  '--label-weight',
  '--label-color',
  '--pill-bg',
  '--pill-border',
  '--pill-sel-bg',
  '--pill-sel-border',
  '--pill-sel-ink',
  '--pill-sel-mark',
  '--seg-border',
  '--font-readout',
] as const

/** THE SELECTION: how a selected, active or pressed control is drawn, in every palette. Declared ONCE, by
 *  the generated block in styles.css (scripts/selection-finish.mjs; tokens/selection.mjs holds the block
 *  and the list of rules that read it), from the theme's `--pill-sel-*` where a theme declares them and
 *  from the palette's own surfaces where it does not. No theme, preset or component rule declares one
 *  (tokens/selection.test.ts): a theme tunes the selection through its finish.
 *    --sel-bg      the fill: one step lighter than a resting control, never the accent
 *    --sel-ink     the lettering: the full-strength ink
 *    --sel-border  the border's colour, on a control that has a border (its weight never changes)
 *    --sel-mark    the mark, a box-shadow: the accent as a 2px inset underline (3px under High contrast),
 *                  so it costs no height */
export const SELECTION_TOKENS = ['--sel-bg', '--sel-ink', '--sel-border', '--sel-mark'] as const

/** THE CALM CONTROLS: what the accent used to decorate and no longer does. The accent says "this is
 *  selected" and marks the keyboard focus; a signal colour says what it means (transmit, receive,
 *  caution, a need); everything else about a control is drawn from these, in every palette. Declared by
 *  the same generated block as the selection, and by nothing else.
 *    --ctl-border        an idle button's outline: the plain line
 *    --ctl-ink           an idle button's lettering
 *    --ctl-bg            an idle button's fill, where it had a tint
 *    --ctl-hover-bg      a hovered control, and the row a menu stands on: a step-lighter surface
 *    --ctl-hover-border  a hovered control's outline
 *    --ctl-ring          the focus ring drawn INSIDE the row a menu stands on (a box-shadow), so the
 *                        keyboard's place in a menu is marked by the focus colour, not by a fill
 *    --count-bg, --count-ink
 *                        a plain count or a kind tag: how many rows there are, nothing that needs the
 *                        operator (a count that does is a signal, and keeps its signal colour) */
export const CALM_TOKENS = ['--ctl-border', '--ctl-ink', '--ctl-bg', '--ctl-hover-bg', '--ctl-hover-border', '--ctl-ring', '--count-bg', '--count-ink'] as const
