// @vitest-environment jsdom
//
// THE KEYBOARD DOCK (components/KeyboardDock): the digital cockpits' dock in their board frames. What it must prove on
// its own, before any cockpit stands on it: its form is the frame's width class and nothing else; the send line is
// the keep row, a direct child, whatever the state; the fixed controls have one home at a time; the log box is one
// line with its whole form behind Form ▴; and it draws no control of its own that sends or stops anything.
import { describe, it, expect, afterEach, beforeAll } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { DockLog, KeyboardDock, fixedHome, keyboardDockForm } from './KeyboardDock'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { css, loadSheets } from '../cssCascade.testkit'

afterEach(cleanup)

const TIERS: BoardTier[] = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl']

function dockAt(tier: BoardTier, over: Partial<Parameters<typeof KeyboardDock>[0]> = {}) {
  return render(
    <FrameInfoProvider value={{ tier, width: 1000, widgets: new Set() }}>
      <main className="board-frame" data-frame-tier={tier}>
        <KeyboardDock
          screen="rtty"
          keyCount={8}
          keys={<div className="cw-macros rtty-macros dock-fkeys">{Array.from({ length: 8 }, (_, i) => <button key={i} type="button">{`F${i + 1}`}</button>)}</div>}
          fixed={<button type="button">Everyday</button>}
          send={
            <>
              <input aria-label="compose" />
              <button type="button">Send</button>
            </>
          }
          sendClass="cw-send cw-send-wrap"
          log={<DockLog><div className="log-entry">form</div></DockLog>}
          {...over}
        />
      </main>
    </FrameInfoProvider>,
  )
}

describe('the keyboard dock', () => {
  it('takes its form from the frame width class alone', () => {
    expect(TIERS.map(keyboardDockForm)).toEqual(['stack', 'stack', 'two', 'two', 'one', 'one', 'one'])
    expect(keyboardDockForm(null)).toBe('two')
    for (const tier of TIERS) {
      const { container } = dockAt(tier)
      expect(container.querySelector('.kbd-dock')!.getAttribute('data-dock-form')).toBe(keyboardDockForm(tier))
      cleanup()
    }
  })

  it('puts the fixed controls in the keys from lg with eight keys, else behind Set on the send line, never both', () => {
    expect(fixedHome('lg', 8)).toBe('keys')
    expect(fixedHome('xl', 8)).toBe('keys')
    expect(fixedHome('md', 8)).toBe('send')
    expect(fixedHome('lg', 12)).toBe('send')
    expect(fixedHome('xl', 16)).toBe('send')
    for (const tier of TIERS) {
      for (const count of [8, 12, 16]) {
        const { container, queryAllByText } = dockAt(tier, { keyCount: count })
        const home = fixedHome(tier, count)
        expect(container.querySelector('.kbd-keys > .kbd-fixed') != null, `${tier} ${count}: in the keys`).toBe(home === 'keys')
        const setBtn = container.querySelector<HTMLButtonElement>('.kbd-send > .kbd-set-btn')
        expect(setBtn != null, `${tier} ${count}: Set on the send line`).toBe(home === 'send')
        if (setBtn) {
          expect(queryAllByText('Everyday')).toHaveLength(0)
          fireEvent.click(setBtn)
          expect(queryAllByText('Everyday')).toHaveLength(1)
          expect(container.querySelector('.kbd-dock > .kbd-set-panel'), 'the panel is out of the keep row').not.toBeNull()
        } else {
          expect(queryAllByText('Everyday')).toHaveLength(1)
        }
        cleanup()
      }
    }
  })

  it('stands the fixed controls in the send line where a screen asks for it, in the open, except stacked', () => {
    for (const tier of TIERS) {
      const { container, queryAllByText } = dockAt(tier, { fixedOnLine: true })
      const stacked = keyboardDockForm(tier) === 'stack'
      expect(container.querySelector('.kbd-keys > .kbd-fixed'), `${tier}: never in the keys`).toBeNull()
      expect(container.querySelector('.kbd-send > .kbd-fixed-line') != null, `${tier}: in the send line`).toBe(!stacked)
      expect(container.querySelector('.kbd-send > .kbd-set-btn') != null, `${tier}: behind Set only when stacked`).toBe(stacked)
      expect(queryAllByText('Everyday'), `${tier}: one home at a time`).toHaveLength(stacked ? 0 : 1)
      expect(container.querySelector('.kbd-dock')!.getAttribute('data-fixed')).toBe(stacked ? 'send' : 'line')
      // In the line it stands before the compose box, which keeps the rest.
      if (!stacked) expect(container.querySelector('.kbd-send')!.firstElementChild!.className).toBe('kbd-fixed-line')
      cleanup()
    }
  })

  it('draws the meters row it is handed below md only, as its first row', () => {
    for (const tier of TIERS) {
      const { container } = dockAt(tier, { narrow: <span className="m">meters</span> })
      const row = container.querySelector('.kbd-dock > .kbd-narrow')
      expect(row != null, tier).toBe(tier === 'xs' || tier === 'sm')
      if (row) expect(container.querySelector('.kbd-dock')!.firstElementChild).toBe(row)
      cleanup()
    }
  })

  it('keeps the send line as the keep row, a direct child of the dock, in every form', () => {
    for (const tier of TIERS) {
      const { container } = dockAt(tier)
      const keep = container.querySelector('.kbd-dock > .cockpit-txdock-keep')
      expect(keep, tier).not.toBeNull()
      expect(keep!.querySelector('button')?.textContent === 'Send' || keep!.textContent!.includes('Send')).toBe(true)
      cleanup()
    }
  })

  it('draws nothing of its own that sends or stops: its only buttons are Set and Form', () => {
    const { container } = dockAt('md')
    const own = [...container.querySelectorAll('button')].filter((b) => b.closest('.kbd-keys') == null && !['Send'].includes(b.textContent ?? ''))
    expect(own.map((b) => b.className).sort()).toEqual(['kbd-log-formbtn', 'kbd-set-btn'])
  })

  it('opens the fixed controls behind Set as a dialog, so the stop layer mirrors any Stop TX it would cover', () => {
    const { container, getByRole, queryByRole } = dockAt('md')
    expect(queryByRole('dialog')).toBeNull()
    fireEvent.click(container.querySelector('.kbd-set-btn')!)
    const panel = getByRole('dialog', { name: 'The key set\u2019s tools' })
    expect(panel.classList.contains('kbd-set-panel')).toBe(true)
    expect(panel.textContent).toContain('Everyday')
  })

  it('opens the whole log form behind Form, and a pinned form stays open', () => {
    const { container, getByRole } = render(<DockLog><div>form</div></DockLog>)
    const box = container.querySelector('.kbd-log')!
    expect(box.getAttribute('data-form')).toBe('line')
    fireEvent.click(getByRole('button'))
    expect(box.getAttribute('data-form')).toBe('open')
    cleanup()
    const pinned = render(<DockLog pinned><div>form</div></DockLog>)
    expect(pinned.container.querySelector('.kbd-log')!.getAttribute('data-form')).toBe('open')
    expect(pinned.getByRole('button')).toHaveProperty('disabled', true)
  })
})

