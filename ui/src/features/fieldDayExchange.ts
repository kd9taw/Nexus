// WHAT THE TWO FIELD DAYS SEND, EVENT BY EVENT, where the screens' one section list and one class box
// cannot say it. ARRL Field Day (https://www.arrl.org/field-day-rules) and Winter Field Day
// (https://winterfieldday.org), read 2026-12-31.

import { inDomain } from './contestDomains'

/** ⭐ The sections beside the 85 ARRL/RAC ones that ANOTHER station gives. June: a station outside
 *  the US and Canada sends DX. Winter: Mexico sends MX and the others DX, and the sponsor lists YT for
 *  the Yukon, which the ARRL counts in TER.
 *
 *  They are not in the section list itself (`contestDomains`): the worked-sections board and its
 *  "N of 85" read that one. */
const OUTSIDE: Record<string, readonly string[]> = { arrlfd: ['DX'], wfd: ['DX', 'MX', 'YT'] }

/** Does `event` take `code` as the other station's section, beside its list? */
export const isOutsideSection = (event: string | undefined, code: string): boolean => OUTSIDE[event || 'arrlfd']?.includes(code) ?? false

/** May `section` be YOUR section in `event`? The engine refuses YT as one (its list has the Yukon in
 *  TER, as the ARRL's has), so a Yukon station sends TER. */
export function ownSectionKnown(event: string | undefined, section: string): boolean {
  const code = section.trim().toUpperCase()
  return inDomain('fd_sections', code) || (code !== 'YT' && isOutsideSection(event, code))
}

/** Each event's class letters, as its rules file's pattern has them (the test holds the two together). */
export const CLASS_LETTERS: Record<string, string> = { arrlfd: 'ABCDEF', wfd: 'HIOM' }

/** The letters as a sentence lists them. */
export const classLetters = (event: string): string => [...(CLASS_LETTERS[event] ?? '')].join(', ')

/** Is `value` a class `event` has: a number, then one of its letters? A blank, and every contest that is
 *  not a Field Day, is not judged. */
export function classKnown(event: string | undefined, value: string): boolean {
  const letters = CLASS_LETTERS[event || 'arrlfd']
  const v = value.trim().toUpperCase()
  return !letters || v === '' || new RegExp(`^[0-9]{1,2}[${letters}]$`).test(v)
}
