// @vitest-environment jsdom
//
// HIDING THE VOICE KEYER IS A STOP, AND THE OPERATOR IS TOLD BOTH HALVES OF IT FIRST.
//
// SINCE THE BOARD FRAMES THE KEYER IS NOT A PANE. It is the Phone frame's dock, folded to one button and
// opened again by a key of the dock's own (features/keyerFold); it has no id in Phone's pane vocabulary,
// so no pane's tick, no ⊞ Undo and no arrangement can hide it. "Hiding" below is FOLDING: the two doors
// that fold it are the dock's fold button and the ⊞ Panels entry kept for it, and each still unmounts the
// keyer, which is the teardown this file has always watched at the wire. What changed is the count of
// doors (⊞ Undo is not one any more, and that is pinned), not what a door does or what it says first.
// The history below is the rule as it was argued while the keyer was a pane; the practice it computes
// holds for the fold unchanged.
//
// THIS FILE COMPUTES THE PRACTICE, NOT THE RULE. THE STOP LINE (features/panelState.ts) is
// the rule and it is one sentence: the operator must never be unable to stop a transmission —
// mechanically, in every cockpit at least one control that stops one renders OUTSIDE every
// ⊞-removable pane. That rule says nothing about this pane. The voice keyer transmits AND
// hosts a ■ Stop of its own, and neither fact bears on whether it may be hidden: Stop TX,
// Tune and PTT are not panels, so the menu cannot reach the operator's last resort whatever
// he ticks, and the keyer's own Stop is a convenience that may go away with it. FOUR earlier
// wordings turned on one of those two facts; all four were falsified (see panelState.ts for
// each and the shipped code that killed it).
//
// What IS true, and what this file pins, is THE PRACTICE: a hide that ENDS something already
// in flight should say so before the tick, because a stop the operator did not ask for reads
// as a dropout. Courtesy, not safety — but courtesy worth computing, because a warning that
// goes missing is invisible and one that cries wolf trains the operator to ignore the next.
// Two properties at the real site:
//   (1) the keyer's hide really does end things — unmounting it with a message it started
//       still playing calls stopVoice (and with nothing playing sends nothing: on a computer
//       driving a station, stopVoice is a Stop of everything there), and it also cancels a
//       recording in progress;
//   (2) its ⊞ entry says so before the tick, and an entry whose hide ends nothing does not.
//
// (1) is why the suite renders the REAL VoiceKeyer (every other Phone suite stubs it)
// inside the REAL cockpit and hides it through the panel record the ⊞ menu writes. A test
// against a stub would prove the pane disappears and nothing about the transmitter.
//
// (2) used to be an assertion about ONE id, which is recitation dressed as enforcement: a
// second such pane would have shipped noteless. It is computed here instead, and the two
// properties are wired to each other — the suite drives EVERY id in the Phone vocabulary
// through the hide path, watches which ones fire a stop at the wire, and requires exactly
// those to carry a note. No declaration list to keep in step: an id that stops something on
// hide and says nothing fails, and so does a scare note on an id that stops nothing. The
// five Phone panes whose hides end nothing must carry no warning, and that is asserted too.
//
// The keyer's hide fires TWO teardowns, and they are different acts. stopVoice ends a
// message — the one the note was written for. cancelVoiceRecording DISCARDS a capture in
// progress, which is destruction, not safety, and is not implied by "hide a pane". It is
// named in the note before the tick and announced by a toast when it happens; both are
// pinned below.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { PhoneCockpit, VOICE_KEYER_STOPS_ON_HIDE } from './PhoneCockpit'
import type { AppSnapshot } from '../types'
import { BOX_IDS, PHONE_PANELS, PHONE_PANEL_IDS, usePanelLayout } from '../features/panelState'
import type { PanelLayoutApi, PhonePanelId } from '../features/panelState'
import type { BoxSource } from './panes/CockpitBox'

