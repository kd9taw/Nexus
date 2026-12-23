// @vitest-environment jsdom
//
// SETTINGS ▸ CONTESTING — THE EVENT SWITCH AND THE TWO CARDS IT SWAPS.
//
// What this owes an operator:
//
//  1. THE SWITCH WRITES THE PICK AND NOTHING ELSE. A Field Day chip is `fdEvent`; "Contest" opens
//     the list and changes nothing until a row is picked. No other setting moves on any of the three.
//  2. THE SWAP: Field Day's card for the two Field Days, Your station data for a contest; every
//     other card in all three. A card the Event hides keeps its values (the file's round trip is
//     SettingsPanel.contestgroups.test.tsx).
//  3. A PLACE THE OPERATOR WAS SENT TO IS ALWAYS THERE. A link to any Contesting section draws it,
//     in every Event view; the one the Event hides comes with a line saying whose it is, and no
//     setting changes.
//
// The lock while a contest runs is SettingsPanel.contestpick.test.tsx; that a Save never switches a
// running contest is SettingsPanel.contestOver.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import { sectionsForTab } from '../settings/registry'
import storedFile from './__fixtures__/settings-contesting-stored.json'
import { contestField, contestList, contestRows, eventChip, eventChips, pickContest } from './__fixtures__/pickContest'

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual)) {
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  }
  return mod
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const features = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

/** The file the station holds: every Contesting value set, Contest mode off. */
let station: Record<string, unknown> = {}

const panel = (target?: string, targetSeq = 0) => (
    <SettingsPanel
      fieldDay={null as never}
      target={target}
      targetSeq={targetSeq}
      activeRadioId={0}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />
)
const renderPanel = (target?: string) => render(panel(target))

beforeEach(() => {
  // jsdom lays nothing out and has no scrollIntoView: a link's landing scroll needs one to call.
  Element.prototype.scrollIntoView = vi.fn()
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs', 'getAssistanceJournal']) {
    api.get(list).mockImplementation(() => Promise.resolve([]))
  }
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.21.3'))
  station = { ...structuredClone(storedFile as Record<string, unknown>), fdActive: false }
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(station) as never))
  api.get('setSettings').mockImplementation((s: unknown) => {
    station = structuredClone(s as Record<string, unknown>)
    return Promise.resolve(null)
  })
})
afterEach(cleanup)

const open = async (pick: string, target?: string) => {
  station = { ...station, fdEvent: pick }
  const view = renderPanel(target)
  if (!target) fireEvent.click(await screen.findByRole('tab', { name: 'Contesting' }))
  await screen.findByRole('group', { name: 'What you are operating' })
  return view
}
const legends = () => [...document.querySelectorAll('fieldset.settings-section > legend')].map((n) => n.textContent)
const pressed = () => eventChips().find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent ?? null
const startButton = () => screen.getByRole('button', { name: 'Start contest…' }) as HTMLButtonElement
/** Save, and what it changed in the station's file. */
async function saveAndDiff() {
  const before = structuredClone(station)
  api.get('setSettings').mockClear()
  fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).find((b) => (b as HTMLButtonElement).type === 'submit')!)
  await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
  const keys = new Set([...Object.keys(before), ...Object.keys(station)])
  return Object.fromEntries(
    [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(station[k])).map((k) => [k, station[k]]),
  )
}

describe('the Event switch writes the pick, and nothing else', () => {
  it('a Field Day chip is the pick: from a contest to Winter Field Day, then ARRL Field Day', async () => {
    await open('ilqp')
    expect(pressed()).toBe('Contest')
    pickContest('Winter Field Day')
    expect(pressed()).toBe('Winter Field Day')
    expect(contestField()).toBeNull()
    expect(await saveAndDiff()).toEqual({ fdEvent: 'wfd' })
    pickContest('ARRL Field Day')
    expect(pressed()).toBe('ARRL Field Day')
    expect(await saveAndDiff()).toEqual({ fdEvent: 'arrlfd' })
  })

  it('"Contest" opens the list and changes nothing until a row is picked', async () => {
    await open('arrlfd')
    expect(pressed()).toBe('ARRL Field Day')
    fireEvent.click(eventChip('Contest'))
    // The list is open, nothing is chosen, and the card says what stays.
    expect(contestList()).not.toBeNull()
    expect(pressed()).toBe('Contest')
    expect(contestField()!.textContent).toContain('Choose a contest…')
    expect(contestRows().some((r) => r.getAttribute('aria-checked') === 'true')).toBe(false)
    expect(screen.getByText('No contest chosen yet. ARRL Field Day stays the event until you choose one.')).toBeTruthy()
    // Field Day is still the pick: its card stays, and there is nothing to start as a contest.
    expect(legends()).toContain('Field Day')
    expect(legends()).not.toContain('Your station data')
    expect(startButton().disabled).toBe(true)
    // …and no role or exchange of a contest that is not picked.
    expect(screen.queryByText('Your role')).toBeNull()
    // Closed without a pick, then saved: the file is as it was.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(contestList()).toBeNull()
    expect(await saveAndDiff()).toEqual({})
    // A row is the pick.
    pickContest('Ohio QSO Party')
    expect(contestField()!.textContent).toContain('Ohio QSO Party')
    expect(startButton().disabled).toBe(false)
    expect(screen.getByText('Your role')).toBeTruthy()
    expect(await saveAndDiff()).toEqual({ fdEvent: 'ohqp' })
  })

  it('back to the Field Day from "Contest" with nothing picked changes nothing', async () => {
    await open('wfd')
    fireEvent.click(eventChip('Contest'))
    fireEvent.click(eventChip('Winter Field Day'))
    expect(contestList()).toBeNull()
    expect(pressed()).toBe('Winter Field Day')
    expect(contestField()).toBeNull()
    expect(startButton().disabled).toBe(false)
    expect(await saveAndDiff()).toEqual({})
  })

  it('CONTROL: on a contest, Start contest… is there to press', async () => {
    await open('ilqp')
    expect(startButton().disabled).toBe(false)
  })
})

