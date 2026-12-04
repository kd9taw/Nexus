// THE WATERFALL'S HOVER HELP NAMES EVERY TUNING GESTURE THE CANVAS TAKES (#602). Right-click = TX
// went in with 0.19.6 and the canvas title went on saying "Click sets RX · Shift+click sets TX ·
// Ctrl+click sets both", so an operator reading it never learned the right button did anything.
//
// The English title is read as its own table — each "·" clause is "<gesture> [or <gesture>] sets
// <target>" — and held against `tuneTarget`, the one function the canvas's mousedown asks: every
// button that tunes is named, and every gesture named tunes what the title says it does. The other
// eight catalogues are held to naming the right button in their own word, beside Shift and the
// modifier they already named.
import { describe, it, expect } from 'vitest'
import { tuneTarget } from './waterfall'
import { EN } from './i18n/en'
import { DE } from './i18n/de'
import { ES } from './i18n/es'
import { FR } from './i18n/fr'
import { IT } from './i18n/it'
import { JA } from './i18n/ja'
import { RU } from './i18n/ru'
import { ZH } from './i18n/zh'
import { ZH_HANT } from './i18n/zh-hant'

const KEY = 'waterfall.canvas.title'

/** The gestures the English title can name, as the mouse event the canvas receives. */
const GESTURES: Record<string, { button: number; ctrl?: boolean; shift?: boolean; meta?: boolean }> = {
  click: { button: 0 },
  'right-click': { button: 2 },
  'shift+click': { button: 0, shift: true },
  '{{mod}}+click': { button: 0, ctrl: true },
}
const TARGETS: Record<string, 'rx' | 'tx' | 'both'> = { rx: 'rx', tx: 'tx', both: 'both' }

/** The English title as gesture → target, read clause by clause. */
function englishTable(): Map<string, string> {
  const table = new Map<string, string>()
  for (const clause of String(EN[KEY]).split(' · ')) {
    const m = /^(.*?) sets (\w+)/.exec(clause)
    expect(m, `a clause the table cannot read: "${clause}"`).not.toBeNull()
    const target = TARGETS[m![2].toLowerCase()]
    expect(target, `a target no gesture has: "${m![2]}"`).toBeDefined()
    for (const g of m![1].replace(/\s*\(.*?\)/g, '').split(' or ')) table.set(g.trim().toLowerCase(), target)
  }
  return table
}

describe('the waterfall canvas title (#602)', () => {
  it('every gesture the English title names tunes exactly what it says (tuneTarget)', () => {
    const table = englishTable()
    for (const [gesture, target] of table) {
      const ev = GESTURES[gesture]
      expect(ev, `the title names a gesture this test does not know: "${gesture}"`).toBeDefined()
      expect(tuneTarget(ev.button, !!ev.ctrl, !!ev.shift, !!ev.meta), gesture).toBe(target)
    }
  })

  it('every mouse button that tunes is named in the English title', () => {
    const named = new Set([...englishTable().keys()].map((g) => GESTURES[g]?.button))
    for (const button of [0, 1, 2, 3, 4]) {
      if (tuneTarget(button, false, false, false) == null) continue
      expect(named.has(button), `button ${button} tunes (${tuneTarget(button, false, false, false)}) and the title never says so`).toBe(true)
    }
    // Control: the middle and side buttons never tune, so they are not asked for.
    expect(tuneTarget(1, false, false, false)).toBeNull()
  })

  // Each catalogue's own word for the right button, beside the Shift and modifier words it already had.
  const OTHERS: [string, Readonly<Record<string, unknown>>, RegExp][] = [
    ['de', DE, /Rechtsklick/],
    ['es', ES, /[Cc]lic derecho/],
    ['fr', FR, /[Cc]lic droit/],
    ['it', IT, /[Cc]lic destro/],
    ['ja', JA, /右クリック/],
    ['ru', RU, /[Пп]равый щелчок/],
    ['zh', ZH, /右键/],
    ['zh-hant', ZH_HANT, /右鍵/],
  ]
  it.each(OTHERS)('%s names the right button, Shift and the modifier', (_lang, cat, right) => {
    const title = String(cat[KEY])
    expect(title).toMatch(right)
    expect(title).toMatch(/Shift|Maj|Maiusc/)
    expect(title).toContain('{{mod}}')
  })
})
