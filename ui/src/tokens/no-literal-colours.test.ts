// NO LITERAL COLOUR OUTSIDE A TOKEN BLOCK.
//
// Every colour the UI's stylesheets paint is a token: a palette, signal or finish token, or, until the
// redesign gives it a meaning, a raw token named after its value (styles.css RAW COLOURS). A literal in
// a component rule cannot be re-themed or audited from the token lists, which is how one meaning ended
// up with two colours. scripts/tokenize-colours.mjs converts any that arrive (re-run it after a merge
// from main), and this test fails until it has been run. What a literal and a token block are:
// tokens/colourLiterals.mjs, which the script shares, along with which sheets there are and what to
// do about a literal in each (a sheet the hosted Remote pages load without styles.css takes a colour in
// its own token block, by hand).
//
// NOT COVERED: colours written in TS/TSX. An inline `style={{ color: '#…' }}` and a canvas fillStyle
// never pass through a stylesheet, so this test cannot see them; the canvases read token values from
// the page where they draw meaning, and the rest are a later step's audit.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RAW_BEGIN, RAW_END, SCOPED_ROOTS, findLiterals, isTokenBlock, rawTokenOf, rawValueOf, remedyFor, sheetsUnder } from './colourLiterals.mjs'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const ROOT = join(SRC, '..', '..')

/** Literals allowed outside a token block, each with its reason. Empty today: keep it that way. */
const ALLOWED: readonly { file: string; selector: string; text: string; why: string }[] = []

/** Every sheet under ui/src, relative to it: the same list the converter walks. */
const sheets = (): string[] => sheetsUnder(SRC)

describe('no literal colour outside a token block', () => {
  it('covers every stylesheet the app loads', () => {
    expect(sheets()).toEqual(expect.arrayContaining(['styles.css', 'cockpit-panes.css', 'remote-web/remote-site.css']))
  })

  it.each(sheets())('%s holds none', (file) => {
    const found = findLiterals(readFileSync(join(SRC, file), 'utf8'), { scopedRoots: SCOPED_ROOTS[file] ?? [] })
      .filter((l) => !ALLOWED.some((a) => a.file === file && a.selector === l.selector && a.text === l.text))
      .map((l) => `${file}:${l.line} ${l.selector} { ${l.prop} } ${l.text} — ${remedyFor(file)}`)
    expect(found).toEqual([])
  })

  it('every raw token a sheet uses is declared once, with the value its name says, and none is unused', () => {
    const css = readFileSync(join(SRC, 'styles.css'), 'utf8')
    const all = sheets().map((f) => readFileSync(join(SRC, f), 'utf8')).join('\n')
    const begin = css.indexOf(RAW_BEGIN)
    const end = css.indexOf(RAW_END)
    expect(begin).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(begin)
    const block = css.slice(begin, end)
    const declared = [...block.matchAll(/^\s*(--raw-[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2]] as const)
    for (const [name, value] of declared) expect(value, name).toBe(rawValueOf(name))
    const outside = css.slice(0, begin) + css.slice(end)
    expect([...outside.matchAll(/^\s*(--raw-[\w-]+)\s*:/gm)].map((m) => m[1]), 'declared outside the generated block').toEqual([])
    const used = new Set([...all.matchAll(/var\(\s*(--raw-[\w-]+)/g)].map((m) => m[1]))
    expect(declared.map(([n]) => n).sort()).toEqual([...used].sort())
  })

  it('the converter is idempotent: a run on this tree would change nothing', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'tokenize-colours.mjs'), '--check'], { encoding: 'utf8' })
    expect(r.stderr + r.stdout).toContain('no literal colours to convert')
    expect(r.status).toBe(0)
  })
})

