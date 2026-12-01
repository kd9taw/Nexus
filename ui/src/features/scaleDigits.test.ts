// @vitest-environment jsdom
//
// #586: THE SCALE DIGITS SIZE — any stored value is read inside 80-160 %, 100 % is a factor of exactly
// 1, and a change made in another window (a torn-off waterfall's) reaches this one.
import { describe, it, expect, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import {
  SCALE_DIGITS_KEY,
  asScaleDigitsPct,
  getScaleDigitsPct,
  scaleDigitsFactor,
  setScaleDigitsMirror,
  useScaleDigitsFactor,
} from './scaleDigits'

afterEach(() => {
  setScaleDigitsMirror(100)
  localStorage.clear()
})

describe('a stored value is clamped on load', () => {
  it('in range stands; out of range is held at the nearer end; a non-number is 100 %', () => {
    expect(asScaleDigitsPct(140)).toBe(140)
    expect(asScaleDigitsPct(80)).toBe(80)
    expect(asScaleDigitsPct(160)).toBe(160)
    expect(asScaleDigitsPct(30)).toBe(80)
    expect(asScaleDigitsPct(900)).toBe(160)
    expect(asScaleDigitsPct(-5)).toBe(80)
    expect(asScaleDigitsPct(99.6)).toBe(100)
    expect(asScaleDigitsPct('125')).toBe(125)
    for (const junk of [undefined, null, '', 'big', NaN, Infinity, {}, true]) expect(asScaleDigitsPct(junk), String(junk)).toBe(100)
  })
  it('the mirror stores the clamped value, and a hand-edited key reads clamped', () => {
    setScaleDigitsMirror(500)
    expect(localStorage.getItem(SCALE_DIGITS_KEY)).toBe('160')
    expect(getScaleDigitsPct()).toBe(160)
    localStorage.setItem(SCALE_DIGITS_KEY, '12')
    window.dispatchEvent(new StorageEvent('storage', { key: SCALE_DIGITS_KEY }))
    expect(getScaleDigitsPct()).toBe(80)
  })
})

describe('the factor', () => {
  it('is exactly 1 as it ships, so every scale is drawn as before the setting', () => {
    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(scaleDigitsFactor()).toBe(1)
    setScaleDigitsMirror(undefined)
    expect(scaleDigitsFactor()).toBe(1)
  })
  it('follows a save in this window and a change written by another', () => {
    const { result } = renderHook(() => useScaleDigitsFactor())
    expect(result.current).toBe(1)
    act(() => setScaleDigitsMirror(150))
    expect(result.current).toBe(1.5)
    act(() => {
      localStorage.setItem(SCALE_DIGITS_KEY, '120')
      window.dispatchEvent(new StorageEvent('storage', { key: SCALE_DIGITS_KEY }))
    })
    expect(result.current).toBe(1.2)
  })
})
