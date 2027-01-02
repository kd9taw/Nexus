// @vitest-environment jsdom
//
// FT'S DOCK (components/FtDock): it re-houses the Tx1–Tx6 machine the cockpit runs, so the first thing it must prove is
// that it fires exactly what TxPanel fires, with exactly TxPanel's guards, row by row across the states that change them.
// Then: every row and cell drawn in every state (its height never moves the strip's parked line), its form by the
// frame's width class alone, the fold, Log QSO as the strip's, and no stop control of its own.
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { FtDock, dockForm, dockHasMeters } from './FtDock'
import { TxPanel } from './TxPanel'
import type { FtTxMachine } from './useFtTxMachine'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import type { QsoStatus } from '../types'
import { css, loadSheets } from '../cssCascade.testkit'
import { openQrzPage } from '../api'
import { subscribeToasts } from '../toast'

vi.mock('../api', () => ({ openQrzPage: vi.fn(async () => {}) }))

afterEach(cleanup)

const MSGS = { tx1: 'JA1XYZ KD9TAW EN52', tx2: 'JA1XYZ KD9TAW -12', tx3: 'JA1XYZ KD9TAW R-12', tx4: 'JA1XYZ KD9TAW RR73', tx5: 'JA1XYZ KD9TAW 73', tx6: 'CQ KD9TAW EN52' }
const EMPTY = { tx1: '', tx2: '', tx3: '', tx4: '', tx5: '', tx6: 'CQ KD9TAW EN52' }

function machine(over: Partial<FtTxMachine> = {}): FtTxMachine {
  return {
    dxCall: 'JA1XYZ',
    dxGrid: 'PM95',
    editDxCall: vi.fn(),
    setDxGrid: vi.fn(),
    msgs: MSGS,
    tx5: MSGS.tx5,
    handleTx5: vi.fn(),
    tx6: MSGS.tx6,
    handleTx6: vi.fn(),
    finishTx6Edit: vi.fn(),
    cqType: null,
    pickCqType: vi.fn(),
    myCall: 'KD9TAW',
    contestCq: null,
    contestCqTyped: false,
    rowTexts: [MSGS.tx1, MSGS.tx2, MSGS.tx3, MSGS.tx4, MSGS.tx5, MSGS.tx6],
    nextIndex: null,
    txWorksNobody: false,
    doTx: vi.fn(),
    handleGenerate: vi.fn(),
    clearDx: vi.fn(),
    clearDxAndContact: vi.fn(),
    selectDecode: vi.fn(),
    ...over,
  }
}

const STATES: Record<string, Partial<FtTxMachine>> = {
  'a DX call and its messages': {},
  'no DX call': { dxCall: '', msgs: EMPTY, tx5: '' },
  'a tier that works nobody': { txWorksNobody: true },
  'Tx5 emptied': { tx5: '' },
  'a contest CQ in Tx6': { contestCq: 'CQ FD KD9TAW EN52' },
  'Tx3 next': { nextIndex: 2 },
}

const dockButtons = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('.ftdock-fire')]
const panelButtons = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('.txp-btn')]

function Dock({ tx, tier = 'lg', fold, qso = null, onLog, logWaiting }: { tx: FtTxMachine; tier?: BoardTier | null; fold?: boolean; qso?: QsoStatus | null; onLog?: () => void; logWaiting?: number }) {
  return (
    <FrameInfoProvider value={{ tier, width: null, widgets: new Set(), fold }}>
      <FtDock tx={tx} qso={qso} qsoMacros={['TU']} meters={<i data-testid="meters" />} onLog={onLog} logWaiting={logWaiting} />
    </FrameInfoProvider>
  )
}

