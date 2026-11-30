// FILE NAMES THAT DIFFER ONLY BY CASE — the trap that broke the macOS release build of 1.26.0-beta.1.
//
// Linux, where CI type-checks and tests, keeps `SectionBoard.tsx` and `sectionBoard.ts` apart. macOS and Windows
// do not: their file systems ignore case, so an import of `./SectionBoard` there can open `sectionBoard.ts`, and
// tsc stops the build ("File name … differs from already included file name …"). Nothing on Linux sees it; only
// the release workflow's macOS and Windows legs do, after a tag.
//
// What it guarantees: in one folder, no two code modules an import can name (`.ts`, `.tsx`, `.js`, `.jsx`,
// `.mjs`, `.cjs`) have names that are the same apart from case, once the code extension is taken off. A
// `Thing.tsx` beside a `thing.css` is fine (a stylesheet is imported with its extension and is not walked), and
// so is `Thing.tsx` beside `thing.test.ts` (different names). The walk covers the UI source and the probes.
import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = fileURLToPath(new URL('..', import.meta.url))
const ROOTS = ['src', 'probe']
const CODE = /\.(tsx?|jsx?|mjs|cjs)$/

/** Every folder under `dir` with the code modules in it, skipping installed packages and build output. */
function folders(dir: string, out: Map<string, string[]>) {
  const names: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue
      folders(join(dir, e.name), out)
    } else if (CODE.test(e.name)) names.push(e.name)
  }
  out.set(dir, names)
  return out
}

/** The pairs in one folder whose import names are equal apart from case. */
export function caseClashes(names: string[]): [string, string][] {
  const seen = new Map<string, string>()
  const clashes: [string, string][] = []
  for (const n of [...names].sort()) {
    const stem = n.replace(CODE, '')
    const key = stem.toLowerCase()
    const other = seen.get(key)
    if (other != null && other.replace(CODE, '') !== stem) clashes.push([other, n])
    else if (other == null) seen.set(key, n)
  }
  return clashes
}

describe('file names that differ only by case', () => {
  it('catches the pair that broke the macOS build (the check can fail)', () => {
    expect(caseClashes(['SectionBoard.tsx', 'sectionBoard.ts', 'spotsBoard.ts'])).toEqual([['SectionBoard.tsx', 'sectionBoard.ts']])
    expect(caseClashes(['WhatMoved.tsx', 'whatMoved.ts'])).toHaveLength(1)
  })

  it('lets a component stand beside its own tests and names that differ by more than case', () => {
    expect(caseClashes(['FtDock.tsx', 'FtDock.test.tsx', 'FtDock.layout.test.tsx'])).toEqual([])
    expect(caseClashes(['bandPlan.ts', 'bandplan.test.tsx'])).toEqual([])
    // A test file is never imported, but the rule stays simple: a pair of tests that differ only by case is a pair.
    expect(caseClashes(['SectionBoard.test.tsx', 'sectionBoard.test.ts'])).toHaveLength(1)
  })

  it('no folder of the UI source or the probes holds two code modules whose names differ only by case', () => {
    const found: string[] = []
    for (const root of ROOTS) {
      for (const [dir, names] of folders(join(UI, root), new Map())) {
        for (const [a, b] of caseClashes(names)) found.push(`${relative(UI, dir)}/${a} and ${b}`)
      }
    }
    expect(found, 'macOS and Windows see these as one file; rename one').toEqual([])
  })
})
