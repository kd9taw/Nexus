// @vitest-environment jsdom
//
// "SHOW STATIONS FROM THE FREEDV LIST": the switch says what it connects to before it is ever on, asks
// the station nothing while it is off, and says how the connection stands while it is on.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { SettingsFreedvList } from './SettingsFreedvList'
import type { FreedvListStatus } from '../types'

const status = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getFreedvListStatus: status.get,
}))

const say = (over: Partial<FreedvListStatus>): FreedvListStatus => ({
  state: 'connected',
  stations: 0,
  sending: 0,
  retrySecs: 0,
  ...over,
})
const line = () => screen.queryByRole('status')?.textContent ?? null
const settle = () => act(async () => {})

afterEach(() => {
  cleanup()
  status.get.mockReset()
})

describe('the FreeDV list switch', () => {
  it('says in full what is connected to and what is sent, on or off', async () => {
    const onChange = vi.fn()
    render(<SettingsFreedvList on={false} onChange={onChange} />)
    screen.getByText(
      'Nexus connects to qso.freedv.org, the FreeDV project’s server, and only reads its list of stations. The server sees your internet address, as any server does, and that the program is Nexus. Your callsign and location are not sent.',
    )
    const box = screen.getByRole('switch', { name: 'Show stations from the FreeDV list' })
    expect(box.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(box)
    expect(onChange).toHaveBeenCalledWith(true)
    await settle()
    expect(status.get).not.toHaveBeenCalled()
    expect(line()).toBeNull()
  })

  it.each([
    [say({ stations: 117, sending: 5 }), 'FreeDV list: 117 stations, 5 sending'],
    [say({ stations: 1 }), 'FreeDV list: 1 station, 0 sending'],
    [say({ state: 'connecting' }), 'FreeDV list: connecting'],
    [say({ state: 'waiting', retrySecs: 12 }), 'FreeDV list: not reachable, next try in 12 s'],
    [say({ state: 'waiting', retrySecs: 118 }), 'FreeDV list: not reachable, next try in 2 min'],
    // Ticked and not saved yet: nothing is connected, and nothing is claimed.
    [say({ state: 'off' }), null],
  ])('while it is on: %o', async (s, words) => {
    status.get.mockResolvedValue(s)
    render(<SettingsFreedvList on onChange={() => {}} />)
    await settle()
    expect(line()).toBe(words)
  })
})