describe('the two cards the Event swaps', () => {
  const SWAPPED = ['Field Day', 'Your station data']
  const ALWAYS = [
    'Event',
    'Your entry',
    'Super Check Partial and call history',
    'Enter Sends Message',
    "Who's who at this event",
    'Club Sync',
    'Contest list and rules updates',
  ]

  it.each([
    ['arrlfd', 'Field Day'],
    ['wfd', 'Field Day'],
    ['ilqp', 'Your station data'],
  ])('%s: %s is drawn, the other is not, and every other card is', async (pick, drawn) => {
    await open(pick)
    expect(legends().filter((l) => SWAPPED.includes(l!))).toEqual([drawn])
    expect(legends().filter((l) => !SWAPPED.includes(l!))).toEqual(ALWAYS)
    // Event first, the swapped card second.
    expect(legends().slice(0, 2)).toEqual(['Event', drawn])
  })

  it('the swap follows a pick that is not saved yet, both ways', async () => {
    await open('arrlfd')
    pickContest('Illinois QSO Party')
    expect(legends().filter((l) => SWAPPED.includes(l!))).toEqual(['Your station data'])
    pickContest('Winter Field Day')
    expect(legends().filter((l) => SWAPPED.includes(l!))).toEqual(['Field Day'])
  })

  it('a Field Day shows its dates under the switch when the rules data has them', async () => {
    const now = Date.now() / 1000
    api.get('contestWindows').mockImplementation(() =>
      Promise.resolve([{ id: 'arrlfd', startUnix: now - 60, endUnix: now + 3600 }] as never),
    )
    await open('arrlfd')
    await waitFor(() => expect(document.querySelector('[data-event-when]')?.textContent).toMatch(/^Running now, until /))
    // Winter Field Day has no dates in this answer: no line, never another event's.
    pickContest('Winter Field Day')
    expect(document.querySelector('[data-event-when]')).toBeNull()
  })
})

describe('a link to a card the Event hides draws it, says whose it is, and changes nothing', () => {
  const offEvent = (id: string) => document.querySelector(`#settings-${id} [data-off-event]`)?.textContent ?? null

  it('Your station data on a Field Day', async () => {
    await open('arrlfd', 'contest-station')
    await waitFor(() => expect(document.getElementById('settings-contest-station')).not.toBeNull())
    expect(offEvent('contest-station')).toBe(
      'These boxes are for contests. The event now is ARRL Field Day, which sends your class and section.',
    )
    // Field Day's own card is still there, and the stored county shows in the card just drawn.
    expect(legends().slice(0, 3)).toEqual(['Event', 'Field Day', 'Your station data'])
    expect(screen.getByDisplayValue('COOK')).toBeTruthy()
    expect(pressed()).toBe('ARRL Field Day')
    expect(await saveAndDiff()).toEqual({})
  })

  it('Field Day\'s card on a contest, with the one ARRL Section box', async () => {
    await open('ilqp', 'field-day')
    await waitFor(() => expect(document.getElementById('settings-field-day')).not.toBeNull())
    expect(offEvent('field-day')).toBe(
      'These are used when the event is Field Day or Winter Field Day. The event now is Illinois QSO Party.',
    )
    expect(legends().slice(0, 3)).toEqual(['Event', 'Field Day', 'Your station data'])
    expect(document.querySelectorAll('#fd-section-list')).toHaveLength(1)
    expect(contestField()!.textContent).toContain('Illinois QSO Party')
    expect(await saveAndDiff()).toEqual({})
  })

  it('a contest that reads the section keeps its one box in Your station data when Field Day\'s card is drawn too', async () => {
    api.get('getFdRuleset').mockImplementation(() =>
      Promise.resolve({ event: 'arrlss_cw', sentSettings: ['mycall', 'contest_check', 'fd_section'] } as never),
    )
    await open('arrlss_cw', 'field-day')
    await waitFor(() => expect(document.querySelector('#settings-contest-station #fd-section-list')).not.toBeNull())
    expect(document.querySelectorAll('#fd-section-list')).toHaveLength(1)
    expect(document.querySelector('#settings-field-day #fd-section-list')).toBeNull()
  })

  it('CONTROL: with no link, the hidden card is not drawn and carries no such line', async () => {
    await open('arrlfd')
    expect(document.getElementById('settings-contest-station')).toBeNull()
    expect(document.querySelector('[data-off-event]')).toBeNull()
    cleanup()
    await open('ilqp')
    expect(document.getElementById('settings-field-day')).toBeNull()
    expect(document.querySelector('[data-off-event]')).toBeNull()
  })

  it('CONTROL: the card the Event shows carries no such line when it is the link\'s target', async () => {
    await open('ilqp', 'contest-station')
    await waitFor(() => expect(document.getElementById('settings-contest-station')).not.toBeNull())
    expect(document.querySelector('[data-off-event]')).toBeNull()
  })

  // ⭐ EVERY SECTION, EVERY VIEW. The registry's Contesting sections, each linked to from each of the
  // three Event views: its anchor is drawn.
  const SECTIONS = sectionsForTab('contesting').map((s) => s.id)
  it('the registry has the nine Contesting sections this sweeps', () => {
    expect(SECTIONS).toHaveLength(9)
  })
  it.each(['arrlfd', 'wfd', 'ilqp'])('%s: a link to any Contesting section lands on a drawn card', async (pick) => {
    for (const id of SECTIONS) {
      await open(pick, id)
      await waitFor(() => expect(document.getElementById(`settings-${id}`), `${id} on ${pick}`).not.toBeNull())
      expect(screen.getByRole('tab', { name: 'Contesting' }).getAttribute('aria-selected')).toBe('true')
      cleanup()
    }
  })
})

