// A PICTURE OF A THEME IS PAINTED BY THAT THEME, WHATEVER THE PAGE IS (ThemeSwitcher.tsx ThemeThumb; the
// setup wizard's Look and feel step and the "Make Nexus yours" card).
//
// The picture carries the theme's own `data-theme`, and `data-skin` for a built-in one, and reads its
// colours from the tokens the palette blocks declare on it. So no colour is written in the component,
// and the claim to hold is about the CASCADE: on a page in any mode (Light, Dark, High contrast, Night,
// another built-in theme), the tokens a picture reads resolve ON THE PICTURE to its theme's day values:
// the table in features/skins.ts for a built-in theme, the standard palette for Light and Dark. A
// picture that inherited one of them from the page would show the page's colour on every card.
//
// Every value here is the cascade winner (cssCascade.ts tokensAt), never a regex over the sheet. The
// tokens checked are the ones the picture's own rules read, taken from the sheet, so a rule added to it
// that reads another token is checked too, or refused where no palette block declares that token.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BASE_MODES, expandWith, parseRules, rootTokensFrom, tokensAt, type El, type Mode } from './cssCascade'
import { SKINS, SKIN_TOKENS } from './features/skins'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (name: string) => readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')
const RULES = parseRules(blank(read('styles.css')) + '\n' + blank(read('cockpit-panes.css')))

/** The tokens the picture's rules read: every var() in a rule whose subject is one of its parts. */
const READ = [
  ...new Set(
    RULES.filter((r) => /\.theme-thumb(-[\w-]+)?(\.[\w-]+)*$/.test(r.selector.trim()))
      .flatMap((r) => r.decls.flatMap((d) => [...d.value.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))),
  ),
].sort()

const thumb = (base: 'light' | 'dark', skin?: string): El[] => [
  { tag: 'span', classes: ['theme-thumb'], attrs: { 'data-theme': base, ...(skin ? { 'data-skin': skin } : {}), 'aria-hidden': 'true' } },
]
/** The pages a picture is drawn on: every standard mode, and three built-in themes, one of them at night. */
const PAGES: Mode[] = [...BASE_MODES, 'dark skin=amber-lcd', 'light skin=paper', 'dark-night skin=midnight']
const norm = (v: string | undefined) => (v ?? '').trim().toLowerCase()

describe('a picture of a theme', () => {
  it('reads theme colours, and only tokens every palette block declares outright', () => {
    // A token derived at <html> (--sel-bg, --state-good) would carry the PAGE's value into the picture.
    expect(READ).toEqual(expect.arrayContaining(['--accent', '--bg', '--panel', '--readout']))
    // The type and spacing tokens are no theme's: the page's own value is the right one for them.
    const colours = READ.filter((t) => !/^--(font|fs|space)-/.test(t))
    expect(colours.filter((t) => !SKIN_TOKENS.includes(t)), 'a token no palette block is held to declare').toEqual([])
  })

  it('a built-in theme\'s picture resolves that theme\'s day values on every page', () => {
    const bad: string[] = []
    let compared = 0
    for (const page of PAGES) {
      for (const s of SKINS) {
        const at = tokensAt(RULES, page, thumb(s.base, s.id))
        for (const token of READ) {
          if (!(token in s.day)) continue
          compared++
          const got = norm(at.get(token))
          if (got !== norm(s.day[token])) bad.push(`${s.id} on a ${page} page: ${token} is ${got}, not ${s.day[token]}`)
        }
      }
    }
    expect(compared).toBeGreaterThan(PAGES.length * SKINS.length * 6)
    expect(bad).toEqual([])
  })

  it('Light\'s and Dark\'s pictures resolve the standard palettes by day on every page', () => {
    const bad: string[] = []
    for (const base of ['light', 'dark'] as const) {
      const standard = rootTokensFrom(RULES, base)
      for (const page of PAGES) {
        const at = tokensAt(RULES, page, thumb(base))
        for (const token of READ) {
          if (!SKIN_TOKENS.includes(token)) continue
          const want = norm(expandWith(standard, `var(${token})`))
          const got = norm(at.get(token))
          if (got !== want) bad.push(`${base} on a ${page} page: ${token} is ${got}, not ${want}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it('without its attributes a picture takes the page\'s colours (the control: the check can fail)', () => {
    const bare: El[] = [{ tag: 'span', classes: ['theme-thumb'], attrs: {} }]
    const slate = SKINS.find((s) => s.id === 'slate')!
    expect(norm(tokensAt(RULES, 'light', bare).get('--bg'))).not.toBe(norm(slate.day['--bg']))
    expect(norm(tokensAt(RULES, 'light', thumb('dark', 'slate')).get('--bg'))).toBe(norm(slate.day['--bg']))
  })
})