describe('the dock fires what TxPanel fires, with TxPanel’s guards', () => {
  for (const [name, over] of Object.entries(STATES)) {
    it(`${name}: each row’s button is enabled exactly where TxPanel’s is, named as it is, and fires doTx(n)`, () => {
      const tx = machine(over)
      const dock = render(<Dock tx={tx} />).container
      const panel = render(
        <TxPanel dxCall={tx.dxCall} dxGrid={tx.dxGrid} onDxCall={vi.fn()} onDxGrid={vi.fn()} messages={tx.msgs} tx5={tx.tx5} onTx5={vi.fn()}
          tx6={tx.tx6} onTx6={vi.fn()} tx6Contest={tx.contestCq} nextIndex={tx.nextIndex} onTx={vi.fn()} worksNobody={tx.txWorksNobody}
          onGenerate={vi.fn()} onClear={vi.fn()} qsoMacros={['TU']} />,
      ).container
      const d = dockButtons(dock)
      const p = panelButtons(panel)
      expect(d.map((b) => b.textContent)).toEqual(p.map((b) => b.textContent))
      expect(d.map((b) => b.disabled), 'disabled, row by row').toEqual(p.map((b) => b.disabled))
      expect(d.map((b) => b.title)).toEqual(p.map((b) => b.title))
      d.forEach((b, i) => {
        if (!b.disabled) fireEvent.click(b)
        else expect(tx.doTx).not.toHaveBeenCalledWith(i + 1)
      })
      const fired = d.flatMap((b, i) => (b.disabled ? [] : [i + 1]))
      expect((tx.doTx as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual(fired)
      // The next row is TxPanel's next row.
      const next = [...dock.querySelectorAll('.ftdock-row')].findIndex((r) => r.hasAttribute('data-next'))
      const pnext = [...panel.querySelectorAll('.txp-row')].findIndex((r) => r.classList.contains('next'))
      expect(next).toBe(pnext)
    })
  }
  it('Tx5 and Tx6 edit in place with TxPanel’s limits; a contest’s CQ is read-only', () => {
    const tx = machine()
    const c = render(<Dock tx={tx} />).container
    const [tx5, tx6] = [...c.querySelectorAll<HTMLInputElement>('.ftdock-edit')]
    expect([tx5.maxLength, tx6.maxLength]).toEqual([13, 22])
    fireEvent.change(tx5, { target: { value: 'tu 73' } })
    expect(tx.handleTx5).toHaveBeenCalledWith('TU 73')
    fireEvent.change(tx6, { target: { value: 'cq dx kd9taw en52' } })
    expect(tx.handleTx6).toHaveBeenCalledWith('CQ DX KD9TAW EN52')
    cleanup()
    const contest = render(<Dock tx={machine({ contestCq: 'CQ FD KD9TAW EN52' })} />).container
    const cq = contest.querySelectorAll<HTMLInputElement>('.ftdock-edit')[1]
    expect(cq.readOnly).toBe(true)
    expect(cq.value).toBe('CQ FD KD9TAW EN52')
  })
  it('Generate and Clear are the machine’s; Clear ends the contact as F4 does', () => {
    const tx = machine()
    const c = render(<Dock tx={tx} />).container
    const [gen, clear] = [...c.querySelectorAll<HTMLButtonElement>('.ftdock-key')]
    fireEvent.click(gen)
    fireEvent.click(clear)
    expect(tx.handleGenerate).toHaveBeenCalledTimes(1)
    expect(tx.clearDxAndContact).toHaveBeenCalledTimes(1)
  })
  it('the DX call and grid are the machine’s boxes, upper-cased as TxPanel’s', () => {
    const tx = machine()
    const c = render(<Dock tx={tx} />).container
    fireEvent.change(c.querySelector('.ftdock-call')!, { target: { value: 'w1aw' } })
    fireEvent.change(c.querySelector('.ftdock-grid')!, { target: { value: 'fn31' } })
    expect(tx.editDxCall).toHaveBeenCalledWith('W1AW')
    expect(tx.setDxGrid).toHaveBeenCalledWith('FN31')
  })
})

describe('the Tx 6 row’s CQ chip', () => {
  const chipOf = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.ftdock-row:nth-child(6) .ftdock-cqword')
  it('sits in the Tx 6 row, between its fire button and its box, in every form', () => {
    for (const [tier, fold] of [['xxl', false], ['xl', false], ['lg', false], ['md', false], ['sm', true], ['xs', true]] as const) {
      const c = render(<Dock tx={machine()} tier={tier} fold={fold} />).container
      const row = c.querySelectorAll('.ftdock-row')[5]
      expect([...row.children].map((e) => e.className.split(' ')[0]), tier).toEqual(['ftdock-fire', 'ftdock-cqword', 'ftdock-text'])
      expect(c.querySelectorAll('.ftdock-cqword'), `${tier}: one chip only`).toHaveLength(1)
      cleanup()
    }
  })
  it('shows the word (CQ when plain); picking from the list is the machine’s pickCqType and fires no row', async () => {
    const tx = machine({ cqType: 'POTA' })
    const c = render(<Dock tx={tx} />).container
    const chip = chipOf(c)!
    expect(chip.textContent).toBe('POTA▾')
    expect(chip.disabled).toBe(false)
    fireEvent.keyDown(chip, { key: 'Enter' })
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.querySelector('.ui-menu-label')!.textContent)).toEqual([
      'Plain CQ', 'CQ DX', 'CQ POTA', 'CQ NA', 'CQ SA', 'CQ EU', 'CQ AS', 'CQ AF', 'CQ OC', 'CQ TEST', 'Other…',
    ])
    fireEvent.keyDown(items[1], { key: 'Enter' })
    expect(tx.pickCqType).toHaveBeenCalledWith('DX')
    expect(tx.doTx).not.toHaveBeenCalled()
    cleanup()
    expect(chipOf(render(<Dock tx={machine()} />).container)!.textContent).toBe('CQ▾')
  })
  it('Other… takes a word the packer takes and refuses any other with the rule', async () => {
    const tx = machine()
    const c = render(<Dock tx={tx} />).container
    fireEvent.keyDown(chipOf(c)!, { key: 'Enter' })
    fireEvent.keyDown(within(await screen.findByRole('menu')).getAllByRole('menuitem').pop()!, { key: 'Enter' })
    const input = (await screen.findByRole('dialog')).querySelector('input')!
    fireEvent.change(input, { target: { value: '14' } })
    fireEvent.submit(input.form!)
    expect(document.querySelector('.ui-dialog [role="alert"]')!.textContent).toMatch(/1 to 4 letters, or exactly 3 digits/)
    expect(tx.pickCqType).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '040' } })
    fireEvent.submit(input.form!)
    expect(tx.pickCqType).toHaveBeenCalledWith('040')
  })
  it('a contest WSJT-X has an activity for greys it and shows the contest’s word', () => {
    const chip = chipOf(render(<Dock tx={machine({ cqType: 'DX', contestCq: 'CQ FD KD9TAW EN52' })} />).container)!
    expect(chip.disabled).toBe(true)
    expect(chip.textContent).toBe('FD▾')
    expect(chip.title).toMatch(/contest/i)
  })
  it('a nonstandard call greys it, with the reason', () => {
    const chip = chipOf(render(<Dock tx={machine({ myCall: 'PJ4/K1ABC', cqType: 'QSO' })} />).container)!
    expect(chip.disabled).toBe(true)
    expect(chip.textContent, 'its CQ is plain').toBe('CQ▾')
    expect(chip.title).toMatch(/PJ4\/K1ABC is a nonstandard call/)
  })
  it('a Tx6 edit finished (Enter, or the box left) is the machine’s finishTx6Edit', () => {
    const tx = machine()
    const c = render(<Dock tx={tx} />).container
    const tx6 = c.querySelectorAll<HTMLInputElement>('.ftdock-edit')[1]
    fireEvent.keyDown(tx6, { key: 'Enter' })
    fireEvent.blur(tx6)
    expect(tx.finishTx6Edit).toHaveBeenCalledTimes(2)
  })
})

