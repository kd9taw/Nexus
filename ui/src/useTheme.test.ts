// @vitest-environment jsdom
//
// THE THEME — Light / Dark / System. A computer that never chose OPENS DARK, on every platform
// (operator, 2026-11-30: a new operator on a light Windows computer saw the light look and could not
// know there were others; the wizard's Look and feel step now offers them all, and Dark is what an
// install that has not chosen paints). That reverses 2026-10-13's "follow the computer on Windows":
// System is a pick on every platform, never the default. THE MIGRATION is the same rule read once more:
// an install with a stored choice keeps it exactly, System included, and one with none is Dark. Only a
// PICK writes a choice: Nexus saved its old Dark default on every launch since the first release, which
// is why a saved Dark cannot be told from a picked one, and storing nothing until the operator picks is
// what keeps "never chose" readable.
//
// The shape that keeps every [data-theme] selector and every theme-keyed canvas cache as it is:
// the operator's CHOICE ('system' included) is what is stored in `tempo-theme`, and the theme
// the page PAINTS — what `data-theme` carries and what the hook returns — is always the resolved
// 'light' or 'dark'. index-preseed.test.ts holds the first-paint copy of the resolution.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { darkDefaultIsNewHere, useTheme } from './useTheme'
import { offPlatform, onPlatform, PLATFORM_NAMES } from './webviewPlatforms.testkit'

const QUERY = '(prefers-color-scheme: dark)'
const attr = () => document.documentElement.getAttribute('data-theme')

/** A controllable prefers-color-scheme (jsdom has no matchMedia). */
function osPrefers(initial: 'dark' | 'light') {
  let dark = initial === 'dark'
  const listeners = new Set<() => void>()
  const mql = {
    get matches() {
      return dark
    },
    media: QUERY,
    addEventListener: (_t: string, f: () => void) => listeners.add(f),
    removeEventListener: (_t: string, f: () => void) => listeners.delete(f),
  }
  window.matchMedia = ((q: string) => {
    if (q !== QUERY) throw new Error(`unexpected media query ${q}`)
    return mql
  }) as unknown as typeof window.matchMedia
  return {
    flip(to: 'dark' | 'light') {
      dark = to === 'dark'
      act(() => listeners.forEach((f) => f()))
    },
    listeners,
  }
}

afterEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  delete (window as { matchMedia?: unknown }).matchMedia
  offPlatform()
})

