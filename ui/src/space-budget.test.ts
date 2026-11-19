// THE SPACE BUDGET FILE (space-budget.json), held to the spec it encodes. The numbers are measured and asserted by
// the space probe in real Chrome (ui/probe/space-probe.mjs, `scripts/browser-probe --desktop space`); this guards
// the file the probe reads, so a hand edit cannot quietly relax the budget or loosen a floor's allowances.
//
// The budget is the UI redesign spec's table: content share at least 62 / 72 / 82 % in FT and the other digital
// cockpits, 56 / 66 / 78 % in Phone and CW, 82 / 87 / 90 % elsewhere (1366×768 / 1920×1080 / 3440×1440 and 4K), and
// at most 2 % unallocated on any screen. A screen's FLOOR is its measured baseline until a redesign step marks it
// `enforce`, after which the probe holds it to the budget itself.
//
// THE FLOORS ONLY RATCHET: against the committed file (HEAD, when the working copy differs) and against the file
// before its last commit, no floor may be worse unless the file's `lowerings` lists that exact value with a reason
// (what the probe's SPACE_LOWER=1 writes), and no screen may leave the enforced set. Where git or the earlier version
// is not to hand (a shallow clone, the commit that created the file), that comparison is skipped and says so.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Floor = { content: number; unalloc: number; top: number; bottom: number; strips: Record<string, number>; tails: number; tailPx: number }
type Screen = { kind: 'digital' | 'voice' | 'other'; enforce: boolean; unclassified?: boolean; floors: Record<string, Floor> }
type Lowering = { screen: string; size: string; field: string; from: number; to: number; reason: string }
type BudgetDoc = { tolerancePts: number; chromeSlackPx: number; tailSlackPx: number; budget: unknown; screens: Record<string, Screen>; lowerings?: Lowering[] }
const PATH = 'ui/src/space-budget.json'
const ROOT = resolve(process.cwd(), '..')
// Read from disk, not imported: the ratchet compares the working copy's bytes with git's.
const doc = JSON.parse(readFileSync(resolve(ROOT, PATH), 'utf8')) as BudgetDoc
const screens = doc.screens

