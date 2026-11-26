// @vitest-environment jsdom
//
// REACH BY BAND, as a box draws it: the answer first, then one bar per band, from the same rings the map
// draws (features/conditions/reach.test.ts holds the model).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { MufStation, PropagationSnapshot } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { ReachPane, reachAnswer } from './ReachPane'
import { destination } from '../../features/conditions/reach'

const EN52 = { lat: 42.5, lon: -89 }
const sounder = (bearing: number, fof2: number, muf: number): MufStation => ({ ...destination(EN52.lat, EN52.lon, bearing, 800), fof2Mhz: fof2, mufMhz: muf, ageSecs: 300, confidence: 90 })
const DAY = [0, 90, 180, 270].map((b) => sounder(b, 8, 24))
const band = (b: string, modeled: 'Open' | 'Closed') => ({ band: b, tier: 'Quiet', score: 0, nHearMe: 0, nIHear: 0, bestRegion: null, confidence: 'Low', reason: '', modeled })
const ctx = (over: Partial<PaneContext> = {}): PaneContext =>
  ({ myGrid: 'EN52', muf: DAY, units: 'metric', focusBand: null, toggleFocusBand: vi.fn(), prop: null, ...over }) as unknown as PaneContext

afterEach(cleanup)

describe('Reach by band', () => {
  it('the answer names the close-in band and where the next band’s skip zone ends', () => {
    expect(reachAnswer(ctx())).toMatch(/^40m is the close-in band right now \(no skip zone\); 30m skips over everything nearer than \d+ km\.$/)
    expect(reachAnswer(ctx({ units: 'imperial' } as never))).toMatch(/nearer than \d+ mi\.$/)
    expect(reachAnswer(ctx({ muf: [] }))).toBeNull()
    expect(reachAnswer(ctx({ myGrid: '' }))).toBeNull()
  })

  it('one row per band: a bar from the skip distance to the far end, none for a band that does not come back', () => {
    const { container } = render(<ReachPane ctx={ctx()} />)
    const rows = [...container.querySelectorAll('.reach-row')]
    expect(rows.map((r) => r.querySelector('.reach-band')!.textContent)).toEqual(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'])
    const row = (b: string) => rows.find((r) => r.querySelector('.reach-band')!.textContent === b)!
    // 40 m has no skip zone: its bar starts at the grid.
    expect(row('40m').querySelector<HTMLElement>('.reach-bar')!.style.left).toBe('0%')
    expect(row('40m').textContent).toContain('from your grid (no skip zone)')
    // Where one hop ends is the same on every band and is not where the band stops: no row gives it in words.
    expect(row('20m').textContent).toMatch(/^20mbeyond \d+ (mi|km)$/)
    // 20 m's bar starts past its skip zone, and stays on the track.
    const bar = row('20m').querySelector<HTMLElement>('.reach-bar')!
    expect(parseFloat(bar.style.left)).toBeGreaterThan(10)
    expect(parseFloat(bar.style.left)).toBeLessThan(100)
    expect(row('10m').querySelector('.reach-bar')).toBeNull()
    expect(row('10m').textContent).toContain('does not come back')
    expect(container.querySelector('.reach-note')!.textContent).toContain('Modelled from the nearest ionosondes')
  })

  it('a band the band model calls closed is said closed, whatever the geometry gives, and leaves the answer', () => {
    const prop = { source: 'live', advisory: { headline: '', banners: [], bands: [band('80m', 'Closed'), band('160m', 'Closed'), band('60m', 'Closed'), band('40m', 'Open')] } } as unknown as PropagationSnapshot
    const { container } = render(<ReachPane ctx={ctx({ prop })} />)
    const r80 = [...container.querySelectorAll('.reach-row')].find((r) => r.querySelector('.reach-band')!.textContent === '80m')!
    expect(r80.querySelector('.reach-bar')).toBeNull()
    expect(r80.textContent).toContain('closed per the band model')
    expect(reachAnswer(ctx({ prop }))).toMatch(/^40m is the close-in band/)
  })

  it('a band’s name focuses that band; with no grid or no sounder the box says which', () => {
    const toggleFocusBand = vi.fn()
    const { container, unmount } = render(<ReachPane ctx={ctx({ toggleFocusBand })} />)
    fireEvent.click([...container.querySelectorAll('.reach-band')].find((b) => b.textContent === '20m')!)
    expect(toggleFocusBand).toHaveBeenCalledWith('20m')
    unmount()
    expect(render(<ReachPane ctx={ctx({ myGrid: '' })} />).container.textContent).toBe('Set your grid in Settings to see where your signal lands.')
    cleanup()
    expect(render(<ReachPane ctx={ctx({ muf: [] })} />).container.textContent).toBe('No ionosonde reading near you right now, so there is no reach to show.')
  })
})
