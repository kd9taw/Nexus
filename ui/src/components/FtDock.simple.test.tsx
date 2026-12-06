// @vitest-environment jsdom
//
// FT'S DOCK IN THE SIMPLE LAYOUT: one row with Tx ▴, the next message's readout, the meters and the log line; the six
// rows the same elements behind Tx ▴ (md, lg) or drawn in the row (xl and wider); every control on its own handler
// with its own disabled rule; and Tx ▴ fires nothing.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { FtDock, dockDrawsMeters, dockForm, dockHasMeters } from './FtDock'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import { FrameSheetsProvider, useFrameSheetsState } from '../features/boards/frameSheets'
import { BOARD_TIERS, type BoardTier } from '../features/boards/boardGrid'
import { __resetLayoutForTests } from '../features/layout'
import { QSO, machine, stable } from './ftFull.fixture.testkit'
import type { FtTxMachine } from './useFtTxMachine'
import { STOP_CONTROL } from './stopControl'

vi.mock('../api', () => ({ openQrzPage: vi.fn(async () => ({})) }))

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
})

const layout = (l: 'simple' | 'full') => {
  if (l === 'simple') localStorage.setItem('nexus-layout', 'simple')
  else localStorage.removeItem('nexus-layout')
  __resetLayoutForTests()
}

function Frame({ tier, fold = false, children }: { tier: BoardTier; fold?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>(), fold }}>
      <FrameSheetsProvider value={sheets}>
        <main ref={ref}>
          <div className="board-canvas" data-testid="canvas" />
          {children}
        </main>
      </FrameSheetsProvider>
    </FrameInfoProvider>
  )
}

function draw(l: 'simple' | 'full', tier: BoardTier, tx: FtTxMachine = machine(), over: Record<string, unknown> = {}, fold = false) {
  layout(l)
  const onLog = vi.fn()
  const view = render(
    <Frame tier={tier} fold={fold}>
      <FtDock tx={tx} qso={QSO} qsoMacros={['TU 73']} meters={<div className="meters">bars</div>} power={<button type="button">Drive</button>} onLog={onLog} logWaiting={0} {...over} />
    </Frame>,
  )
  const dock = view.container.querySelector<HTMLElement>('.ft-dock')!
  return {
    ...view,
    dock,
    tx,
    onLog,
    form: () => dock.getAttribute('data-dock-form'),
    txBtn: () => dock.querySelector<HTMLButtonElement>('[data-sheet-button="tx"]'),
    sheet: () => dock.querySelector<HTMLElement>(':scope > [role="dialog"]'),
    fire: (n: number) => [...dock.querySelectorAll<HTMLButtonElement>('.ftdock-fire')].find((b) => b.textContent?.replace(/\s+/g, ' ').trim() === `Tx ${n}`)!,
  }
}
const spiesOf = (tx: FtTxMachine) => Object.entries(tx).filter(([, v]) => vi.isMockFunction(v)) as Array<[string, ReturnType<typeof vi.fn>]>

describe('the form is the layout’s and the width class’s', () => {
  it('Simple: one row with Tx ▴ at md and lg; the rows in the row from xl; Full’s forms below md and on a folded frame', () => {
    const got = Object.fromEntries(
      BOARD_TIERS.map((tier) => {
        const f = draw('simple', tier).form()
        cleanup()
        return [tier, f]
      }),
    )
    expect(got).toEqual({ xs: 'xs', sm: 'sm', md: 'simple', lg: 'simple', xl: 'simpleRows', xxl: 'simpleRows', xxxl: 'simpleRows' })
    expect(draw('simple', 'md', machine(), {}, true).form()).toBe('two')
  })

  it('Full: exactly `dockForm`, at every width, with no Tx ▴', () => {
    for (const tier of BOARD_TIERS) {
      const v = draw('full', tier)
      expect(v.form(), tier).toBe(dockForm(tier))
      expect(v.txBtn(), tier).toBeNull()
      cleanup()
    }
  })

  it('`dockForm` and `dockHasMeters` answer what they always answered; the Simple forms always draw the meters', () => {
    expect(BOARD_TIERS.map(dockForm)).toEqual(['xs', 'sm', 'two', 'two', 'one', 'one', 'one'])
    expect(BOARD_TIERS.filter((t) => dockHasMeters(t))).toEqual(['xs', 'sm'])
    for (const tier of BOARD_TIERS) {
      expect(dockDrawsMeters(tier, true), tier).toBe(true)
      expect(dockDrawsMeters(tier, false), tier).toBe(dockHasMeters(tier))
    }
  })
})

