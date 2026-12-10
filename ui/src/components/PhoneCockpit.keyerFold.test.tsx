// @vitest-environment jsdom
//
// THE VOICE KEYER IN THE PHONE FRAME'S DOCK: ITS FOLD IS A STOP, SAID FIRST, AND NO PANE ID REACHES IT.
//
// The keyer is the Phone frame's dock (components/radioScreen `VoiceKeyerFold`), folded to one button and
// opened again by the dock's own key (features/keyerFold). It has no id in Phone's pane vocabulary. This
// file mounts the real cockpit in its frame with the REAL keyer (every other framed suite stubs it or gives
// it no message), and asks the wire:
//   · folding it with a message in flight calls stopVoice, and the fold button's own title names the
//     stopped message and the discarded recording BEFORE the press;
//   · the ⊞ Panels entry kept for it is the same door, with the same note, and writes the dock's key;
//   · with EVERY id of the pane vocabulary hidden, one at a time and all at once, the keyer stays open
//     with its F-key, the message keeps playing, and PTT, Stop TX and Tune stay;
//   · ⊞ Undo cannot fold it, and ⊞ Reset can only open it;
//   · PTT is the same button at the same place in the dock, folded and unfolded.
// PhoneCockpit.keyerHide.test.tsx holds the same practice for the cockpit as it stood before the frame.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const wire = vi.hoisted(() => ({
  stopVoice: vi.fn(async () => ({})),
  playVoiceMessage: vi.fn(async () => ({})),
  cancelVoiceRecording: vi.fn(async () => ({})),
  startVoiceRecording: vi.fn(async () => ({})),
}))

vi.mock('../api', async (importOriginal) => ({
  ...(await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
  getVoiceMessages: vi.fn(async () => [{ slot: 1, label: 'CQ', file: '/tmp/cq.wav' }]),
  ...wire,
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))
// VoiceKeyer is deliberately NOT mocked: its unmount cleanup is the behaviour under test.

import { PhoneCockpit, VOICE_KEYER_STOPS_ON_HIDE } from './PhoneCockpit'
import { panelsWith, settle, snap, boxSource, fdStatus } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { PHONE_PANELS, PHONE_PANEL_IDS, usePanelLayout, type PanelLayoutApi, type PhonePanelId } from '../features/panelState'
import { KEYER_FOLD_KEY, loadKeyerFold } from '../features/keyerFold'
import { surfaceKey } from '../features/windowScope'
import { publishFeedBoards } from '../features/selfFed/feeds'
import { t } from '../i18n'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  publishFeedBoards({ spotsFeed: { rows: [], board: { bandPlan: [], selectedCall: null, onSelect: () => {}, onWork: () => {} } }, neededBoard: { alerts: [], bandPlan: [], selectedCall: null, onQsy: () => {}, onSelect: () => {} } })
})
afterEach(() => {
  cleanup()
  for (const f of Object.values(wire)) f.mockClear()
  localStorage.clear()
})

/** Phone in its frame, with the shell's board tools slot (where ⊞ Panels stands), over a given panel record. */
const framed = (panels: PanelLayoutApi<PhonePanelId>) => (
  <>
    <ShellSlotHost name="boardTools" className="shell-group board-tools" />
    <PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} fieldDay={fdStatus} boxes={boxSource} framed />
  </>
)
/** …over the REAL panel record, as App builds it: Undo and Reset are history operations. */
function Live() {
  return framed(usePanelLayout(PHONE_PANELS))
}

const dock = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="phone"] > .cockpit-txdock')!
const fold = () => within(dock()).getByRole('button', { name: t('phone.pane.voiceKeyer.title') }) as HTMLButtonElement
const f1 = () => dock().querySelector<HTMLButtonElement>('.ph-keyer-dock .vk-play')
async function playF1() {
  expect(f1(), 'precondition: the keyer is open in the dock and shows F1').not.toBeNull()
  await act(async () => {
    fireEvent.click(f1()!)
  })
  expect(wire.playVoiceMessage, 'precondition: F1 is playing').toHaveBeenCalledWith(1)
}
function openMenu() {
  const btn = screen.getByRole('button', { name: /Panels/ })
  if (btn.getAttribute('aria-expanded') !== 'true') fireEvent.click(btn)
  return screen.getByRole('group', { name: /panels on this screen/i })
}
const keyerTick = () => within(openMenu()).getByRole('checkbox', { name: /Voice Keyer/ }) as HTMLInputElement
const describedBy = (el: Element) => {
  const id = el.getAttribute('aria-describedby')
  return id ? (document.getElementById(id)?.textContent ?? '') : ''
}

