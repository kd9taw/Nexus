// The search inside the help behind the "?": the words an operator types are often in a setting's help and nowhere in
// its name, and a shut help must not be a hidden one. Reads `helpIndex.ts` in the operator's own language.
import { t, type MessageKey } from '../i18n'
import { HELP_INDEX, type HelpEntry } from './helpIndex'

export interface HelpHit {
  entry: HelpEntry
  /** The setting's label, where the help has one. */
  label?: string
  /** The words found, with a little of the sentence on each side. */
  snippet: string
}

/** Lower case, whitespace evened out: any language's letters stay as they are. */
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const words = (key: MessageKey) => t(key)
/** A help text as it reads on the page: no markers, no unfilled values. */
const read = (e: HelpEntry) =>
  (e.text ?? words(e.name as MessageKey)).replace(/<\/?\w+>/g, '').replace(/\{\{\w+\}\}/g, '…').replace(/\s+/g, ' ').trim()

const AROUND = 34

function snippetAt(text: string, at: number, length: number): string {
  const from = Math.max(0, at - AROUND)
  const to = Math.min(text.length, at + length + AROUND)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`
}

/** The help texts that hold every word of `query`, the whole phrase first, at most `limit`. */
export function searchHelp(query: string, limit = 5): HelpHit[] {
  const q = plain(query)
  // One letter is in every sentence; one Chinese or Japanese character is already a word.
  if (q.length < 3 && !/[\u3040-\u30ff\u3400-\u9fff]/.test(q)) return []
  const asked = q.split(' ')
  const whole: HelpHit[] = []
  const apart: HelpHit[] = []
  for (const entry of HELP_INDEX) {
    const text = read(entry)
    const low = text.toLowerCase()
    if (!asked.every((w) => low.includes(w))) continue
    const at = low.indexOf(q)
    const found = at >= 0 ? at : low.indexOf(asked[0])
    const hit = { entry, label: entry.label && words(entry.label), snippet: snippetAt(text, found, at >= 0 ? q.length : asked[0].length) }
    ;(at >= 0 ? whole : apart).push(hit)
  }
  return [...whole, ...apart].slice(0, limit)
}
