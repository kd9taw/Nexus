// FT'S KEYS, THE TABLE (components/ftKeys): one row per binding, the exact modifiers, the typing rule and the
// macOS rule, and Erase's once-or-twice timing. The keys' effect on the screen is OperateCockpit.keys.test.tsx.
import { describe, expect, it } from 'vitest'
import { ERASE_TWICE_MS, eraseWindows, ftKeyAction, type EraseGesture, type FtKey } from './ftKeys'
import type { Tier } from '../types'

const key = (code: string, mods: Partial<Omit<FtKey, 'code'>> = {}): FtKey => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })
const ALT = { altKey: true }
const CTRL = { ctrlKey: true }

describe('the bindings', () => {
  const rows: [FtKey, string, boolean][] = [
    // key, action, acts in a text field (off macOS)
    [key('KeyN', ALT), 'txEnable', true],
    [key('KeyH', ALT), 'halt', true],
    [key('KeyT', ALT), 'tune', true],
    [key('KeyD', ALT), 'decode', true],
    [key('KeyE', ALT), 'erase', true],
    [key('KeyG', ALT), 'generate', true],
    [key('KeyQ', ALT), 'log', true],
    [key('KeyR', ALT), 'rr73', true],
    [key('KeyL', CTRL), 'lookup', true],
    [key('KeyR', CTRL), 'rrr', true],
    [key('KeyE', CTRL), 'evenOn', true],
    [key('KeyE', { shiftKey: true }), 'evenOff', false],
    [key('KeyF', CTRL), 'freeText', true],
    [key('F11'), 'rxDown', true],
    [key('F12'), 'rxUp', true],
  ]
  it.each(rows)('%o → %s', (k, kind, inField) => {
    expect(ftKeyAction(k, false, false)?.kind).toBe(kind)
    expect(ftKeyAction(k, true, false)?.kind ?? null).toBe(inField ? kind : null)
  })

  it('Ctrl+1…6 are the Tx rows, outside a text field only; Ctrl+7…9 and Ctrl+0 are nothing', () => {
    for (let n = 1; n <= 6; n++) {
      expect(ftKeyAction(key(`Digit${n}`, CTRL), false, false)).toEqual({ kind: 'tx', row: n })
      expect(ftKeyAction(key(`Digit${n}`, CTRL), true, false)).toBeNull()
    }
    for (const n of [0, 7, 8, 9]) expect(ftKeyAction(key(`Digit${n}`, CTRL), false, false)).toBeNull()
  })

  it('the modifiers are exact: AltGr (Ctrl+Alt), Alt+Shift, ⌘ and a bare letter are nothing', () => {
    for (const code of ['KeyN', 'KeyH', 'KeyT', 'KeyD', 'KeyE', 'KeyG', 'KeyQ', 'KeyL', 'KeyF']) {
      expect(ftKeyAction(key(code, { altKey: true, ctrlKey: true }), false, false), code).toBeNull()
      expect(ftKeyAction(key(code, { altKey: true, shiftKey: true }), false, false), code).toBeNull()
      expect(ftKeyAction(key(code, { metaKey: true }), false, false), code).toBeNull()
      expect(ftKeyAction(key(code, { ctrlKey: true, shiftKey: true }), false, false), code).toBeNull()
      expect(ftKeyAction(key(code), false, false), code).toBeNull()
    }
    // The memory recall's chord (features/memories) is not FT's.
    expect(ftKeyAction(key('Digit1', { ctrlKey: true, shiftKey: true }), false, false)).toBeNull()
    expect(ftKeyAction(key('F11', { shiftKey: true }), false, false)).toBeNull()
    expect(ftKeyAction(key('F12', CTRL), false, false)).toBeNull()
  })

  it('the letters bound are WSJT-X’s and no others: Alt+B, Alt+C and Ctrl+W are unbound', () => {
    const bound = [] as string[]
    for (let c = 65; c <= 90; c++) {
      const code = `Key${String.fromCharCode(c)}`
      if (ftKeyAction(key(code, ALT), false, false)) bound.push(`Alt+${code.slice(3)}`)
      if (ftKeyAction(key(code, CTRL), false, false)) bound.push(`Ctrl+${code.slice(3)}`)
      if (ftKeyAction(key(code, { shiftKey: true }), false, false)) bound.push(`Shift+${code.slice(3)}`)
    }
    expect(bound.sort()).toEqual(['Alt+D', 'Alt+E', 'Alt+G', 'Alt+H', 'Alt+N', 'Alt+Q', 'Alt+R', 'Alt+T', 'Ctrl+E', 'Ctrl+F', 'Ctrl+L', 'Ctrl+R', 'Shift+E'])
  })

  it('on macOS no letter key acts in a text field (Option composes, Ctrl moves the cursor); outside one they all do', () => {
    for (const [k, kind] of [[key('KeyN', ALT), 'txEnable'], [key('KeyQ', ALT), 'log'], [key('KeyE', CTRL), 'evenOn'], [key('KeyF', CTRL), 'freeText'], [key('KeyL', CTRL), 'lookup']] as const) {
      expect(ftKeyAction(k, true, true)).toBeNull()
      expect(ftKeyAction(k, false, true)?.kind).toBe(kind)
    }
    expect(ftKeyAction(key('F11'), true, true)?.kind).toBe('rxDown')
  })
})

