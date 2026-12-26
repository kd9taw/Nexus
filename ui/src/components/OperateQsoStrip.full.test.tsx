// @vitest-environment jsdom
//
// FT'S TRANSMIT STRIP IN THE FULL LAYOUT IS THE TREE IT WAS BEFORE THE SIMPLE LAYOUT HAD FORMS OF ITS OWN. The strip is
// rendered in Full at every width class, with every cell fed, and its markup is compared with a copy RECORDED ON THE
// TREE BEFORE those forms were added (components/__fixtures__/ft-strip-full-*.html). A Full render that gains or
// loses an element, an attribute, a class or an order fails here. The recorded copies are never rewritten by a run.
// Recorded again once since, for the whole callsign (#750): the short state's three stacked words, the count's kept room and
// the ruler's marks; nothing else in them changed.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { ALARM, FULL_TIERS, Framed, QSO, RADIO, stable, stripSpies } from './ftFull.fixture.testkit'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { dismissTxAlarm: ok, requestWindowAttention: ok }
})

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

function strip(over: Record<string, unknown> = {}) {
  return (
    <OperateQsoStrip
      qso={QSO}
      radio={RADIO}
      {...stripSpies()}
      skipTx1={false}
      nextSlotSec={7}
      logWaiting={0}
      rotor={<div className="rotor-strip">rotor</div>}
      telemetry={<div className="meters">bars</div>}
      power={<div className="power">drive</div>}
      {...over}
    />
  )
}

describe('the Full strip is the recorded tree, at every width class', () => {
  it.each(FULL_TIERS)('%s: a contact in progress, every cell fed', async (tier) => {
    const { container } = render(<Framed tier={tier}>{strip()}</Framed>)
    await expect(stable(container.innerHTML)).toMatchFileSnapshot(`./__fixtures__/ft-strip-full-${tier}.html`)
  })

  it.each(FULL_TIERS)('%s: an alarm standing, the dock drawing the meters', async (tier) => {
    const { container } = render(<Framed tier={tier}>{strip({ alarms: [ALARM], metersInDock: true, qso: null })}</Framed>)
    await expect(stable(container.innerHTML)).toMatchFileSnapshot(`./__fixtures__/ft-strip-full-alarm-${tier}.html`)
  })
})
