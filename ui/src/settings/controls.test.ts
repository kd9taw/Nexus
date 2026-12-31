// NO SETTING IS LOST. `settings-controls.json` holds every control the Settings pages drew before their help went
// behind a "?" and their services onto one line each; every one of them must still be there, as many times as it was.
// A control taken away on purpose leaves the list in the same change, with its reason in the commit.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { controlsOf, isSettingsFile } from './controls.testkit'

const here = dirname(fileURLToPath(import.meta.url))
const components = resolve(here, '../components')
const before: string[] = JSON.parse(readFileSync(resolve(here, '__fixtures__/settings-controls.json'), 'utf8'))
const now = readdirSync(components)
  .filter(isSettingsFile)
  .sort()
  .flatMap((f) => controlsOf(f, readFileSync(resolve(components, f), 'utf8')))

/** Without its file: a section may move to another file, and its controls with it. */
const bare = (c: string) => c.slice(c.indexOf(' ') + 1)

function missing(from: string[], had: string[]): string[] {
  const left = from.map(bare)
  return had.filter((c) => {
    const i = left.indexOf(bare(c))
    if (i < 0) return true
    left.splice(i, 1)
    return false
  })
}

describe('the Settings controls', () => {
  it('are all still drawn', () => {
    expect(before.length).toBeGreaterThan(400)
    expect(missing(now, before)).toEqual([])
  })

  it('would be missed: the check fails when one goes', () => {
    expect(missing(now.slice(1), before)).toHaveLength(1)
  })
})