describe('folding the voice keyer in the dock', () => {
  it('stops the message in flight, and the fold button says what it ends before the press', async () => {
    render(framed(panelsWith<PhonePanelId>([])))
    await settle()
    // BEFORE the press: the button's own title names both things the fold ends.
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    expect(fold().title).toBe(t('phone.keyer.fold.title'))
    expect(fold().title).toMatch(/stops a voice message/i)
    expect(fold().title, 'the fold promises a stop and does not mention that a recording is thrown away').toMatch(/recording/i)
    await playF1()
    expect(wire.stopVoice).not.toHaveBeenCalled()
    fireEvent.click(fold())
    await act(async () => {})
    expect(f1(), 'the fold left the keyer open').toBeNull()
    expect(wire.stopVoice, 'folding the keyer did not abort playback: it stranded it').toHaveBeenCalled()
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    // The fold is the dock's own key.
    expect(localStorage.getItem(surfaceKey(KEYER_FOLD_KEY))).toBe('folded')
    // …and the way to stop a transmission the keyer did not start is exactly where it was.
    expect(dock().querySelector('.ph-ptt')).not.toBeNull()
    expect(screen.getByRole('button', { name: /^stop tx$/i })).toBeTruthy()
  })

  it('discards a recording in progress, as hiding the pane did', async () => {
    render(framed(panelsWith<PhonePanelId>([])))
    await settle()
    fireEvent.click(within(dock()).getByTitle(/^Record F1\./))
    await act(async () => {})
    expect(wire.startVoiceRecording, 'the harness never started a recording').toHaveBeenCalled()
    fireEvent.click(fold())
    await act(async () => {})
    expect(wire.cancelVoiceRecording, 'the recorder was left running behind a folded keyer').toHaveBeenCalled()
  })

  it('the ⊞ Panels entry is the same door: the same note before the tick, the same stop, the dock’s key and no pane id', async () => {
    const set = vi.fn()
    render(framed({ ...panelsWith<PhonePanelId>([]), setPanelState: set }))
    await settle()
    const box = keyerTick()
    expect(box.checked).toBe(true)
    expect(describedBy(box), 'the Voice Keyer entry carries no note').toBe(VOICE_KEYER_STOPS_ON_HIDE)
    fireEvent.click(screen.getByRole('button', { name: /Panels/ }))
    await playF1()
    fireEvent.click(keyerTick())
    await act(async () => {})
    expect(f1()).toBeNull()
    expect(wire.stopVoice).toHaveBeenCalled()
    expect(loadKeyerFold()).toBe('folded')
    expect(set, 'the entry wrote a pane id to the panel record').not.toHaveBeenCalled()
    // And back: the tick opens it, as the fold button does.
    fireEvent.click(keyerTick())
    await act(async () => {})
    expect(f1()).not.toBeNull()
    expect(fold().getAttribute('aria-expanded')).toBe('true')
  })
})

