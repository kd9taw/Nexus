// @vitest-environment jsdom
//
// RIGHT-CLICK A SCREEN'S BUTTON AND THE SCREEN OPENS IN A WINDOW OF ITS OWN, the one on show staying where it is
// (#574, #577). THE REAL App is mounted: every button that opens a screen (the section row, the areas of the bar, an
// area's quick list) is pressed with the right button and from the keyboard, and what is held is the window asked of
// the shell and the screen still on show. Only the backend and the waterfall canvas are stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { t } from './i18n'
import type { Toast } from './toast'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return { ...auto, ...appApiAnswers(), openPanelWindow: vi.fn(async () => {}) }
})
vi.mock('./toast', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), pushToast: vi.fn() }))
vi.mock('./components/SpotsPanel', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), handOffFilters: vi.fn() }))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'
import * as api from './api'
import { pushToast, subscribeToasts } from './toast'
import { pastTheSwitch } from './components/ConnectView.testkit'
import { handOffFilters } from './components/SpotsPanel'

vi.setConfig({ testTimeout: 30_000 })

const area = (id: string) => document.querySelector<HTMLButtonElement>(`.shell-areas > .shell-area[data-area="${id}"]`)!
const section = (view: string) => document.querySelector<HTMLButtonElement>(`.shell-sections > .shell-section[data-section="${view}"]`)!
const onShow = () => document.querySelector('.shell-sections > .shell-section[aria-current="page"]')?.getAttribute('data-section')
const windows = () => vi.mocked(api.openPanelWindow).mock.calls.map((c) => c[0])
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  pastTheSwitch()
  const on = ['connect', 'needed', 'spots', 'dxped', 'sats', 'logbook', 'awards', 'stats', 'pota', 'calendar', 'memories', 'program', 'cw', 'phone']
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: Object.fromEntries(on.map((f) => [f, true])) }))
  localStorage.setItem('nexus.needed.autopop', 'off')
  localStorage.setItem('nexus.windows.reopen', 'off')
  window.location.hash = ''
  vi.mocked(api.openPanelWindow).mockReset()
  vi.mocked(api.openPanelWindow).mockResolvedValue(undefined)
  vi.mocked(pushToast).mockClear()
  vi.mocked(handOffFilters).mockClear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

/** The real App, on FT. */
async function onFt() {
  render(<App />)
  await waitFor(() => expect(area('log')).toBeTruthy(), { timeout: 20_000 })
  if (onShow() !== 'operate') fireEvent.click(area('operate'))
  await waitFor(() => expect(onShow()).toBe('operate'))
  await settle()
  vi.mocked(api.openPanelWindow).mockClear()
}