// THE BUDGET (2026-10-08). The Phone cockpit renders for real here, and the WIRE case's time scales with the CPU it
// gets: 0.85–1.0 s alone on a quiet box, but past vitest's 5 s default twice in full-suite runs at a load of 20–30.
// Raised 2026-10-09: on one core it takes 1.64 s and 1.20 s (two runs), all of it CPU work (4.63 s at a third of a
// CPU), and a loaded full suite on this box has run cases up to 20 times slower than one core, 24 s for this one.
// 30 s holds that; a test that hangs still fails, after 30 s.
vi.setConfig({ testTimeout: 30_000 })

// vi.hoisted, not a bare const: the vi.mock factory below is hoisted above every
// top-level binding, so a plain const would be in its temporal dead zone when it runs.
// These are the WIRE calls that end or destroy something — the sweep below treats a hide
// that touches any of them as a hide with a consequence.
const { stopVoice, playVoiceMessage, cancelVoiceRecording, startVoiceRecording, pushToast } =
  vi.hoisted(() => ({
    stopVoice: vi.fn(async () => ({})),
    playVoiceMessage: vi.fn(async () => ({})),
    cancelVoiceRecording: vi.fn(async () => ({})),
    startVoiceRecording: vi.fn(async () => ({})),
    pushToast: vi.fn(),
  }))

