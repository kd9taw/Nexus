// @vitest-environment jsdom
//
// WHERE THE ONE-ROW SCOPE HEAD IS USED (PhoneScope `oneRow`): Phone's radio scope and CW's one scope, in their board
// frames, on a laptop-wide window (md, 1100 to 1599 effective px). Everywhere else the scope is the one it was: a
// wider window, a smaller one, the screen outside its frame, Phone's audio view (one row with everything in it) and
// CW's Both, whose halves carry toolbars of their own. What the row holds is PhoneScope.oneRow.test.tsx's; where it
// stands is the browser's (probe/scopehead-probe.mjs).
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, within, render } from '@testing-library/react'
import { getSettings } from '../api'
import { CwCockpit } from './CwCockpit'
import { boxSource, cw, cwFramed, snap, panelsWith, phone, phoneFramed, settle, type Case } from './stop-line.testkit'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (a: () => Promise<unknown>) => a()) }))
const { feed, seen } = vi.hoisted(() => ({ feed: { source: 'civ' }, seen: [] as Record<string, unknown>[] }))
// The scope says what drives it, as the real one does, and records what the cockpit handed it.
vi.mock('./PhoneScope', () => ({
  PhoneScope: (p: { onFeed?: (source: string, loHz: number, hiHz: number) => void } & Record<string, unknown>) => {
    seen.push(p)
    useEffect(() => {
      p.onFeed?.(feed.source, 14_150_000, 14_250_000)
    }, [])
    return <div data-testid="scope-stub">{p.toolbarStart as never}</div>
  },
}))
vi.mock('./BandStrip', () => ({ BandStrip: () => null }))
vi.mock('./LogEntry', () => ({ LogEntry: () => null }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => null }))

beforeEach(() => {
  localStorage.clear()
  seen.length = 0
  feed.source = 'civ'
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.viewport
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const open = async (c: Case<any>, viewport: string, source: string, view?: string) => {
  document.documentElement.dataset.viewport = viewport
  feed.source = source
  if (view) localStorage.setItem(`nexus.${c.view}.scopeView`, view)
  c.render(panelsWith<never>([]) as never)
  await settle()
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50))
  })
  const last = seen[seen.length - 1]
  return { oneRow: last.oneRow === true, head: document.querySelector<HTMLElement>('.ph-scope-head')!, props: last }
}

describe('the one-row scope head is used on', () => {
  it('Phone, the radio’s scope: one row, with the nine span buttons in it', async () => {
    const { oneRow, head } = await open(phoneFramed, 'md', 'civ')
    expect(oneRow).toBe(true)
    expect(head.hasAttribute('data-one-row')).toBe(true)
    const spans = [...head.querySelectorAll('.ph-span')].find((g) => /±2\.5k/.test(g.textContent ?? ''))
    expect(within(spans as HTMLElement).getAllByRole('button')).toHaveLength(9)
    // The row may cut the range: it is whole on hover.
    const title = head.querySelector<HTMLElement>('.ph-scope-title')!
    const range = title.textContent!.match(/[\d.]+–[\d.]+ MHz/)![0]
    expect(title.title).toContain(range)
  })
  it.each([
    ['the radio’s scope', 'civ', 'rf'],
    ['the audio view', 'audio', undefined],
  ])('CW, %s: one row, its toolbar drawn in the title row', async (_what, source, view) => {
    const { oneRow, head, props } = await open(cwFramed, 'md', source, view)
    expect(oneRow).toBe(true)
    expect(props.toolbarHost, 'the title row holds the toolbar').toBe(head.querySelector('.radio-scope-tools'))
    expect(props.toolbarHost).toBeInstanceOf(HTMLElement)
    // The span controls went with it: none on a row of its own.
    expect(document.querySelectorAll('.radio-scope-cell .ph-span').length).toBeGreaterThan(0)
    expect(document.querySelector('.radio-scope-cell > .ph-span')).toBeNull()
  })
})

describe('…and not on', () => {
  it.each([
    ['Phone’s audio view', phoneFramed, 'md', 'audio', undefined],
    ['Phone on a wider window', phoneFramed, 'lg', 'civ', undefined],
    ['Phone on a smaller one', phoneFramed, 'sm', 'civ', undefined],
    ['Phone outside its frame', phone, 'md', 'civ', undefined],
    ['CW on a wider window', cwFramed, 'lg', 'civ', 'rf'],
    ['CW’s Both', cwFramed, 'md', 'civ', 'both'],
    ['CW outside its frame', cw, 'md', 'audio', undefined],
  ] as const)('%s', async (_what, c, viewport, source, view) => {
    const { oneRow, head } = await open(c, viewport, source, view)
    expect(seen.length, 'the scope drew').toBeGreaterThan(0)
    expect(oneRow).toBe(false)
    expect(head?.hasAttribute('data-one-row') ?? false).toBe(false)
  })
})

describe('the way to an Icom’s own scope, in CW’s one row', () => {
  it('is a short button whose name is the whole sentence, and it opens the same setting', async () => {
    document.documentElement.dataset.viewport = 'md'
    feed.source = 'audio'
    vi.mocked(getSettings).mockResolvedValue({ macros: { cwProfiles: [], activeCwProfile: 0 }, rigModel: 3073, rigConn: 'serial', icomNativeCat: false, baud: 115200 } as never)
    const open = vi.fn()
    render(<CwCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<never>([]) as never} boxes={boxSource} onOpenSettings={open} framed />)
    await settle()
    const b = await screen.findByRole('button', { name: /can show its own wide scope here: turn on Native Icom CI-V/ })
    expect(b.textContent).toBe("Use the Icom's own scope…")
    expect(b.title).toBe(b.getAttribute('aria-label'))
    fireEvent.click(b)
    expect(open).toHaveBeenCalledWith('rig-advanced')
  })
})
