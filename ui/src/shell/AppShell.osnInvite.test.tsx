// @vitest-environment jsdom
//
// THE OPEN SPOTTING NETWORK INVITATION (shell/osnRule.ts, shell/OsnStep.tsx): the step, as 1.27 asks it of an
// operator who never answered. It is shown ONCE, and only to an operator who has neither turned the network on
// from a screen that shows what is sent (`osn.consented`) nor answered the step before (its mark); it waits
// during a contest, Field Day or an Unassisted entry; its boxes open unticked; "Not now" answers it for good;
// and nothing is turned on until a box is ticked and Continue pressed. Above the boxes it says what the
// operator gets, where it shows in Nexus, that it is new, and how sharing makes it better; then the approved
// points of what is sent, unchanged.
//
// This mounts the REAL AppShell with the chrome slice it reads staged per case, as AppShell.osn.test.tsx does;
// `onJoin` stands for App's save of the ticked boxes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EN } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { OSN_INVITE_BOXES, OSN_JOIN, osnInvitePatch, readOsnSeen } from './osnRule'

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
/** Every catalogue but English, by its language: the wording checks below hold in each. */
const OTHERS: Record<string, Record<string, unknown>> = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }

vi.mock('../features/selfFed/shell', () => ({ useShellChrome: () => chrome }))
vi.mock('../features/durableStore', async (actual) => ({ ...(await actual<typeof import('../features/durableStore')>()), drivesAnotherStation: () => false }))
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

const join = vi.fn(async (_ticked: readonly string[]) => true)
let paused: boolean | null = false
let consented: boolean | null = false
const shell = () => (
  <AppShell tx={{} as never} welcome={{ changes: [], onChooseTheme: () => {}, onChooseLayout: () => {}, osn: { onJoin: join, held: false, paused, consented } }}>
    <div />
  </AppShell>
)
const invite = () => screen.queryByRole('dialog', { name: EN['osn.step.title'] })
const welcome = () => screen.queryByRole('dialog', { name: EN['frame.welcome.title'] })
const boxes = () => screen.queryAllByRole('checkbox') as HTMLInputElement[]
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const relaunch = () => {
  cleanup()
  return render(shell())
}
/** An install set up and past the welcome (a 1.26 operator updating to 1.27). */
const updater = () => {
  localStorage.setItem(WIZARD, '1')
  localStorage.setItem(WELCOME, '1')
}

beforeEach(() => {
  localStorage.clear()
  chrome = QUIET
  paused = false
  consented = false
  join.mockClear()
})
afterEach(cleanup)

describe('who is invited', () => {
  it('an operator who never answered sees it once, and not at the next launch', () => {
    updater()
    render(shell())
    expect(invite()).not.toBeNull()
    press(EN['osn.invite.notNow'])
    expect(invite()).toBeNull()
    relaunch()
    expect(invite()).toBeNull()
  })

  it('never an operator who turned the network on from Settings, though the step was never answered', () => {
    updater()
    consented = true
    render(shell())
    expect(invite()).toBeNull()
    expect(readOsnSeen()).toBe(false)
    // CONTROL: the same install, not consented, is invited.
    consented = false
    relaunch()
    expect(invite()).not.toBeNull()
  })

  it('never inside the welcome either, for an operator who already said yes', () => {
    localStorage.setItem(WIZARD, '1')
    consented = true
    render(shell())
    expect(welcome()).not.toBeNull()
    expect(boxes()).toEqual([])
  })

  it('waits while the settings that say whether it was answered are unread', () => {
    updater()
    consented = null
    paused = null
    const { rerender } = render(shell())
    expect(invite()).toBeNull()
    consented = true
    paused = false
    rerender(shell())
    expect(invite()).toBeNull()
  })

  it('waits during a contest, Field Day or an Unassisted entry, and comes at the next launch without one', () => {
    updater()
    paused = true
    render(shell())
    expect(invite()).toBeNull()
    chrome = { ...QUIET, mode: 'fieldDay' }
    paused = false
    relaunch()
    expect(invite()).toBeNull()
    chrome = QUIET
    relaunch()
    expect(invite()).not.toBeNull()
  })
})