vi.mock('../api', () => ({
  // The Phone cockpit reads the FM repeater shift from Settings — it is the only surface
  // that carries it, and the transmit contract will not state a frequency without it.
  getSettings: vi.fn(async () => ({})),
  setPtt: vi.fn(async () => {}),
  setRfPower: vi.fn(async () => {}),
  setMicGain: vi.fn(async () => {}),
  setNrLevel: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  startQsoRecording: vi.fn(async () => ({})),
  stopQsoRecording: vi.fn(async () => ({})),
  setTune: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  setSplit: vi.fn(async () => ({})),
  setRigFunc: vi.fn(async () => ({})),
  setSidebandOverride: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
  // The voice keyer's own wire. `stopVoice` and `cancelVoiceRecording` are the two under
  // test — the sweep below asks the wire, not the component, what a hide did.
  getVoiceMessages: vi.fn(async () => [{ slot: 1, label: 'CQ', file: '/tmp/cq.wav' }]),
  playVoiceMessage,
  stopVoice,
  startVoiceRecording,
  stopVoiceRecording: vi.fn(async () => []),
  cancelVoiceRecording,
  clearVoiceMessage: vi.fn(async () => []),
  importVoiceMessage: vi.fn(async () => []),
  // The Stats pane (shown here) asks about a call that stands in the log line; the question never answers.
  getCallStats: vi.fn(() => new Promise(() => {})),
}))
vi.mock('../toast', () => ({
  pushToast,
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))

// The header is stubbed down to the one thing under test — it hosts the ⊞ menu, which the
// cockpit hands it as `actions`.
vi.mock('./CockpitHeader', () => ({
  CockpitHeader: ({ actions }: { actions?: unknown }) => (
    <header className="cockpit-header">{actions as never}</header>
  ),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
// A box's body is a Conditions box: it reaches the Conditions feeds and never the voice wires this
// file watches, so it is stubbed; the boxes themselves — their frames and their ✕ — are real, and on
// screen in every view below, so each box's hide is a real one.
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

/** What App lends the boxes on the desktop (any pane in any area, 2026-10-07). */
const BOX_SOURCE: BoxSource = { myGrid: 'EN52', myCall: '', theme: 'dark', stations: [], prop: null, needByCall: new Map() }
const isBox = (id: string) => (BOX_IDS as readonly string[]).includes(id)
/** The ⊞ menu's entries: the vocabulary without its boxes, which come and go through ⊞ Arrange's
 *  "+ Add a box" and their own ✕, and THE KEYER'S FOLD, which is the dock's entry and no pane's: it stands
 *  where the keyer's entry always stood, after Band Activity. */
const KEYER = 'the voice keyer’s fold' as const
const PANE_MENU_IDS = PHONE_PANEL_IDS.filter((id) => !isBox(id))
const MENU_IDS: Array<PhonePanelId | typeof KEYER> = [
  ...PANE_MENU_IDS.slice(0, PANE_MENU_IDS.indexOf('bandActivity') + 1),
  KEYER,
  ...PANE_MENU_IDS.slice(PANE_MENU_IDS.indexOf('bandActivity') + 1),
]
// VoiceKeyer is deliberately NOT mocked — its unmount cleanup is the behaviour under test.

afterEach(() => {
  // cleanup() BEFORE the clears, and that ordering is load-bearing: unmounting the tree runs
  // the keyer's own teardown, so clearing first left a stopVoice call from THIS test sitting
  // in the counter for the next one. Any case that ended with the keyer still mounted was
  // handing its successor a phantom stop.
  cleanup()
  stopVoice.mockClear()
  playVoiceMessage.mockClear()
  cancelVoiceRecording.mockClear()
  cancelVoiceRecording.mockImplementation(async () => ({}))
  startVoiceRecording.mockClear()
  pushToast.mockClear()
  // The cases driven by the real panel record persist through localStorage; without this
  // each one would start from the previous one's layout.
  localStorage.clear()
})

function makeSnap(voicePlaying = false, transmitting = false): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    radio: {
      dialMhz: 14.2,
      band: '20m',
      catOk: true,
      sideband: 'USB',
      sidebandOverride: null,
      rigMode: 'USB',
      transmitting,
      voicePlaying,
      txEnabled: true,
      txAllowed: true,
      qsoRecording: false,
      rfPower: null,
      micGain: null,
      nrLevel: 0.3,
      agc: 'fast',
      nb: true,
      nr: true,
      notch: null,
      comp: null,
      vox: null,
      filterWidthHz: null,
      splitTxMhz: null,
      smeterDb: null,
      rxLevel: 0,
      phoneSegLo: null,
      phoneSegHi: null,
    },
  } as unknown as AppSnapshot
}

function fakePanels(removed: PhonePanelId[] = []): PanelLayoutApi<PhonePanelId> {
  return {
    layout: { v: 1, state: {}, share: {} },
    stateOf: (id) => (removed.includes(id) ? 'removed' : 'docked'),
    setPanelState: () => {},
    shareOf: () => 1,
    setShare: () => {},
    setShares: () => {},
    undo: () => {},
    canUndo: false,
    undoRemoves: [],
    reset: () => {},
  }
}

const view = (removed: PhonePanelId[] = [], voicePlaying = false) => (
  <PhoneCockpit
    snap={makeSnap(voicePlaying)}
    theme="dark"
    onWorkSpot={() => {}}
    spots={[]}
    panels={fakePanels(removed)}
    boxes={BOX_SOURCE}
  />
)

/**
 * The cockpit driven by the REAL panel record — `usePanelLayout(PHONE_PANELS)`, exactly as
 * App builds it. The fake above cannot serve for the ⊞ menu's own buttons: Undo and Reset
 * are history operations, and a stub with `undo: () => {}` makes every claim about them
 * vacuous. Storage is per-test (cleared in afterEach), so each case starts at stock.
 */
function LivePanels({
  voicePlaying = false,
  transmitting = false,
}: {
  voicePlaying?: boolean
  transmitting?: boolean
}) {
  const panels = usePanelLayout(PHONE_PANELS)
  return (
    <PhoneCockpit
      snap={makeSnap(voicePlaying, transmitting)}
      theme="dark"
      onWorkSpot={() => {}}
      spots={[]}
      panels={panels}
    />
  )
}

/** Play the keyer's F1 through its own slot button: a message in flight, which is what a hide
 *  of the keyer ends. */
async function playF1() {
  const slot = document.querySelector<HTMLButtonElement>('[data-pane="voiceKeyer"] .vk-play')
  expect(slot, 'precondition: the keyer shows F1').not.toBeNull()
  await act(async () => {
    fireEvent.click(slot!)
  })
  expect(playVoiceMessage, 'precondition: F1 is playing').toHaveBeenCalledWith(1)
}

/** Open ⊞ Panels (idempotent — the trigger TOGGLES) and return the popover. */
function openMenu() {
  const btn = screen.getByRole('button', { name: /Panels/ })
  if (btn.getAttribute('aria-expanded') !== 'true') fireEvent.click(btn)
  return screen.getByRole('group', { name: /panels on this screen/i })
}

/** The text a control's aria-describedby resolves to, or '' when it has none. */
function descriptionOf(el: Element): string {
  const id = el.getAttribute('aria-describedby')
  return id ? (document.getElementById(id)?.textContent ?? '') : ''
}

/** Tick or untick one entry by its label, through the real checkbox. */
function toggle(label: RegExp, on: boolean) {
  const box = within(openMenu()).getByRole('checkbox', { name: label }) as HTMLInputElement
  fireEvent.click(box)
  expect(box.checked).toBe(on)
}

describe('hiding the Phone voice keyer', () => {
  it('aborts the message in flight — the hide calls stopVoice, it does not leave you keyed', async () => {
    const r = render(view())
    await act(async () => {})
    // The real keyer is mounted (its slot grid rendered from the stubbed engine list).
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk')).not.toBeNull()
    await playF1()
    expect(stopVoice).not.toHaveBeenCalled()

    // The operator unticks Voice Keyer: the keyer goes, and the transmission goes with it.
    // Not the safety argument — Stop TX and PTT are still there either way — but the
    // behaviour the ⊞ note promises, and the reason the note has to exist at all.
    void r
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"]')).toBeNull()
    expect(stopVoice, 'hiding the keyer did not abort playback — it stranded it').toHaveBeenCalled()

    // …and the way to stop a transmission the keyer did not start is exactly where it was.
    expect(document.querySelector('.cockpit-txdock .ph-ptt')).not.toBeNull()
  })

  it('hiding any OTHER panel leaves the keyer transmitting undisturbed', async () => {
    // The converse, and the reason the fiber-stability tests exist: a menu interaction
    // that merely reflows the region must not fire the keyer's cleanup. Only its own
    // entry may stop it.
    const r = render(view())
    await act(async () => {})
    r.rerender(view(['receiver']))
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk')).not.toBeNull()
    expect(stopVoice, 'an unrelated ⊞ toggle aborted the voice keyer').not.toHaveBeenCalled()
  })

  it('the ⊞ entry says what unticking it will do, before the operator unticks it', async () => {
    render(view())
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /Panels/ }))
    const box = screen.getByRole('checkbox', { name: /Voice Keyer/ }) as HTMLInputElement
    expect(box.checked).toBe(true)
    // Checkable (it is not an unavailable entry) and described by the consequence.
    expect(box.getAttribute('aria-disabled')).toBeNull()
    const whyId = box.getAttribute('aria-describedby')
    expect(whyId, 'the Voice Keyer entry carries no note').not.toBeNull()
    expect(document.getElementById(whyId!)?.textContent).toBe(VOICE_KEYER_STOPS_ON_HIDE)
  })

  it('the note names the RECORDING it destroys, not only the message it stops', async () => {
    // Two different acts ride on one tick and the note has to carry both. Stopping a
    // message is the one the note was written for; discarding a capture in progress is
    // destruction, and it was not part of that argument. Word-level, because "it says
    // something" is not the property — the operator has to be able to learn THIS from it.
    expect(VOICE_KEYER_STOPS_ON_HIDE).toMatch(/stops? a voice message/i)
    expect(
      VOICE_KEYER_STOPS_ON_HIDE,
      'the note promises a stop and does not mention that a recording is thrown away',
    ).toMatch(/recording/i)
  })

  it('says so when it actually discards the recording, not only in a menu he may never open', async () => {
    // The note is consent at the point of decision, and walking off the Phone screen reaches
    // the same teardown without passing a menu at all. So the discard announces itself too.
    // Red at the real site by dropping the pushToast from VoiceKeyer's cleanup: "the
    // recording was binned in silence".
    const r = render(view())
    await act(async () => {})
    // Start a recording in slot 1 the way the operator does — the ● button on the slot.
    // Matched on the title's opening rather than the whole string: since the 2026-08-04
    // density pass that title also carries the input-device warning the `.vk-note` paragraph
    // used to hold (PhoneCockpit.density.test.tsx owns that sentence). Slot 1 is this
    // fixture's only slot and it HAS a file, so the ● tool is the only Record here.
    fireEvent.click(screen.getByTitle(/^Record F1\./))
    await act(async () => {})
    expect(startVoiceRecording, 'the harness never started a recording').toHaveBeenCalled()

    void r
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    expect(cancelVoiceRecording, 'the recorder was left running behind a closed pane').toHaveBeenCalled()
    const said = pushToast.mock.calls.map((c) => String(c[0])).join(' | ')
    expect(said, 'the recording was binned in silence').toMatch(/discard/i)
    expect(said).toMatch(/F1/)
  })

  it('the over it aborts is announced too, not only the recording it bins', async () => {
    // The argument that made the discard speak up ("a stop the operator did not ask for is
    // indistinguishable from a dropout") applies at least as hard to a transmission cut
    // short, and that one used to end in silence. The keyer knows a message is on the air
    // from two things at once: it started one, and the station says a voice message is
    // playing (`radio.voicePlaying`) — so drive both.
    // Red at the real site by deleting the pushToast from VoiceKeyer's cleanup.
    const r = render(<LivePanels />)
    await act(async () => {})
    fireEvent.click(screen.getByTitle('Play F1 (CQ)'))
    await act(async () => {})
    // The station plays it — the snapshot lags the send by a poll, which is why the pane waits.
    r.rerender(<LivePanels voicePlaying />)
    await act(async () => {})

    toggle(/Voice Keyer/, false)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"]')).toBeNull()
    const said = pushToast.mock.calls.map((c) => String(c[0])).join(' | ')
    expect(said, 'the over was cut off in silence').toMatch(/on the air/i)
    expect(said).toMatch(/F1/)
  })

  it('an FT over on the air is not a voice over: it says nothing of one', async () => {
    // `radio.transmitting` is the FT slot path's flag and never a voice message's: the cockpit
    // hands the keyer `radio.voicePlaying`, so a slot over alone announces nothing.
    const r = render(<LivePanels />)
    await act(async () => {})
    fireEvent.click(screen.getByTitle('Play F1 (CQ)'))
    await act(async () => {})
    r.rerender(<LivePanels transmitting />)
    await act(async () => {})
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    expect(stopVoice, 'not known to have ended, so it is stopped').toHaveBeenCalledTimes(1)
    const said = pushToast.mock.calls.map((c) => String(c[0])).join(' | ')
    expect(said, 'an FT over was announced as the voice over').not.toMatch(/on the air/i)
  })

  it('says nothing about an over when the rig was never keyed', async () => {
    // The converse, and the reason the toast reads two signals rather than one: a message
    // the engine refused (no privileges, TX not allowed) leaves the pane's own "I started
    // one" flag set with nothing ever on the air. A notice about a transmission that never
    // happened teaches the operator to ignore the next one.
    render(<LivePanels />)
    await act(async () => {})
    fireEvent.click(screen.getByTitle('Play F1 (CQ)'))
    await act(async () => {})
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    const said = pushToast.mock.calls.map((c) => String(c[0])).join(' | ')
    expect(said, 'claimed to have stopped an over that never keyed').not.toMatch(/on the air/i)
  })

  it('a cancel the backend REFUSED does not report the take as discarded', async () => {
    // The discard toast was unconditional while cancelVoiceRecording's rejection was
    // swallowed, so an IPC failure told the operator his recording was gone while the
    // backend recorder ran on — the one direction a safety notice must never be wrong in.
    cancelVoiceRecording.mockImplementation(async () => {
      throw new Error('ipc down')
    })
    render(<LivePanels />)
    await act(async () => {})
    fireEvent.click(screen.getByTitle(/^Record F1\./))
    await act(async () => {})
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    const said = pushToast.mock.calls.map((c) => String(c[0])).join(' | ')
    expect(said, 'reported a discard that did not happen').not.toMatch(/discarded/i)
    expect(said, 'the recorder may still be running and nothing said so').toMatch(/still be running/i)
  })

  it('⊞ Undo is NOT a hide path any more: it cannot fold the keyer, so it bins no take and warns of none', async () => {
    // While the keyer was a pane, Undo was a second door to its teardown: untick the keyer, tick it back,
    // start a recording, press ⊞ Undo, and the keyer unmounted and the take was binned. The fold is the
    // dock's own key now, outside the panel record Undo restores, so the same presses leave the keyer
    // mounted and the recording running. The real panel record is required here: a stubbed
    // `undo: () => {}` proves nothing about it.
    render(<LivePanels />)
    await act(async () => {})
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    toggle(/Voice Keyer/, true)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk')).not.toBeNull()
    // Folding and opening the keyer wrote nothing to the panel record: there is nothing for Undo to restore.
    expect((within(openMenu()).getByRole('button', { name: /undo last change/i }) as HTMLButtonElement).disabled, 'the keyer’s fold went into the panel record’s history').toBe(true)

    // Give Undo something to restore (a pane hidden and shown again), with a recording in progress.
    toggle(/Receiver/, false)
    await act(async () => {})
    fireEvent.click(screen.getByTitle(/^Record F1\./))
    await act(async () => {})
    const undo = within(openMenu()).getByRole('button', { name: /undo last change/i })
    expect((undo as HTMLButtonElement).disabled, 'nothing to undo — the case is vacuous').toBe(false)
    expect(descriptionOf(undo), 'Undo warns of ending a voice message it can no longer reach').toBe('')
    cancelVoiceRecording.mockClear()
    stopVoice.mockClear()
    fireEvent.click(undo)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk'), 'Undo folded the keyer').not.toBeNull()
    expect(cancelVoiceRecording, 'Undo binned the take').not.toHaveBeenCalled()
    expect(stopVoice, 'Undo tore down the keyer').not.toHaveBeenCalled()
  })

  it('an Undo that ends nothing carries no warning', async () => {
    // The converse, same reason as the entry notes: a warning the operator cannot act on
    // teaches him to ignore the next one. Undoing a re-tick of Receiver hides a pane whose
    // hide ends nothing — which is every entry in every vocabulary but the keyer's.
    render(<LivePanels />)
    await act(async () => {})
    toggle(/Receiver/, false)
    await act(async () => {})
    toggle(/Receiver/, true)
    await act(async () => {})
    const undo = within(openMenu()).getByRole('button', { name: /undo last change/i })
    expect((undo as HTMLButtonElement).disabled).toBe(false)
    expect(
      descriptionOf(undo),
      'Undo warns about ending a transmission when the pane it hides starts none',
    ).toBe('')
  })

  it('⊞ Reset layout can only MOUNT the keyer — it is not a teardown path', async () => {
    // Three places said the discard notice "covers Reset layout". It cannot: reset puts every pane
    // at its default and OPENS the keyer's fold, so the one thing reset can never do is remove the
    // keyer. (It does hide Spots and Needed, which Phone ships hidden and whose hides end nothing —
    // PhoneCockpit.boards.test.) Driven rather than argued, because the claim was printed in the
    // CHANGELOG for operators to rely on.
    render(<LivePanels />)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk')).not.toBeNull()
    fireEvent.click(within(openMenu()).getByRole('button', { name: /reset layout/i }))
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk'), 'Reset unmounted the keyer').not.toBeNull()
    expect(stopVoice, 'Reset tore down the keyer').not.toHaveBeenCalled()

    // And from the hidden state it puts the pane BACK — the only direction it moves.
    toggle(/Voice Keyer/, false)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"]')).toBeNull()
    fireEvent.click(within(openMenu()).getByRole('button', { name: /reset layout/i }))
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk'), 'Reset did not restore the keyer').not.toBeNull()
  })

  it('an id whose hide has a consequence at the WIRE carries a note; one that has none does not', async () => {
    // THE PRACTICE, computed rather than recited. Drive every id in the real vocabulary
    // through the real hide path, ask the WIRE what happened, and require the ⊞ note to
    // agree with it. A second pane whose hide ends something is covered by this the day it
    // is added — no list to update, and no way to ship it silent. (A sender whose hide ends
    // NOTHING is not this test's business, and is not the rule's either: it is hideable and
    // it warns about nothing, which is what Operate's Tx messages already do.)
    //
    // Red both ways at the real site: take the note off the keyer's entry in PhoneCockpit and it
    // fails "stops something on hide and its ⊞ entry says nothing"; add a note to `receiver` and
    // it fails "carries a consequence note but hiding it stops nothing".
    const noteFor = async (id: PhonePanelId | typeof KEYER) => {
      render(view())
      await act(async () => {})
      // A BOX is hidden by its own ✕ (it has no ⊞ entry), so its note is the one its ✕ carries.
      if (id !== KEYER && isBox(id)) {
        const close = document.querySelector(`.pane-frame[data-pane="${id}"] .pane-head button[aria-label]`)
        expect(close, `the box "${id}" is not on screen, so its hide would sweep nothing`).not.toBeNull()
        const text = descriptionOf(close!)
        cleanup()
        return text
      }
      fireEvent.click(screen.getByRole('button', { name: /Panels/ }))
      // Scoped to the popover: the cockpit has other checkboxes (the PTT row's hands-free
      // Lock), and a bare getAllByRole would index into them.
      const menu = screen.getByRole('group', { name: /panels on this screen/i })
      const boxes = within(menu).getAllByRole('checkbox') as HTMLInputElement[]
      // The menu is built from the vocabulary's own panes in order, with the keyer's fold after Band
      // Activity, so the id's box is at its index — asserted, not assumed, or a reordering would
      // silently read the wrong entry's note and this guard would go quietly vacuous.
      expect(boxes.length, 'the ⊞ menu no longer lists exactly the Phone vocabulary’s own panes and the keyer’s fold').toBe(
        MENU_IDS.length,
      )
      const box = boxes[MENU_IDS.indexOf(id)]
      if (id === KEYER) expect(box.getAttribute('aria-label') ?? box.closest('label')?.textContent ?? '', 'the entry read as the keyer’s is not it').toMatch(/voice keyer/i)
      const whyId = box.getAttribute('aria-describedby')
      const text = whyId ? (document.getElementById(whyId)?.textContent ?? '') : ''
      cleanup()
      return text
    }
    const stopsOnHide = async (id: PhonePanelId | typeof KEYER) => {
      const r = render(view())
      await act(async () => {})
      // The keyer's hide ends a message in flight, so one is playing when each id is hidden.
      await playF1()
      stopVoice.mockClear()
      cancelVoiceRecording.mockClear()
      // A pane is hidden through the panel record the ⊞ menu writes; the keyer through its own entry,
      // which writes the dock's key.
      if (id === KEYER) toggle(/Voice Keyer/, false)
      else r.rerender(view([id]))
      await act(async () => {})
      const fired = stopVoice.mock.calls.length + cancelVoiceRecording.mock.calls.length > 0
      cleanup()
      localStorage.clear()
      return fired
    }
    // THE SWEEP IS READING SOMETHING: the keyer's fold does stop a message at the wire (or every row
    // below would pass with nothing stopping anything).
    expect(await stopsOnHide(KEYER), 'folding the keyer stopped nothing: the sweep would prove nothing').toBe(true)
    for (const id of [...PHONE_PANEL_IDS, KEYER]) {
      const stops = await stopsOnHide(id)
      const note = await noteFor(id)
      // "Consequence note" is specifically one that warns about hiding. The station-state
      // notes ("TX meters read on transmit") are a different thing and must not count, or
      // this would pass by accident on txmeters.
      const warns = /hiding this/i.test(note)
      if (stops) {
        expect(
          warns,
          `hiding "${id}" stops something at the wire and its ⊞ entry says nothing about it`,
        ).toBe(true)
      } else {
        expect(
          warns,
          `the "${id}" entry carries a consequence note but hiding it stops nothing — a ` +
            'warning the operator cannot act on teaches him to ignore the next one',
        ).toBe(false)
      }
    }
  })
})

