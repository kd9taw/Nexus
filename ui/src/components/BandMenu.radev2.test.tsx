// @vitest-environment jsdom
//
// RADEV2'S CHANNELS IN PHONE'S BAND MENU: under their bands while RADEV2 is the mode, the ones the station may not use
// locked with the reason, a pick the same tune as the channel's button in the RADEV2 panel. In every other mode the menu
// is what it was. (Its place, its scroll and Stop TX beside it are the browser's: probe/bandmenu-probe.mjs.)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { PHONE_PANELS, usePanelLayout } from '../features/panelState'
import { channelsOf, idleFreedv } from './freedvNative.testkit'
import * as realApi from '../api'
import type { FreedvActions } from '../features/freedvNative'
import type { AppSnapshot, FreedvNative } from '../types'

vi.setConfig({ testTimeout: 15_000 })
vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('./PhoneScope', () => ({ PhoneScope: () => null }))
vi.mock('./BandStrip', () => ({ BandStrip: () => null }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => null }))
vi.mock('./LogEntry', () => ({ LogEntry: () => null }))

const api = realApi as unknown as Record<string, ReturnType<typeof vi.fn>>
const BANDS = ['160m', '80m', '60m', '40m', '20m', '17m', '15m', '12m', '10m', '6m']
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  api.getLicensedBandPlan.mockResolvedValue(BANDS.map((band) => ({ band, dialMhz: 1, group: 'HF', mode: 'USB', label: band, note: '', tx: true })))
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  for (const f of Object.values(api)) if (vi.isMockFunction(f)) f.mockClear()
})

const ask = async () => {}
const ACTIONS: FreedvActions = { select: ask, setSquelch: ask, setHearBand: ask, turnSpeakerOn: ask, startAgain: ask }
interface Shown {
  native?: Partial<FreedvNative> | null
  radio?: Record<string, unknown>
  offered?: boolean
}
function Phone({ native = {}, radio = {}, offered = true }: Shown) {
  const snap = {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio: { dialMhz: 14.236, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, rxLevel: 0, ...radio },
    ...(native && { freedvNative: { ...idleFreedv(Math.floor(Date.now() / 1000)), ...native } }),
  } as unknown as AppSnapshot
  return <PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={usePanelLayout(PHONE_PANELS)} freedvPane={offered} freedvActions={offered ? ACTIONS : undefined} framed />
}
const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: /^Band: / }), { key: 'Enter' })
  return screen.getByRole('menu')
}
async function shown(s: Shown = {}) {
  render(<Phone {...s} />)
  await act(async () => {})
  return openMenu()
}
const rows = (menu: HTMLElement) => within(menu).getAllByRole('menuitemradio')
const isBand = (r: HTMLElement) => BANDS.some((b) => r.textContent?.startsWith(`${b}`))
/** The list as an operator reads it: a band, then the channels under it. */
const read = (menu: HTMLElement) => {
  const out: Record<string, string[]> = {}
  let band = ''
  for (const r of rows(menu)) isBand(r) ? (out[(band = BANDS.find((b) => r.textContent!.startsWith(b))!)] = []) : out[band].push(r.querySelector('.band-menu-label')!.textContent!)
  return out
}
const row = (menu: HTMLElement, name: string) => rows(menu).find((r) => r.querySelector('.band-menu-label')?.textContent?.endsWith(name))!
const said = (mhz: number) => mhz.toFixed(4).replace(/0$/, '')

