// @vitest-environment jsdom
// ONE FIT PER OPEN MENU, HOWEVER OFTEN IT RE-RENDERS (MenuParts.tsx, `useClearOfStops`).
//
// Radix's popper hands its content a ref composed afresh on every render, so React calls the content's ref with null
// and then with the same node each time an open menu re-renders (on a busy screen, several times a second). The fit
// (menuClear.ts) holds the translate it has put on the menu's wrapper; a fresh fit started on a menu already moved
// took that place for Radix's, wrote the translate away and the menu jumped back over Stop TX until the next frame.
// So the fit follows the NODE: started once as the menu opens, kept through every re-render, let go as it closes.
// jsdom lays nothing out, so what is held here is that lifecycle; where the menu lands is menuClear.test.ts's and the
// real-Chrome probe's (`scripts/browser-probe --desktop menustop`).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import * as RM from '@radix-ui/react-dropdown-menu'

const fits = vi.hoisted(() => ({ started: [] as HTMLElement[], released: [] as HTMLElement[] }))
vi.mock('./menuClear', () => ({
  keepClearOfStops: (el: HTMLElement) => {
    fits.started.push(el)
    return () => fits.released.push(el)
  },
}))

import { MenuContent, MenuRoot } from './MenuParts'

afterEach(() => {
  cleanup()
  fits.started.length = 0
  fits.released.length = 0
})

function Host({ open, tick }: { open: boolean; tick: number }) {
  return (
    <MenuRoot open={open}>
      <RM.Trigger asChild>
        <button type="button">Boards</button>
      </RM.Trigger>
      <RM.Portal>
        <MenuContent className="ui-menu">
          <RM.Item>Edit this board… {tick}</RM.Item>
        </MenuContent>
      </RM.Portal>
    </MenuRoot>
  )
}

describe('the fit that keeps a menu clear of the stop controls', () => {
  it('starts once as the menu opens, holds through its re-renders, and is let go as it closes', async () => {
    const { rerender } = render(<Host open tick={0} />)
    const menu = await screen.findByRole('menu')
    expect(fits.started).toEqual([menu])
    for (let tick = 1; tick <= 5; tick++) rerender(<Host open tick={tick} />)
    await Promise.resolve()
    expect(screen.getByRole('menu')).toBe(menu)
    expect(fits.started, 'a re-render of the open menu started a fresh fit').toEqual([menu])
    expect(fits.released, 'a re-render of the open menu let its fit go').toEqual([])
    rerender(<Host open={false} tick={6} />)
    await Promise.resolve()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(fits.released, 'let go once, the node it held').toEqual([menu])
  })
})