const git = (...args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
/** The versions the working copy must not be worse than: [label, document]. */
function priors(): Array<[string, BudgetDoc]> {
  const out: Array<[string, BudgetDoc]> = []
  try {
    const head = git('show', `HEAD:${PATH}`)
    if (head !== readFileSync(resolve(ROOT, PATH), 'utf8')) out.push(['HEAD', JSON.parse(head)])
    const last = git('log', '-n', '1', '--format=%H', '--', PATH).trim()
    if (last) out.push([`${last.slice(0, 9)}^ (before the file's last commit)`, JSON.parse(git('show', `${last}^:${PATH}`))])
  } catch {
    /* no git, a shallow clone, or the commit that created the file: nothing earlier to compare with */
  }
  return out
}

/** Every value of `now` worse than `was`, with no lowering entry for it: "screen size field from → to". */
function unmarkedLowerings(was: BudgetDoc, now: BudgetDoc): string[] {
  const out: string[] = []
  const marked = (screen: string, size: string, field: string, to: number) =>
    (now.lowerings ?? []).some((l) => l.screen === screen && l.size === size && l.field === field && l.to === to && l.reason.trim().length >= 10)
  const higherIsBetter = new Set(['content'])
  for (const [view, s] of Object.entries(was.screens)) {
    for (const [size, f] of Object.entries(s.floors)) {
      const g = now.screens[view]?.floors[size]
      if (!g) {
        out.push(`${view} ${size}: the floor is gone`)
        continue
      }
      for (const k of ['content', 'unalloc', 'top', 'bottom', 'tails', 'tailPx'] as const) {
        const worse = higherIsBetter.has(k) ? g[k] < f[k] : g[k] > f[k]
        if (worse && !marked(view, size, k, g[k])) out.push(`${view} ${size} ${k}: ${f[k]} → ${g[k]}`)
      }
      for (const sel of new Set([...Object.keys(f.strips ?? {}), ...Object.keys(g.strips ?? {})])) {
        const a = f.strips?.[sel] ?? 0, b = g.strips?.[sel] ?? 0
        if (b > a && !marked(view, size, `strips.${sel}`, b)) out.push(`${view} ${size} strips.${sel}: ${a} → ${b}`)
      }
    }
  }
  return out
}

describe('space-budget.json', () => {
  it("is the spec's budget, unrelaxed", () => {
    expect(doc.budget).toEqual({
      digital: { laptop: 62, fhd: 72, wide: 82 },
      voice: { laptop: 56, fhd: 66, wide: 78 },
      other: { laptop: 82, fhd: 87, wide: 90 },
      unallocMax: 2,
    })
  })

  it('keeps its regression allowances tight', () => {
    expect(doc.tolerancePts).toBeLessThanOrEqual(1.5)
    expect(doc.chromeSlackPx).toBeLessThanOrEqual(8)
    expect(doc.tailSlackPx).toBeLessThanOrEqual(16)
  })

  it('has every screen at every spec size, each floor whole', () => {
    const sizes = ['1366×768', '1920×1080', '3840×2160 @150 % maximised', '3440×1440', '3840×1600', '3840×2160', '5120×2160']
    expect(Object.keys(screens).length).toBeGreaterThan(0)
    for (const [view, s] of Object.entries(screens)) {
      expect(['digital', 'voice', 'other'], view).toContain(s.kind)
      expect(Object.keys(s.floors).sort(), view).toEqual([...sizes].sort())
      for (const [size, f] of Object.entries(s.floors)) {
        for (const k of ['content', 'unalloc', 'top', 'bottom', 'tails', 'tailPx'] as const) expect(Number.isFinite(f[k]), `${view} ${size} ${k}`).toBe(true)
        expect(f.content + f.unalloc, `${view} ${size}`).toBeLessThanOrEqual(100)
      }
    }
  })

  it('never enforces an unclassified screen (one measured by the whole-view fallback)', () => {
    const bad = Object.entries(screens).filter(([, s]) => s.enforce && s.unclassified).map(([v]) => v)
    expect(bad).toEqual([])
  })

  it('only ratchets: no floor worse than the committed one without its lowering entry, and the enforced set only grows', () => {
    const ps = priors()
    if (!ps.length) console.warn('space-budget.test: no earlier version of the file to compare with; the ratchet check is skipped')
    for (const [label, was] of ps) {
      expect(unmarkedLowerings(was, doc), `floors worse than ${label}`).toEqual([])
      const dropped = Object.entries(was.screens).filter(([v, s]) => s.enforce && !screens[v]?.enforce).map(([v]) => v)
      expect(dropped, `screens enforced in ${label} and not now`).toEqual([])
    }
  })

  it('the ratchet check can fail: a hand-lowered floor is caught, and the same value listed as a lowering is not', () => {
    const was = JSON.parse(JSON.stringify(doc)) as BudgetDoc
    const [view, s] = Object.entries(was.screens)[0]
    const size = Object.keys(s.floors)[0]
    const now = JSON.parse(JSON.stringify(doc)) as BudgetDoc
    now.screens[view].floors[size].content = s.floors[size].content - 20
    expect(unmarkedLowerings(was, now)).toHaveLength(1)
    now.lowerings = [{ screen: view, size, field: 'content', from: s.floors[size].content, to: s.floors[size].content - 20, reason: 'a reason a reviewer can read' }]
    expect(unmarkedLowerings(was, now)).toEqual([])
  })

  it('places each screen in its spec kind', () => {
    const kinds = Object.fromEntries(Object.entries(screens).map(([v, s]) => [v, s.kind]))
    for (const v of ['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs']) expect(kinds[v], v).toBe('digital')
    for (const v of ['phone', 'cw']) expect(kinds[v], v).toBe('voice')
    for (const [v, k] of Object.entries(kinds)) if (!['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'phone', 'cw'].includes(v)) expect(k, v).toBe('other')
  })
})
