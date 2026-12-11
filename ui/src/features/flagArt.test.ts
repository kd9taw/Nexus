// Not a jsdom test: it reads the vendored flag pictures off disk.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ENTITY_FLAG } from './entityFlag'
import { FLAG_ART } from './flagArt'

const dir = fileURLToPath(new URL('../assets/flags/', import.meta.url))
const svgs = () => readdirSync(dir).filter((f) => f.endsWith('.svg'))
const mapped = [...new Set(Object.values(ENTITY_FLAG))].sort()

/** What a flag is drawn with. Everything else is refused: a script, a link, a style, an embedded
 *  picture, an event handler. */
const ELEMENTS = new Set(['svg', 'g', 'path', 'circle', 'ellipse'])
const ATTRIBUTES = new Set([
  'xmlns', 'xml:space', 'viewBox', 'fill', 'fill-rule', 'clip-rule', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'transform',
])

/** Why a picture is not plain shapes, or null when it is. */
function notPlain(svg: string): string | null {
  const left = svg.replace(/<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*"[^"<>]*")*)\s*\/?>/g, (tag, _close, name: string, attrs: string) => {
    if (!ELEMENTS.has(name)) return tag
    for (const [, key, value] of attrs.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) {
      if (!ATTRIBUTES.has(key)) return tag
      // The one URL a plain picture holds is its namespace.
      if (key === 'xmlns' ? value !== 'http://www.w3.org/2000/svg' : /[:&\\]|url/i.test(value)) return tag
    }
    return ''
  })
  return left.trim() ? left.trim().slice(0, 80) : null
}

describe('the flag pictures', () => {
  it('are exactly the flags the entity table names', () => {
    expect(Object.keys(FLAG_ART).sort()).toEqual(mapped)
    expect(svgs().sort()).toEqual(mapped.map((c) => `flag-${c}.svg`).sort())
  })

  // A row drawn again asks for its picture again, so a picture with an address of its own was read over and over.
  it('are in the app itself, so drawing one asks for nothing', () => {
    expect(Object.entries(FLAG_ART).filter(([, url]) => !url.startsWith('data:image/svg+xml')).map(([code]) => code)).toEqual([])
  })

  it('hold plain shapes and nothing that runs or loads', () => {
    const bad = svgs().flatMap((f) => {
      const why = notPlain(readFileSync(dir + f, 'utf8'))
      return why ? [`${f}: ${why}`] : []
    })
    expect(bad).toEqual([])
  })

  it.each([
    '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><path d="M0 0"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://e.example/x.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(http://e.example/x)" d="M0 0"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import "x"</style></svg>',
    '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
  ])('the check refuses %s', (svg) => expect(notPlain(svg)).not.toBeNull())
})
