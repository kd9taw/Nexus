// @vitest-environment jsdom
//
// MAIL IS HIDDEN UNTIL IT WORKS (features/mailDev). The hide must never rewrite the saved choice,
// and a goal-profile switch is the one transition the operator can make while it is hidden that
// rebuilds the whole enabled-set from a bundle Mail is in none of. Pins: while hidden, both profile
// transitions carry the saved `mail` over unchanged (on stays on, off stays off); with
// NEXUS_MAIL_DEV=1 they behave exactly as before (the bundle decides, as for every other feature).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

const dev = vi.hoisted(() => ({ on: false }))
vi.mock('./features/mailDev', () => ({ mailShown: () => dev.on }))

import { useFeatures } from './useFeatures'
import { applyProfile, applyProfiles } from './features/state'

const KEY = 'nexus.features.v1'
const saved = () => JSON.parse(localStorage.getItem(KEY)!).enabled.mail as boolean

function seed(mail: boolean): void {
  localStorage.setItem(KEY, JSON.stringify({ profile: 'custom', enabled: { mail, logbook: true }, dismissedReveals: [] }))
}

beforeEach(() => {
  localStorage.clear()
  dev.on = false
})

describe('a profile switch while Mail is hidden', () => {
  it('control: no goal profile turns Mail on, so the bundle alone would save it off', () => {
    expect(applyProfile('contest').enabled.mail).toBe(false)
    expect(applyProfiles(['contest', 'dx']).enabled.mail).toBe(false)
  })

  it('applyProfile keeps a saved yes', () => {
    seed(true)
    const { result } = renderHook(() => useFeatures())
    act(() => result.current.applyProfile('contest'))
    expect(result.current.profile).toBe('contest')
    expect(saved(), 'the profile switch rewrote the saved Mail choice').toBe(true)
    expect(result.current.isOn('mail'), 'still read as off while hidden').toBe(false)
  })

  it('applyProfiles (the wizard and the experience presets) keeps a saved yes', () => {
    seed(true)
    const { result } = renderHook(() => useFeatures())
    act(() => result.current.applyProfiles(['contest', 'dx'], ['cw']))
    expect(saved(), 'the profile switch rewrote the saved Mail choice').toBe(true)
    expect(result.current.isOn('mail')).toBe(false)
  })

  it('a saved no stays no', () => {
    seed(false)
    const { result } = renderHook(() => useFeatures())
    act(() => result.current.applyProfile('everything'))
    expect(saved()).toBe(false)
    act(() => result.current.applyProfiles(['contest']))
    expect(saved()).toBe(false)
  })

  it('with NEXUS_MAIL_DEV=1 a switch behaves as before: the bundle decides', () => {
    dev.on = true
    seed(true)
    const { result } = renderHook(() => useFeatures())
    act(() => result.current.applyProfile('contest'))
    expect(saved()).toBe(applyProfile('contest').enabled.mail)
    seed(true)
    const again = renderHook(() => useFeatures())
    act(() => again.result.current.applyProfiles(['contest', 'dx'], ['cw']))
    expect(saved()).toBe(applyProfiles(['contest', 'dx'], [], ['cw']).enabled.mail)
  })
})
