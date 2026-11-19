// THE CENSUS'S API MODULE: every function the real `api` module exports, answered from the fixture
// the census is currently rendering (census.fixtures.ts). Each census shard builds its mock from this,
// inside the factory:
//
//   vi.mock('../api', async (importOriginal) =>
//     (await import('./census.api')).censusApi(await importOriginal<Record<string, unknown>>()))
//
// An answer is looked up at CALL time, in this order: the current fixture's own answers, then the
// shared App boot answers (appCockpits.testkit.ts), then a default built from the function's DECLARED
// return type, read from api.ts and types.ts themselves (`defaultOf`). The typed default matters
// because the census presses every button: a command that answers the station's state (Stop TX
// answers an AppSnapshot) and is answered `{}` would replace the snapshot with nothing and crash the
// screen the census is reading, and a status read answered `{}` crashes the panel that formats its
// count. An export added to the api later is answered by the same rule, never missing.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { appApiAnswers } from '../appCockpits.testkit'
import { js8State, jttyState, pskState, rttyState, sstvState } from '../components/stop-line.api.testkit'
import { censusFixture } from './census.fixtures'

/** Each exported function's declared return type, from api.ts's source. */
function declaredReturns(): Map<string, string> {
  const src = readFileSync(resolve(process.cwd(), 'src/api.ts'), 'utf8')
  const out = new Map<string, string>()
  const head = /^export (?:async )?function (\w+)\s*(?:<[^(]*>)?\(/gm
  for (let m = head.exec(src); m; m = head.exec(src)) {
    // Skip the parameter list, whose types may hold parentheses of their own.
    let i = head.lastIndex
    for (let depth = 1; depth > 0 && i < src.length; i++) depth += src[i] === '(' ? 1 : src[i] === ')' ? -1 : 0
    const rest = src.slice(i).match(/^\s*:\s*/)
    if (!rest) continue
    // The return type runs to the body's `{` at bracket depth zero.
    let j = i + rest[0].length
    const start = j
    for (let angle = 0, brace = 0; j < src.length; j++) {
      const c = src[j]
      if (c === '<') angle++
      else if (c === '>' && src[j - 1] !== '=') angle--
      else if (c === '{' && angle === 0 && brace === 0 && src.slice(start, j).trim()) break
      else if (c === '{') brace++
      else if (c === '}') brace--
    }
    out.set(m[1], src.slice(start, j).trim())
  }
  return out
}

const MODE_STATES: Record<string, unknown> = {
  RttyState: rttyState,
  PskState: pskState,
  Js8State: js8State,
  JttyState: jttyState,
  SstvState: sstvState,
}

/** Each `export interface`'s required fields and their types, from api.ts and types.ts: one field per
 *  line, as both files write them. A field whose type runs over several lines reads as unknown. */
function declaredInterfaces(): Map<string, [string, string][]> {
  const out = new Map<string, [string, string][]>()
  for (const file of ['src/api.ts', 'src/types.ts']) {
    const src = readFileSync(resolve(process.cwd(), file), 'utf8')
    for (const m of src.matchAll(/^export interface (\w+)(?: extends (\w+))?\s*\{\n([\s\S]*?)^\}/gm)) {
      const fields: [string, string][] = []
      for (const f of m[3].matchAll(/^ {2}(\w+):\s*(.+?)\s*$/gm)) fields.push([f[1], f[2]])
      if (m[2]) fields.unshift(['…extends', m[2]])
      out.set(m[1], fields)
    }
  }
  return out
}

/**
 * The value a declared type defaults to: the fixture's snapshot for the station's state, a keyboard
 * mode's fixture state for its state, `[]` for a list, `null` for a nullable, the zero of a
 * primitive, the first member of a string union, and for a declared interface an object holding
 * each required field's own default (two levels deep). Anything else is `{}`.
 */
function defaultOf(type: string, interfaces: Map<string, [string, string][]>, depth = 0): unknown {
  const t = type.replace(/import\('\.\/types'\)\./g, '').trim()
  if (t === 'AppSnapshot') return structuredClone(censusFixture().snapshot)
  // An answer that carries the station's state beside its own result (logging a QSO does).
  if (/\bsnapshot: AppSnapshot\b/.test(t)) return { snapshot: structuredClone(censusFixture().snapshot) }
  if (t in MODE_STATES) return structuredClone(MODE_STATES[t])
  if (/\[\]$/.test(t) || /^(Array|ReadonlyArray)</.test(t)) return []
  if (/(^|\|)\s*(null|undefined)\s*(\||$)/.test(t)) return null
  if (t === 'void' || t === 'undefined' || t === 'unknown') return undefined
  if (t === 'boolean' || t === 'true' || t === 'false') return t === 'true'
  if (t === 'number') return 0
  if (t === 'string') return ''
  const literal = t.match(/^'([^']*)'(\s*\|.*)?$/)
  if (literal) return literal[1]
  if (/^\(.*\)\s*=>/.test(t)) return () => {}
  if (/^Record</.test(t)) return {}
  const fields = interfaces.get(t)
  if (!fields || depth > 2) return {}
  const obj: Record<string, unknown> = {}
  for (const [name, ft] of fields) {
    if (name === '…extends') Object.assign(obj, defaultOf(ft, interfaces, depth + 1))
    else obj[name] = defaultOf(ft, interfaces, depth + 1)
  }
  return obj
}

export function censusApi(actual: Record<string, unknown>): Record<string, unknown> {
  const boot = appApiAnswers()
  const declared = declaredReturns()
  const interfaces = declaredInterfaces()
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    if (typeof actual[k] !== 'function') {
      out[k] = actual[k]
      continue
    }
    const type = declared.get(k) ?? 'Promise<unknown>'
    const promised = type.match(/^Promise<([\s\S]*)>$/)
    const fallback = promised ? async () => defaultOf(promised[1], interfaces) : () => defaultOf(type, interfaces)
    // The boot answers' station state is theirs, not the fixture's: a snapshot answer is always the
    // fixture's own.
    const shared = type === 'Promise<AppSnapshot>' ? undefined : (boot[k] as ((...a: unknown[]) => unknown) | undefined)
    out[k] = (...args: unknown[]) => {
      const own = censusFixture().answers[k]
      if (own) return own(...args)
      if (shared) return shared(...args)
      return fallback()
    }
  }
  return out
}
