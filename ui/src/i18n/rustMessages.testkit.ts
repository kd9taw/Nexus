// The words a Rust file says: its string literals, without its comments and its test code. For the tests that hold the
// messages of the Rust side to a rule about words.

/** Rust's comments, literals and what the test needs to skip an item: the attribute, braces, `;`. */
const RUST =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\bb?r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\\n]|\\(?:x..|u\{[^}]*\}|.))'|#\[cfg\((?:test|all\(test\b[^\]]*)\)\]|[{};]/g

/** The string literals of `src` outside comments and outside every item under `#[cfg(test)]`. */
export function rustMessages(src: string): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = []
  let depth = 0
  /** The depth a `#[cfg(test)]` item stands at while it is being skipped, else null. */
  let skipping: number | null = null
  for (const m of src.matchAll(RUST)) {
    const tok = m[0]
    if (tok === '{') depth++
    else if (tok === '}') {
      depth--
      if (skipping === depth) skipping = null
    } else if (tok === ';') {
      if (skipping === depth) skipping = null
    } else if (tok.startsWith('#[')) skipping ??= depth
    else if (skipping === null && /^b?r?#*"/.test(tok))
      out.push({ at: m.index, text: tok })
  }
  return out
}

export const lineOf = (src: string, at: number) => src.slice(0, at).split('\n').length