describe('the answer', () => {
  it('opens with every box unticked', () => {
    updater()
    render(shell())
    expect(boxes().length).toBe(OSN_INVITE_BOXES.length)
    expect(boxes().map((b) => b.checked)).toEqual(OSN_INVITE_BOXES.map(() => false))
  })

  it('"Not now" turns nothing on, even with a box ticked, and it never asks again', () => {
    updater()
    render(shell())
    fireEvent.click(boxes()[0])
    press(EN['osn.invite.notNow'])
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(true)
    relaunch()
    expect(invite()).toBeNull()
  })

  it('"Not now" inside the welcome answers the invitation and the rest of the welcome follows', () => {
    localStorage.setItem(WIZARD, '1')
    render(shell())
    press(EN['osn.invite.notNow'])
    expect(join).not.toHaveBeenCalled()
    expect(readOsnSeen()).toBe(true)
    expect(screen.getByRole('button', { name: EN['frame.welcome.start'] })).toBeTruthy()
  })

  it('nothing is turned on until a box is ticked and Continue pressed; then the ticked boxes are the yes', async () => {
    updater()
    render(shell())
    fireEvent.click(boxes()[0])
    expect(join).not.toHaveBeenCalled()
    await act(async () => press(EN['osn.step.continue']))
    expect(join).toHaveBeenCalledTimes(1)
    expect(join).toHaveBeenCalledWith([OSN_INVITE_BOXES[0].id])
  })

  it('the yes is the ticked boxes\' settings and the consent, and with none ticked nothing at all', () => {
    expect(osnInvitePatch(['join'])).toEqual(OSN_JOIN.osn)
    expect(osnInvitePatch([])).toEqual({})
  })
})