describe('the keyboard dock sheet', () => {
  beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css', 'components/keyboardDock.css']))

  it('lays the two-row form out as keys over send, the log beside both', () => {
    const { container } = dockAt('lg')
    const dock = container.querySelector('.kbd-dock')!
    expect(css(dock, 'display')).toBe('grid')
    expect(css(dock, 'grid-template-areas')).toBe("'keys log' 'send log'")
  })

  it('lays the keys on twelve columns from lg and eight at md, and the bank is no box of its own', () => {
    const lg = dockAt('lg')
    expect(css(lg.container.querySelector('.kbd-keys')!, 'grid-template-columns')).toBe('repeat(12, minmax(0, 1fr))')
    expect(css(lg.container.querySelector('.kbd-keys > .dock-fkeys')!, 'display')).toBe('contents')
    expect(css(lg.container.querySelector('.kbd-fixed')!, 'grid-column')).toBe('9 / -1')
    cleanup()
    const md = dockAt('md')
    expect(css(md.container.querySelector('.kbd-keys')!, 'grid-template-columns')).toBe('repeat(8, minmax(0, 1fr))')
  })

  it('gives the keys the whole grid, eight columns, where the fixed controls stand in the send line', () => {
    const lg = dockAt('lg', { fixedOnLine: true })
    expect(css(lg.container.querySelector('.kbd-keys')!, 'grid-template-columns')).toBe('repeat(8, minmax(0, 1fr))')
    expect(css(lg.container.querySelector('.kbd-fixed-line')!, 'flex')).toBe('0 0 auto')
  })

  it('at md, gives a send line that holds the fixed controls the wider column and narrower Call and serial boxes', () => {
    // At the 1.55 : 1 split the JTTY send line broke onto a second line at 1280 and 1366 at 100 % (measured in Chrome).
    const fixed = (
      <>
        <input className="settings-input rtty-hiscall" aria-label="call" />
        <input className="settings-input jtty-serial-input" aria-label="serial" />
      </>
    )
    const md = dockAt('md', { fixedOnLine: true, fixed })
    expect(css(md.container.querySelector('.kbd-dock')!, 'grid-template-columns')).toBe('minmax(0, 1.9fr) minmax(0, 1fr)')
    expect(css(md.container.querySelector('.rtty-hiscall')!, 'width')).toBe('7.5em')
    expect(css(md.container.querySelector('.jtty-serial-input')!, 'width')).toBe('4.5em')
    cleanup()
    // Controls: lg keeps the split and the widths it had; a send line without the fixed controls keeps the split at md.
    const lg = dockAt('lg', { fixedOnLine: true, fixed })
    expect(css(lg.container.querySelector('.kbd-dock')!, 'grid-template-columns')).toBe('minmax(0, 1.55fr) minmax(0, 1fr)')
    expect(css(lg.container.querySelector('.rtty-hiscall')!, 'width')).toBe('9em')
    cleanup()
    const plain = dockAt('md')
    expect(css(plain.container.querySelector('.kbd-dock')!, 'grid-template-columns')).toBe('minmax(0, 1.55fr) minmax(0, 1fr)')
  })

  it('at md, starts JS8’s To box at 9em, not 14em, and leaves lg alone', () => {
    const send = <><input className="settings-input rtty-hiscall js8-to" aria-label="to" /><button type="button">Send</button></>
    const md = dockAt('md', { screen: 'js8', fixed: undefined, send, sendClass: 'js8-compose-row cw-send cw-send-wrap' })
    expect(css(md.container.querySelector('.js8-to')!, 'flex-basis')).toBe('9em')
    cleanup()
    const lg = dockAt('lg', { screen: 'js8', fixed: undefined, send, sendClass: 'js8-compose-row cw-send cw-send-wrap' })
    expect(css(lg.container.querySelector('.js8-to')!, 'flex-basis')).toBe('14em')
  })

  it('keeps the small padding on every window, so one row is one 44 px line', () => {
    const { container } = dockAt('xl')
    expect(css(container.querySelector('.kbd-dock')!, 'padding-block')).toBe('4px')
  })

  it('in the one-row form the log box is one line: its note stands in the line, before Log', () => {
    const { container } = dockAt('xl', {
      log: (
        <DockLog>
          <div className="log-entry">
            <div className="le-commit">
              <span className="le-hint">Logs to</span>
              <div className="le-actions">
                <button type="button" className="le-log-btn">Log</button>
              </div>
            </div>
          </div>
        </DockLog>
      ),
    })
    expect(css(container.querySelector('.le-hint')!, 'grid-row')).toBe('1')
    expect(css(container.querySelector('.le-hint')!, 'grid-column')).toBe('7')
    expect(css(container.querySelector('.le-log-btn')!, 'grid-column')).toBe('8')
    expect(css(container.querySelector('.log-entry')!, 'grid-template-rows')).toBe('auto')
    cleanup()
    // Control: in the two-row form the note keeps its own line under the fields.
    const two = dockAt('lg', { log: <DockLog><div className="log-entry"><div className="le-commit"><span className="le-hint">Logs to</span></div></div></DockLog> })
    expect(css(two.container.querySelector('.le-hint')!, 'grid-row')).toBe('2')
  })

  it('folded, its rows are the frame’s flow items and none shrinks: the log form keeps its whole height', () => {
    // A folded dock's rows stand in the frame's column, whose items may shrink: a log cell at `min-height: 0` shrank to
    // nothing there, so its form overflowed under the keep row, which then parked over the strip (780x438, measured).
    // The open Set panel too: shrunk, its tools overflowed it under the keep row (780x438 pinned at 100 %, measured).
    const { container } = dockAt('sm')
    const dock = container.querySelector('.kbd-dock')!
    dock.setAttribute('data-fold', 'on')
    fireEvent.click(container.querySelector('.kbd-set-btn')!)
    for (const row of [container.querySelector('.kbd-keys')!, container.querySelector('.kbd-set-panel')!, container.querySelector('.kbd-log-cell')!]) {
      expect(css(row, 'flex-shrink'), row.className).toBe('0')
      expect(css(row, 'min-height') ?? 'auto', row.className).toBe('auto')
    }
  })

  it('caps the open Set panel at the room under the transmit strip, and folded it joins the flow uncapped', () => {
    const { container } = dockAt('md')
    fireEvent.click(container.querySelector('.kbd-set-btn')!)
    const panel = container.querySelector('.kbd-set-panel')!
    // The cap is the measured room (`--kbd-form-room`); unmeasured, the panel has no height at all.
    expect(css(panel, 'max-height')).toBe('0px')
    expect(css(panel, 'overflow-y')).toBe('auto')
    container.querySelector('.kbd-dock')!.setAttribute('data-fold', 'on')
    expect(css(panel, 'max-height') ?? 'none').toBe('none')
  })

  it('stands a prompt about the contact on the log box\u2019s bottom edge, growing upward, so none of it is clipped', () => {
    // A long prompt (the question, whose prompt it replaced, Log QSO, Not now) wrapped to two rows inside the one-line
    // box and lost its second row to the clip: the note, Log QSO and Not now (2560x1440, measured).
    const prompt = <div className="jtty-log-prompt kbd-log-prompt" role="group"><span role="status">Log?</span></div>
    const { container } = dockAt('xl', { log: <DockLog>{prompt}<div className="log-entry">form</div></DockLog> })
    const el = container.querySelector('.kbd-log-prompt')!
    expect(css(el, 'position')).toBe('absolute')
    expect(css(el, 'bottom')).toBe('0px')
    expect(css(el, 'top') ?? 'auto').toBe('auto')
    expect(css(el, 'min-height')).toBe('100%')
    expect(css(el, 'flex-wrap')).toBe('wrap')
    expect(css(el, 'white-space') ?? 'normal').toBe('normal')
  })

  it('folded by the strip, it is no box: no grid of its own wins over the fold', () => {
    const { container } = dockAt('lg')
    const dock = container.querySelector('.kbd-dock')!
    dock.setAttribute('data-fold', 'on')
    expect(css(dock, 'display')).toBe('contents')
  })
})
