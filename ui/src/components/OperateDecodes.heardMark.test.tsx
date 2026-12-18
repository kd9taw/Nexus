// @vitest-environment jsdom
//
// HOW A ROW KEPT ACROSS A BAND OR MODE CHANGE LOOKS. Such a row cannot be worked from here
// (OperateDecodes.bandChange.test.tsx), so the operator must be able to tell it apart at a glance
// in EVERY sort — Time draws a separator naming the band and mode left; SNR, frequency and DT
// draw none, so the row itself has to say it. Three things, each computed from the real sheet's
// cascade on the rendered row (jsdom lays nothing out, but it renders the classes, and the
// resolver computes which declaration wins on them):
//
//   1. the row carries a band · mode tag at FULL strength (no opacity anywhere on its chain, in
//      a dark and a light theme) with a border drawn in theme colours that resolve in both;
//   2. the row is told apart from a worked-before row by something other than opacity (the two
//      dimmed alike, 0.6 against 0.55, before this): a dashed left edge and an italic message;
//   3. a kept row of an IGNORED station is never brighter than an ignored row — no part of it
//      comes out above the ignored row's opacity.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chainOf, parseRules, tokensAt, winnerAt, expandWith, type Mode } from '../cssCascade'
import { OperateDecodes } from './OperateDecodes'
import { noteEraseDecodesAfterBandChange, type DecodeSort } from '../decodeHistory'
import type { DecodeRow } from '../types'

afterEach(() => {
  cleanup()
  noteEraseDecodesAfterBandChange(false)
})

// Comments stripped before parsing, as the other style guards do (parseRules is not
// comment-aware). Resolved from the cwd: under jsdom import.meta.url is an http URL.
const CSS = readFileSync(resolve(process.cwd(), 'src', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const RULES = parseRules(CSS)
const THEMES: Mode[] = ['dark', 'light']
const SORTS: DecodeSort[] = ['time', 'snr', 'freq', 'dt']

function row(message: string, freqHz: number, snr: number, worked = false): DecodeRow {
  return {
    from: message.split(' ')[1],
    snr,
    dtSec: 0.1,
    freqHz,
    message,
    isCq: message.startsWith('CQ '),
    directedToMe: false,
    worked,
    tier: 'FT8',
    rv: -1,
  }
}

const old = row('CQ W9XYZ EN52', 1200, -10)
const live = row('CQ JA1XYZ PM95', 900, 5)
// Not a CQ: a worked station's CQ is coloured as a CQ, not dimmed as worked (rowClass).
const workedLive = row('K1ABC K2DEF FN20', 1600, 0, true)

/** 20 m FT8 heard, then a QSY to 40 m where two rows arrive; shown in `sort`. */
function afterBandChange(sort: DecodeSort, ignoredCalls?: ReadonlySet<string>) {
  const fixed = { rxOffsetHz: 1500, harqRescues: 0, onCall: () => {}, sort, onSort: () => {}, ignoredCalls }
  const view = render(<OperateDecodes decodes={[old]} slot={11} band="20m" tier="FT8" {...fixed} />)
  view.rerender(<OperateDecodes decodes={[live, workedLive]} slot={13} band="40m" tier="FT8" {...fixed} />)
  const rowFor = (message: string) => {
    const r = [...view.container.querySelectorAll<HTMLElement>('.decode-row')].find((x) => x.textContent?.includes(message))
    expect(r, `a row for ${message}`).toBeDefined()
    return r!
  }
  return { rowFor }
}

/** The opacity the eye gets on `el`: the product of every opacity winner from the row down. */
function effectiveOpacity(el: Element, mode: Mode): number {
  const chain = chainOf(el)
  let out = 1
  for (let i = 0; i < chain.length; i++) {
    const w = winnerAt(RULES, mode, chain.slice(0, i + 1), 'opacity')
    if (w) out *= Number(w.value)
  }
  return out
}

const prop = (el: Element, mode: Mode, ...props: string[]) => winnerAt(RULES, mode, chainOf(el), ...props)?.value

describe('a kept row is unmistakable in every sort', () => {
  for (const sort of SORTS) {
    for (const mode of THEMES) {
      it(`sorted by ${sort}, ${mode} theme: a full-strength, bordered band · mode tag`, () => {
        const { rowFor } = afterBandChange(sort)
        const kept = rowFor('CQ W9XYZ EN52')
        expect(kept.classList.contains('heard')).toBe(true)
        const tag = kept.querySelector('.decode-marker-heard')
        expect(tag?.textContent).toBe('20m · FT8')
        expect(effectiveOpacity(tag!, mode), 'nothing on the tag’s chain dims it').toBe(1)
        // A border, in a colour that resolves through the theme with nothing left over.
        const border = prop(tag!, mode, 'border')
        expect(border, 'the tag has a border').toBeDefined()
        expect(border).not.toMatch(/^(none|0)\b/)
        const tokens = tokensAt(RULES, mode, chainOf(tag!))
        for (const p of ['border', 'color', 'background']) {
          const v = prop(tag!, mode, p)
          expect(v, `the tag sets its own ${p}`).toBeDefined()
          expect(expandWith(tokens, v!), `${p} resolves in the ${mode} theme`).not.toMatch(/var\(/)
        }
      })

      it(`sorted by ${sort}, ${mode} theme: told apart from a worked row by more than opacity`, () => {
        const { rowFor } = afterBandChange(sort)
        const kept = rowFor('CQ W9XYZ EN52')
        const worked = rowFor('K1ABC K2DEF FN20')
        expect(worked.classList.contains('worked')).toBe(true)
        expect(prop(kept, mode, 'border-left-style', 'border-left', 'border-style')).toBe('dashed')
        expect(prop(worked, mode, 'border-left-style', 'border-left', 'border-style')).not.toBe('dashed')
        const text = kept.querySelector('.decode-msg-text')
        expect(text?.textContent).toBe('CQ W9XYZ EN52')
        expect(prop(text!, mode, 'font-style')).toBe('italic')
        // Still receding: the row's cells are dimmed, only the tag stands at full strength.
        expect(effectiveOpacity(text!, mode)).toBeLessThan(1)
        expect(effectiveOpacity(kept.querySelector('.decode-snr')!, mode)).toBeLessThan(1)
      })
    }
  }
})

describe('a kept row of an ignored station is never lifted above an ignored row', () => {
  for (const mode of THEMES) {
    it(`${mode} theme`, () => {
      const { rowFor } = afterBandChange('snr', new Set(['W9XYZ', 'JA1XYZ']))
      const kept = rowFor('CQ W9XYZ EN52')
      const ignored = rowFor('CQ JA1XYZ PM95')
      expect(kept.classList.contains('ignored')).toBe(true)
      expect(ignored.classList.contains('ignored')).toBe(true)
      const ceiling = effectiveOpacity(ignored, mode)
      expect(ceiling).toBe(0.3)
      for (const el of [kept, ...kept.querySelectorAll('*')]) {
        expect(effectiveOpacity(el, mode), `${el.className}`).toBeLessThanOrEqual(ceiling)
      }
    })
  }
})