describe('what is drawn with no press (md)', () => {
  it('Tx ▴, the message armed to go next, the meters, the DX call and grid, Log QSO, QRZ and Form ▴: one row, no Tx row, no Drive', () => {
    const { dock, txBtn } = draw('simple', 'md')
    expect(txBtn()).not.toBeNull()
    expect(dock.querySelector('.ftdock-next-text')!.textContent).toBe('Tx3 JA1XYZ KD9TAW R-12')
    expect(dock.querySelector('.ftdock-meters .cq-telemetry')!.textContent).toBe('bars')
    expect(dock.textContent).not.toContain('Drive')
    expect(dock.querySelector('.ftdock-call')).not.toBeNull()
    expect(dock.querySelector('.ftdock-grid')).not.toBeNull()
    expect(dock.querySelector('.ftdock-logbtn')).not.toBeNull()
    expect(dock.querySelector('.ftdock-qrz')).not.toBeNull()
    expect(dock.querySelector('.ftdock-form')).not.toBeNull()
    expect(dock.querySelectorAll('.ftdock-fire')).toHaveLength(0)
    expect(dock.querySelectorAll('.ftdock-key')).toHaveLength(0)
  })

  it('the readout is words: no button, no handler, nothing that takes a press', () => {
    const { dock, tx } = draw('simple', 'md')
    const next = dock.querySelector<HTMLElement>('.ftdock-next')!
    expect(next.tagName).toBe('SPAN')
    expect(next.querySelector('button, input, a, [role="button"], [tabindex]')).toBeNull()
    fireEvent.click(next)
    fireEvent.click(dock.querySelector('.ftdock-next-text')!)
    for (const [name, spy] of spiesOf(tx)) expect(spy, name).not.toHaveBeenCalled()
  })

  it('the readout follows the armed row, and says so when none is', () => {
    const a = draw('simple', 'md', machine({ nextIndex: 5 } as never))
    expect(a.dock.querySelector('.ftdock-next-text')!.textContent).toBe('Tx6 CQ KD9TAW EN52')
    cleanup()
    const b = draw('simple', 'md', machine({ nextIndex: null } as never))
    expect(b.dock.querySelector('.ftdock-next-text')!.textContent).toBe('—')
  })

  it('no control of the dock is a stop control: Stop TX is the strip’s', () => {
    const v = draw('simple', 'md')
    fireEvent.click(v.txBtn()!)
    expect(v.dock.querySelector(STOP_CONTROL)).toBeNull()
    expect([...v.dock.querySelectorAll('button')].some((b) => /stop|halt|abort/i.test(b.textContent ?? ''))).toBe(false)
  })

  it('Log QSO: the strip’s handler, its disabled rule and its waiting count, out of the flow', () => {
    const v = draw('simple', 'md', machine(), { logWaiting: 2 })
    const log = v.dock.querySelector<HTMLButtonElement>('.ftdock-logbtn')!
    expect(log.disabled).toBe(false)
    fireEvent.click(log)
    expect(v.onLog).toHaveBeenCalledTimes(1)
    expect(v.dock.querySelector('.ftdock-waiting')!.textContent).toBe('2')
    expect(v.dock.querySelector('.ftdock-waiting')!.getAttribute('aria-hidden')).toBe('true')
    cleanup()
    const idle = draw('simple', 'md', machine(), { qso: null, logWaiting: 0 })
    expect(idle.dock.querySelector<HTMLButtonElement>('.ftdock-logbtn')!.disabled).toBe(true)
  })
})

