import { describe, expect, it } from 'vitest'
import slots from './__fixtures__/contest-exchange-slots.json'
import { fdFieldOk, fdSlotValue } from './contestSlots'
import type { ContestFieldSpec } from '../types'

// ---------------------------------------------------------------------------
// ⭐ A QTH BOX WHOSE LISTS ARE ONLY THE HOME STATE'S COUNTIES TAKES ANY STATE OR PROVINCE.
//
// The Texas and Tennessee QSO Parties list their own counties and nothing else; the sponsor's "or
// anything else" (the box's free-text arm) is where a station outside the state sends its state,
// its province or its country. So an Illinois station's `IL` and an Ontario station's `ON` are
// legal there, and Log must take them. Illinois's box is the control: its lists hold the states and
// provinces too, so a value on none of them from a station in the USA or Canada is still a typo.
//
// Every slot here is the station's own (`contest-exchange-slots.json`, written by a Rust test from
// the DTO the station sends), never a hand-typed spec.
// ---------------------------------------------------------------------------

const qth = (contest: string): ContestFieldSpec =>
  (slots as unknown as Record<string, Record<string, ContestFieldSpec>>)[contest].QTH

describe('the QTH box of a QSO party that lists only its own counties', () => {
  it.each([
    ['txqp', 'IL', 'United States'],
    ['txqp', 'ON', 'Canada'],
    ['tnqp', 'ON', 'Canada'],
    ['tnqp', 'IL', 'United States'],
    ['tnqp', 'AK', 'Alaska'],
  ])('%s logs %s from a station in %s', (contest, value, entity) => {
    expect(fdFieldOk(qth(contest), value, undefined, entity)).toBe(true)
  })

  it('still resolves a county typed by its name', () => {
    expect(fdSlotValue(qth('txqp'), 'Dallas')).toBe('DALS')
    expect(fdSlotValue(qth('tnqp'), 'Davidson')).toBe('DAVI')
    expect(fdFieldOk(qth('txqp'), 'Dallas', undefined, 'United States')).toBe(true)
  })

  it('CONTROL: Illinois, whose lists hold the states and provinces, still refuses a typo from the USA', () => {
    expect(fdFieldOk(qth('ilqp'), 'COKO', undefined, 'United States')).toBe(false)
    expect(fdFieldOk(qth('ilqp'), 'IN', undefined, 'United States')).toBe(true)
    expect(fdFieldOk(qth('ilqp'), 'Germany', undefined, 'Fed. Rep. of Germany')).toBe(true)
  })
})
