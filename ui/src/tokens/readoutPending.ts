// HOW FAR THE DIAL'S DIGITS STAND FROM THE UNCONFIRMED DIAL'S INK — one rule, shared by the guards.
//
// While the station has not read a tuned frequency back, the digits are drawn in the unconfirmed
// ink (`--state-pending`) and trailed by an ellipsis (components/FrequencyReadout.tsx). What this
// module guarantees, through the two tests that read it:
//   · in every palette the digits' own ink (`--readout`) stands at least `PENDING_DE` (OKLab ΔE) from
//     the unconfirmed ink, so a confirmed dial is told from an unconfirmed one by colour alone
//     (styles-palette-roles.test.ts, styles-skins.test.ts);
//   · a palette named in `PENDING_DE_BY_ELLIPSIS` may stand closer, down to the floor written beside
//     it, because there the unconfirmed dial is told apart by its trailing ellipsis and not by colour
//     alone. Console is the one such palette: its digits are its accent (one blue on the screen, the
//     maintainer's choice), and a muted accent cannot stand 0.10 from a grey ink;
//   · that exception cannot outlive its reason: for as long as the list names any palette,
//     the readout's own test of the unconfirmed dial (beside components/FrequencyReadout.tsx) requires the ellipsis to be mounted, visible
//     and in the layout on every unconfirmed dial. Take the ellipsis away and that test goes red.

/** The floor in every palette: the digits' ink against the unconfirmed ink, OKLab ΔE. */
export const PENDING_DE = 0.1

/** The palettes whose digits may stand closer than `PENDING_DE`, each with its own floor, because the
 *  unconfirmed dial also carries its ellipsis. Keyed by theme id (features/skins.ts). */
export const PENDING_DE_BY_ELLIPSIS: Readonly<Record<string, number>> = {
  console: 0.06,
}

/** The floor for theme `id` (a standard theme, or one not named above, has the common floor). */
export const pendingFloor = (id: string | undefined): number => (id && PENDING_DE_BY_ELLIPSIS[id]) || PENDING_DE
