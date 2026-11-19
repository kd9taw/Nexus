// Types for colourLiterals.mjs (plain JS so the converter script can run it under node).
export declare const NAMED_COLOURS: Readonly<Record<string, string>>
export interface Literal {
  line: number
  selector: string
  prop: string
  text: string
  start: number
  end: number
}
export interface CssRuleSpan {
  selector: string
  start: number
  end: number
  at: string[]
  keyframe: boolean
}
export declare function blankInert(css: string): string
export declare function rulesOf(blanked: string, start?: number, end?: number, at?: string[]): CssRuleSpan[]
export declare function isTokenBlock(selector: string, scopedRoots?: readonly string[]): boolean
export declare function findLiterals(css: string, opts?: { scopedRoots?: readonly string[] }): Literal[]
export declare function parseColour(text: string): { hex: string; alpha: string | null } | null
export declare function rawTokenOf(text: string): string | null
export declare function rawValueOf(name: string): string | null
export declare const RAW_BEGIN: string
export declare const RAW_END: string
export declare const ROOT_ATTRS: readonly string[]
export declare const SCOPED_ROOTS: Readonly<Record<string, readonly string[]>>
export declare const STANDALONE_PREFIXES: readonly string[]
export declare function isStandalone(rel: string): boolean
export declare function remedyFor(rel: string): string
export declare function sheetsUnder(dir: string): string[]
