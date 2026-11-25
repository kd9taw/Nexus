// EVERY FUNCTION OF THE API MODULE IS CLASSIFIED: transmit-capable (features/boards/txApi.testkit) or read and
// found not to be (features/boards/txApi.safe.testkit). The transmit seam (features/widgets/txSeam.test.ts) is
// only as good as that reading, so the reading is exhaustive: a function on neither side, or on both, is red.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { TX_CALLS_REVIEWED, isTransmitCall } from './txApi.testkit'
import { API_NOT_TRANSMIT } from './txApi.safe.testkit'

/** Every function the api module exports, read from its source (so a mock cannot hide one). */
const EXPORTS = [...readFileSync(resolve(process.cwd(), 'src/api.ts'), 'utf8').matchAll(/^export (?:async )?function ([A-Za-z0-9_]+)/gm)].map((m) => m[1])

describe('every api function is classified, transmit or not', () => {
  it('reads the api module (control)', () => {
    expect(EXPORTS.length).toBeGreaterThan(600)
    expect(new Set(EXPORTS).size).toBe(EXPORTS.length)
    // The module exports functions as declarations only: a `export const f = …` would be read by nothing here.
    expect(readFileSync(resolve(process.cwd(), 'src/api.ts'), 'utf8').match(/^export const \w+ = (?:async )?\(/gm) ?? []).toEqual([])
  })

  it('none is unclassified: a new function is read, then listed on one side', () => {
    const safe = new Set(API_NOT_TRANSMIT)
    expect(EXPORTS.filter((n) => !isTransmitCall(n) && !safe.has(n)), 'api functions nobody has read for the transmit seam').toEqual([])
  })

  it('none is on both sides, and neither list names a function that is gone', () => {
    expect(API_NOT_TRANSMIT.filter(isTransmitCall), 'listed as not transmitting, and transmit-capable by the rule or the reviewed list').toEqual([])
    const exported = new Set(EXPORTS)
    expect(API_NOT_TRANSMIT.filter((n) => !exported.has(n)), 'no longer in the api module').toEqual([])
    expect(TX_CALLS_REVIEWED.map(([n]) => n).filter((n) => !exported.has(n)), 'reviewed transmit calls no longer in the api module').toEqual([])
    expect(new Set(API_NOT_TRANSMIT).size).toBe(API_NOT_TRANSMIT.length)
  })

  it('the calls a name alone would miss are transmit-capable: power, VOX, the offsets, the latches, the amplifier, the uplink, the settings record', () => {
    for (const n of ['setRfPower', 'setRigFunc', 'js8AnswerReply', 'setBothOffsets', 'rttySetAuto', 'confirmSatUplink', 'ampCommand', 'rttySetLatched', 'pskSetLatched', 'setSplit', 'setXit', 'setSettings', 'resetSettings', 'setLicenseClass', 'clientTakeControl']) {
      expect(isTransmitCall(n), n).toBe(true)
    }
    // …and moving the rig is not transmitting.
    for (const n of ['setFrequency', 'setMode', 'setRit', 'setRxOffset', 'workSpot', 'pointRotator', 'setFilterWidth', 'getSettings']) expect(isTransmitCall(n), n).toBe(false)
  })
})
