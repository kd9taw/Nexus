export interface SelectedRule {
  /** The rule's exact selector as the sheet first had it. */
  sel: string
  /** The selector the converter renames it to, when it does. */
  as?: string
}
export const SELECTION_BEGIN: string
export const SELECTION_END: string
export const SELECTION_BLOCK: string
export const SELECTED_RULES: readonly SelectedRule[]
export const SELECTION_PAINT: Readonly<Record<string, string>>
