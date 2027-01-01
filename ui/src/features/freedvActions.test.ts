// @vitest-environment jsdom
//
// What the Phone screen asks of the station for RADEV2, by command and argument (`src-tauri/src/lib.rs` has the other end).
import { beforeEach, expect, it, vi } from 'vitest'

const sent: unknown[][] = []
Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (...a: unknown[]) => (sent.push(a.filter((x) => x !== undefined)), { a: 'snapshot' }) } })
const patched: unknown[] = []
vi.mock('../settings/patch', () => ({ patchSettings: vi.fn(async (change: (now: unknown) => unknown) => void patched.push(change({ monitorEnabled: false, monitorLevel: 0.4 }))) }))

import { FREEDV_ACTIONS } from './freedvActions'

beforeEach(() => {
  sent.length = 0
  patched.length = 0
})

it('each asks for one command, and its snapshot comes back', async () => {
  const a = FREEDV_ACTIONS!
  expect(await a.select(true)).toEqual({ a: 'snapshot' })
  await a.select(false)
  await a.setSquelch(3)
  await a.setSquelch(null)
  await a.setHearBand(true)
  expect(await a.startAgain()).toEqual({ a: 'snapshot' })
  expect(sent).toEqual([
    ['select_freedv', { on: true }],
    ['select_freedv', { on: false }],
    ['set_freedv_squelch', { db: 3 }],
    ['set_freedv_squelch', { db: null }],
    ['set_freedv_hear_band', { band: true }],
    ['start_freedv_again'],
  ])
  expect(patched).toEqual([])
})

it('Turn it on writes the headphone setting and nothing else', async () => {
  await FREEDV_ACTIONS!.turnSpeakerOn()
  expect(patched).toEqual([{ monitorEnabled: true }])
  expect(sent).toEqual([])
})
