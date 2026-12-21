// @vitest-environment jsdom
//
// The dial of every operating screen names the receiver it belongs to, only on a radio that says which one is
// selected (#698). That the name moves nothing and is drawn whole is measured in real Chrome (probe/headheight-probe.mjs).
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CockpitDial } from './CockpitHeader'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({ setFrequency: vi.fn(() => Promise.resolve(null)) }))

const dial = (receiver?: 'main' | 'sub') =>
  render(<CockpitDial radio={{ dialMhz: 438.5, catOk: true, sideband: 'FM', txAllowed: true, receiver } as unknown as AppSnapshot['radio']} />)

afterEach(cleanup)

it('names the receiver the radio says is selected', () => {
  expect(dial('sub').container.querySelector('.readout-receiver')?.textContent).toBe('Sub')
  cleanup()
  expect(dial('main').container.querySelector('.readout-receiver')?.textContent).toBe('Main')
})

it('names none on a radio that does not say', () => {
  expect(dial().container.querySelector('.readout-receiver')).toBeNull()
})
