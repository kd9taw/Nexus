// @vitest-environment jsdom
//
// HOW A DIGITAL FRAME DRAWS A WIDGET (features/widgets/digital/digitalBoards): the cockpit's own pane where the frame
// hands one over; for the ids a digital frame must fill itself (the radio line, the waterfall, the radio's scope, the
// card, Recent, Stats), nothing at all where it hands none over, never FT's self-fed form; and a hidden widget closes
// its cell up.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { DigitalFrameProvider, FRAME_ONLY } from './digitalFrame'
import { digitalBoardShown, renderDigitalWidget } from './digitalBoards'
import { widgetById } from '../registry'
import type { Board } from '../../boards/boardSchema'

afterEach(cleanup)

const ctx = (widget: string) => ({ item: { key: widget, widget } }) as unknown as Parameters<typeof renderDigitalWidget>[0]

describe('a digital frame draws a widget', () => {
  it("draws the frame's own element where it hands one over", () => {
    const { container } = render(<DigitalFrameProvider panes={{ waterfall: <div className="mine" /> }}>{renderDigitalWidget(ctx('waterfall'), 'rtty')}</DigitalFrameProvider>)
    expect(container.querySelector('.mine')).not.toBeNull()
  })

  it('boxes the panes that draw no frame of their own (the waterfall, the tuning scope) and no other', () => {
    for (const id of ['waterfall', 'rttyTuning']) {
      const { container } = render(<DigitalFrameProvider panes={{ [id]: <div className="mine" /> }}>{renderDigitalWidget(ctx(id), 'rtty')}</DigitalFrameProvider>)
      const box = container.querySelector('.digital-pane-box')
      expect(box, id).not.toBeNull()
      expect(box!.classList.contains('panel'), `${id}: the box has the panel's look, which the space probe reads as content`).toBe(true)
      expect(box!.getAttribute('data-pane')).toBe(id)
      expect(box!.querySelector(':scope > .mine'), id).not.toBeNull()
      cleanup()
    }
    // A pane with its own frame is drawn bare; a pane handed over as hidden (null) leaves no empty box.
    const framed = render(<DigitalFrameProvider panes={{ rttyStream: <div className="mine" /> }}>{renderDigitalWidget(ctx('rttyStream'), 'rtty')}</DigitalFrameProvider>)
    expect(framed.container.querySelector('.digital-pane-box')).toBeNull()
    expect(framed.container.querySelector('.digital-screen > .mine')).not.toBeNull()
    cleanup()
    const hidden = render(<DigitalFrameProvider panes={{ waterfall: null }}>{renderDigitalWidget(ctx('waterfall'), 'rtty')}</DigitalFrameProvider>)
    expect(hidden.container.querySelector('.digital-pane-box')).toBeNull()
  })

  it('draws nothing for a frame-only id it does not hand over, never the self-fed form', () => {
    for (const id of FRAME_ONLY) {
      expect(widgetById(id), id).toBeDefined()
      const { container } = render(<DigitalFrameProvider panes={{}}>{renderDigitalWidget(ctx(id), 'rtty')}</DigitalFrameProvider>)
      // Nothing but the screen's own wrapper, which is no box (`.digital-screen`).
      expect(container.querySelector('.digital-screen')?.innerHTML, id).toBe('')
      expect(container.querySelectorAll('*').length, id).toBe(1)
      cleanup()
    }
  })

  it('every frame-only id may stand in the keyboard frames', () => {
    for (const id of ['radioLine', 'waterfall', 'rfScope']) {
      const frames = widgetById(id)!.frames
      for (const f of ['rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv']) expect(frames === 'any' || frames.includes(f as never), `${id} in ${f}`).toBe(true)
    }
    expect(widgetById('radioLine')!.frames).toContain('aprs')
  })
})

describe('the board as the panels list has it', () => {
  const base: Board = {
    v: 1,
    id: 'factory:test',
    name: '',
    frame: 'rtty',
    head: { md: { cols: 2, cells: [{ x: 0, y: 0, w: 2, h: 1, items: [{ key: 'radioLine', widget: 'radioLine' }] }, { x: 0, y: 1, w: 1, h: 1, items: [{ key: 'waterfall', widget: 'waterfall' }] }, { x: 1, y: 1, w: 1, h: 1, items: [{ key: 'rttyTuning', widget: 'rttyTuning' }] }] } },
    layouts: {
      md: { cols: 2, colWeights: [1.7, 1], cells: [{ x: 0, y: 0, w: 1, h: 2, items: [{ key: 'a', widget: 'rttyStream' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ key: 'b', widget: 'recall' }] }, { x: 1, y: 1, w: 1, h: 1, items: [{ key: 'c', widget: 'spotsBoard' }] }] },
    },
  }

  it('leaves a hidden widget out and closes its column up', () => {
    const shown = digitalBoardShown(base, (w) => w !== 'rttyStream')
    expect(shown.layouts.md!.cols).toBe(1)
    expect(shown.layouts.md!.cells.map((c) => [c.x, c.y, c.items[0].widget])).toEqual([
      [0, 0, 'recall'],
      [0, 1, 'spotsBoard'],
    ])
    expect(shown.layouts.md!.colWeights).toEqual([1])
  })

  it('takes a hidden head widget out of its row, the rest keeping the row', () => {
    const shown = digitalBoardShown(base, (w) => w !== 'rttyTuning')
    expect(shown.head!.md!.cells.map((c) => [c.x, c.y, c.w, c.items[0].widget])).toEqual([
      [0, 0, 1, 'radioLine'],
      [0, 1, 1, 'waterfall'],
    ])
  })
})