describe('the page: why first, then what is sent', () => {
  const VALUE = ['osn.invite.value.h', 'osn.invite.value', 'osn.invite.where.h', 'osn.invite.where', 'osn.invite.new.h', 'osn.invite.new', 'osn.invite.better.h', 'osn.invite.better', 'osn.invite.early'] as const

  it('says what you get, where it shows, that it is new and how sharing makes it better, ABOVE the consent points', () => {
    updater()
    render(shell())
    const text = (invite() as HTMLElement).querySelector('.shell-osn')?.textContent ?? ''
    const at = [...VALUE.map((k) => text.indexOf(EN[k])), text.indexOf(EN['osn.consent.heading']), text.indexOf(EN['osn.consent.removal'])]
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('the value text never claims Nexus alone has it until that is confirmed', () => {
    for (const k of VALUE) expect(EN[k], k).not.toMatch(/\bonly\b|exclusive/i)
  })

  it('nor calls anything built into Nexus as if Nexus alone had it, and says the band figures are on openspotting.org too', () => {
    for (const k of VALUE) expect(EN[k], k).not.toMatch(/built into Nexus/i)
    expect(EN['osn.invite.new']).toMatch(/openspotting\.org/)
  })

  it('stays honest that no scores show yet: they are still being learned, and the band figures work now', () => {
    // The server withholds every score while it is still learning, so no program shows one yet.
    expect(EN['osn.invite.early']).toMatch(/station scores are still being learned, so none show yet/)
    expect(EN['osn.invite.early']).toMatch(/band figures work now/i)
    // The old line said only part was withheld, which read as if some scores show now.
    for (const k of VALUE) expect(EN[k], k).not.toMatch(/about half|most stations show none/i)
  })

  it('leads with what works today: the band figures come before the scores in each paragraph that names both', () => {
    for (const k of ['osn.invite.value', 'osn.invite.where', 'osn.invite.new', 'osn.invite.early'] as const) {
      const figures = EN[k].search(/band figures/i)
      expect(figures, k).toBeGreaterThanOrEqual(0)
      expect(figures, k).toBeLessThan(EN[k].search(/\bscores?\b/i))
    }
  })

  it('and Settings says the same: no scores show yet, and once they do a share of stations sees none', () => {
    // The Show scores switch, its hint and its short line once said "most stations show none for now" and that
    // the server withholds "about half of the scores it has". CONTROL: that old short line trips the check.
    const stale = /about half|most stations show none|for now most stations/i
    expect('Most stations show none for now, and the server withholds about half of the scores it has.').toMatch(stale)
    for (const k of ['osn.settings.showScores.hint', 'osn.settings.showScores.short'] as const) {
      expect(EN[k], k).not.toMatch(stale)
      expect(EN[k], k).toMatch(/still being learned and will appear when they are ready/)
      expect(EN[k], k).toMatch(/a share of stations/)
    }
  })

  it('every sentence that names the scores says they are not here yet', () => {
    // A sentence about the scores must carry the condition; one that does not would promise them today.
    // CONTROL: the old wording of `osn.invite.where` ("The scores sit beside the calls ...") trips the check.
    const unconditional = (s: string) =>
      s.split(/(?<=[.;])\s+/).filter((x) => /\bscores?\b/.test(x) && !/still being learned|when they are ready|When the scores are ready/.test(x))
    expect(unconditional('The scores sit beside the calls in Band Activity, the Call Roster and the Needed board.')).toHaveLength(1)
    for (const k of ['osn.invite.value', 'osn.invite.where', 'osn.invite.new', 'osn.invite.early'] as const)
      expect(unconditional(EN[k]), k).toEqual([])
  })

  it('never features a test of the scores: no "public test", "14-day" or "go/no-go", in any language', () => {
    // The invitation and the Show scores text say the scores are still being learned, and nothing about how or
    // when they are judged. English is matched by its phrases; every catalogue by its own word for a test.
    const SAID = [...VALUE, 'osn.invite.notNow', 'osn.settings.showScores.hint', 'osn.settings.showScores.short'] as const
    const featured = /public test|14[- ]day|fourteen[- ]day|go\/no-go|\btests?\b/i
    // CONTROL: each wording this replaced trips the check.
    expect('shows no scores to anyone until they pass a public test').toMatch(featured)
    expect("until they pass OSN's 14-day test").toMatch(featured)
    for (const k of SAID) expect(EN[k], k).not.toMatch(featured)
    const WORDS: Record<string, RegExp> = {
      de: /\bTests?\b|14 Tage/i,
      es: /prueba|14 días/i,
      fr: /\btests?\b|14 jours/i,
      it: /\btest\b|\bprov[ae]\b|14 giorni/i,
      ja: /テスト|試験|14\s*日/,
      ru: /проверк|тест|испытан|14 дн/i,
      zh: /测试|测验|14\s*天/,
      'zh-hant': /測試|測驗|14\s*天/,
    }
    const WAS: Record<string, string> = {
      de: 'bis sie einen öffentlichen Test bestanden haben',
      es: 'hasta que superen una prueba pública',
      fr: 'tant qu’ils n’ont pas réussi un test public',
      it: 'finché non superano un test pubblico',
      ja: 'スコアが公開テストに合格するまで',
      ru: 'пока они не пройдут публичную проверку',
      zh: '在评分通过公开测试之前',
      'zh-hant': '在評分通過公開測試之前',
    }
    expect(Object.keys(WORDS).sort()).toEqual(Object.keys(OTHERS).sort())
    for (const [lang, cat] of Object.entries(OTHERS)) {
      expect(WAS[lang], lang).toMatch(WORDS[lang])
      for (const k of SAID) {
        expect(cat[k], `${lang} ${k}`).toBeTruthy()
        expect(cat[k], `${lang} ${k}`).not.toMatch(WORDS[lang])
      }
    }
  })
})
