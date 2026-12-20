// @vitest-environment jsdom
//
// THE OPEN SPOTTING NETWORK STEP (shell/osnRule.ts, shell/OsnStep.tsx): one box, UNTICKED as it opens
// (opt-in, an operator ruling), covering both settings. Nothing is turned on until the operator ticks
// the box and continues; left unticked, or closed any other way, nothing is. It is the welcome's first page for an
// operator updating from 1.25, a dialog of its own for one who already closed the welcome in a 1.26
// beta (without the rest of the welcome again), and the same dialog for a new install once its first
// run is done. It never opens over a contest or a transmission, and never without a callsign and a
// four-character locator.
//
// This mounts the REAL AppShell with the chrome slice it reads staged per case, as
// AppShell.welcome.test.tsx does; `onJoin` stands for App's save of both settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { EN } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { OSN_JOIN, markOsnSeen, osnIdentified, readOsnSeen, shouldOfferOsnStep } from './osnRule'
import { OSN_YOUR_DATA_URL } from './OsnStep'

interface Chrome {
  mode: string
  view: string
  mycall: string
  mygrid: string
  radio: { transmitting: boolean; txBusyReason: string | null; rigKeyed: boolean }
  onOpenGuide: () => void
}
const QUIET: Chrome = {
  mode: 'Normal',
  view: 'awards',
  mycall: 'W9XYZ',
  mygrid: 'EN52wa',
  radio: { transmitting: false, txBusyReason: null, rigKeyed: false },
  onOpenGuide: () => {},
}
let chrome: Chrome | undefined = QUIET
let remote = false

vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('../features/durableStore', async (actual) => ({ ...(await actual<typeof import('../features/durableStore')>()), drivesAnotherStation: () => remote }))
vi.mock('./ShellBars', () => ({
  GlobalBar: () => null,
  SectionRow: ({ onOpenWelcome }: { onOpenWelcome?: () => void }) => (
    <button type="button" onClick={onOpenWelcome}>
      help-welcome
    </button>
  ),
}))
vi.mock('./SideStage', () => ({ SideStage: () => null }))

import { AppShell } from './AppShell'

const WIZARD = 'nexus.features.wizardSeen'
const WELCOME = 'nexus.shell.welcomeSeen'
const OSN = 'nexus.shell.osnSeen'

const join = vi.fn(async () => true)
const quiet = vi.fn()
let held = false
let paused: boolean | null = false
const shell = () => (
  <AppShell tx={{} as never} onLaunchQuiet={quiet} welcome={{ changes: [], onChooseTheme: () => {}, onChooseLayout: () => {}, osn: { onJoin: join, held, paused } }}>
    <div />
  </AppShell>
)
const welcome = () => screen.queryByRole('dialog', { name: EN['frame.welcome.title'] })
const alone = () => screen.queryByRole('dialog', { name: EN['osn.step.title'] })
const box = () => screen.getByRole('checkbox', { name: EN['osn.step.join'] }) as HTMLInputElement
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const relaunch = () => {
  cleanup()
  return render(shell())
}

/** Updating from 1.25: set up under the previous layout, never shown the welcome. */
const upgrader = () => localStorage.setItem(WIZARD, '1')
/** A 1.26 beta install that closed the welcome before the step existed. */
const betaUser = () => {
  localStorage.setItem(WIZARD, '1')
  localStorage.setItem(WELCOME, '1')
}

beforeEach(() => {
  localStorage.clear()
  chrome = QUIET
  remote = false
  held = false
  paused = false
  join.mockClear()
  quiet.mockClear()
})
afterEach(cleanup)

