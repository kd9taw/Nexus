// @vitest-environment jsdom
//
// THE QUIET LINE IN A PANEL ASKS; THE WINDOW OPENS (components/ContestSoon). The Contests panel may stand on any
// board, and the contest setup writes the station's settings and enters a contest, so the panel's line never
// holds the setup: its button asks the window's host, and where no host is mounted there is no button.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const soon = vi.hoisted(() => ({ start: 0 }))
vi.mock('../api', () => ({
  contestWindows: vi.fn(async () => [{ id: 'nyqp', startUnix: soon.start, endUnix: soon.start + 86_400 }]),
  getSnapshot: vi.fn(async () => ({ fieldDay: null })),
}))

import { ContestSoonLine, __resetContestSetupAskForTests, useContestSetupAsk } from './ContestSoon'

afterEach(() => {
  cleanup()
  __resetContestSetupAskForTests()
})

/** A window's host, as components/ContestSetupWizard `ContestSetupHost` is one: it says what was asked for. */
function Host() {
  const [event, done] = useContestSetupAsk()
  return event ? (
    <div role="dialog" aria-label={`setup for ${event}`}>
      <button type="button" onClick={done}>
        close
      </button>
    </div>
  ) : null
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => {})
}

describe('the quiet line in a panel', () => {
  it('with no window host it is words alone: never a button that does nothing', async () => {
    soon.start = Math.floor(Date.now() / 1000) + 3 * 86_400
    render(<ContestSoonLine />)
    await settle()
    expect(document.querySelector('.contest-soon')!.textContent).toMatch(/^New York QSO Party this weekend/)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('with a host its button asks, the host opens on that contest, and closing ends the ask', async () => {
    soon.start = Math.floor(Date.now() / 1000) + 3 * 86_400
    render(
      <>
        <ContestSoonLine />
        <Host />
      </>,
    )
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Set up…' }))
    expect(screen.getByRole('dialog', { name: 'setup for nyqp' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a screen that owns the setup is handed the contest instead, and the window is not asked', async () => {
    soon.start = Math.floor(Date.now() / 1000) + 3 * 86_400
    const onSetUp = vi.fn()
    render(
      <>
        <ContestSoonLine onSetUp={onSetUp} />
        <Host />
      </>,
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Set up…' }))
    expect(onSetUp).toHaveBeenCalledWith('nyqp')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the panel\'s module does not import the setup or the settings seam', () => {
    const text = readFileSync(resolve(process.cwd(), 'src/components/ContestSoon.tsx'), 'utf8')
    const imports = [...text.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
    expect(imports.sort()).toEqual(['../api', '../fdEvent', '../features/contestTable', '../features/zoneTime', '../i18n', 'react'])
  })
})
