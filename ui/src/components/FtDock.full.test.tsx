// @vitest-environment jsdom
//
// FT'S DOCK IN THE FULL LAYOUT IS THE TREE IT WAS BEFORE THE SIMPLE LAYOUT HAD FORMS OF ITS OWN: the same elements in
// the same order. Rendered in Full at every width class and compared with a copy RECORDED ON THE TREE BEFORE those
// forms were added (components/__fixtures__/ft-dock-full-*.html). The recorded copies are never rewritten by a run.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { FtDock } from './FtDock'
import { FULL_TIERS, Framed, QSO, machine, stable } from './ftFull.fixture.testkit'

vi.mock('../api', () => ({ openQrzPage: vi.fn(async () => ({})) }))

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
})

describe('the Full dock is the recorded tree, at every width class', () => {
  it.each(FULL_TIERS)('%s: a contact in progress, Tx3 armed, two contacts waiting', async (tier) => {
    const { container } = render(
      <Framed tier={tier}>
        <FtDock tx={machine()} qso={QSO} qsoMacros={['TU 73']} meters={<div className="meters">bars</div>} power={<div className="power">drive</div>} metersTemps onLog={() => {}} logWaiting={2} lookup={<span>W9XYZ · WI</span>} />
      </Framed>,
    )
    await expect(stable(container.innerHTML)).toMatchFileSnapshot(`./__fixtures__/ft-dock-full-${tier}.html`)
  })

  it.each(FULL_TIERS)('%s: no station, a contest’s CQ in Tx6, nothing to log', async (tier) => {
    const { container } = render(
      <Framed tier={tier}>
        <FtDock tx={machine({ dxCall: '', dxGrid: '', contestCq: 'CQ FD KD9TAW EN52', nextIndex: 5 } as never)} qso={null} qsoMacros={[]} />
      </Framed>,
    )
    await expect(stable(container.innerHTML)).toMatchFileSnapshot(`./__fixtures__/ft-dock-full-empty-${tier}.html`)
  })
})