describe('the rule (osnRule.ts)', () => {
  it('asks once, only with a callsign and a four-character locator, and never over operating or the first run', () => {
    const base = { seen: false, identified: true, contestRunning: false, onAir: false, held: false }
    expect(shouldOfferOsnStep(base)).toBe(true)
    for (const not of [{ seen: true }, { identified: false }, { contestRunning: true }, { onAir: true }, { held: true }]) {
      expect(shouldOfferOsnStep({ ...base, ...not }), JSON.stringify(not)).toBe(false)
    }
    expect(osnIdentified('W9XYZ', 'EN52')).toBe(true)
    expect(osnIdentified('W9XYZ', 'EN5')).toBe(false)
    expect(osnIdentified('', 'EN52')).toBe(false)
    expect(osnIdentified('W9XYZ', '')).toBe(false)
  })

  it('turns BOTH settings on with a yes, and the mark is its own', () => {
    expect(OSN_JOIN).toEqual({ osn: { takePart: true, showScores: true, consented: true, figures: true, sendHeard: true } })
    expect(readOsnSeen()).toBe(false)
    markOsnSeen()
    expect(readOsnSeen()).toBe(true)
    expect(localStorage.getItem(WELCOME)).toBeNull()
  })
})

describe('inside the welcome, for an operator updating from 1.25', () => {
  it('is the first page, unticked, and nothing is turned on until the box is ticked and Continue pressed; then the rest of the welcome follows', async () => {
    upgrader()
    render(shell())
    expect(welcome()).not.toBeNull()
    expect(box().checked).toBe(false)
    expect(join).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: EN['frame.welcome.start'] })).toBeNull()
    expect(readOsnSeen()).toBe(false)
    fireEvent.click(box())
    expect(box().checked).toBe(true)
    expect(join).not.toHaveBeenCalled()
    await act(async () => press(EN['osn.step.continue']))
    expect(join).toHaveBeenCalledTimes(1)
    expect(readOsnSeen()).toBe(true)
    // The rest of the welcome, as it was.
    expect(screen.getByRole('button', { name: EN['frame.welcome.start'] })).toBeTruthy()
    press(EN['frame.welcome.start'])
    expect(welcome()).toBeNull()
    expect(join).toHaveBeenCalledTimes(1)
  })

  it('left untouched, Continue turns nothing on and is answered', () => {
    upgrader()
    render(shell())
    expect(box().checked).toBe(false)
    press(EN['osn.step.continue'])
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(true)
    expect(screen.getByRole('button', { name: EN['frame.welcome.start'] })).toBeTruthy()
  })

  it('Escape on its page answers the step alone: nothing is turned on, and the rest of the welcome follows, unmarked', () => {
    upgrader()
    render(shell())
    fireEvent.keyDown(welcome() as HTMLElement, { key: 'Escape' })
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(true)
    // The welcome is still there, past the step, and not marked seen: "Where things went" is read yet.
    expect(welcome()).not.toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('heading', { name: EN['frame.welcome.moved.title'] })).toBeTruthy()
    expect(localStorage.getItem(WELCOME)).toBeNull()
    // A second Escape closes the welcome, as it does anywhere else, and marks it.
    fireEvent.keyDown(welcome() as HTMLElement, { key: 'Escape' })
    expect(welcome()).toBeNull()
    expect(localStorage.getItem(WELCOME)).toBe('1')
    expect(join).not.toHaveBeenCalled()
  })

  it('a ticked box is not a yes: Escape still turns nothing on, and the rest of the welcome follows', () => {
    // Only the box AND Continue join. Escape is "no" whatever the box says, so an operator who
    // ticked, thought again and pressed Escape has sent nothing.
    upgrader()
    render(shell())
    fireEvent.click(box())
    expect(box().checked).toBe(true)
    fireEvent.keyDown(welcome() as HTMLElement, { key: 'Escape' })
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(true)
    expect(screen.getByRole('heading', { name: EN['frame.welcome.moved.title'] })).toBeTruthy()
    press(EN['frame.welcome.start'])
    expect(join).not.toHaveBeenCalled()
  })

  it('its box stands in the foot beside Continue, so it is in view wherever the page is scrolled', () => {
    upgrader()
    render(shell())
    const row = box().closest('.shell-welcome-foot-row') as HTMLElement
    expect(row, 'the box is not in the foot').toBeTruthy()
    expect(within(row).getByRole('button', { name: EN['osn.step.continue'] })).toBeTruthy()
    expect((within(row).getByRole('checkbox', { name: EN['osn.step.join'] }) as HTMLInputElement).checked).toBe(false)
  })

  it('the keyboard starts on the box, so Enter pressed without reading turns nothing on', () => {
    upgrader()
    render(shell())
    expect(document.activeElement).toBe(box())
  })

  it('is not in the welcome without a callsign and a locator; the step comes once they are known', () => {
    upgrader()
    chrome = { ...QUIET, mygrid: '' }
    const { rerender } = render(shell())
    expect(welcome()).not.toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    press(EN['frame.welcome.start'])
    chrome = { ...QUIET }
    rerender(shell())
    expect(alone()).not.toBeNull()
  })
})

