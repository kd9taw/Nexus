// @vitest-environment jsdom
//
// THE DECODE LISTS' OWN TEXT SIZE AND BOLD (#764): what a board stores for Band Activity or Rx Frequency reaches that
// pane's rows and nothing else.
//   · both panes declare Text size (the boxes' own option) and Bold, and a board keeps them through a file;
//   · nothing stored draws the pane exactly as before, and a value that is none falls back to that;
//   · at a factor, EVERY word of a row has that factor times its size, its fixed columns widen in step, and the pane's
//     head keeps its size (computed against the sheets: jsdom lays nothing out);
//   · bold makes every message at least bold and takes nothing from one that is heavier.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { WIDGET_CATALOG } from '../registry'
import { TEXT_SIZE_OPTION } from '../palette'
import { BandActivityWidget, RxFrequencyWidget } from './FtWidgets'
import { FtFrameProvider } from './ftFrame'
import { FT_CLASSIC_BOARD } from './ftBoards'
import { setWidgetOptions, type EditContext } from '../../boards/boardEdit'
import { exportBoard, type BoardSettings } from '../../boards/boardSchema'
import { chainOf, expandWith, parseRules, rootTokensFrom, tokensAt, winnerAt, type El } from '../../../cssCascade'

vi.setConfig({ testTimeout: 60_000 })

const sheet = (name: string) => readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const SHEET = parseRules(sheet('styles.css') + '\n' + sheet('cockpit-panes.css') + '\n' + sheet('features/widgets/ft/ftSignals.css'))
let RULES = SHEET
const PANES = { bandActivity: BandActivityWidget, rxfreq: RxFrequencyWidget } as const
type PaneId = keyof typeof PANES

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

async function pane(id: PaneId, settings?: BoardSettings): Promise<HTMLElement> {
  const Widget = PANES[id]
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(
      <FtFrameProvider actions={{ onCall: () => {} }}>
        <Widget instance={`ft.${id}`} settings={settings} />
      </FtFrameProvider>,
    )
  })
  for (let i = 0; i < 4; i++) await act(async () => {})
  // The factor is written inline on the list: the resolver reads sheets, so it is read off the page into one more rule.
  const inline = r.container.querySelector<HTMLElement>('.od-scroll')!.style.getPropertyValue('--box-text-scale')
  RULES = inline ? [...SHEET, ...parseRules(`.od-scroll { --box-text-scale: ${inline} }`, { n: 1e7 })] : SHEET
  expect(r.container.querySelectorAll('.decode-row').length, 'the pane drew no row').toBeGreaterThan(0)
  return r.container
}
/** The markup, without the ids React hands out in turn. */
const markup = (c: HTMLElement) => c.innerHTML.replace(/(id|aria-controls)="[^"]*"/g, '')

/** An element's font size in pixels: the winning rule on it, or its parent's. */
function px(chain: El[]): number {
  const w = winnerAt(RULES, 'dark', chain, 'font-size', 'font')
  const up = () => (chain.length > 1 ? px(chain.slice(0, -1)) : 16)
  if (!w || w.value === 'inherit') return up()
  const tokens = new Map([...rootTokensFrom(RULES, 'dark'), ...tokensAt(RULES, 'dark', chain)])
  const v = expandWith(tokens, w.value).replace(/calc/g, '')
  const js = v.replace(/([\d.]+)px/g, '$1').replace(/([\d.]+)rem/g, '($1*16)').replace(/([\d.]+)(em|%)/g, (_, n, u) => `(${n}${u === '%' ? '/100' : ''}*${up()})`)
  if (!/^[\d.\s()*+/-]+$/.test(js)) throw new Error(`not a length: ${w.value} -> ${v}`)
  return Number(new Function(`return ${js}`)())
}
const words = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))

