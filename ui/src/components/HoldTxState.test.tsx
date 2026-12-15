// @vitest-environment jsdom
//
// HOLD TX SAYS WHETHER IT IS ON (#671). All three places that draw it (FT's strip, the strip under the other cockpits'
// scope, the second row on the screens without a cockpit) once read "Hold Tx" either way and changed only their shade.
// Now the words carry the state, as ATU / ATU ON do, in every language:
//   · off: the plain label; on: the same label with the state after it;
//   · the accessible name is the plain label either way, and `aria-pressed` carries the state;
//   · a click sends what it always sent: the other state, once;
//   · in the strips both faces are always in the button, one seen, so it is its wider face's width in both states. The
//     row's button has a floor instead (shell/shell-sheet.test.ts); the widths are real Chrome's to hold
//     (`scripts/browser-probe --desktop shell`, `ftline` and `stripfit`).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { setLocale, t } from '../i18n'
import { ChromeBars, QUIET_RADIO } from '../shell/chrome.testkit'
import { CockpitTxStrip } from './CockpitTxStrip'
import { OperateQsoStrip } from './OperateQsoStrip'
import type { RadioStatus } from '../types'

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
afterEach(() => { cleanup(); setLocale('en') })

const noop = () => {}
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant'] as const
const radio = (holdTxFreq: boolean) => ({ ...QUIET_RADIO, txAllowed: true, holdTxFreq }) as unknown as RadioStatus

const PLACES = {
  'FT’s strip': {
    label: () => t('operate.strip.holdTx.label'),
    draw: (on: boolean, send: (on: boolean) => void) => (
      <OperateQsoStrip qso={null} radio={radio(on)} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onLog={noop}
        onSetTxEnabled={noop} onSetTune={noop} onAtuTune={noop} onHaltTx={noop} onSetHoldTxFreq={send} skipTx1={false} nextSlotSec={7} />
    ),
  },
  'the other cockpits’ strip': {
    label: () => t('topbar.holdTx.label'),
    draw: (on: boolean, send: (on: boolean) => void) => (
      <CockpitTxStrip radio={radio(on)} onSetTxEnabled={noop} onTune={noop} onStopTx={noop} hold={{ on, onChange: send }} />
    ),
  },
  'the row without a cockpit': {
    label: () => t('topbar.holdTx.label'),
    draw: (on: boolean, send: (on: boolean) => void) => <ChromeBars view="logbook" radio={radio(on)} onSetHoldTxFreq={send} />,
  },
}

function hold(place: keyof typeof PLACES, on: boolean) {
  const send = vi.fn()
  const { container } = render(PLACES[place].draw(on, send))
  const all = container.querySelectorAll<HTMLButtonElement>('button.op-btn.hold')
  expect(all.length, `${place}: one Hold Tx`).toBe(1)
  const b = all[0]
  const faces = [...b.querySelectorAll('[class$="-face"]')]
  return {
    b, send, faces: faces.map((f) => f.textContent),
    /** What is seen: the face shown, or the whole of a button with no faces. */
    seen: faces.length ? faces.filter((f) => f.hasAttribute('data-shown')).map((f) => f.textContent).join('|') : b.textContent,
  }
}

describe.each(Object.keys(PLACES) as (keyof typeof PLACES)[])('%s', (place) => {
  it('reads "Hold Tx" when off and "Hold Tx ON" when on', () => {
    expect(hold(place, false).seen).toBe('Hold Tx')
    cleanup()
    expect(hold(place, true).seen).toBe('Hold Tx ON')
  })

  it.each(LOCALES)('%s: the plain label when off, the label and the state when on', (loc) => {
    setLocale(loc)
    const label = PLACES[place].label()
    expect(hold(place, false).seen).toBe(label)
    cleanup()
    const on = hold(place, true).seen!
    expect(on.startsWith(`${label} `), `${on}: the label first`).toBe(true)
    expect(on.length).toBeGreaterThan(label.length + 1)
  })

  it.each(LOCALES)('%s: named by the plain label in both states, and pressed only when on', (loc) => {
    setLocale(loc)
    for (const on of [false, true]) {
      const { b } = hold(place, on)
      expect(b.getAttribute('aria-label') ?? b.textContent).toBe(PLACES[place].label())
      expect(b.getAttribute('aria-pressed')).toBe(String(on))
      cleanup()
    }
  })

  it('a click sends the other state, once', () => {
    for (const on of [false, true]) {
      const { b, send } = hold(place, on)
      fireEvent.click(b)
      expect(send.mock.calls).toEqual([[!on]])
      cleanup()
    }
  })
})

describe('the two strips hold one width', () => {
  it.each(['FT’s strip', 'the other cockpits’ strip'] as const)('%s: both faces are in the button in both states', (place) => {
    for (const on of [false, true]) {
      expect(hold(place, on).faces).toEqual(['Hold Tx', 'Hold Tx ON'])
      cleanup()
    }
  })
})