describe('Log QSO is the strip’s', () => {
  const qso = { dxcall: 'JA1XYZ', rxReport: -9 } as unknown as QsoStatus
  it('disabled with no contact and nothing waiting, live with either; the count out of the flow', () => {
    const onLog = vi.fn()
    const btn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.ftdock-logbtn')!
    expect(btn(render(<Dock tx={machine()} onLog={onLog} />).container).disabled).toBe(true)
    cleanup()
    const live = render(<Dock tx={machine()} qso={qso} onLog={onLog} />).container
    fireEvent.click(btn(live))
    expect(onLog).toHaveBeenCalledTimes(1)
    expect(live.querySelector('.ftdock-rpt:nth-of-type(2) .mono')!.textContent).toBe('-09')
    cleanup()
    const waiting = render(<Dock tx={machine()} onLog={onLog} logWaiting={3} />).container
    expect(btn(waiting).disabled).toBe(false)
    expect(waiting.querySelector('.ftdock-waiting')!.textContent).toBe('3')
  })
  it('CONTROL: no handler, never live', () => {
    expect(render(<Dock tx={machine()} qso={qso} />).container.querySelector<HTMLButtonElement>('.ftdock-logbtn')!.disabled).toBe(true)
  })
})

describe('every row and cell is drawn in every state', () => {
  it('the same parts, rows and controls whatever the contact', () => {
    let first: string | null = null
    for (const [name, over] of Object.entries(STATES)) {
      const c = render(<Dock tx={machine(over)} logWaiting={name === 'Tx3 next' ? 4 : 0} />).container
      const shape = JSON.stringify(
        [...c.querySelector('.ft-dock')!.children].map((p) => [p.className, [...p.querySelectorAll('button, input, .ftdock-text, .ftdock-lookup')].map((e) => e.className)]),
      )
      if (first == null) first = shape
      else expect(shape, name).toBe(first)
      cleanup()
    }
  })
})