describe('Tx ▴ never fires', () => {
  it('its press opens the sheet and calls nothing of the Tx machine; pressed again it closes and calls nothing', () => {
    const v = draw('simple', 'md')
    expect(v.sheet()).toBeNull()
    fireEvent.click(v.txBtn()!)
    for (const [name, spy] of spiesOf(v.tx)) expect(spy, name).not.toHaveBeenCalled()
    expect(v.onLog).not.toHaveBeenCalled()
    const sheet = v.sheet()!
    expect(sheet.getAttribute('aria-label')).toBeTruthy()
    expect(sheet.getAttribute('aria-modal')).toBeNull()
    expect(sheet.classList.contains('frame-sheet-bottom')).toBe(true)
    expect(v.txBtn()!.getAttribute('aria-expanded')).toBe('true')
    expect(v.txBtn()!.getAttribute('aria-controls')).toBe(sheet.id)
    fireEvent.click(v.txBtn()!)
    expect(v.sheet()).toBeNull()
    for (const [name, spy] of spiesOf(v.tx)) expect(spy, name).not.toHaveBeenCalled()
  })

  it('Tx ▴ is not a row: it names no Tx number and has no row’s keys', () => {
    const v = draw('simple', 'md')
    expect(v.txBtn()!.getAttribute('aria-keyshortcuts')).toBeNull()
    expect(v.txBtn()!.classList.contains('ftdock-fire')).toBe(false)
  })

  it('a press on the canvas closes the sheet; a press in the dock does not', () => {
    const v = draw('simple', 'md')
    fireEvent.click(v.txBtn()!)
    fireEvent.pointerDown(v.dock.querySelector('.ftdock-logbtn')!)
    expect(v.sheet()).not.toBeNull()
    fireEvent.pointerDown(v.getByTestId('canvas'))
    expect(v.sheet()).toBeNull()
  })

  it('the sheet closes when the layout stops drawing it', () => {
    const v = draw('simple', 'md')
    fireEvent.click(v.txBtn()!)
    act(() => layout('full'))
    expect(v.container.querySelector('[role="dialog"]')).toBeNull()
    expect(v.dock.querySelectorAll('.ftdock-fire')).toHaveLength(6)
  })
})

/** The six rows and the keys as each place draws them: Full at md, Simple's sheet at md, Simple's row at xl. */
const PLACES: Array<[string, (tx?: FtTxMachine) => ReturnType<typeof draw>]> = [
  ['Full (md)', (tx) => draw('full', 'md', tx)],
  [
    'Simple, in the Tx ▴ sheet (md)',
    (tx) => {
      const v = draw('simple', 'md', tx)
      fireEvent.click(v.txBtn()!)
      return v
    },
  ],
  ['Simple, in the row (xl)', (tx) => draw('simple', 'xl', tx)],
]