describe('on its own, for an install that already closed the welcome in a 1.26 beta', () => {
  it('opens once by itself without the rest of the welcome, unticked, and Continue with the box ticked is the yes', async () => {
    betaUser()
    render(shell())
    expect(alone()).not.toBeNull()
    expect(welcome()).toBeNull()
    expect(screen.queryByRole('button', { name: EN['frame.welcome.start'] })).toBeNull()
    expect(box().checked).toBe(false)
    fireEvent.click(box())
    expect(join).not.toHaveBeenCalled()
    await act(async () => press(EN['osn.step.continue']))
    expect(join).toHaveBeenCalledTimes(1)
    expect(alone()).toBeNull()
    // Answered: never again, and the welcome is not brought back either.
    relaunch()
    expect(alone()).toBeNull()
    expect(welcome()).toBeNull()
  })

  it('a yes whose save fails is not an answer: it is asked again at the next launch, not at this one', async () => {
    join.mockResolvedValueOnce(false)
    betaUser()
    render(shell())
    fireEvent.click(box())
    await act(async () => press(EN['osn.step.continue']))
    expect(join).toHaveBeenCalledTimes(1)
    expect(readOsnSeen()).toBe(false)
    expect(alone()).toBeNull()
    relaunch()
    expect(alone()).not.toBeNull()
  })

  it('a ticked box is not a yes here either: Escape turns nothing on, and the step does not come back', () => {
    betaUser()
    render(shell())
    fireEvent.click(box())
    expect(box().checked).toBe(true)
    fireEvent.keyDown(alone() as HTMLElement, { key: 'Escape' })
    expect(join).not.toHaveBeenCalled()
    expect(alone()).toBeNull()
    relaunch()
    expect(alone()).toBeNull()
    expect(join).not.toHaveBeenCalled()
  })

  it('its box stands in the foot beside Continue here too', () => {
    betaUser()
    render(shell())
    const row = box().closest('.shell-welcome-foot-row') as HTMLElement
    expect(row, 'the box is not in the foot').toBeTruthy()
    expect(within(row).getByRole('button', { name: EN['osn.step.continue'] })).toBeTruthy()
  })

  it('left unticked or closed, both stay off, and it does not come back', () => {
    betaUser()
    render(shell())
    press(EN['osn.step.continue'])
    expect(join).not.toHaveBeenCalled()
    relaunch()
    expect(alone()).toBeNull()
    localStorage.removeItem(OSN)
    relaunch()
    fireEvent.keyDown(alone() as HTMLElement, { key: 'Escape' })
    expect(join).not.toHaveBeenCalled()
    relaunch()
    expect(alone()).toBeNull()
  })

  it('a new install meets it once its first run (the wizard, its guide) has closed', () => {
    // A new install: nothing marked while its wizard is up.
    held = true
    const { rerender } = render(shell())
    expect(alone()).toBeNull()
    // The wizard closes: App's markWizardSeen writes its mark and the welcome's; the guide it
    // offered is still up.
    betaUser()
    rerender(shell())
    expect(alone()).toBeNull()
    held = false
    rerender(shell())
    expect(alone()).not.toBeNull()
  })

  it('is never asked on an install whose setup was not done', () => {
    localStorage.setItem(WELCOME, '1')
    render(shell())
    expect(alone()).toBeNull()
  })
})