describe('RADEV2’s channels in the band menu', () => {
  it('the made-up station names the channels of the band plan', () => {
    const rs = readFileSync(resolve('..', 'crates/tempo-app/src/bandplan.rs'), 'utf8')
    const list = rs.slice(rs.indexOf('pub fn freedv_band_plan'))
    const plan = [...list.slice(0, list.indexOf('\n}\n')).matchAll(/ch\(\s*"(\d+m)(?:-\d)?",\s*"HF",\s*([\d.]+)/g)].map((m) => `${m[1]} ${Number(m[2])}`)
    expect(plan).toHaveLength(17)
    expect(channelsOf('German').map((c) => `${c.band} ${c.mhz}`)).toEqual(plan)
    expect(channelsOf('General').map((c) => `${c.band} ${c.mhz}`)).toEqual(plan.filter((c) => c !== '60m 5.3685'))
  })

  it('each stands under its band, and no other band has any', async () => {
    const got = read(await shown())
    const want = Object.fromEntries(BANDS.map((b) => [b, channelsOf('General').filter((c) => c.band === b).map((c) => (c.locked ? '🔒 ' : '') + said(c.mhz))]))
    expect(got).toEqual(want)
    expect(got['6m']).toEqual([])
  })

  it('a pick is the tune of the panel’s button, by mouse and by key, and nothing else is asked of the station', async () => {
    const calls = async (act: () => void) => {
      for (const f of Object.values(api)) if (vi.isMockFunction(f)) f.mockClear()
      act()
      return Object.entries(api).filter(([, f]) => vi.isMockFunction(f)).flatMap(([n, f]) => f.mock.calls.map((c) => [n, ...c]))
    }
    const menu = await shown()
    const panel = await calls(() => fireEvent.click(screen.getByRole('button', { name: '14.240', hidden: true })))
    expect(panel).toEqual([['setFrequency', 14.24, '20m', 'USB']])
    expect(await calls(() => fireEvent.click(row(menu, '14.240')))).toEqual(panel)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(await calls(() => fireEvent.keyDown(row(openMenu(), '14.240'), { key: 'Enter' }))).toEqual(panel)
    // On another band, and 14.236, which is an SSTV channel too: a tune, never the SSTV screen's.
    expect(await calls(() => fireEvent.click(row(openMenu(), '7.194')))).toEqual([['setFrequency', 7.194, '40m', 'USB']])
    expect(await calls(() => fireEvent.click(row(openMenu(), '14.236')))).toEqual([['setFrequency', 14.236, '20m', 'USB']])
    // The band itself is still the band.
    expect(await calls(() => fireEvent.click(row(openMenu(), '40m')))).toEqual([['pickBand', '40m', 'phone']])
  })

  it('a channel the license does not cover, or outside the band there, says so and cannot be picked', async () => {
    for (const [who, mhz, why] of [['General', '3.622', 'not in your license'], ['German', '3.800', 'outside the band here']] as const) {
      const menu = await shown({ native: { channels: channelsOf(who) } })
      const shut = row(menu, mhz)
      expect(shut.textContent).toBe(`🔒 ${mhz}${why}`)
      expect(shut.getAttribute('aria-disabled')).toBe('true')
      for (const key of ['Enter', ' ']) fireEvent.keyDown(shut, { key })
      fireEvent.click(shut)
      expect(api.setFrequency).not.toHaveBeenCalled()
      expect(api.pickBand).not.toHaveBeenCalled()
      // The list may stand over Stop TX, so the press closes it as one between the rows does.
      expect(screen.queryByRole('menu')).toBeNull()
      cleanup()
    }
  })

  it('one that only some countries allow says that, and can be picked', async () => {
    const menu = await shown({ native: { channels: channelsOf('German') } })
    const maybe = row(menu, '5.3685')
    expect(maybe.textContent).toBe('5.3685only where allowed')
    expect(maybe.title).toContain('Not every country allows this channel')
    fireEvent.click(maybe)
    expect(api.setFrequency).toHaveBeenCalledWith(5.3685, '60m', 'USB')
  })

  it('the channel the dial is on is ticked beside its band; off every channel only the band is', async () => {
    const ticked = (m: HTMLElement) => rows(m).filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.querySelector('.band-menu-label')!.textContent)
    expect(ticked(await shown())).toEqual(['20m', '14.236'])
    cleanup()
    expect(ticked(await shown({ radio: { dialMhz: 14.2378 } }))).toEqual(['20m'])
  })

  it('without the radio’s control, or in an over, no channel can be picked, as in the panel', async () => {
    for (const radio of [{ catOk: false }, { transmitting: true }, { txBusyReason: 'tune' }]) {
      const menu = await shown({ radio })
      const channels = rows(menu).filter((r) => !isBand(r))
      expect(channels).toHaveLength(16)
      expect(channels.every((r) => r.getAttribute('aria-disabled') === 'true'), JSON.stringify(radio)).toBe(true)
      cleanup()
    }
  })

  it('in every other mode, and where the window cannot ask for RADEV2 (Remote), the menu is byte for byte what it was', async () => {
    const html = (m: HTMLElement) => m.outerHTML.replace(/[:_«]r[0-9a-z]+[:_»]/g, 'ID')
    const was = html(await shown({ native: null }))
    expect(rows(screen.getByRole('menu'))).toHaveLength(BANDS.length)
    cleanup()
    for (const s of [{ native: { selected: false } }, { native: { selected: true }, offered: false }]) {
      expect(html(await shown(s))).toBe(was)
      cleanup()
    }
    expect(html(await shown()), 'CONTROL: RADEV2 is another menu').not.toBe(was)
  })
})