describe.each(PLACES)('the six rows, %s', (_name, open) => {
  it('each row fires doTx(n), once, with its own number', () => {
    const v = open()
    for (let n = 1; n <= 6; n++) fireEvent.click(v.fire(n))
    expect((v.tx.doTx as ReturnType<typeof vi.fn>).mock.calls).toEqual([[1], [2], [3], [4], [5], [6]])
  })

  it('Tx1 to Tx5 are disabled with no DX call; Tx6 never is', () => {
    const v = open(machine({ dxCall: '' } as never))
    for (let n = 1; n <= 5; n++) expect(v.fire(n).disabled, `Tx ${n}`).toBe(true)
    expect(v.fire(6).disabled).toBe(false)
  })

  it('Tx1 to Tx5 are disabled on a tier that works nobody, and a row with no text is disabled; Tx6 never is', () => {
    const a = open(machine({ txWorksNobody: true } as never))
    for (let n = 1; n <= 5; n++) expect(a.fire(n).disabled, `Tx ${n}`).toBe(true)
    expect(a.fire(6).disabled).toBe(false)
    cleanup()
    const b = open(machine({ tx5: '', tx6: '' } as never))
    expect(b.fire(5).disabled).toBe(true)
    expect(b.fire(4).disabled).toBe(false)
    expect(b.fire(6).disabled).toBe(false)
  })

  it('Tx5 and Tx6 keep their limits (13 and 22) and their handlers; Tx6 is read-only under a contest’s CQ', () => {
    const v = open()
    const [tx5, tx6] = [...v.dock.querySelectorAll<HTMLInputElement>('.ftdock-edit')]
    expect([tx5.maxLength, tx6.maxLength]).toEqual([13, 22])
    expect(tx6.readOnly).toBe(false)
    fireEvent.change(tx5, { target: { value: 'tu' } })
    fireEvent.change(tx6, { target: { value: 'cq dx kd9taw en52' } })
    expect(v.tx.handleTx5).toHaveBeenCalledWith('TU')
    expect(v.tx.handleTx6).toHaveBeenCalledWith('CQ DX KD9TAW EN52')
    cleanup()
    const c = open(machine({ contestCq: 'CQ FD KD9TAW EN52' } as never))
    const locked = [...c.dock.querySelectorAll<HTMLInputElement>('.ftdock-edit')][1]
    expect(locked.readOnly).toBe(true)
    expect(locked.value).toBe('CQ FD KD9TAW EN52')
  })

  it('the row armed to go next is marked, and only that one', () => {
    const v = open()
    expect([...v.dock.querySelectorAll('.ftdock-row')].map((r) => r.hasAttribute('data-next'))).toEqual([false, false, true, false, false, false])
  })

  it('Generate and Clear call what they call', () => {
    const v = open()
    const [gen, clear] = [...v.dock.querySelectorAll<HTMLButtonElement>('.ftdock-key')]
    fireEvent.click(gen)
    fireEvent.click(clear)
    expect(v.tx.handleGenerate).toHaveBeenCalledTimes(1)
    expect(v.tx.clearDxAndContact).toHaveBeenCalledTimes(1)
    expect(gen.getAttribute('aria-keyshortcuts')).toBe('Alt+G')
  })
})

describe('the rows are the same elements wherever they stand', () => {
  it('the keys’ and the rows’ markup in the Simple sheet and in the Simple row is Full’s, element for element', () => {
    const [full, sheet, row] = PLACES.map(([, open]) => {
      const v = open()
      const html = [stable(v.dock.querySelector('.ftdock-keys')!.outerHTML), stable(v.dock.querySelector('.ftdock-rows')!.outerHTML)]
      cleanup()
      return html
    })
    expect(sheet).toEqual(full)
    expect(row).toEqual(full)
  })

  it('at xl the rows stand in the dock itself: no Tx ▴, no sheet, and still the meters and the log line', () => {
    const v = draw('simple', 'xl')
    expect(v.txBtn()).toBeNull()
    expect(v.sheet()).toBeNull()
    expect([...v.dock.children].map((c) => c.className.split(' ')[0])).toEqual(['ftdock-keys', 'ftdock-rows', 'ftdock-meters', 'ftdock-log'])
  })
})

describe('the dock’s height is its form’s, never the state’s', () => {
  it('the same parts stand in the row whatever the contact, the armed row or the waiting count', () => {
    const shape = (v: ReturnType<typeof draw>) => [...v.dock.children].map((c) => `${c.tagName}.${c.className.split(' ')[0]}`)
    const base = shape(draw('simple', 'md'))
    cleanup()
    const cases: Array<[string, FtTxMachine, Record<string, unknown>]> = [
      ['no station', machine({ dxCall: '', nextIndex: null } as never), { qso: null }],
      ['a contest’s CQ', machine({ contestCq: 'CQ FD KD9TAW EN52', nextIndex: 5 } as never), {}],
      ['contacts waiting', machine(), { logWaiting: 3 }],
      ['long texts', machine({ tx5: 'ABCDEFGHIJKLM', tx6: 'CQ TEST KD9TAW/QRP EN52' } as never), {}],
    ]
    for (const [name, tx, over] of cases) {
      expect(shape(draw('simple', 'md', tx, over)), name).toEqual(base)
      cleanup()
    }
  })

  it('a temperature row is the meters’ one fixed step, as in Full', () => {
    const v = draw('simple', 'md', machine(), { metersTemps: true })
    expect(v.dock.querySelector('.cq-telemetry')!.classList.contains('has-temps')).toBe(true)
  })
})