describe('the option', () => {
  it.each(['bandActivity', 'rxfreq'])('%s declares the boxes’ text size and Bold, both for a file too', (id) => {
    const options = WIDGET_CATALOG.get(id)!.options!
    const { label: _l, ...size } = TEXT_SIZE_OPTION
    expect(options).toContainEqual(size)
    expect(options).toContainEqual({ key: 'bold', kind: 'bool', default: false, portable: true })
  })

  it('a board keeps both, in its file as well, holds a size to 80-160 % and forgets the standard', () => {
    const ctx: EditContext = { catalog: WIDGET_CATALOG }
    const set = (patch: Parameters<typeof setWidgetOptions>[2], b = FT_CLASSIC_BOARD) => {
      const r = setWidgetOptions(b, 'bandActivity', patch, ctx)
      if (!r.ok) throw new Error(r.reason)
      return r.board
    }
    const own = set({ textScale: 1.3, bold: true })
    expect(own.settings?.bandActivity).toEqual({ textScale: 1.3, bold: true })
    expect(JSON.parse(exportBoard(own, undefined, WIDGET_CATALOG)).board.settings.bandActivity).toEqual({ textScale: 1.3, bold: true })
    expect(set({ textScale: 9 }).settings?.bandActivity).toEqual({ textScale: 1.6 })
    expect(set({ textScale: 1, bold: false }, own).settings?.bandActivity).toBeUndefined()
  })
})

describe.each(['bandActivity', 'rxfreq'] as const)('%s', (id) => {
  it('nothing stored, the standard stored, and values that are none draw one and the same pane', async () => {
    const plain = markup(await pane(id))
    expect(plain).not.toMatch(/data-own-text|data-bold|box-text-scale/)
    for (const s of [{}, { textScale: 1, bold: false }, { textScale: 'big', bold: 'yes' }, { textScale: null, bold: 1 }]) {
      cleanup()
      expect(markup(await pane(id, s as unknown as BoardSettings)), JSON.stringify(s)).toBe(plain)
    }
  })

  it('every word of a row is the factor times its size, the head keeps its own', async () => {
    const sizes = (c: HTMLElement) => ({ rows: words(c.querySelector('.od-scroll')!).map((e) => [e.textContent, px(chainOf(e))] as const), head: words(c.querySelector('.od-head')!).map((e) => px(chainOf(e))) })
    const at1 = sizes(await pane(id))
    for (const f of [0.8, 1.6]) {
      cleanup()
      const at = sizes(await pane(id, { textScale: f }))
      expect(at.head).toEqual(at1.head)
      expect(at.rows.length).toBe(at1.rows.length)
      at.rows.forEach(([text, size], i) => expect(size, `${text} at ${f}`).toBeCloseTo(at1.rows[i][1] * f, 3))
    }
  })

  it.each([undefined, 'compact'])('the fixed columns widen in step (form %s)', async (form) => {
    const cols = async (s: BoardSettings) => {
      const row = (await pane(id, form ? { ...s, form } : s)).querySelector('.decode-row')!
      const chain = chainOf(row)
      const v = expandWith(tokensAt(RULES, 'dark', chain), winnerAt(RULES, 'dark', chain, 'grid-template-columns')!.value)
      cleanup()
      return [...v.matchAll(/calc\(([\d.]+)px \* ([\d.]+)\)/g)].map((m) => Number(m[1]) * Number(m[2]))
    }
    const plain = await cols({})
    expect(plain).toEqual(form ? [60, 38, 44, 48] : [52, 34, 38, 42])
    ;(await cols({ textScale: 1.5 })).forEach((w, i) => expect(w).toBeCloseTo(plain[i] * 1.5, 3))
  })

  it('bold: every message is at least bold, and none is lighter than it was', async () => {
    const weights = (c: HTMLElement) => [...c.querySelectorAll('.decode-msg')].map((e) => Number(winnerAt(RULES, 'dark', chainOf(e), 'font-weight')?.value ?? 400))
    const before = weights(await pane(id))
    cleanup()
    const c = await pane(id, { bold: true })
    expect(c.querySelector('[data-bold]')).not.toBeNull()
    weights(c).forEach((w, i) => expect(w).toBeGreaterThanOrEqual(Math.max(700, before[i])))
    expect(c.querySelector('[data-own-text]'), 'bold alone changes no size').toBeNull()
  })
})