describe('what counts (the controls)', () => {
  it('finds a hex, a colour function and a named colour in a component rule, and reads past comments and urls', () => {
    const css = `.a { color: #7dd3fc; border: 1px solid rgba(0, 0, 0, 0.45); }
.b { background: color-mix(in srgb, var(--bg) 92%, black); }
.c { background: url("data:image/svg+xml,%23fff #fff"); /* #abcdef */ color: var(--accent, #4ea1ff); }
.d { color: transparent; border-color: currentColor; }`
    expect(findLiterals(css).map((l) => [l.selector, l.text])).toEqual([
      ['.a', '#7dd3fc'],
      ['.a', 'rgba(0, 0, 0, 0.45)'],
      ['.b', 'black'],
      ['.c', '#4ea1ff'],
    ])
  })

  it('a token block may define a custom property with a literal, and nothing else', () => {
    const css = `:root { --x: #123456; }
[data-theme='light'][data-night='1'], [data-night='1'] .well { --y: rgb(1 2 3); }
[data-theme='light'] { color: #000; }
[data-theme='light'] .row { --z: #fff; }`
    expect(findLiterals(css).map((l) => [l.selector, l.text])).toEqual([
      ["[data-theme='light']", '#000'],
      ["[data-theme='light'] .row", '#fff'],
    ])
  })

  it('a token block is the root, an attribute-only selector, a well twin, or a named scoped root', () => {
    expect(isTokenBlock(':root')).toBe(true)
    expect(isTokenBlock("[data-theme='dark'][data-skin='slate'], [data-skin='slate'] .well")).toBe(true)
    expect(isTokenBlock("[data-theme='light'] [data-band-occupancy] [data-band-ink]")).toBe(false)
    expect(isTokenBlock('.decode-tier.ft8')).toBe(false)
    expect(isTokenBlock("[data-theme='light'] .remote-site", ['.remote-site'])).toBe(true)
    expect(isTokenBlock('.remote-site .x', ['.remote-site'])).toBe(false)
    // An attribute the app does not set on <html> can match any element: a component rule.
    expect(isTokenBlock('[data-foo]')).toBe(false)
    expect(isTokenBlock(':root[data-foo]')).toBe(true)
  })

  it('an attribute-only component rule is not a token block: its literal is a finding', () => {
    expect(findLiterals('[data-foo] { --x: #fff; }').map((l) => [l.selector, l.prop, l.text])).toEqual([['[data-foo]', '--x', '#fff']])
    expect(findLiterals("[data-theme='light'] { --x: #fff; }")).toEqual([])
  })

  it('reads past @property and @font-face: a descriptor is not a style rule, and @property may not take a var()', () => {
    const css = `@property --glow { syntax: '<color>'; inherits: false; initial-value: #ffffff; }
@font-face { font-family: X; src: url(x.woff2); }
.a { color: #123456; }`
    expect(findLiterals(css).map((l) => [l.selector, l.text])).toEqual([['.a', '#123456']])
  })

  it('names the remedy each sheet takes: convert, or the sheet’s own token block for one loaded without styles.css', () => {
    expect(remedyFor('styles.css')).toContain('tokenize-colours')
    expect(remedyFor('components/CallCard.css')).toContain('tokenize-colours')
    expect(remedyFor('remote-web/remote.css')).toContain('own token block')
    expect(remedyFor('remote-monitor/monitor.css')).toContain('own token block')
  })

  it('names a raw token after its value, and reads the value back from the name', () => {
    for (const [text, name, value] of [
      ['#7DD3FC', '--raw-7dd3fc', '#7dd3fc'],
      ['#fff', '--raw-ffffff', '#ffffff'],
      ['white', '--raw-ffffff', '#ffffff'],
      ['rgba(0, 0, 0, 0.45)', '--raw-000000-a45', 'rgba(0, 0, 0, 0.45)'],
      ['rgb(0 0 0 / 0.035)', '--raw-000000-a035', 'rgba(0, 0, 0, 0.035)'],
      ['rgba(255, 200, 80, 1)', '--raw-ffc850', '#ffc850'],
    ] as const) {
      expect(rawTokenOf(text), text).toBe(name)
      expect(rawValueOf(name), name).toBe(value)
    }
    // A colour it cannot read exactly is refused, never approximated.
    expect(rawTokenOf('hsl(200 50% 50%)')).toBeNull()
    expect(rawTokenOf('#11223344')).toBeNull()
  })
})