describe('no id of the pane vocabulary can fold the keyer or take a transmit control off the Phone frame', () => {
  it('every id hidden, one at a time and all at once: the keyer stays open with F1, a message keeps playing, and PTT, Stop TX and Tune stay as operable as before', async () => {
    const census = () =>
      ([
        ['PTT', /push to talk|on air — release to stop|on air — press again to stop|tx locked|tx off — click to enable/i],
        ['Stop TX', /^stop tx$/i],
        ['Tune', /^tune$|^tuning…$/i],
        ['F1', /^play f1/i],
      ] as Array<[string, RegExp]>)
        .map(([label, name]) => {
          const found = [...screen.queryAllByRole('button', { name }), ...screen.queryAllByTitle(name)].filter((b, i, all) => all.indexOf(b) === i)
          return `${label}:${found.map((b) => ((b as HTMLButtonElement).disabled ? 'disabled' : 'live')).join(',')}`
        })
        .join(' ')
    render(framed(panelsWith<PhonePanelId>([])))
    await settle()
    const baseline = census()
    expect(baseline, 'the baseline is not a reading').toMatch(/PTT:\w+ Stop TX:live Tune:\w+ F1:live/)
    cleanup()
    const cases: Array<[string, PhonePanelId[]]> = [...PHONE_PANEL_IDS.map((id): [string, PhonePanelId[]] => [id, [id]]), ['every id at once', [...PHONE_PANEL_IDS]]]
    for (const [what, hidden] of cases) {
      const r = render(framed(panelsWith<PhonePanelId>([])))
      await settle()
      await playF1()
      wire.stopVoice.mockClear()
      r.rerender(framed(panelsWith<PhonePanelId>(hidden)))
      await settle()
      expect(census(), `hidden: ${what}`).toBe(baseline)
      expect(wire.stopVoice, `hidden: ${what}: the message was stopped`).not.toHaveBeenCalled()
      expect(fold().getAttribute('aria-expanded'), `hidden: ${what}: the keyer folded`).toBe('true')
      cleanup()
      wire.playVoiceMessage.mockClear()
    }
  })

  it('⊞ Undo cannot fold it and ⊞ Reset can only open it', async () => {
    render(<Live />)
    await settle()
    // Fold and open the keyer: nothing went into the panel record's history.
    fireEvent.click(fold())
    await act(async () => {})
    fireEvent.click(fold())
    await act(async () => {})
    expect((within(openMenu()).getByRole('button', { name: /undo last change/i }) as HTMLButtonElement).disabled, 'the fold went into the panel record’s history').toBe(true)
    // Give Undo something to restore, with a message playing: an entry of the panel record (the Transmitter's levels,
    // a group inside a pane). A pane of the board is no longer the record's: its tick makes a board.
    fireEvent.click(within(openMenu()).getByRole('checkbox', { name: t('phone.pane.transmitter.title') }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /Panels/ }))
    await playF1()
    wire.stopVoice.mockClear()
    const undo = within(openMenu()).getByRole('button', { name: /undo last change/i }) as HTMLButtonElement
    expect(undo.disabled, 'nothing to undo: the case is vacuous').toBe(false)
    expect(describedBy(undo)).toBe('')
    fireEvent.click(undo)
    await act(async () => {})
    expect(f1(), 'Undo folded the keyer').not.toBeNull()
    expect(wire.stopVoice, 'Undo stopped the message').not.toHaveBeenCalled()
    // Reset with the keyer open: still open, nothing stopped.
    fireEvent.click(within(openMenu()).getByRole('button', { name: /reset layout/i }))
    await act(async () => {})
    expect(f1(), 'Reset folded the keyer').not.toBeNull()
    expect(wire.stopVoice, 'Reset tore down the keyer').not.toHaveBeenCalled()
    // Reset with the keyer folded: it opens it.
    fireEvent.click(fold())
    await act(async () => {})
    expect(f1()).toBeNull()
    fireEvent.click(within(openMenu()).getByRole('button', { name: /reset layout/i }))
    await act(async () => {})
    expect(f1(), 'Reset did not open the keyer').not.toBeNull()
  })
})

describe('PTT does not move with the fold', () => {
  it('the same button, at the same place among the dock’s children, folded and unfolded', async () => {
    render(framed(panelsWith<PhonePanelId>([])))
    await settle()
    const ptt = dock().querySelector('.ph-ptt')!
    const place = () => [...dock().children].map((c) => c.className.split(' ')[0])
    const pathOfPtt = () => {
      const path: number[] = []
      for (let el: Element = dock().querySelector('.ph-ptt')!; el !== dock(); el = el.parentElement!) path.unshift([...el.parentElement!.children].indexOf(el))
      return path.join('.')
    }
    const before = { place: place(), path: pathOfPtt() }
    for (const state of ['false', 'true']) {
      fireEvent.click(fold())
      await act(async () => {})
      expect(fold().getAttribute('aria-expanded')).toBe(state)
      expect(dock().querySelector('.ph-ptt'), `PTT was remounted (keyer ${state})`).toBe(ptt)
      expect({ place: place(), path: pathOfPtt() }, `PTT moved in the dock (keyer ${state})`).toEqual(before)
    }
  })
})