describe('useTheme: a computer that never chose a theme', () => {
  it('opens Dark on every platform, on a light computer too, and the choice is Dark', () => {
    // The Windows desktop app included: it followed the computer until 2026-11-30.
    expect(PLATFORM_NAMES).toEqual(['windows', 'linux', 'pi', 'mac', 'windowsBrowser', 'iphoneBrowser'])
    for (const platform of PLATFORM_NAMES) {
      onPlatform(platform)
      for (const os of ['light', 'dark'] as const) {
        osPrefers(os)
        document.documentElement.removeAttribute('data-theme')
        const { result, unmount } = renderHook(() => useTheme())
        expect(result.current[0], `${platform}, ${os} computer`).toBe('dark')
        expect(result.current[2], `${platform}, ${os} computer: the choice`).toBe('dark')
        expect(attr(), `${platform}, ${os} computer`).toBe('dark')
        unmount()
      }
    }
  })

  it('opening the app stores nothing on any platform: only a pick writes the choice', () => {
    // The old hook stored its default on mount, so every install that ever ran holds a Dark it may
    // never have picked. Nothing stored is the only mark of "never chose" there is.
    osPrefers('light')
    const set = vi.spyOn(Storage.prototype, 'setItem')
    for (const platform of PLATFORM_NAMES) {
      onPlatform(platform)
      const { unmount } = renderHook(() => useTheme())
      expect(set, platform).not.toHaveBeenCalled()
      expect(localStorage.getItem('tempo-theme'), platform).toBeNull()
      unmount()
    }
    const { result } = renderHook(() => useTheme())
    act(() => result.current[1]('light'))
    expect(localStorage.getItem('tempo-theme')).toBe('light')
    set.mockRestore()
  })

  it('the default Dark holds when the computer changes, and nothing listens to it, on Windows too', () => {
    for (const platform of ['windows', 'linux'] as const) {
      onPlatform(platform)
      const os = osPrefers('dark')
      const { unmount } = renderHook(() => useTheme())
      expect(attr(), platform).toBe('dark')
      expect(os.listeners.size, `${platform}: a default Dark listens to the computer`).toBe(0)
      os.flip('light')
      expect(attr(), `${platform}: a default Dark followed the computer going light`).toBe('dark')
      unmount()
    }
  })

  it('a stored value this build does not know is nothing stored: Dark on every platform', () => {
    for (const platform of ['windows', 'linux', 'mac'] as const) {
      onPlatform(platform)
      osPrefers('light')
      localStorage.setItem('tempo-theme', 'sepia')
      const { result, unmount } = renderHook(() => useTheme())
      expect(result.current[0], platform).toBe('dark')
      expect(result.current[2], platform).toBe('dark')
      unmount()
      localStorage.clear()
    }
  })

  it('THE MIGRATION: a saved Light, Dark or System is kept exactly on every platform, whatever the computer prefers', () => {
    // An install that chose before the default changed keeps its choice: a saved System still follows
    // the computer, and a saved Light stays light. Only an install with nothing stored is Dark (above).
    for (const platform of PLATFORM_NAMES) {
      onPlatform(platform)
      for (const saved of ['light', 'dark', 'system'] as const) {
        // The computer disagrees with a fixed pick; System is a pick everywhere and follows it.
        const os = saved === 'light' ? 'dark' : 'light'
        const want = saved === 'system' ? os : saved
        osPrefers(os)
        localStorage.setItem('tempo-theme', saved)
        document.documentElement.removeAttribute('data-theme')
        const { result, unmount } = renderHook(() => useTheme())
        expect(result.current[0], `${platform}, saved ${saved}`).toBe(want)
        expect(result.current[2], `${platform}, saved ${saved}`).toBe(saved)
        expect(attr(), `${platform}, saved ${saved}`).toBe(want)
        expect(localStorage.getItem('tempo-theme'), `${platform}, saved ${saved}`).toBe(saved)
        unmount()
        localStorage.clear()
      }
    }
  })

  it('the removed Amber theme still migrates to Dark, on Windows too', () => {
    for (const platform of ['windows', 'linux'] as const) {
      onPlatform(platform)
      osPrefers('light')
      localStorage.setItem('tempo-theme', 'amber')
      const { result, unmount } = renderHook(() => useTheme())
      expect(result.current[0], platform).toBe('dark')
      expect(localStorage.getItem('tempo-theme'), platform).toBe('dark')
      unmount()
      localStorage.clear()
    }
  })
})

describe('useTheme: System follows the computer', () => {
  it('resolves to the OS setting at mount, and paints only light or dark', () => {
    for (const os of ['light', 'dark'] as const) {
      osPrefers(os)
      localStorage.setItem('tempo-theme', 'system')
      const { result, unmount } = renderHook(() => useTheme())
      expect(result.current[0], `OS ${os}`).toBe(os)
      expect(result.current[2]).toBe('system')
      expect(attr()).toBe(os)
      unmount()
    }
  })

  it('follows a change of the OS setting while it is on, and keeps "system" stored', () => {
    const os = osPrefers('dark')
    localStorage.setItem('tempo-theme', 'system')
    const { result } = renderHook(() => useTheme())
    expect(attr()).toBe('dark')
    os.flip('light')
    expect(attr(), 'the OS went light and the page did not follow').toBe('light')
    expect(result.current[0]).toBe('light')
    os.flip('dark')
    expect(attr()).toBe('dark')
    // The CHOICE is what is stored: writing the resolved value would turn System into a fixed
    // theme the next time the app starts.
    expect(localStorage.getItem('tempo-theme')).toBe('system')
  })

  it('picking System from Dark applies the OS setting at once', () => {
    osPrefers('light')
    localStorage.setItem('tempo-theme', 'dark')
    const { result } = renderHook(() => useTheme())
    expect(attr()).toBe('dark')
    act(() => result.current[1]('system'))
    expect(attr()).toBe('light')
    expect(localStorage.getItem('tempo-theme')).toBe('system')
  })

  it('picking Dark after System stops following the OS', () => {
    // The mirror of the live-follow case: a listener left behind would flip a pinned theme the
    // next time the OS changed.
    const os = osPrefers('light')
    localStorage.setItem('tempo-theme', 'system')
    const { result } = renderHook(() => useTheme())
    act(() => result.current[1]('dark'))
    expect(attr()).toBe('dark')
    expect(os.listeners.size, 'the OS listener outlived System').toBe(0)
    os.flip('light')
    expect(attr()).toBe('dark')
    expect(localStorage.getItem('tempo-theme')).toBe('dark')
  })

  it('a platform that cannot say resolves a picked System to Dark, and nothing stored is Dark anyway', () => {
    onPlatform('windows')
    for (const stored of ['system', null]) {
      if (stored) localStorage.setItem('tempo-theme', stored)
      const { result, unmount } = renderHook(() => useTheme())
      expect(result.current[0], `stored ${stored}`).toBe('dark')
      expect(attr(), `stored ${stored}`).toBe('dark')
      unmount()
      localStorage.clear()
    }
  })
})