// ⭐ THE SEVEN CONTROLS OF YOUR STATION DATA, BY NAME. The census walks Settings on a Field Day, where
// this card is not drawn, so it does not guard them any more; this does, in both views and by both
// ways to a hidden card (a link and a search pick).
describe('the station-data controls: there for a contest, hidden on a Field Day, drawn again by a link or a search', () => {
  const card = () => document.getElementById('settings-contest-station')
  const captions = () => [...(card()?.querySelectorAll('.settings-label') ?? [])].map((n) => n.textContent)
  const BOXES = ['County', 'State or province', 'Check', 'CQ zone', 'ITU zone', 'Show the RST sent box']
  /** The six boxes are drawn, each a control an operator can use. */
  const allSeven = () => {
    for (const name of BOXES) expect(captions(), name).toContain(name)
    for (const value of ['COOK', 'IL', '74']) expect(card()!.querySelector(`input[value="${value}"]`), value).not.toBeNull()
    expect(card()!.querySelectorAll('input[type="number"]')).toHaveLength(2)
    expect(card()!.querySelector('[role="switch"], input[type="checkbox"]')).not.toBeNull()
    expect(card()!.querySelectorAll('input:disabled, button:disabled')).toHaveLength(0)
  }
  /** The tab's section list follows the cards drawn (it watches the scroller), a tick after them. */
  const listed = () => waitFor(() => expect(screen.getByRole('link', { name: 'Your station data' })).toBeTruthy())

  it('a contest: all seven', async () => {
    await open('ilqp')
    allSeven()
    await listed()
  })

  it('a Field Day: none of them, and no link in the section list', async () => {
    for (const pick of ['arrlfd', 'wfd']) {
      await open(pick)
      expect(card(), pick).toBeNull()
      for (const name of BOXES) expect(screen.queryByText(name), `${name} on ${pick}`).toBeNull()
      expect(screen.queryByRole('link', { name: 'Your station data' }), pick).toBeNull()
      cleanup()
    }
  })

  it('a Field Day, by a link: all seven', async () => {
    for (const pick of ['arrlfd', 'wfd']) {
      // Settings already open on the tab, then the link: the way a pointer elsewhere in the app arrives.
      const view = await open(pick)
      expect(card(), pick).toBeNull()
      view.rerender(panel('contest-station', 1))
      await waitFor(() => expect(card(), pick).not.toBeNull())
      allSeven()
      await listed()
      expect(card()!.querySelector('[data-off-event]'), pick).not.toBeNull()
      cleanup()
    }
  })

  it.each(['county', 'cq zone', 'rst sent'])('a Field Day, by a search for "%s": all seven, and no setting changed', async (words) => {
    await open('arrlfd')
    expect(card()).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: /find a setting/i }), { target: { value: words } })
    // The first hit is the section; the ones after it are words inside its help.
    fireEvent.pointerDown((await screen.findAllByRole('button', { name: /Your station data/ }))[0])
    await waitFor(() => expect(card()).not.toBeNull())
    allSeven()
    await listed()
    expect(card()!.querySelector('[data-off-event]')).not.toBeNull()
    expect(pressed()).toBe('ARRL Field Day')
    expect(await saveAndDiff()).toEqual({})
  })
})

