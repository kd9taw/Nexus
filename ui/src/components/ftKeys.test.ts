// FT'S KEYS, THE TABLE (components/ftKeys): one row per binding, the exact modifiers, the typing rule and the
// macOS rule, and Erase's once-or-twice timing. The keys' effect on the screen is OperateCockpit.keys.test.tsx.
import { describe, expect, it } from 'vitest'
import { ERASE_TWICE_MS, eraseTarget, ftKeyAction, txKeyStepHz, type FtKey } from './ftKeys'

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
    [key('F11', { shiftKey: true }), 'txDown', true],
    [key('F12', { shiftKey: true }), 'txUp', true],
    [key('F11', CTRL), 'rxTxDown', true],
    [key('F12', CTRL), 'rxTxUp', true],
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
    // F11 and F12 take WSJT-X's own modifiers (bare, Shift, Ctrl) and no others. Ctrl+Shift is WSJT-X's dial
    // ±1000 Hz, which Nexus does not bind; Alt and ⌘ are no WSJT-X chord.
    for (const code of ['F11', 'F12']) {
      expect(ftKeyAction(key(code, { ctrlKey: true, shiftKey: true }), false, false), code).toBeNull()
      expect(ftKeyAction(key(code, ALT), false, false), code).toBeNull()
      expect(ftKeyAction(key(code, { metaKey: true }), false, false), code).toBeNull()
    }
  })

  it('every F11 / F12 chord acts on macOS and in a text field too: an F-key types nothing', () => {
    for (const [k, kind] of [[key('F11', { shiftKey: true }), 'txDown'], [key('F12', CTRL), 'rxTxUp']] as const) {
      expect(ftKeyAction(k, true, true)?.kind).toBe(kind)
    }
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

describe('Shift+F11 / F12: WSJT-X 3.0.2’s Tx step', () => {
  it('is 90 Hz in FT4 and 60 Hz in every other mode, as WSJT-X’s `offset=60; if(m_mode=="FT4") offset=90`', () => {
    expect(txKeyStepHz('FT4')).toBe(90)
    for (const tier of ['FT8', 'FT2', 'Q65', 'FST4', 'JT65', 'MSK144', 'WSPR'] as const) expect(txKeyStepHz(tier), tier).toBe(60)
  })
})

describe('Erase: once the Rx Frequency window, twice quickly Band Activity too', () => {
  it('a first press is Rx Frequency; a second within the window is the other one; a late one starts again', () => {
    expect(eraseTarget(1000, null)).toBe(1)
    expect(eraseTarget(1000 + ERASE_TWICE_MS, 1000)).toBe(0)
    expect(eraseTarget(1000 + ERASE_TWICE_MS + 1, 1000)).toBe(1)
  })
})
