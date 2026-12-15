// The modules the browser probes read straight off the dev server (`server.ssrLoadModule`: the
// settings probe's registry, gear and features registry, the analog probe's faces) are evaluated in
// Node, where there is no `location` or `window`. The api module must not be in their import graph:
// a probe swaps it for a stub that reads `location.hash` as it loads, so reaching it throws there and
// the probe dies before it opens a page (the settings scenario went red this way when the registry
// came to import the Mail flag, whose loader asked the api).
//
// The walk follows the static value imports (`import type` is erased and never evaluated) of every
// relative specifier, so a module pulled in two hops away counts as much as a direct import.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const API = join(SRC, 'api.ts')

function resolve(from: string, spec: string): string | null {
  const base = join(dirname(from), spec)
  for (const p of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(p) && !p.endsWith('/') && /\.tsx?$/.test(p)) return p
  }
  return null
}

/** Every source file `entry` reaches through value imports, `entry` included. */
function graph(entry: string): Set<string> {
  const seen = new Set<string>()
  const todo = [entry]
  while (todo.length) {
    const file = todo.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = readFileSync(file, 'utf8')
    const specs = [
      ...[...src.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"`;]*?\bfrom\s+'([^']+)'/gm)].map((m) => m[1]),
      ...[...src.matchAll(/^\s*import\s+'([^']+)'/gm)].map((m) => m[1]),
      ...[...src.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]),
    ]
    for (const spec of specs) {
      if (!spec.startsWith('.')) continue
      const next = resolve(file, spec)
      if (next) todo.push(next)
    }
  }
  return seen
}

describe('the modules the probes evaluate in Node never reach the api module', () => {
  it('the walk finds the api module where it is imported (control)', () => {
    expect(graph(join(SRC, 'main.tsx')).has(API)).toBe(true)
    expect(graph(join(SRC, 'useFeatures.ts')).has(API)).toBe(true)
  })

  for (const mod of ['settings/registry.ts', 'settings/gear.ts', 'features/registry.ts', 'features/mailDev.ts', 'analogFaces.ts']) {
    it(mod, () => {
      expect(graph(join(SRC, mod)).has(API)).toBe(false)
    })
  }
})
