// @vitest-environment jsdom
//
// RIGHT-CLICK TO COPY, FOR THOSE NOT USING CTRL+C (TextMenu, mounted once per window in main.tsx).
//
//   1. Highlighted text outside a text box: a right-click opens a menu with Copy, and Copy puts exactly the
//      highlighted text on the clipboard.
//   2. Nothing highlighted, outside a text box and outside any menu of the app's own: no menu at all, and the
//      webview's own menu (Back, Reload…) is cancelled, so it never opens.
//   3. A text box: Cut, Copy, Paste and Select all, each acting on the box; Cut and Copy are off with nothing
//      selected in it, Cut and Paste are off in a read-only box, and a React-controlled box hears the change (its
//      onChange runs). In a password box Cut and Copy are off even with a selection: a password never reaches the
//      clipboard from here. Paste is on there: pasting a password in is what a password manager is for.
//      Paste inserts the clipboard's text (read in Rust, through api.clipboardReadText) at the caret or over the
//      selection, within the box's maxLength, and logs none of it. A disabled box gets no menu at all.
//   4. A row that has its own right-click menu keeps it; with text highlighted that menu also offers Copy.
//   5. Esc closes the menu and still reaches the screen's Esc stop (useEscStop) on the same press.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { TextMenu } from './TextMenu'
import { useCallMenu } from './useCallMenu'
import { useEscStop } from '../useEscStop'

const writeText = vi.fn(async (_: string) => {})
const readClip = vi.fn(async () => 'EA8ABC')
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  clipboardReadText: () => readClip(),
}))

beforeAll(() => {
  // Radix DropdownMenu measures and captures pointers; jsdom has neither.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
beforeEach(() => {
  writeText.mockClear()
  readClip.mockClear()
})
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  cleanup()
})

/** Highlight the whole text of `el`, as a drag over it would. */
function highlight(el: Element) {
  const range = document.createRange()
  range.selectNodeContents(el)
  const sel = document.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
}

/** A right-click on `el`, as the webview dispatches it: returns false when something cancelled its default menu. */
function rightClick(el: Element): boolean {
  let notCancelled = true
  act(() => {
    notCancelled = fireEvent.contextMenu(el, { clientX: 40, clientY: 30 })
  })
  return notCancelled
}

const items = () => screen.queryAllByRole('menuitem')
const item = (name: string) => screen.getByRole('menuitem', { name })
const off = (name: string) => item(name).hasAttribute('data-disabled')
const choose = async (name: string) => {
  await act(async () => {
    fireEvent.click(item(name))
  })
}

describe('highlighted text outside a text box', () => {
  it('a right-click offers Copy, and Copy puts exactly the highlighted text on the clipboard', async () => {
    render(
      <>
        <TextMenu />
        <p>
          heard <b data-testid="call">EA8ABC</b> on 20m
        </p>
      </>,
    )
    highlight(screen.getByTestId('call'))
    expect(rightClick(screen.getByTestId('call')), 'the webview menu is cancelled').toBe(false)
    expect(items().map((i) => i.textContent)).toEqual(['Copy'])
    await choose('Copy')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('EA8ABC')
    expect(items()).toEqual([])
  })
})

