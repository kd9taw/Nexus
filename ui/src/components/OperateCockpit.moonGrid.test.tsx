// @vitest-environment jsdom
//
// THE DX GRID TYPED IN FT'S DOCK REACHES THE MOON PANEL: the cockpit hands the grid on through its frame (`dxGrid` in
// OperateCockpit's frame actions), the panel asks the station for the Moon as that grid sees it, and draws the answer.
// MoonPanel.test.tsx gives the panel a grid itself, so it cannot see a cockpit that stopped handing one over.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { resetBoards } from './ownBoard.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'
import { FT_EME_BOARD } from '../features/widgets/ft/ftBoards'
import { showBoard } from '../features/widgets/boardHost'
import { t } from '../i18n'
import type { AppSnapshot, MoonStatus } from '../types'

const now = Date.now() / 1000
const MOON: MoonStatus = { track: null, azDeg: 123.4, elDeg: 31.2, window: null, dx: null, pass: { start: now - 3600, end: now + 7200, openNow: true }, selfDopplerHz: -424, echoDelayS: 2.519 }

beforeEach(() => {
  resetBoards()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  // The station's answer: a DX end only for the grid it is asked about.
  vi.mocked(api.getMoonStatus).mockImplementation(async (grid) => (grid === 'JN02' ? { ...MOON, dx: { azDeg: 251.2, elDeg: 18.1, dopplerHz: -307 } } : MOON))
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  resetBoards()
})

function cockpit(over: Partial<AppSnapshot['radio']> = {}) {
  const noop = () => {}
  const snap = {
    mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
    qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio: { ...FULL_FT.radio, ...over },
  } as unknown as AppSnapshot
  render(
    <OperateCockpit snap={snap} theme="dark" tier="FT8" bandPlan={[]} roster={<div />} needByCall={new Map()} selectedCall={null} layoutMode="roster"
      panels={panelsWith<OperatePanelId>(OPERATE_PANELS.defaultRemoved ?? [])} active framed onTierChange={noop} onSetFrequency={noop} onSourceChange={noop}
      onTune={noop} onCall={noop} onSetTxLevel={noop} onSetMode={noop} onSetTxEven={noop} onSetTxCycleAuto={noop} onSetTxEnabled={noop} onHaltTx={noop}
      onSetTune={noop} onSetHoldTxFreq={noop} onSelect={noop} onLayoutMode={noop} onLog={noop} onOverrideTx={noop} onFreetext={noop} onResend={noop} />,
  )
}
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => {})
}

it('a DX grid typed in the dock is the one the Moon panel asks for and shows', async () => {
  showBoard('ft', FT_EME_BOARD.id)
  cockpit()
  await settle()
  const panel = () => document.querySelector('.moon-panel')!.textContent!
  expect(panel()).toContain(t('moon.dx.none'))
  fireEvent.change(screen.getByRole('textbox', { name: t('operate.tx.dxGrid.aria') }), { target: { value: 'jn02' } })
  await settle()
  expect(vi.mocked(api.getMoonStatus).mock.lastCall).toEqual(['JN02'])
  expect(panel()).toContain('DX JN02')
  expect(panel()).toMatch(/DX Doppler .307 Hz/)
})

it('and the one the receiver is steered by while Full Doppler is picked, with no Moon panel on the board', async () => {
  const pick = vi.mocked(api.setMoonDoppler)
  cockpit({ moonSteer: { method: 'full', rxHz: -307, dialMhz: 144.119693, state: 'follows' } })
  await settle()
  expect(document.querySelector('.moon-panel')).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: t('operate.tx.dxGrid.aria') }), { target: { value: 'jn02' } })
  await settle()
  expect(pick.mock.calls).toEqual([['full', 'JN02']])
})