// ── THE KEYER HAS NO ID: nothing a pane vocabulary can do reaches it ──────────────────────────────────
describe('the voice keyer is no pane: no id of the Phone vocabulary can hide it', () => {
  it('the vocabulary does not list it, and neither does its arrangement', () => {
    expect((PHONE_PANEL_IDS as readonly string[]).includes('voiceKeyer')).toBe(false)
    expect(JSON.stringify(PHONE_PANELS)).not.toContain('voiceKeyer')
    expect(PHONE_PANELS.arrange?.pinned).toEqual([])
  })

  it('with EVERY id of the vocabulary hidden, one at a time and all at once, the keyer and its F-key stay, a message keeps playing, and PTT stays', async () => {
    const cases: Array<[string, PhonePanelId[]]> = [...PHONE_PANEL_IDS.map((id): [string, PhonePanelId[]] => [id, [id]]), ['every id at once', [...PHONE_PANEL_IDS]]]
    for (const [what, hidden] of cases) {
      const r = render(view())
      await act(async () => {})
      await playF1()
      stopVoice.mockClear()
      r.rerender(view(hidden))
      await act(async () => {})
      expect(document.querySelector('[data-pane="voiceKeyer"] .vk-play'), `hidden: ${what}: the keyer’s F1 went`).not.toBeNull()
      expect(stopVoice, `hidden: ${what}: the message was stopped`).not.toHaveBeenCalled()
      expect(document.querySelector('.cockpit-txdock .ph-ptt'), `hidden: ${what}: PTT went`).not.toBeNull()
      cleanup()
      playVoiceMessage.mockClear()
    }
  })

  it('a panel record that still names it (an older build’s) hides nothing: the gate drops the id', async () => {
    localStorage.setItem('nexus.phone.dock.keyerFold', 'open')
    function Stored() {
      const panels = usePanelLayout(PHONE_PANELS)
      return <PhoneCockpit snap={makeSnap()} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} />
    }
    const { panelStorageKey } = await import('../features/panelState')
    localStorage.setItem(panelStorageKey('phone'), JSON.stringify({ v: 2, state: { voiceKeyer: 'removed' }, share: {}, place: { voiceKeyer: { col: 'log', order: 0 } } }))
    render(<Stored />)
    await act(async () => {})
    expect(document.querySelector('[data-pane="voiceKeyer"] .vk'), 'a stored pane state folded the keyer').not.toBeNull()
    expect(document.querySelector('[data-pane="voiceKeyer"]')!.closest('.cockpit-col')!.querySelector('[data-pane="log"]'), 'a stored placement moved the keyer to the log column').toBeNull()
  })

  it('it has no ✕ and no grip: it is handed no close handler', async () => {
    render(view())
    await act(async () => {})
    const frame = document.querySelector('[data-pane="voiceKeyer"]')!
    expect(frame.querySelector('.pane-head [data-pane-grip]'), 'the keyer can be picked up').toBeNull()
    expect(frame.querySelector('.pane-head')!.hasAttribute('data-pane-grip')).toBe(false)
    expect(within(frame as HTMLElement).queryByRole('button', { name: /^hide /i }), 'the keyer has a ✕').toBeNull()
  })
})
