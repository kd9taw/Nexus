// @vitest-environment jsdom
//
// A SPOT CARRIES THE DIAL TO 100 Hz (#705). The box was filled with the dial rounded to the nearest kHz, so
// a phone or CW spot from 7.1733 went to the whole cluster as 7.173.
//
// AND THE BOX IS THE OPERATOR'S ONCE IT IS OPEN. It is filled when it opens and never again: it used to
// follow the dial, so tuning on before pressing Spot posted the station on a frequency it was not on, and
// wiped whatever had been typed. A frequency in no amateur band (kHz typed for MHz) is not posted.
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

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const spotAt = (over: Partial<Parameters<typeof SpotDialog>[0]>) => (
  <SpotDialog open onClose={() => {}} initialCall="JA2DEF" freqMhz={14.2926} defaultComment="USB" {...over} />
)

it('the dial moving while the box is open does not change what is posted', async () => {
  const { rerender } = render(spotAt({}))
  rerender(spotAt({ freqMhz: 14.263, defaultComment: 'LSB' }))
  expect(box().value).toBe('14.2926')
  post()
  await waitFor(() => expect(postSpot).toHaveBeenCalledExactlyOnceWith(14.2926, 'JA2DEF', 'USB'))
})

it('nor does it wipe what was typed', async () => {
  const { rerender } = render(spotAt({}))
  fireEvent.change(field(t('spots.post.call.label')), { target: { value: 'W1AW' } })
  fireEvent.change(box(), { target: { value: '14.2950' } })
  fireEvent.change(field(t('spots.post.comment.label')), { target: { value: 'loud' } })
  rerender(spotAt({ freqMhz: 14.29261 }))
  post()
  await waitFor(() => expect(postSpot).toHaveBeenCalledExactlyOnceWith(14.295, 'W1AW', 'loud'))
})

it('CONTROL — opened again, it fills in from the call and dial of that moment', () => {
  const { rerender } = render(spotAt({}))
  fireEvent.change(box(), { target: { value: '14.2950' } })
  rerender(spotAt({ open: false }))
  rerender(spotAt({ initialCall: 'K2ABC', freqMhz: 7.1733, defaultComment: 'LSB' }))
  expect(field(t('spots.post.call.label')).value).toBe('K2ABC')
  expect(box().value).toBe('7.1733')
  expect(field(t('spots.post.comment.label')).value).toBe('LSB')
})

it.each(['14292.6', '7173.3', '14.36', '144300', '14.292.6'])('%s is refused, and the box says to type MHz', (typed) => {
  open(14.2926)
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.change(box(), { target: { value: typed } })
  expect(screen.getByRole('alert').textContent).toBe(t('spots.post.freq.outside'))
  expect(screen.getByRole('alert').textContent).toContain('MHz')
  post()
  fireEvent.keyDown(box(), { key: 'Enter' })
  expect(postSpot).not.toHaveBeenCalled()
})

it.each([
  ['5.3305', 5.3305], ['5.2585', 5.2585], ['0.1365', 0.1365], ['144,3', 144.3], ['1296.1', 1296.1],
  ['10368.1', 10368.1], ['24048.2', 24048.2], ['47088.1', 47088.1], ['241920.1', 241920.1],
])('CONTROL — %s MHz is in an amateur band and is posted', async (typed, mhz) => {
  open(14.2926)
  fireEvent.change(box(), { target: { value: typed } })
  expect(screen.queryByRole('alert')).toBeNull()
  post()
  await waitFor(() => expect(postSpot).toHaveBeenCalledExactlyOnceWith(mhz, 'JA2DEF', ''))
})
