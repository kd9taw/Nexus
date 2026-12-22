// @vitest-environment jsdom
//
// THE CONDITIONS BOARD ON THE SIDE STAGE NAMES THE OPERATOR'S STATION: its map is handed the callsign App lends the
// stage, so that the tag on it reads the call and not the grid. The tag itself is MapView.ownTag.test.tsx.
import { beforeEach, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'

const drawn = vi.hoisted(() => ({ call: null as string | null | undefined }))
vi.mock('./MapView', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  MapView: (p: { myCall?: string }) => {
    drawn.call = p.myCall
    return <div data-testid="map" />
  },
}))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.keys(actual).map((k) => [k, typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]]))
})

import { OwnedDashRail } from './DashRail.testkit'

vi.setConfig({ testTimeout: 15_000 })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.stage.board', 'conditions')
  drawn.call = null
  Object.defineProperty(window, 'innerWidth', { value: 3440, configurable: true })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const stage = () =>
  act(async () => {
    render(<OwnedDashRail section="operate" full myGrid="EN52" myCall="W1ABC" theme="dark" stations={[]} prop={null} needByCall={new Map()} onHide={() => {}} />)
  })

it('the stage beside a cockpit hands its Conditions map the callsign', async () => {
  await stage()
  expect(drawn.call).toBe('W1ABC')
})
