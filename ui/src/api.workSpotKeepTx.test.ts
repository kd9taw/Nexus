// @vitest-environment jsdom
// What a Work puts on the wire: `keepTx` only from a HUNT that stays on the POTA / SOTA board, and every other Work's
// arguments exactly as they were. The Rust side is `work_spot` (src-tauri/src/work_spot_keep_tx_tests.rs).
import { afterEach, beforeEach, expect, it } from 'vitest'
import { workSpot } from './api'

let sent: unknown[] = []
beforeEach(() => {
  sent = []
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args?: Record<string, unknown>) => void sent.push([cmd, args]),
  }
})
afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('names keepTx and skimmed only when asked, and sends every other Work as before', async () => {
  const park = { program: 'POTA', reference: 'US-0001' }
  await workSpot('phone', 14.285, '20m', 'K9ABC')
  await workSpot('cw', 14.032, '20m', 'K9ABC', undefined, park)
  await workSpot('phone', 14.285, '20m', 'K9ABC', undefined, null, true)
  await workSpot('rtty', 7.0898, '40m', 'K9ABC', undefined, null, undefined, true)
  const phone = { mode: 'phone', freqMhz: 14.285, band: '20m', call: 'K9ABC', tier: null }
  expect(sent).toEqual([
    ['work_spot', phone],
    ['work_spot', { ...phone, mode: 'cw', freqMhz: 14.032, park }],
    ['work_spot', { ...phone, keepTx: true }],
    ['work_spot', { ...phone, mode: 'rtty', freqMhz: 7.0898, band: '40m', skimmed: true }],
  ])
})
