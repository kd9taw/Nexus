// @vitest-environment jsdom
//
// THE STOP LINE ON TEMPO (the `chat` screen). Tempo has no ⊞ vocabulary, so the sweeps of stop-line.test.tsx never
// rendered it: this is its case. Its stops — Stop TX (the halt) and Tune (it stops the carrier it started) — must be on
// screen, enabled as the radio allows, and outside every pane (the conversation, the stations, band activity), so no
// pane's absence can take one away.
//   · TODAY'S SCREEN: the header's transmit strip and the conversation pane, with no station picked (the launchpad) and
//     with one.
//   · IN ITS BOARD FRAME (TempoFrame): the same stops in the frame's strip, with every widget of the board hidden singly
//     and all at once.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, within } from '@testing-library/react'
import { TempoHeader } from './TempoHeader'
import { Conversation } from './Conversation'
import { TempoFrame } from './TempoFrame'
import { TEMPO_BOARD } from '../features/widgets/digital/digitalBoards'
import { snap } from './stop-line.testkit'
import { requiredOn, resetBoards, showEmptyOwnBoard } from './ownBoard.testkit'
import type { Settings } from '../types'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

afterEach(cleanup)

const STOPS: [string, RegExp][] = [
  ['Stop TX', /^stop tx$/i],
  ['Tune', /^tune$|^tuning…$/i],
]
const MACROS = { qso: ['RR73', '73'], chat: ['TNX', '73'], band: ['QRZ?', '73 to all'] } as unknown as Settings['macros']
const tempoSnap = { ...snap, chatCq: 'off' } as never

function header() {
  return (
    <TempoHeader
      snap={tempoSnap}
      tier="TempoFast"
      onTierChange={() => {}}
      bandPlan={[]}
      onSetFrequency={() => {}}
      onSetTxLevel={() => {}}
      onToggleCqRun={() => {}}
      onResumeCqRun={() => {}}
      onSetTxEnabled={() => {}}
      onSetTune={() => {}}
      onAtuTune={() => {}}
      onHaltTx={() => {}}
      onSetHoldTxFreq={() => {}}
    />
  )
}
function conversation(peer: string | null) {
  return (
    <Conversation
      conversation={null}
      peer={peer}
      radio={snap.radio}
      mode={'chat' as never}
      fieldDay={null}
      macros={MACROS}
      onSend={() => {}}
      onResend={() => {}}
      onBroadcast={() => {}}
      onCallCq={() => {}}
      beaconOn={false}
      onToggleBeacon={() => {}}
      mycall="KD9TAW"
      mygrid="EN52"
      onToggleRoam={() => {}}
      onRoamSettings={() => {}}
    />
  )
}

/** Every stop on screen, enabled, and in no pane. */
function holdsTheLine(where: string) {
  for (const [label, name] of STOPS) {
    const found = screen.queryAllByRole('button', { name })
    expect(found.length, `${where}: "${label}" is not on screen`).toBeGreaterThan(0)
    expect(found.some((b) => !(b as HTMLButtonElement).disabled), `${where}: "${label}" is disabled`).toBe(true)
    for (const b of found) expect(b.closest('.conversation, .pane-frame, .board-canvas'), `${where}: "${label}" stands inside a pane`).toBeNull()
  }
}

describe('THE STOP LINE ON TEMPO', () => {
  it.each([
    ['no station picked (the launchpad)', null],
    ['a station picked', 'W1ABC'],
    ['the band feed', '*'],
  ])('today’s screen, %s: Stop TX and Tune in the header’s strip, outside the conversation', (_name, peer) => {
    render(
      <main>
        {header()}
        {conversation(peer)}
      </main>,
    )
    holdsTheLine(`Tempo, ${_name}`)
    // Stop TX is the strip's, and carries the stop layer's marker.
    const stop = within(document.querySelector('.cockpit-txstrip')!).getByRole('button', { name: /^stop tx$/i })
    expect(stop.getAttribute('data-stop-control')).toBe('stop-tx')
  })

  const WIDGETS = [...new Set([...Object.values(TEMPO_BOARD.layouts), ...Object.values(TEMPO_BOARD.head ?? {})].flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? []))]
  const frame = (peer: string | null, hide: string[]) => (
    <TempoFrame
      snap={tempoSnap}
      active
      tier="TempoFast"
      onTierChange={() => {}}
      bandPlan={[]}
      onSetFrequency={() => {}}
      onSetTxLevel={() => {}}
      onToggleCqRun={() => {}}
      onResumeCqRun={() => {}}
      onSetTxEnabled={() => {}}
      onSetTune={() => {}}
      onAtuTune={() => {}}
      onHaltTx={() => {}}
      onSetHoldTxFreq={() => {}}
      conversation={null}
      peer={peer}
      macros={MACROS}
      onSend={() => {}}
      onBroadcast={() => {}}
      onCallCq={() => {}}
      beaconOn={false}
      onToggleBeacon={() => {}}
      onToggleRoam={() => {}}
      onRoamSettings={() => {}}
      waterfall={<div className="waterfall-wrap" />}
      stations={<aside className="station-list panel" />}
      bandActivity={<aside className="right-rail panel" />}
      hide={hide}
    />
  )
  it('the sweep reads a real board: it holds every widget of Tempo’s board', () => {
    expect(WIDGETS.sort()).toEqual(['radioLine', 'tempoBandActivity', 'tempoConversation', 'tempoStations', 'waterfall'])
  })
  it('on a board of the operator’s own with EVERY widget taken off it: Stop TX and Tune in the frame’s strip, as on the factory board', () => {
    resetBoards()
    showEmptyOwnBoard('tempo')
    for (const peer of [null, 'W1ABC']) {
      render(frame(peer, []))
      expect([...document.querySelectorAll<HTMLElement>('main.board-frame[data-frame="tempo"] .board-widget')].map((w) => w.dataset.widget), 'the board on screen is not the emptiest one').toEqual(requiredOn('tempo'))
      holdsTheLine(`Tempo's frame on an empty board of the operator's own, ${peer ?? 'launchpad'}`)
      expect(document.querySelector('main.board-frame[data-frame="tempo"] > .cockpit-txstrip .op-btn.stop')).not.toBeNull()
      expect(document.querySelector('main.board-frame[data-frame="tempo"] > .cockpit-txdock'), 'the dock went with the board').not.toBeNull()
      cleanup()
    }
    resetBoards()
  })
  it.each([[[]] as [string[]], ...WIDGETS.map((w) => [[w]] as [string[]]), [WIDGETS]])('in its board frame, with %j hidden: Stop TX and Tune in the frame’s strip', (hide) => {
    for (const peer of [null, 'W1ABC']) {
      render(frame(peer, hide))
      holdsTheLine(`Tempo's frame, ${peer ?? 'launchpad'}, ${hide.join('+') || 'nothing'} hidden`)
      expect(document.querySelector('main.board-frame[data-frame="tempo"] > .cockpit-txstrip .op-btn.stop')).not.toBeNull()
      cleanup()
    }
  })
})