// The welcome screen says the Dark default once, and only where it is a CHANGE (shell/welcomeChanges.ts).
describe('where Dark is a new default: the Windows desktop app with no theme ever chosen', () => {
  it('is so on Windows with nothing stored, and on no other platform (nothing chosen was Dark there already)', () => {
    for (const name of PLATFORM_NAMES) {
      onPlatform(name)
      expect(darkDefaultIsNewHere(), name).toBe(name === 'windows')
      offPlatform()
    }
  })

  it('is not so once a theme was chosen, System included', () => {
    onPlatform('windows')
    for (const choice of ['light', 'dark', 'system']) {
      localStorage.setItem('tempo-theme', choice)
      expect(darkDefaultIsNewHere(), choice).toBe(false)
    }
    localStorage.clear()
  })

  it('a store that cannot be read is no change to speak of', () => {
    onPlatform('windows')
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(darkDefaultIsNewHere()).toBe(false)
    get.mockRestore()
  })
})

describe('useTheme: the native title bar', () => {
  /** Tauri's bridge with a recording invoke; the calls that set the title bar's theme. */
  function bridgeCalls() {
    const invoke = vi.fn().mockResolvedValue(undefined)
    if (window.__TAURI_INTERNALS__) (window.__TAURI_INTERNALS__ as { invoke?: unknown }).invoke = invoke
    return () => invoke.mock.calls.filter(([cmd]) => cmd === 'set_title_bar_theme').map(([, args]) => args)
  }

  it('on Windows follows the pick: Light, Dark, the computer for System, and Dark for nothing stored', () => {
    onPlatform('windows')
    osPrefers('light')
    const calls = bridgeCalls()
    const { result } = renderHook(() => useTheme())
    expect(calls(), 'nothing stored is Dark, and so is its title bar').toEqual([{ theme: 'dark' }])
    act(() => result.current[1]('light'))
    act(() => result.current[1]('system'))
    act(() => result.current[1]('dark'))
    expect(calls()).toEqual([{ theme: 'dark' }, { theme: 'light' }, { theme: null }, { theme: 'dark' }])
  })

  it('on Windows a stored pick sets the bar at launch', () => {
    onPlatform('windows')
    osPrefers('light')
    localStorage.setItem('tempo-theme', 'dark')
    const calls = bridgeCalls()
    renderHook(() => useTheme())
    expect(calls()).toEqual([{ theme: 'dark' }])
  })

  it('never on Linux, the Raspberry Pi or macOS, at launch or on a pick', () => {
    // tao's "follow the computer" on Linux forces GTK light whatever the desktop says, which would
    // break System on a dark desktop; macOS follows the computer by itself.
    for (const platform of ['linux', 'pi', 'mac'] as const) {
      onPlatform(platform)
      osPrefers('light')
      const calls = bridgeCalls()
      const { result, unmount } = renderHook(() => useTheme())
      for (const pick of ['dark', 'light', 'system'] as const) act(() => result.current[1](pick))
      expect(calls(), platform).toEqual([])
      unmount()
      localStorage.clear()
    }
  })
})