describe('the dock’s form is the frame’s width class', () => {
  it('one row from xl, two at lg and md, folded forms at sm and xs', () => {
    const forms = (['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as BoardTier[]).map(dockForm)
    expect(forms).toEqual(['xs', 'sm', 'two', 'two', 'one', 'one', 'one'])
    expect(dockForm(null)).toBe('two')
  })
  it('the meters cell is the dock’s below md, and only there (from md the strip’s second line holds them)', () => {
    expect((['xs', 'sm', 'md', 'lg', 'xl'] as BoardTier[]).map(dockHasMeters)).toEqual([true, true, false, false, false])
    expect(render(<Dock tx={machine()} tier="sm" fold />).container.querySelector('.ftdock-meters')).not.toBeNull()
    cleanup()
    expect(render(<Dock tx={machine()} tier="md" />).container.querySelector('.ftdock-meters')).toBeNull()
  })
  it('folds where the frame folds it, and only there', () => {
    expect(render(<Dock tx={machine()} tier="sm" fold />).container.querySelector('.ft-dock')!.getAttribute('data-fold')).toBe('on')
    cleanup()
    expect(render(<Dock tx={machine()} tier="lg" />).container.querySelector('.ft-dock')!.hasAttribute('data-fold')).toBe(false)
  })
})

describe('the dock has no stop control', () => {
  it('no control is named or marked as one: Stop TX is the strip’s', () => {
    const c = render(<Dock tx={machine()} onLog={vi.fn()} />).container
    for (const el of c.querySelectorAll('button, input')) {
      const name = `${el.textContent} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`
      expect(name, name).not.toMatch(/\b(stop|halt|abort)\b/i)
      expect(el.hasAttribute('data-stop-control')).toBe(false)
    }
  })
})

describe('the dock’s sheet, computed', () => {
  beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css', 'components/ftDock.css']))
  it('a row that transmits is at least the transmit floor; the next row is underlined in the warning colour', () => {
    const c = render(<Dock tx={machine({ nextIndex: 1 })} />).container
    for (const b of c.querySelectorAll('.ftdock-fire')) expect(css(b, 'min-height')).toBe('32px')
    expect(css(c.querySelector('.ftdock-rows')!, 'grid-auto-rows')).toBe('32px')
    const rows = [...c.querySelectorAll('.ftdock-row')]
    expect(css(rows[0], 'border-bottom-color'), 'a row not armed: no underline').toBe('transparent')
    expect(css(rows[1], 'border-bottom-color'), 'the armed row: the warning colour').not.toBe('transparent')
    expect(css(rows[0], 'border-bottom-width')).toBe(css(rows[1], 'border-bottom-width'))
  })
  it('the CQ chip is ONE width whatever word it carries, and does not shrink', () => {
    const widths = [null, 'DX', 'POTA', '040'].map((w) => {
      const c = render(<Dock tx={machine({ cqType: w })} />).container
      const chip = c.querySelector('.ftdock-cqword')!
      const got = [css(chip, 'width'), css(chip, 'flex'), css(chip, 'height')]
      cleanup()
      return got
    })
    expect(widths[0][0]).not.toBe('auto')
    expect(widths[0][1], 'flex: none').toBe('0 0 auto')
    for (const w of widths) expect(w).toEqual(widths[0])
  })
  // Tx 6 carries the CQ chip beside its box, and at 1366×768 three equal columns left the box 116 px for its 185 px of
  // message ("CQ POTA KD9T…"). Its column is the weighted one in the parked forms and the log box gave up 40 px; the real
  // measurement, window by window from the floor up, is the ftdock probe's `tx6Room`.
  it('Tx 6’s column is the wider one in the parked forms; the log box gave the rows 40 px', () => {
    const cols = (tier: BoardTier) => {
      const c = render(<Dock tx={machine()} tier={tier} />).container
      const got = [css(c.querySelector('.ftdock-rows')!, 'grid-template-columns'), css(c.querySelector('.ftdock-log')!, 'width')]
      cleanup()
      return got
    }
    expect(cols('lg')).toEqual(['minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.45fr)', '440px'])
    expect(cols('xl')[0]).toBe('repeat(5, minmax(0, 1fr)) minmax(0, 1.3fr)')
    // Tx 6 is the last cell of the third column at lg and of the sixth at xl.
    const c = render(<Dock tx={machine()} tier="lg" />).container
    expect([...c.querySelectorAll('.ftdock-row')].indexOf(c.querySelector('.ftdock-tx6')!.closest('.ftdock-row')!)).toBe(5)
  })
  it('folded it has no box of its own and parks nothing', () => {
    const c = render(<Dock tx={machine()} tier="sm" fold />).container
    expect(css(c.querySelector('.ft-dock')!, 'display')).toBe('contents')
  })
  it('the waiting count is out of the flow', () => {
    const c = render(<Dock tx={machine()} logWaiting={2} />).container
    expect(css(c.querySelector('.ftdock-waiting')!, 'position')).toBe('absolute')
  })
  // The meters cell held its content's height: the hint before the first over, then two rows of bars, so the dock grew
  // 16 px on the first key-down and Stop TX's place at the end of a scrolling frame moved with it (ftdock probe, 780×438).
  it('the meters cell is ONE height in every state, the strip meters cell’s, taller only where a temperature is reported', () => {
    // The strip's meters cell's heights, as the same sheets compute them.
    const strip = render(<div><i className="cq-telemetry" /><i className="cq-telemetry has-temps" /></div>).container.querySelectorAll('i')
    const [two, three] = [css(strip[0], 'height'), css(strip[1], 'height')]
    expect(two).toMatch(/px$/)
    expect(three).not.toBe(two)
    cleanup()
    for (const tier of ['sm', 'xs'] as const) {
      const c = render(<Dock tx={machine()} tier={tier} fold />).container
      expect(css(c.querySelector('.ftdock-meters > .cq-telemetry')!, 'height'), tier).toBe(two)
      cleanup()
    }
    const c = render(
      <FrameInfoProvider value={{ tier: 'sm', width: null, widgets: new Set(), fold: true }}>
        <FtDock tx={machine()} qso={null} qsoMacros={[]} meters={<i />} metersTemps />
      </FrameInfoProvider>,
    ).container
    expect(css(c.querySelector('.ftdock-meters > .cq-telemetry')!, 'height')).toBe(three)
  })
})

describe('the QRZ button (#835)', () => {
  it('opens the DX station’s page, and says so on screen when the browser does not open', async () => {
    const seen: string[] = []
    const stop = subscribeToasts((ts) => seen.push(...ts.map((x) => x.message)))
    vi.mocked(openQrzPage).mockClear().mockRejectedValueOnce(new Error('no launcher opened it'))
    const { container } = render(<Dock tx={machine()} />)
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ftdock-qrz')!)
    expect(openQrzPage).toHaveBeenCalledWith('JA1XYZ')
    await waitFor(() => expect(seen).toContain('Could not open JA1XYZ on QRZ: no launcher opened it'))
    stop()
  })
})