describe('the launch is quiet only once no welcome or step is up, or still to come (App holds its pop-up lines till then)', () => {
  const last = () => quiet.mock.calls[quiet.mock.calls.length - 1]?.[0]
  it('the step on its own: not quiet while it is still to come or open, quiet once it is answered', () => {
    betaUser()
    render(shell())
    expect(alone()).not.toBeNull()
    expect(quiet).not.toHaveBeenCalledWith(true)
    press(EN['osn.step.continue'])
    expect(alone()).toBeNull()
    expect(last()).toBe(true)
  })

  it('the welcome: not quiet until it closes', () => {
    upgrader()
    render(shell())
    press(EN['osn.step.continue'])
    expect(quiet).not.toHaveBeenCalledWith(true)
    press(EN['frame.welcome.start'])
    expect(last()).toBe(true)
  })

  it('nothing due: quiet once the welcome is decided', () => {
    betaUser()
    markOsnSeen()
    render(shell())
    expect(last()).toBe(true)
  })

  it('a step put off by a running contest: quiet at once, the step waits for the next launch', () => {
    betaUser()
    chrome = { ...QUIET, mode: 'fieldDay' }
    render(shell())
    expect(alone()).toBeNull()
    expect(last()).toBe(true)
  })
})

describe('never over operating, never on another computer', () => {
  it('is not shown while a contest runs or the station transmits, and waits for the next launch', () => {
    for (const c of [{ ...QUIET, mode: 'fieldDay' }, { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }]) {
      betaUser()
      chrome = c
      const { rerender } = render(shell())
      expect(alone()).toBeNull()
      chrome = QUIET
      rerender(shell())
      expect(alone(), 'not later in the same launch').toBeNull()
      expect(readOsnSeen()).toBe(false)
      relaunch()
      expect(alone(), 'the next launch').not.toBeNull()
      cleanup()
      localStorage.clear()
    }
    expect(join).not.toHaveBeenCalled()
  })

  it('operating that begins takes it away unanswered, with nothing turned on', () => {
    betaUser()
    const { rerender } = render(shell())
    expect(alone()).not.toBeNull()
    chrome = { ...QUIET, radio: { ...QUIET.radio, transmitting: true } }
    rerender(shell())
    expect(alone()).toBeNull()
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(false)
    // The same inside the welcome.
    localStorage.clear()
    upgrader()
    chrome = QUIET
    const again = relaunch()
    expect(within(welcome() as HTMLElement).getByRole('checkbox')).toBeTruthy()
    chrome = { ...QUIET, mode: 'fieldDay' }
    again.rerender(shell())
    expect(welcome()).toBeNull()
    expect(readOsnSeen()).toBe(false)
    expect(join).not.toHaveBeenCalled()
  })

  describe('while the station counts as paused for a contest, entered or not', () => {
    it('is not shown alone, nor later in the same launch; the next one offers it', () => {
      betaUser()
      paused = true
      const { rerender } = render(shell())
      expect(alone()).toBeNull()
      paused = false
      rerender(shell())
      expect(alone()).toBeNull()
      expect(readOsnSeen()).toBe(false)
      relaunch()
      expect(alone()).not.toBeNull()
    })

    it('is not shown while the settings that say so are unread', () => {
      for (const who of [betaUser, upgrader]) {
        localStorage.clear()
        who()
        paused = null
        const { rerender } = relaunch()
        expect(screen.queryByRole('checkbox')).toBeNull()
        expect(quiet).not.toHaveBeenCalledWith(true)
        paused = false
        rerender(shell())
        expect(box().checked).toBe(false)
      }
    })

    it('does not lead the welcome, which opens without it', () => {
      upgrader()
      paused = true
      render(shell())
      expect(welcome()).not.toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      press(EN['frame.welcome.start'])
      expect(alone()).toBeNull()
      expect(readOsnSeen()).toBe(false)
    })

    it('is taken away unanswered when it begins: the step alone, and its page in the welcome, whose rest stays', () => {
      betaUser()
      const { rerender } = render(shell())
      fireEvent.click(box())
      paused = true
      rerender(shell())
      expect(alone()).toBeNull()
      localStorage.clear()
      upgrader()
      paused = false
      const again = relaunch()
      fireEvent.click(box())
      paused = true
      again.rerender(shell())
      expect(welcome()).not.toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      press(EN['frame.welcome.start'])
      expect(readOsnSeen()).toBe(false)
      expect(join).not.toHaveBeenCalled()
    })

    it.each([['paused', QUIET, true], ['a contest running', { ...QUIET, mode: 'fieldDay' }, false]] as const)('Help opens the welcome without it: %s', (_name, c, p) => {
      betaUser()
      chrome = c
      paused = p
      const { rerender } = render(shell())
      press('help-welcome')
      expect(welcome()).not.toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      // And opened before it began: the page goes, the welcome the operator asked for stays.
      chrome = QUIET
      paused = false
      press(EN['frame.welcome.start'])
      rerender(shell())
      press('help-welcome')
      expect(box()).toBeTruthy()
      chrome = c
      paused = p
      rerender(shell())
      expect(welcome()).not.toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(readOsnSeen()).toBe(false)
    })
  })

  it('never by itself on a computer driving another station', () => {
    betaUser()
    remote = true
    render(shell())
    expect(alone()).toBeNull()
  })

  it('a shell without the step (no `osn` given) never shows it', () => {
    betaUser()
    render(
      <AppShell tx={{} as never} welcome={{ changes: [], onChooseTheme: () => {}, onChooseLayout: () => {} }}>
        <div />
      </AppShell>,
    )
    expect(alone()).toBeNull()
  })
})

