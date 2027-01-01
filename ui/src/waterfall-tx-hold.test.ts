// THE PICTURE THAT HOLDS STILL THROUGH AN OVER IS A TIMED-MODE BEHAVIOR, NOT A WATERFALL BEHAVIOR (field reports,
// 2026-08-17: "the waterfall stops"; #727).
//
// One `Waterfall` component draws every digital surface. On FT8 and its kind (and Tempo) an over fills a period and the
// picture stands still through it, as WSJT-X's does. It is wrong everywhere else: an RTTY over has no fixed length and SSTV
// Scottie DX is ~4.5 MINUTES, and a waterfall that stops for minutes is indistinguishable from one that has died. So it
// sits behind an opt-in prop that defaults OFF, and this file pins WHICH surfaces opt in, and that each of them says Tune
// as well: a new caller gets the safe default, and a copied-in `txHolds` gets the hold.
//
// What the hold does to the rows is Waterfall.rows.test.tsx's (and txHold.test.ts's); what it does to the pixels is the
// spectrum harness's `txhold` probe.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/** Source with comments removed, so prose ABOUT `txHolds` can never read as passing it —
 *  the RTTY and SSTV call sites both carry a comment saying not to add the prop. */
function sourceOf(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '') // block + JSX comments
    .replace(/(^|[^:])\/\/.*$/gm, '$1') // line comments, sparing `https://`
}

/** Every `<Waterfall … />` element in `src`, as the raw attribute text of each. */
function waterfallCallSites(src: string): string[] {
  const out: string[] = []
  for (let i = src.indexOf('<Waterfall'); i >= 0; i = src.indexOf('<Waterfall', i + 1)) {
    // Scan to this element's own `/>`, ignoring anything nested inside a `{…}` expression.
    let depth = 0
    for (let j = i; j < src.length; j++) {
      const c = src[j]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (depth === 0 && c === '/' && src[j + 1] === '>') {
        out.push(src.slice(i, j))
        break
      }
    }
  }
  return out
}

/** Every surface that mounts a Waterfall, and whether its picture holds still through an over.
 *  A new caller must be classified HERE — that is the point of the exhaustiveness check. */
const SURFACES: { file: string; holds: boolean; why: string }[] = [
  { file: './App.tsx', holds: true, why: "Tempo's waterfall: a timed over, as FT's" },
  { file: './DetachedPanel.tsx', holds: true, why: 'the same FT waterfall, torn off' },
  { file: './components/OperateCockpit.tsx', holds: true, why: 'the FT cockpit' },
  { file: './features/widgets/ft/FtWidgets.tsx', holds: true, why: "the FT board's own waterfall" },
  {
    file: './components/RttyCockpit.tsx',
    holds: false,
    why: 'an RTTY over has no fixed length and a latched one runs to the 10-minute ceiling',
  },
  {
    file: './components/SstvView.tsx',
    holds: false,
    why: 'Scottie DX is ~4.5 minutes of continuous keying',
  },
]

describe('the picture holds through an over on the timed surfaces and only on them', () => {
  it.each(SURFACES)('$file — $why', ({ file, holds }) => {
    const sites = waterfallCallSites(sourceOf(file))
    expect(sites.length, `no <Waterfall> found in ${file} — did the call site move?`).toBeGreaterThan(
      0,
    )
    for (const site of sites) {
      expect(
        /\btxHolds\b/.test(site),
        holds
          ? `${file} must pass txHolds — its picture stands still through an over, as WSJT-X's`
          : `${file} must NOT pass txHolds — a picture that stops for the length of ITS over reads as a dead waterfall`,
      ).toBe(holds)
      // A Tune stands still too, and `radio.transmitting` is the slot over alone.
      if (holds) expect(/transmitting=\{[^}]*\btuning\b[^}]*\}/.test(site), `${file} must say Tune in transmitting`).toBe(true)
    }
  })

  it('every surface that mounts a Waterfall is classified above', () => {
    // Without this, a sixth cockpit could mount one and inherit whichever default happened to
    // be in force, which is precisely how the shared component grew a behavior nobody chose
    // for four of the five surfaces it draws.
    const known = new Set(SURFACES.map((s) => s.file))
    const searched = [
      './App.tsx',
      './DetachedPanel.tsx',
      './components/OperateCockpit.tsx',
      './components/RttyCockpit.tsx',
      './components/SstvView.tsx',
      './components/PhoneCockpit.tsx',
      './components/CwCockpit.tsx',
      './components/AprsCockpit.tsx',
    ]
    for (const file of searched) {
      let src: string
      try {
        src = sourceOf(file)
      } catch {
        continue // the cockpit set moves; a missing file is not a failure of this rule
      }
      if (waterfallCallSites(src).length > 0) {
        expect(known.has(file), `${file} mounts a Waterfall but is not classified in SURFACES`).toBe(
          true,
        )
      }
    }
  })

  it('defaults to OFF, so a new caller cannot inherit the hold by omission', () => {
    const src = sourceOf('./components/Waterfall.tsx')
    expect(src).toMatch(/txHolds\s*=\s*false/)
  })

  it('the torn-off FT waterfall, which has no transmit strip beside it, says it is keyed', () => {
    const [site] = waterfallCallSites(sourceOf('./DetachedPanel.tsx'))
    expect(site).toMatch(/keyed=\{[^}]*\btransmitting\b[^}]*\btuning\b[^}]*\}/)
  })
})
