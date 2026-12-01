// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import SOURCE from './frameSheets.ts?raw'
import { useRef } from 'react'
import { FRAME_SHEETS, FrameSheetsProvider, pressIsOutside, toggled, useFrameSheets, useFrameSheetsState, type FrameSheetId } from './frameSheets'

// ONE SHEET OPEN PER FRAME, CHANGED ONLY BY A PRESS.

afterEach(cleanup)

function Host() {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <main ref={ref}>
      <FrameSheetsProvider value={sheets}>
        <Inside />
      </FrameSheetsProvider>
    </main>
  )
}
function Inside() {
  const sheets = useFrameSheets()
  return (
    <>
      <output data-testid="open">{sheets.open ?? 'none'}</output>
      {FRAME_SHEETS.map((id) => (
        <button key={id} data-sheet-button={id} onClick={() => sheets.toggle(id)}>
          {id}
        </button>
      ))}
      <section className="cockpit-ftstrip">
        <button data-stop-control="stop-tx">Stop TX</button>
      </section>
      <div className="board-canvas">
        <p data-testid="canvas">feed</p>
      </div>
      <section className="cockpit-txdock">
        <button data-testid="dockbtn">Log</button>
        {sheets.open === 'tx' && (
          <div data-frame-sheet="tx">
            <button data-testid="in-sheet">Tx 1</button>
          </div>
        )}
      </section>
    </>
  )
}

const open = (c: HTMLElement) => c.querySelector('[data-testid="open"]')!.textContent

describe('one at a time', () => {
  it('a press on a sheet’s button opens it, and the same button closes it', () => {
    expect(toggled(null, 'tx')).toBe('tx')
    expect(toggled('tx', 'tx')).toBeNull()
  })

  it('opening one closes whichever of the other three was open', () => {
    for (const a of FRAME_SHEETS) for (const b of FRAME_SHEETS) if (a !== b) expect(toggled(a, b)).toBe(b)
  })

  it('in a frame: every pair, through real presses', () => {
    const { container } = render(<Host />)
    const press = (id: FrameSheetId) => fireEvent.click(container.querySelector(`[data-sheet-button="${id}"]`)!)
    for (const a of FRAME_SHEETS)
      for (const b of FRAME_SHEETS) {
        if (a === b) continue
        press(a)
        expect(open(container)).toBe(a)
        press(b)
        expect(open(container)).toBe(b)
        press(b)
        expect(open(container)).toBe('none')
      }
  })
})

describe('a press outside closes; a press on a transmit surface, a sheet or a stop mirror never does', () => {
  it('outside: the canvas', () => {
    const { container, getByTestId } = render(<Host />)
    fireEvent.click(container.querySelector('[data-sheet-button="tx"]')!)
    fireEvent.pointerDown(getByTestId('canvas'))
    expect(open(container)).toBe('none')
  })

  it('not outside: Stop TX in the strip, a control of the dock, a control inside the sheet, the sheet’s own button', () => {
    const { container, getByTestId } = render(<Host />)
    fireEvent.click(container.querySelector('[data-sheet-button="tx"]')!)
    for (const el of [container.querySelector('[data-stop-control]')!, getByTestId('dockbtn'), getByTestId('in-sheet'), container.querySelector('[data-sheet-button="tx"]')!]) {
      fireEvent.pointerDown(el)
      expect(open(container), el.textContent ?? '').toBe('tx')
    }
  })

  it('not outside: a stop mirror in the stop layer (the press that halts through an overlay)', () => {
    const { container } = render(<Host />)
    fireEvent.click(container.querySelector('[data-sheet-button="strip"]')!)
    const layer = document.createElement('div')
    layer.className = 'stop-layer'
    const mirror = document.createElement('button')
    layer.appendChild(mirror)
    document.body.appendChild(layer)
    try {
      fireEvent.pointerDown(mirror)
      expect(open(container)).toBe('strip')
      expect(pressIsOutside(mirror)).toBe(false)
    } finally {
      layer.remove()
    }
  })

  it('the guard bites: a press on plain page content is outside', () => {
    const p = document.createElement('p')
    document.body.appendChild(p)
    expect(pressIsOutside(p)).toBe(true)
    p.remove()
  })
})

describe('no sheet opens, closes or changes by itself', () => {
  it('Esc is not read: it halts (useEscStop), and the sheet stays open', () => {
    const { container } = render(<Host />)
    fireEvent.click(container.querySelector('[data-sheet-button="tx"]')!)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(open(container)).toBe('tx')
  })

  it('the module reads no radio, snapshot, timer or key: only a press can change the state', () => {
    const src = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const word of ['setTimeout', 'setInterval', 'keydown', 'Escape', 'snapshot', 'RadioStatus', 'isOnAir', 'transmitting', 'txEnabled']) expect(src.includes(word), word).toBe(false)
    expect([...src.matchAll(/addEventListener\('([a-z]+)'/g)].map((m) => m[1])).toEqual(['pointerdown'])
    expect([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual(['react'])
  })

  it('outside a frame there is no sheet to open', () => {
    function Bare() {
      const s = useFrameSheets()
      return (
        <button onClick={() => s.toggle('tx')} data-testid="b">
          {s.open ?? 'none'}
        </button>
      )
    }
    const { getByTestId } = render(<Bare />)
    fireEvent.click(getByTestId('b'))
    expect(getByTestId('b').textContent).toBe('none')
  })
})