describe('an earlier yes counts (operator ruling): the step is not asked again', () => {
  it('of a station that answered it before this version, its switches on from then', () => {
    betaUser()
    localStorage.setItem(OSN, '1')
    render(shell())
    expect(alone()).toBeNull()
    expect(join).not.toHaveBeenCalled()
  })
})

describe('from Help', () => {
  it('leads with the step while it is unanswered, and not once it is', async () => {
    betaUser()
    markOsnSeen()
    render(shell())
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'help-welcome' })))
    expect(welcome()).not.toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})

describe('the page: the value first, then what taking part sends, then the box', () => {
  const yourData = () => screen.getByRole('link', { name: 'openspotting.org/your-data' }) as HTMLAnchorElement
  const POINTS = [
    EN['osn.consent.records'],
    EN['osn.consent.published'],
    EN['osn.consent.linkable'],
    EN['osn.consent.scores'],
    EN['osn.consent.figures'] + ' ' + EN['osn.consent.notices'],
    EN['osn.consent.heard'],
    EN['osn.consent.address'],
    EN['osn.consent.notSent'],
    EN['osn.consent.stop.step'] + ' ' + EN['osn.consent.stop.heard.step'],
    EN['osn.consent.full'] + ' openspotting.org/your-data',
    EN['osn.consent.removal'],
  ]

  it('says what it is, what it gives, the points of what it sends, then the box, in that order', () => {
    upgrader()
    render(shell())
    const page = (welcome() as HTMLElement).querySelector('.shell-osn') as HTMLElement
    const value = (['value.h', 'value', 'where.h', 'where', 'new.h', 'new', 'better.h', 'better', 'early'] as const).map((k) => EN[`osn.invite.${k}`])
    const words = [EN['osn.step.what'], ...value, EN['osn.consent.heading'], ...POINTS]
    const text = page.textContent ?? ''
    const at = words.map((w) => text.indexOf(w))
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text).toBe(EN['osn.step.title'] + words.join(''))
    expect([...page.querySelectorAll('.osn-consent li')].map((li) => li.textContent)).toEqual(POINTS)
    // The box comes after the page (in the foot, beside Continue), with its own words.
    const label = box().closest('label') as HTMLElement
    expect(label.textContent).toBe(EN['osn.step.join'])
    expect(page.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('names the internet address and the way to have records removed, the network\'s own words', () => {
    expect(EN['osn.consent.address']).toMatch(/internet address/)
    expect(EN['osn.consent.removal']).toMatch(/hello@openspotting\.org/)
  })

  it('says, right after it, that a removal keeps what the radio decoded, and what it takes out of it', () => {
    expect(EN['osn.consent.removal']).toBe(
      'To have your records removed, write to hello@openspotting.org and name your callsign. What your radio decoded is not deleted: it is kept, with your callsign as the receiver, the times you were transmitting and that day’s scrambled marker of your internet address. Only the messages you sent are taken out of it, with their audio offset and power.',
    )
    // Every other language says as much: two more sentences after the way to ask.
    for (const [lang, words] of Object.entries({ DE, ES, FR, IT, JA, RU, ZH, ZH_HANT })) {
      const after = (words as Record<string, unknown>)['osn.consent.removal'] as string
      expect(after, lang).toContain('hello@openspotting.org')
      expect(after.replace('hello@openspotting.org', '').split(/[.。](?:\s|$|(?=[^\s]))/).filter(Boolean).length, lang).toBeGreaterThanOrEqual(3)
    }
  })

  it('says, in the words the network asked for, that each test of the score publishes the calls without the callsign', () => {
    expect(EN['osn.consent.published']).toBe(
      'After each test of the score, every call made between the start of the tested version and the test is published without your callsign: a number in its place (the same for all your calls in that test), the hour, band and mode, the score, the signal report, whether a contact was made, and the callsign of the station you called. Published calls cannot be taken back.',
    )
  })

  it('says, right after it, that the number may be traced back to the operator', () => {
    expect(EN['osn.consent.linkable']).toBe(
      'Someone who compares these calls with public reception reports, or the station you called, may be able to tell which number is you, and so see all your calls in that test. This is more likely while few operators take part.',
    )
    expect(POINTS.indexOf(EN['osn.consent.linkable'])).toBe(POINTS.indexOf(EN['osn.consent.published']) + 1)
  })

  it('says how long the server keeps the score requests, and what it keeps after that', () => {
    expect(EN['osn.consent.scores']).toMatch(
      /While “Share how my calls end” is on, the server keeps them with its copy of each reply for eight days; after that, only the part for a station you called, for as long as that call’s record\.$/,
    )
  })

  it('on its own, the dialog says what it is, and the page carries the same points', () => {
    betaUser()
    render(shell())
    expect(screen.getByText(EN['osn.step.what'])).toBeTruthy()
    expect(screen.getByText(EN['osn.consent.address'])).toBeTruthy()
    expect(yourData().getAttribute('href')).toBe(OSN_YOUR_DATA_URL)
  })

  it('links only to the network\'s account of your data, in a browser, and following it answers nothing', () => {
    upgrader()
    render(shell())
    const a = yourData()
    expect(OSN_YOUR_DATA_URL).toBe('https://openspotting.org/your-data')
    expect([...(welcome() as HTMLElement).querySelectorAll('.shell-osn a')].map((x) => x.getAttribute('href'))).toEqual([OSN_YOUR_DATA_URL])
    // `_blank` is what routes it to the system browser in the app (externalLinks.ts) and to a new tab
    // on the Remote page.
    expect([a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]).toEqual([OSN_YOUR_DATA_URL, '_blank', 'noreferrer'])
    fireEvent.click(a)
    expect(welcome()).not.toBeNull()
    expect(box().checked).toBe(false)
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(false)
  })
})
