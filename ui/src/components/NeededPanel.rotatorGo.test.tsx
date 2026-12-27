// @vitest-environment jsdom
//
// THE NEEDED BOARD'S ROTATOR GO IS ONE COMMAND. A Moon follow (or a satellite pass) left running after a
// manual turn swings the antenna back minutes later, so the station ends whatever steers the mast as part
// of the turn. Go must not do it first from here: it would wait for that answer, and a STOP pressed
// anywhere during the wait would be older than the turn and not end it. It says that an ARMED pass, still
// waiting for AOS, stays armed; the station's own tests hold both.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import { pushToast } from '../toast'
import { t } from '../i18n'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => ({
  readRotator: vi.fn(async () => 120),
  stopSatTrack: vi.fn(async () => {}),
  pointRotator: vi.fn((..._a: unknown[]) => Promise.resolve()),
}))
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...api,
}))
vi.mock('../toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
}))

const toast = vi.mocked(pushToast)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})
afterEach(cleanup)

const go = (deg: string) => {
  const { container } = render(
    <NeededPanel alerts={[]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onPoint={() => {}} />,
  )
  const button = container.querySelector<HTMLButtonElement>('.np-rotator-go')!
  expect(button.getAttribute('title')).toBe(t('needed.rotator.go.title'))
  fireEvent.change(container.querySelector<HTMLInputElement>('.np-rotator-input')!, { target: { value: deg } })
  fireEvent.click(button)
}

describe('the Needed board rotator Go', () => {
  it('the turn goes at the press, alone, and leaves an armed pass armed', async () => {
    go('90')
    // Not waited for: in the same tick as the click.
    expect(api.pointRotator.mock.calls).toEqual([[90, undefined, true]])
    expect(api.stopSatTrack).not.toHaveBeenCalled()
    await waitFor(() => expect(toast).toHaveBeenCalledWith(t('needed.rotator.pointed', { deg: 90 }), 'success', 2500))
  })

  it('a turn a STOP from somewhere else ended says so', async () => {
    api.pointRotator.mockImplementationOnce(() => Promise.reject('the rotator was stopped'))
    go('90')
    await waitFor(() => expect(toast).toHaveBeenCalledWith('the rotator was stopped', 'error', 4000))
  })
})
