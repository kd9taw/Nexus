// THE FINISH MODULE — one of the four token modules (palette, signals, finish, modes).
//
// The finish is how the shared primitives are DRAWN (corners, border weight, label style, how a chip
// looks at rest and when selected, the readout's face), as opposed to what colour they are (the
// palette, features/skins.ts) or what a colour MEANS (the signals, tokens/signals.ts). It guarantees:
//   · a finish token is declared by a theme block alone (styles-skins.test.ts, with a planted control);
//   · with none declared, every primitive draws exactly what it drew before the token existed, because
//     each reads it as `var(--token, <its own old value>)`;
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