describe('nothing highlighted', () => {
  it('opens no menu, and the webview menu is cancelled all the same', () => {
    render(
      <>
        <TextMenu />
        <p data-testid="p">heard EA8ABC on 20m</p>
      </>,
    )
    expect(rightClick(screen.getByTestId('p'))).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

function Controlled({
  readOnly = false,
  disabled = false,
  maxLength,
  onValue,
}: {
  readOnly?: boolean
  disabled?: boolean
  maxLength?: number
  onValue?: (v: string) => void
}) {
  const [v, setV] = useState('CQ TEST KD9TAW')
  return (
    <input
      aria-label="box"
      value={v}
      readOnly={readOnly}
      disabled={disabled}
      maxLength={maxLength}
      onChange={(e) => {
        setV(e.target.value)
        onValue?.(e.target.value)
      }}
    />
  )
}

describe('a text box', () => {
  const box = () => screen.getByLabelText<HTMLInputElement>('box')

  it('offers Cut, Copy, Paste and Select all; Cut and Copy are off with nothing selected in the box, Paste is on', () => {
    render(
      <>
        <TextMenu />
        <Controlled />
      </>,
    )
    box().setSelectionRange(3, 3)
    expect(rightClick(box())).toBe(false)
    expect(items().map((i) => i.textContent)).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
    expect(off('Cut')).toBe(true)
    expect(off('Copy')).toBe(true)
    expect(off('Paste')).toBe(false)
    expect(off('Select all')).toBe(false)
  })

  it('Copy copies the selection in the box, not text highlighted elsewhere', async () => {
    render(
      <>
        <TextMenu />
        <p data-testid="p">elsewhere</p>
        <Controlled />
      </>,
    )
    highlight(screen.getByTestId('p'))
    box().setSelectionRange(8, 14)
    rightClick(box())
    await choose('Copy')
    expect(writeText).toHaveBeenCalledWith('KD9TAW')
    expect(box().value).toBe('CQ TEST KD9TAW')
  })

  it('Cut copies the selection and takes it out of the box, and the box hears it', async () => {
    const onValue = vi.fn()
    render(
      <>
        <TextMenu />
        <Controlled onValue={onValue} />
      </>,
    )
    box().setSelectionRange(2, 7)
    rightClick(box())
    await choose('Cut')
    expect(writeText).toHaveBeenCalledWith(' TEST')
    expect(onValue).toHaveBeenCalledWith('CQ KD9TAW')
    expect(box().value).toBe('CQ KD9TAW')
  })

  it('Cut takes nothing out when the clipboard refuses the text', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'))
    render(
      <>
        <TextMenu />
        <Controlled />
      </>,
    )
    box().setSelectionRange(2, 7)
    rightClick(box())
    await choose('Cut')
    expect(box().value).toBe('CQ TEST KD9TAW')
  })

  it('Select all selects the whole box', async () => {
    render(
      <>
        <TextMenu />
        <Controlled />
      </>,
    )
    box().setSelectionRange(0, 0)
    rightClick(box())
    await choose('Select all')
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 'CQ TEST KD9TAW'.length])
  })

  it('a read-only box: Cut and Paste are off, Copy and Select all are on, and Paste reads nothing', async () => {
    render(
      <>
        <TextMenu />
        <Controlled readOnly />
      </>,
    )
    box().setSelectionRange(0, 2)
    rightClick(box())
    expect(off('Cut')).toBe(true)
    expect(off('Paste')).toBe(true)
    expect(off('Copy')).toBe(false)
    expect(off('Select all')).toBe(false)
    await choose('Paste')
    expect(readClip).not.toHaveBeenCalled()
    expect(box().value).toBe('CQ TEST KD9TAW')
  })

  it('a disabled box gets no menu, so no Paste', () => {
    render(
      <>
        <TextMenu />
        <Controlled disabled />
      </>,
    )
    rightClick(box())
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Paste inserts the clipboard text at the caret, and the box hears it', async () => {
    const onValue = vi.fn()
    render(
      <>
        <TextMenu />
        <Controlled onValue={onValue} />
      </>,
    )
    box().setSelectionRange(3, 3)
    rightClick(box())
    expect(off('Paste')).toBe(false)
    await choose('Paste')
    expect(readClip).toHaveBeenCalledTimes(1)
    expect(onValue).toHaveBeenCalledWith('CQ EA8ABCTEST KD9TAW')
    expect(box().value).toBe('CQ EA8ABCTEST KD9TAW')
    expect([box().selectionStart, box().selectionEnd]).toEqual([9, 9])
  })

  it('Paste replaces the selection', async () => {
    const onValue = vi.fn()
    render(
      <>
        <TextMenu />
        <Controlled onValue={onValue} />
      </>,
    )
    box().setSelectionRange(8, 14)
    rightClick(box())
    await choose('Paste')
    expect(onValue).toHaveBeenCalledWith('CQ TEST EA8ABC')
    expect(box().value).toBe('CQ TEST EA8ABC')
  })

  it("Paste keeps within the box's maxLength", async () => {
    render(
      <>
        <TextMenu />
        <Controlled maxLength={17} />
      </>,
    )
    box().setSelectionRange(14, 14)
    rightClick(box())
    await choose('Paste')
    expect(box().value).toBe('CQ TEST KD9TAWEA8')
  })

  it('Paste changes nothing when the clipboard holds no text', async () => {
    readClip.mockRejectedValueOnce('The clipboard contents were not available')
    const onValue = vi.fn()
    render(
      <>
        <TextMenu />
        <Controlled onValue={onValue} />
      </>,
    )
    box().setSelectionRange(3, 3)
    rightClick(box())
    await choose('Paste')
    expect(onValue).not.toHaveBeenCalled()
    expect(box().value).toBe('CQ TEST KD9TAW')
  })

  it('Paste takes a line break out of a one-line box, and keeps it in a textarea', async () => {
    readClip.mockResolvedValue('CQ\r\nDX')
    render(
      <>
        <TextMenu />
        <input aria-label="line" defaultValue="" />
        <textarea aria-label="ta" defaultValue="" />
      </>,
    )
    rightClick(screen.getByLabelText('line'))
    await choose('Paste')
    expect(screen.getByLabelText<HTMLInputElement>('line').value).toBe('CQDX')
    rightClick(screen.getByLabelText('ta'))
    await choose('Paste')
    expect(screen.getByLabelText<HTMLTextAreaElement>('ta').value).toBe('CQ\nDX')
    readClip.mockImplementation(async () => 'EA8ABC')
  })

  it('Paste into a number box: a number is added, anything else leaves the box as it was', async () => {
    const onValue = vi.fn()
    function Num() {
      const [v, setV] = useState('14')
      return (
        <input
          aria-label="num"
          type="number"
          value={v}
          onChange={(e) => {
            setV(e.target.value)
            onValue(e.target.value)
          }}
        />
      )
    }
    render(
      <>
        <TextMenu />
        <Num />
      </>,
    )
    const num = screen.getByLabelText<HTMLInputElement>('num')
    readClip.mockResolvedValueOnce('EA8ABC')
    rightClick(num)
    await choose('Paste')
    expect(onValue).not.toHaveBeenCalled()
    expect(num.value).toBe('14')
    readClip.mockResolvedValueOnce('074')
    rightClick(num)
    await choose('Paste')
    expect(num.value).toBe('14074')
  })

  it('Paste logs nothing of what the clipboard held', async () => {
    readClip.mockResolvedValueOnce('s3cret-paste')
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k))
    render(
      <>
        <TextMenu />
        <Controlled />
      </>,
    )
    rightClick(box())
    await choose('Paste')
    expect(box().value).toContain('s3cret-paste')
    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('s3cret')
      spy.mockRestore()
    }
  })

  it('a password box: Cut and Copy are off even with a selection, and nothing reaches the clipboard', async () => {
    render(
      <>
        <TextMenu />
        <input aria-label="pw" type="password" defaultValue="hunter22" />
      </>,
    )
    const pw = screen.getByLabelText<HTMLInputElement>('pw')
    pw.setSelectionRange(0, 8)
    expect(rightClick(pw)).toBe(false)
    expect(items().map((i) => i.textContent)).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
    expect(off('Cut')).toBe(true)
    expect(off('Copy')).toBe(true)
    expect(off('Select all')).toBe(false)
    await choose('Copy')
    await choose('Cut')
    expect(writeText).not.toHaveBeenCalled()
    expect(pw.value).toBe('hunter22')
  })

  it('a textarea gets the same menu', () => {
    render(
      <>
        <TextMenu />
        <textarea aria-label="ta" defaultValue="hello" />
      </>,
    )
    rightClick(screen.getByLabelText('ta'))
    expect(items().map((i) => i.textContent)).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
  })
})

