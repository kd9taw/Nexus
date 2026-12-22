// @vitest-environment jsdom
//
// A SPOT CARRIES THE DIAL TO 100 Hz (#705). The box was filled with the dial rounded to the nearest kHz, so
// a phone or CW spot from 7.1733 went to the whole cluster as 7.173.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SpotDialog } from './SpotDialog'
import { postSpot } from '../api'
import { t } from '../i18n'

vi.mock('../api', () => ({ postSpot: vi.fn(async () => {}) }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

beforeEach(() => vi.clearAllMocks())
afterEach(() => cleanup())

const open = (freqMhz: number) =>
  render(<SpotDialog open onClose={() => {}} initialCall="JA2DEF" freqMhz={freqMhz} defaultComment="" />)
const box = () => screen.getByLabelText<HTMLInputElement>(t('spots.post.freq.label'))
const post = () => fireEvent.click(screen.getByRole('button', { name: t('spots.post.submit') }))

it.each([
  [7.1733, '7.1733'],
  [14.2926, '14.2926'],
  [14.074, '14.0740'],
])('a dial of %s MHz fills in as %s and is posted as it stands', async (dial, shown) => {
  open(dial)
  expect(box().value).toBe(shown)
  post()
  await waitFor(() => expect(postSpot).toHaveBeenCalledExactlyOnceWith(dial, 'JA2DEF', ''))
})

it('CONTROL — with no dial the box opens empty and nothing can be posted', () => {
  open(0)
  expect(box().value).toBe('')
  post()
  expect(postSpot).not.toHaveBeenCalled()
})
