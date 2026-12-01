// FT'S STRIP AND DOCK IN THE FULL LAYOUT, AS A RECORDED TREE — the props and the host the two before-and-after tests
// render (OperateQsoStrip.full.test, FtDock.full.test). It names nothing of the Simple layout, so the same file
// renders on a tree from before Simple's forms existed: that is where the recorded copies were made.
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import type { QsoStatus, RadioStatus, TxAlarm } from '../types'
import type { FtTxMachine } from './useFtTxMachine'

export const RADIO = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
  atu: true, atuSwitchOut: false, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true, txLevel: 0.5,
} as unknown as RadioStatus
export const QSO = { state: 'AwaitReport', dxcall: 'JA1XYZ', dxgrid: 'PM95', rxReport: -12, running: false, cqRunning: false, txNow: 'JA1XYZ KD9TAW R-12', txCount: 2 } as unknown as QsoStatus
export const ALARM: TxAlarm = { id: 7, text: 'High SWR', radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 10, 27, 12, 0, 0) }

/** A Tx machine with fixed answers and a spy on every handler. */
export function machine(over: Partial<FtTxMachine> = {}): FtTxMachine {
  return {
    dxCall: 'JA1XYZ', dxGrid: 'PM95', txWorksNobody: false,
    msgs: { tx1: 'JA1XYZ KD9TAW EN52', tx2: 'JA1XYZ KD9TAW -12', tx3: 'JA1XYZ KD9TAW R-12', tx4: 'JA1XYZ KD9TAW RR73' },
    tx5: '73', tx6: 'CQ KD9TAW EN52', contestCq: null, nextIndex: 2,
    doTx: vi.fn(), handleGenerate: vi.fn(), clearDxAndContact: vi.fn(), handleTx5: vi.fn(), handleTx6: vi.fn(), editDxCall: vi.fn(), setDxGrid: vi.fn(),
    // Tx 6's CQ word picker and the end of a Tx 6 edit (main's dock, beside the Simple forms).
    myCall: 'KD9TAW', cqType: null, pickCqType: vi.fn(), finishTx6Edit: vi.fn(),
    ...over,
  } as unknown as FtTxMachine
}

/** The frame a strip or a dock reads its width class from, round a `<main>` (the strip finds its scroller there). */
export function Framed({ tier, children }: { tier: BoardTier; children: ReactNode }) {
  return (
    <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>(), fold: false }}>
      <main>{children}</main>
    </FrameInfoProvider>
  )
}

/** The handlers of the strip, each a spy. */
export function stripSpies() {
  return {
    onSetMode: vi.fn(), onCallCq: vi.fn(), onResend: vi.fn(), onFreetext: vi.fn(), onSetTxEnabled: vi.fn(), onSetTune: vi.fn(), onAtuTune: vi.fn(),
    onHaltTx: vi.fn(), onSetHoldTxFreq: vi.fn(), onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn(), onSkipTx1: vi.fn(),
  }
}

/** The markup of a rendered tree with what differs from run to run taken out (React's generated ids). */
export function stable(html: string): string {
  return html.replace(/(id|aria-controls|aria-labelledby|aria-describedby|for|list)="[^"]*:r[0-9a-z]+:[^"]*"/g, '$1="ID"').replace(/></g, '>\n<')
}

/** The width classes the recorded copies are made at: one of each Full form family. */
export const FULL_TIERS: readonly BoardTier[] = ['xs', 'sm', 'md', 'lg', 'xl']