// WSJT-X 3.0.2's Erase (widgets/mainwindow.cpp:7612-7631 on_EraseButton_clicked, 10175-10178 its right-click):
// Alt+E is that button's mnemonic, so the key is its click. Each Nexus window's own Erase starts with its window.
describe('Erase: WSJT-X 3.0.2, in each mode', () => {
  const run = (alternate: boolean, steps: [EraseGesture, number][], tier: Tier = 'FT8') => {
    let last: number | null = null
    return steps.map(([g, now]) => {
      const r = eraseWindows(g, alternate, now, last, tier)
      last = r.last
      return r.windows
    })
  }
  const key: EraseGesture = { by: 'key' }
  it('alternate (the default): a first press is Band Activity, a second within 500 ms both, a third quick one both again', () => {
    expect(run(true, [[key, 1000], [key, 1400], [key, 1800]])).toEqual([['band'], ['band', 'rx'], ['band', 'rx']])
  })
  it('alternate: a right-click is Rx Frequency alone, and is no first press of a pair', () => {
    expect(run(true, [[{ by: 'right' }, 1000], [key, 1200]])).toEqual([['rx'], ['band']])
  })
  it('classic: a first press is Rx Frequency, a second within 500 ms both, a third quick one both again', () => {
    expect(run(false, [[key, 1000], [key, 1400], [key, 1800]])).toEqual([['rx'], ['rx', 'band'], ['rx', 'band']])
  })
  it('classic, in WSPR and FST4W: every press is both windows (mainwindow.cpp:7621-7622); alternate there is as anywhere', () => {
    for (const tier of ['WSPR', 'FST4W'] as const) {
      expect(run(false, [[key, 1000], [key, 5000]], tier)).toEqual([['rx', 'band'], ['rx', 'band']])
      expect(run(true, [[key, 1000], [key, 5000]], tier)).toEqual([['band'], ['band']])
    }
    for (const tier of ['FT8', 'FT4', 'FST4', 'Q65', 'MSK144', 'JT65'] as const)
      expect(run(false, [[key, 1000], [key, 5000]], tier)).toEqual([['rx'], ['rx']])
  })
  it('classic: a right-click erases nothing', () => {
    expect(run(false, [[{ by: 'right' }, 1000]])).toEqual([[]])
  })
  it('500 ms is already too late (the source says < 500), in both modes', () => {
    expect(run(true, [[key, 1000], [key, 1000 + ERASE_TWICE_MS]])).toEqual([['band'], ['band']])
    expect(run(false, [[key, 1000], [key, 1000 + ERASE_TWICE_MS - 1]])).toEqual([['rx'], ['rx', 'band']])
  })
  it('a window’s own Erase starts with that window in either mode, and a second click within 500 ms is both', () => {
    for (const alt of [true, false]) {
      expect(run(alt, [[{ by: 'click', window: 'rx' }, 1000], [{ by: 'click', window: 'rx' }, 1300]])).toEqual([['rx'], ['rx', 'band']])
      expect(run(alt, [[{ by: 'click', window: 'band' }, 1000], [{ by: 'click', window: 'band' }, 1300]])).toEqual([['band'], ['band', 'rx']])
    }
  })
})