function Row({ onRow }: { onRow: () => void }) {
  const menu = useCallMenu()
  return (
    <div role="row" tabIndex={0} onClick={onRow} {...menu.on('r', 'EA8ABC', { band: '20m' })}>
      <span data-testid="row">{menu.at('r')}EA8ABC</span>
    </div>
  )
}

describe('a row with its own right-click menu', () => {
  it('keeps its menu, and nothing is added when nothing is highlighted', () => {
    render(
      <>
        <TextMenu />
        <Row onRow={() => {}} />
      </>,
    )
    rightClick(screen.getByTestId('row'))
    const labels = items().map((i) => i.textContent)
    expect(labels[0]).toBe('Best times')
    expect(labels).not.toContain('Copy')
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  it('with text highlighted, its menu also offers Copy, first, and Copy copies it', async () => {
    const onRow = vi.fn()
    render(
      <>
        <TextMenu />
        <p data-testid="p">599 0042</p>
        <Row onRow={onRow} />
      </>,
    )
    highlight(screen.getByTestId('p'))
    rightClick(screen.getByTestId('row'))
    const labels = items().map((i) => i.textContent)
    expect(labels.slice(0, 2)).toEqual(['Copy', 'Best times'])
    expect(screen.getAllByRole('menu'), 'one menu, the row’s own').toHaveLength(1)
    await choose('Copy')
    expect(writeText).toHaveBeenCalledWith('599 0042')
    expect(onRow).not.toHaveBeenCalled()
  })

  it('a menu opened later by a left click does not offer Copy', async () => {
    render(
      <>
        <TextMenu />
        <p data-testid="p">599 0042</p>
        <Row onRow={() => {}} />
      </>,
    )
    highlight(screen.getByTestId('p'))
    // A right-click the page handled itself (the waterfall's sets TX) opens no menu …
    const wf = document.createElement('canvas')
    wf.oncontextmenu = (e) => e.preventDefault()
    document.body.append(wf)
    rightClick(wf)
    expect(screen.queryByRole('menu')).toBeNull()
    // … and a menu opened after it, from the keyboard, is not a right-click's.
    await act(async () => new Promise((r) => setTimeout(r, 5)))
    act(() => void fireEvent.keyDown(screen.getByRole('row'), { key: 'ContextMenu' }))
    expect(items().map((i) => i.textContent)).not.toContain('Copy')
    wf.remove()
  })
})

function EscScreen({ stop }: { stop: () => void }) {
  useEscStop(true, stop)
  return <p data-testid="p">KD9TAW 599</p>
}

describe('Esc', () => {
  it('closes the menu and still stops TX on the same press', () => {
    const stop = vi.fn()
    render(
      <>
        <TextMenu />
        <EscScreen stop={stop} />
      </>,
    )
    highlight(screen.getByTestId('p'))
    rightClick(screen.getByTestId('p'))
    expect(screen.getByRole('menu')).toBeTruthy()
    act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' }))
    expect(stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
