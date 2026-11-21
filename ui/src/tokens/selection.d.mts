export interface SelectedRule {
  /** The rule's exact selector as the sheet first had it. */
  sel: string
  /** The selector the converter renames it to, when it does. */
  as?: string
  /** The rule declared no fill or lettering of its own: the converter adds them. */
  fill?: boolean
  /** The only properties the converter re-points on this rule (the rest keep their own value). */
  only?: readonly string[]
  /** false on a control whose own shape is the mark (a switch's knob): no underline. */
  mark?: boolean
}
export interface SplitRule {
  from: string
  keep: string
  lift: string
}
export interface CalmRule {
  sel: string
  swap?: Readonly<Record<string, readonly [string, string]>>
  set?: Readonly<Record<string, string>>
  add?: Readonly<Record<string, string>>
}
export const SELECTION_BEGIN: string
export const SELECTION_END: string
export const SELECTION_BLOCK: string
export const SELECTED_RULES: readonly SelectedRule[]
export const SELECTION_PAINT: Readonly<Record<string, string>>
export const SPLIT_RULES: readonly SplitRule[]
export const CALM_RULES: readonly CalmRule[]