describe('right-click on a screen’s button', () => {
  it('on FT, the Log area’s button opens the Logbook’s window, and FT stays on show', async () => {
    await onFt()
    fireEvent.contextMenu(area('log'))
    await settle()
    expect(windows()).toEqual(['logbook'])
    expect(onShow()).toBe('operate')
  })

  it('the webview’s own menu does not open over it: the right-click and the menu keys are taken, on all three kinds of button', async () => {
    await onFt()
    // `fireEvent` answers false for an event a handler prevented.
    const taken = (el: Element) => ({
      click: !fireEvent.contextMenu(el),
      menu: !fireEvent.keyDown(el, { key: 'ContextMenu' }),
      f10: !fireEvent.keyDown(el, { key: 'F10', shiftKey: true }),
    })
    const all = { click: true, menu: true, f10: true }
    expect(taken(area('log'))).toEqual(all)
    await settle()
    expect(taken(section('phone'))).toEqual(all)
    await settle()
    // The list goes at the first press, so each of its three is pressed on a list of its own.
    for (const press of ['click', 'menu', 'f10'] as const) {
      fireEvent.keyDown(area('hunt'), { key: 'ArrowDown' })
      const item = await waitFor(() => {
        const el = document.querySelector<HTMLButtonElement>('.shell-area-menu [data-section="dxped"]')
        expect(el).toBeTruthy()
        return el!
      })
      const went = press === 'click' ? fireEvent.contextMenu(item) : fireEvent.keyDown(item, press === 'menu' ? { key: 'ContextMenu' } : { key: 'F10', shiftKey: true })
      expect(went, press).toBe(false)
      await settle()
    }
    // Control: another key on the button is left alone.
    expect(fireEvent.keyDown(area('log'), { key: 'a' })).toBe(true)
  })

  it('a section’s button opens that section’s window, not the one on show', async () => {
    await onFt()
    fireEvent.click(area('hunt'))
    await waitFor(() => expect(onShow()).toBe('needed'))
    fireEvent.contextMenu(section('spots'))
    await settle()
    expect(windows()).toEqual(['spots'])
    expect(onShow()).toBe('needed')
  })

  it('from the keyboard: the Menu key and Shift+F10 on the focused button', async () => {
    await onFt()
    fireEvent.keyDown(area('log'), { key: 'ContextMenu' })
    await settle()
    fireEvent.keyDown(area('conditions'), { key: 'F10', shiftKey: true })
    await settle()
    expect(windows()).toEqual(['logbook', 'connect'])
    expect(onShow()).toBe('operate')
  })

  it.each([['hunt', 'dxped'], ['events', 'calendar']])('in the %s area’s quick list, on any of its screens; the list goes', async (id, screenId) => {
    await onFt()
    fireEvent.keyDown(area(id), { key: 'ArrowDown' })
    const item = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>(`.shell-area-menu [data-section="${screenId}"]`)
      expect(el).toBeTruthy()
      return el!
    })
    fireEvent.contextMenu(item)
    await settle()
    expect(windows()).toEqual([screenId])
    expect(document.querySelector('.shell-area-menu')).toBeNull()
    expect(onShow()).toBe('operate')
  })

  it.each([
    ['conditions', 'connect'],
    ['station', 'memories'],
    ['operate', 'operate'],
  ])('the %s area opens %s', async (id, panel) => {
    await onFt()
    fireEvent.contextMenu(area(id))
    await settle()
    expect(windows()).toEqual([panel])
  })

  it('a screen with no window of its own says so, by name, and opens nothing', async () => {
    await onFt()
    fireEvent.contextMenu(section('phone'))
    await settle()
    expect(windows()).toEqual([])
    expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toEqual([t('frame.popOut.none', { screen: 'Phone' })])
    expect(onShow()).toBe('operate')
  })

  it('…and once for one press of the Menu key, which the webview follows with a right-click event of its own', async () => {
    const real = await vi.importActual<typeof import('./toast')>('./toast')
    vi.mocked(pushToast).mockImplementation(real.pushToast)
    let up: Toast[] = []
    const off = subscribeToasts((l) => (up = l))
    const said = () => up.filter((x) => x.message === t('frame.popOut.none', { screen: 'Phone' }))
    await onFt()
    fireEvent.keyDown(section('phone'), { key: 'ContextMenu' })
    await settle()
    fireEvent.contextMenu(section('phone'))
    await settle()
    expect(said()).toHaveLength(1)
    // Closed, the next press says it again; and another screen is said beside it.
    act(() => real.dismissToast(said()[0].id))
    fireEvent.contextMenu(section('phone'))
    fireEvent.contextMenu(section('cw'))
    await settle()
    expect(said()).toHaveLength(1)
    expect(up.filter((x) => x.message === t('frame.popOut.none', { screen: 'CW' }))).toHaveLength(1)
    act(() => up.forEach((x) => real.dismissToast(x.id)))
    off()
  })

  it('a finger held on an area opens its list, and no window', async () => {
    await onFt()
    const touch = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    Object.defineProperty(touch, 'pointerType', { value: 'touch' })
    act(() => void area('hunt').dispatchEvent(touch))
    await settle()
    expect(touch.defaultPrevented).toBe(true)
    expect(windows()).toEqual([])
    // Control: the same event from a mouse opens it.
    fireEvent.contextMenu(area('hunt'))
    await settle()
    expect(windows()).toEqual(['needed'])
  })

  it('Spots takes its filters along, as its own Pop out does', async () => {
    await onFt()
    fireEvent.click(area('hunt'))
    await waitFor(() => expect(onShow()).toBe('needed'))
    vi.mocked(handOffFilters).mockClear()
    fireEvent.contextMenu(section('spots'))
    await settle()
    expect(handOffFilters).toHaveBeenCalledTimes(1)
    expect(vi.mocked(handOffFilters).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.openPanelWindow).mock.invocationCallOrder[0])
  })

  it('the area on show opens the screen on show, not the area’s first', async () => {
    await onFt()
    fireEvent.click(area('hunt'))
    await waitFor(() => expect(onShow()).toBe('needed'))
    fireEvent.click(section('dxped'))
    await waitFor(() => expect(onShow()).toBe('dxped'))
    vi.mocked(api.openPanelWindow).mockClear()
    fireEvent.contextMenu(area('hunt'))
    await settle()
    expect(windows()).toEqual(['dxped'])
  })

  it('one press, one window: the key’s own right-click event and a second press while it opens ask once', async () => {
    await onFt()
    let done!: () => void
    vi.mocked(api.openPanelWindow).mockImplementation(() => new Promise<void>((r) => { done = r }))
    fireEvent.keyDown(area('log'), { key: 'ContextMenu' })
    fireEvent.contextMenu(area('log'))
    fireEvent.contextMenu(area('log'))
    expect(windows()).toEqual(['logbook'])
    await act(async () => done())
    // Open now: another right-click asks again, which brings the window forward.
    fireEvent.contextMenu(area('log'))
    expect(windows()).toEqual(['logbook', 'logbook'])
    await act(async () => done())
  })

  it('a window that cannot open is said', async () => {
    await onFt()
    vi.mocked(api.openPanelWindow).mockRejectedValue('no display')
    fireEvent.contextMenu(area('log'))
    await settle()
    await waitFor(() => expect(document.body.textContent).toContain(t('frame.popOut.failed', { screen: t('nav.logbook.label') })))
  })

  it('the Logbook’s own ⧉ opens it too', async () => {
    await onFt()
    fireEvent.click(area('log'))
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: t('logbook.group.tools') })))
    const button = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>('.logbook .log-popout')
      expect(el).toBeTruthy()
      return el!
    })
    fireEvent.click(button)
    await settle()
    expect(windows()).toEqual(['logbook'])
  })
})
