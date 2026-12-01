// @vitest-environment jsdom
//
// LOOK AND FEEL in the setup wizard (operator, 2026-11-30): a clear step, right after About you, where a
// new operator chooses how Nexus looks. Every look is a card (Light, Dark, System and each built-in
// theme) with Text size beside them, a pick repaints the window at once and is stored as a pick in
// Settings is, and the finer options stay in Settings ▸ Appearance.
//
// The host below is App's own wiring, with the REAL hooks: useTheme, useSkin and useTextSize own the
// attributes on <html> and the stored keys, and the wizard is handed their values and setters. So
// "repaints" is read where the stylesheet reads it (data-theme, data-skin, data-text-size), and
// "persists" where the next launch reads it (localStorage), not from a spy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SetupWizard } from './SetupWizard'
import { EN, t } from '../i18n'
import { SKINS } from '../features/skins'
import { useTheme } from '../useTheme'
import { useSkin } from '../useSkin'
import { useTextSize } from '../useTextSize'
import type { Layout } from '../features/layout'

vi.mock('../api', () => ({
  detectRigs: vi.fn(() => Promise.resolve([])),
  discoverFlex: vi.fn(() => Promise.resolve([])),
  tciProbe: vi.fn(() => Promise.resolve({ host: '127.0.0.1', resolved: true, tried: [], found: null })),
  getAudioDevices: vi.fn(() => Promise.resolve({ input: [], output: [] })),
  getRigModels: vi.fn(() => Promise.resolve([])),
  getAllRigModels: vi.fn(() => Promise.resolve([])),
  probeCatPorts: vi.fn(() => Promise.resolve({ found: false, detail: '' })),
  addRadio: vi.fn(() => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ radios: [] })),
  updateRadioProfile: vi.fn(() => Promise.resolve(null)),
  setTitleBarTheme: vi.fn(() => Promise.resolve()),
}))

const root = document.documentElement
const painted = () => ({
  theme: root.getAttribute('data-theme'),
  skin: root.getAttribute('data-skin'),
  text: root.getAttribute('data-text-size'),
})
const stored = () => ({
  theme: localStorage.getItem('tempo-theme'),
  skin: localStorage.getItem('nexus-skin'),
  text: localStorage.getItem('nexus-text-size'),
})

interface HostProps {
  firstRun?: boolean
  onSkip?: () => void
  onOpenAppearance?: () => void
  onApply?: (...args: unknown[]) => void
  layoutChoice?: { current: Layout; suggested: Layout; onPick: (layout: Layout) => void }
}
/** The wizard as App mounts it: App's three hooks, handed down. */
function Host({ firstRun = true, onSkip = () => {}, onOpenAppearance, onApply = () => {}, layoutChoice }: HostProps) {
  const [theme, setTheme, choice] = useTheme()
  const [skin, setSkin] = useSkin(theme)
  const [textSize, setTextSize] = useTextSize()
  return (
    <SetupWizard
      settings={null}
      onApply={onApply}
      onTestCat={() => Promise.resolve({} as never)}
      onSkip={onSkip}
      askExperience={firstRun}
      rerun={!firstRun}
      look={{ theme: choice, skin, onTheme: setTheme, onSkin: setSkin, textSize, onTextSize: setTextSize, onOpenAppearance }}
      layoutChoice={layoutChoice}
    />
  )
}

const dots = () => [...document.querySelectorAll('.wizard-dot')].map((d) => d.textContent?.replace(/\s+/g, ' ').trim())
const next = () => fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
const lookHeading = () => screen.queryByRole('heading', { name: EN['setup.look.title'] })
const card = (name: string) => screen.getByRole('button', { name })
const pressedCards = () =>
  [...document.querySelectorAll('.theme-card[aria-pressed="true"]')].map((b) => b.querySelector('.theme-card-name')?.textContent)

beforeEach(() => {
  localStorage.clear()
  for (const a of ['data-theme', 'data-skin', 'data-text-size']) root.removeAttribute(a)
})
afterEach(cleanup)

describe('the Look and feel step: where it is', () => {
  it('is the second step of a first run, right after About you', () => {
    render(<Host />)
    expect(dots()).toEqual([
      `1 ${EN['setup.steps.about']}`,
      `2 ${EN['setup.steps.look']}`,
      `3 ${EN['setup.steps.station']}`,
      `4 ${EN['setup.steps.rig']}`,
      `5 ${EN['setup.steps.log']}`,
      `6 ${EN['setup.steps.finish']}`,
    ])
    // It opens on About you, and one Next is Look and feel: before the station, the rig or the log.
    expect(screen.getByRole('heading', { name: EN['setup.about.title'] })).toBeTruthy()
    expect(lookHeading()).toBeNull()
    next()
    expect(lookHeading()).toBeTruthy()
    expect(document.querySelector('.wizard-dots')?.getAttribute('aria-label')).toBe(
      EN['setup.steps.aria'].replace('{{n}}', '2').replace('{{total}}', '6').replace('{{title}}', EN['setup.steps.look']),
    )
    expect(document.querySelector('.wizard-dot.cur')?.textContent).toContain(EN['setup.steps.look'])
    // Next goes on to the station, and Back from there returns here, then to About you.
    next()
    expect(screen.getByRole('heading', { name: EN['setup.station.title'] })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(lookHeading()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(screen.getByRole('heading', { name: EN['setup.about.title'] })).toBeTruthy()
  })

  it('re-run from Settings, the wizard still opens on the station, with Look and feel one step back', () => {
    render(<Host firstRun={false} />)
    // The four steps keep the numbers a re-run always gave them; Look and feel stands before them,
    // an extra page with no number of its own.
    expect(dots()).toEqual([
      EN['setup.steps.look'],
      `1 ${EN['setup.steps.station']}`,
      `2 ${EN['setup.steps.rig']}`,
      `3 ${EN['setup.steps.log']}`,
      `4 ${EN['setup.steps.finish']}`,
    ])
    expect(screen.getByRole('heading', { name: EN['setup.station.title'] })).toBeTruthy()
    const stepAria = (n: string, title: string) => EN['setup.steps.aria'].replace('{{n}}', n).replace('{{total}}', '4').replace('{{title}}', title)
    expect(document.querySelector('.wizard-dots')?.getAttribute('aria-label')).toBe(stepAria('1', EN['setup.steps.station']))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(lookHeading()).toBeTruthy()
    expect(document.querySelector('.wizard-dots')?.getAttribute('aria-label')).toBe(EN['setup.steps.look'])
    expect(document.querySelector('.wizard-dot.cur')?.textContent?.trim()).toBe(EN['setup.steps.look'])
    // Next goes on to step 1, and its dot goes straight back.
    next()
    expect(document.querySelector('.wizard-dots')?.getAttribute('aria-label')).toBe(stepAria('1', EN['setup.steps.station']))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.steps.look'] }))
    expect(lookHeading()).toBeTruthy()
    // The first step of this run: nothing is before it.
    expect(screen.queryByRole('button', { name: EN['setup.nav.back'] })).toBeNull()
  })

  it('a wizard handed no look shows no such step (control)', () => {
    render(<SetupWizard settings={null} onApply={() => {}} onTestCat={() => Promise.resolve({} as never)} onSkip={() => {}} askExperience />)
    expect(dots().some((d) => d?.includes(EN['setup.steps.look']))).toBe(false)
    next()
    expect(screen.getByRole('heading', { name: EN['setup.station.title'] })).toBeTruthy()
  })
})

describe('the Look and feel step: what it offers', () => {
  it('every look is a card with its name, its line and a picture painted by that theme', () => {
    render(<Host />)
    next()
    const want: [string, string, string, string | null][] = [
      [EN['theme.light.label'], EN['theme.light.line'], 'light', null],
      [EN['theme.dark.label'], EN['theme.dark.line'], 'dark', null],
      // A built-in theme's name and line, by the keys its table row names (English here).
      ...SKINS.map((s): [string, string, string, string | null] => [t(s.labelKey), t(s.lineKey), s.base, s.id]),
    ]
    expect(document.querySelectorAll('.theme-card').length).toBe(3 + SKINS.length)
    for (const [name, line, base, skin] of want) {
      const c = card(name)
      expect(c.textContent, name).toContain(line)
      const thumbs = c.querySelectorAll('.theme-thumb')
      expect(thumbs.length, `${name}: one picture`).toBe(1)
      // The picture carries the theme's own attributes: the palette blocks paint it, not this code.
      expect(thumbs[0].getAttribute('data-theme'), name).toBe(base)
      expect(thumbs[0].getAttribute('data-skin'), name).toBe(skin)
      expect(thumbs[0].getAttribute('style'), `${name}: a colour written inline`).toBeNull()
    }
    // The cards' ids are the same on every mount (a generated id is not), and none is used twice.
    const ids = [...document.querySelectorAll('.theme-card [id]')].map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('wizard-look-dark-name')
    // System is the two it chooses between.
    const system = [...card(EN['theme.system.label']).querySelectorAll('.theme-thumb')].map((t) => t.getAttribute('data-theme'))
    expect(system).toEqual(['light', 'dark'])
    // Three named groups, and Text size with its three sizes.
    for (const g of [EN['theme.family.standard'], EN['theme.family.rig'], EN['theme.family.modern']]) expect(screen.getByText(g)).toBeTruthy()
    const sizes = within(screen.getByRole('group', { name: EN['settings.workspace.textSize.label'] })).getAllByRole('button')
    expect(sizes.map((b) => b.textContent)).toEqual([
      EN['settings.workspace.textSize.normal'],
      EN['settings.workspace.textSize.large'],
      EN['settings.workspace.textSize.larger'],
    ])
  })

  it('the picture of the look on screen is a picture: no control in it, and a screen reader is not shown it', () => {
    render(<Host />)
    next()
    const preview = document.querySelector('.look-preview') as HTMLElement
    expect(preview).toBeTruthy()
    expect(preview.getAttribute('aria-hidden')).toBe('true')
    expect(preview.querySelectorAll('button, a, input, select, [tabindex], [role="button"]').length).toBe(0)
  })

  it('on a first run the way to Settings is words, not a link; on a re-run it is a link that leaves for Appearance', () => {
    const first = render(<Host />)
    next()
    expect(screen.getByText(EN['setup.look.more']).tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { name: EN['setup.look.more'] })).toBeNull()
    first.unmount()
    const open = vi.fn()
    render(<Host firstRun={false} onOpenAppearance={open} />)
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('on a re-run the link keeps the station edits: they are applied as Finish applies them, then Appearance opens', () => {
    const order: string[] = []
    const apply = vi.fn((..._a: unknown[]) => order.push('apply'))
    const open = vi.fn(() => order.push('open'))
    render(<Host firstRun={false} onApply={apply} onOpenAppearance={open} />)
    fireEvent.change(screen.getByRole('textbox', { name: EN['setup.station.callsign.label'] }), { target: { value: 'W1AW' } })
    fireEvent.change(screen.getByRole('textbox', { name: new RegExp('^' + EN['setup.station.grid.label']) }), { target: { value: 'FN31' } })
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    expect(order).toEqual(['apply', 'open'])
    expect(apply.mock.calls[0][4]).toMatchObject({ mycall: 'W1AW', mygrid: 'FN31' })
  })

  it('on a re-run the link keeps a Layout pick too: Simple picked, Back to Look, the link applies it as Finish would', () => {
    const order: string[] = []
    const onPick = vi.fn((l: Layout) => order.push('pick ' + l))
    const apply = vi.fn((..._a: unknown[]) => order.push('apply'))
    const open = vi.fn(() => order.push('open'))
    render(<Host firstRun={false} onApply={apply} onOpenAppearance={open} layoutChoice={{ current: 'full', suggested: 'full', onPick }} />)
    // Station → rig → log → Layout.
    for (let i = 0; i < 3; i++) next()
    expect(screen.getByRole('heading', { name: EN['setup.layout.title'] })).toBeTruthy()
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-layout-card="simple"]')!)
    // Back past the log, rig and station to Look and feel.
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(lookHeading()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    expect(onPick).toHaveBeenCalledWith('simple')
    expect(order).toEqual(['pick simple', 'apply', 'open'])
  })

  it('on a re-run the link writes no Layout pick where the layout was left as it is', () => {
    const onPick = vi.fn()
    const open = vi.fn()
    render(<Host firstRun={false} onOpenAppearance={open} layoutChoice={{ current: 'simple', suggested: 'full', onPick }} />)
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    expect(open).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('on a re-run with a malformed grid the link writes nothing and goes to the station, where the grid is', () => {
    const apply = vi.fn()
    const open = vi.fn()
    render(<Host firstRun={false} onApply={apply} onOpenAppearance={open} />)
    fireEvent.change(screen.getByRole('textbox', { name: new RegExp('^' + EN['setup.station.grid.label']) }), { target: { value: 'ZZ99zz9' } })
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    expect(apply).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: EN['setup.station.title'] })).toBeTruthy()
    expect((screen.getByRole('textbox', { name: new RegExp('^' + EN['setup.station.grid.label']) }) as HTMLInputElement).value).toBe('ZZ99zz9')
  })
})

describe('the Look and feel step: a pick is live, and is the pick', () => {
  it('a fresh install that has not chosen is Dark, and Dark is the pressed card', () => {
    render(<Host />)
    next()
    expect(painted()).toEqual({ theme: 'dark', skin: null, text: 'normal' })
    expect(pressedCards()).toEqual([EN['theme.dark.label']])
    // Looking is not choosing: nothing is stored until a card is pressed.
    expect(stored().theme).toBeNull()
    expect(stored().skin).toBeNull()
  })

  it('picking a card repaints the window at once: a built-in theme, then Light, then a light theme', () => {
    render(<Host />)
    next()
    fireEvent.click(card(EN['theme.lagoon.label']))
    expect(painted()).toMatchObject({ theme: 'dark', skin: 'lagoon' })
    expect(pressedCards()).toEqual([EN['theme.lagoon.label']])
    fireEvent.click(card(EN['theme.light.label']))
    expect(painted()).toMatchObject({ theme: 'light', skin: null })
    expect(pressedCards()).toEqual([EN['theme.light.label']])
    fireEvent.click(card(EN['theme.paper.label']))
    expect(painted()).toMatchObject({ theme: 'light', skin: 'paper' })
    // A dark theme from the light page takes the page to its base with it.
    fireEvent.click(card(EN['theme.amberLcd.label']))
    expect(painted()).toMatchObject({ theme: 'dark', skin: 'amber-lcd' })
    expect(pressedCards()).toEqual([EN['theme.amberLcd.label']])
  })

  it('every card repaints to its own theme (the whole gallery, not three of it)', () => {
    render(<Host />)
    next()
    for (const s of SKINS) {
      fireEvent.click(card(t(s.labelKey)))
      expect(painted(), s.id).toMatchObject({ theme: s.base, skin: s.id })
    }
    fireEvent.click(card(EN['theme.dark.label']))
    expect(painted()).toMatchObject({ theme: 'dark', skin: null })
  })

  it('Text size repaints at once too', () => {
    render(<Host />)
    next()
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.textSize.larger'] }))
    expect(painted().text).toBe('larger')
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.textSize.large'] }))
    expect(painted().text).toBe('large')
  })

  it('the pick is stored as a pick in Settings is, and the next launch opens on it', () => {
    const first = render(<Host />)
    next()
    fireEvent.click(card(EN['theme.slate.label']))
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.textSize.large'] }))
    expect(stored()).toEqual({ theme: 'dark', skin: 'slate', text: 'large' })
    // The next launch: a new document, the same storage.
    first.unmount()
    for (const a of ['data-theme', 'data-skin', 'data-text-size']) root.removeAttribute(a)
    render(<Host firstRun={false} />)
    expect(painted()).toEqual({ theme: 'dark', skin: 'slate', text: 'large' })
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(pressedCards()).toEqual([EN['theme.slate.label']])
    expect(screen.getByRole('button', { name: EN['settings.workspace.textSize.large'] }).getAttribute('aria-pressed')).toBe('true')
  })

  it('System is a pick here like any other, stored as System', () => {
    render(<Host />)
    next()
    fireEvent.click(card(EN['theme.system.label']))
    expect(stored().theme).toBe('system')
    expect(pressedCards()).toEqual([EN['theme.system.label']])
  })

  it('skipping the wizard after a pick keeps the pick: there is nothing to apply and nothing to undo', () => {
    const onSkip = vi.fn()
    render(<Host onSkip={onSkip} />)
    next()
    fireEvent.click(card(EN['theme.nebula.label']))
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.skip'] }))
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(painted()).toMatchObject({ theme: 'dark', skin: 'nebula' })
    expect(stored()).toMatchObject({ theme: 'dark', skin: 'nebula' })
  })
})

describe('the Look and feel step: Stop TX is read where it is, never assumed', () => {
  // jsdom lays nothing out, so the boxes are given: the box, its row and its foot row, and the stop layer's
  // mirror where a screen put Stop TX (the numbers are the browser's at 780×438, the smallest window).
  const rects = new Map<string, Partial<DOMRect>>()
  const at = (r: Partial<DOMRect>) => ({ width: (r.right ?? 0) - (r.left ?? 0), height: (r.bottom ?? 0) - (r.top ?? 0), x: r.left, y: r.top, ...r }) as DOMRect
  let layer: HTMLDivElement
  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { value: 438, configurable: true })
    rects.clear()
    rects.set('.ui-dialog', { left: 15, top: 18, right: 765, bottom: 425 })
    rects.set('.wizard-look', { left: 35, top: 60, right: 735, bottom: 900 })
    rects.set('.wizard-actions', { left: 35, top: 375, right: 735, bottom: 425 })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      for (const [sel, r] of rects) if (this.matches(sel)) return at(r)
      return at({ left: 0, top: 0, right: 0, bottom: 0 })
    })
    layer = document.createElement('div')
    layer.className = 'stop-layer'
    document.body.appendChild(layer)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    layer.remove()
  })
  const mirror = (r: Partial<DOMRect>) => {
    const m = document.createElement('button')
    m.setAttribute('data-stop-mirror', '')
    layer.appendChild(m)
    rects.set('[data-stop-mirror]', r)
  }
  const look = () => document.querySelector<HTMLElement>('.wizard-look')!
  const dialog = () => document.querySelector<HTMLElement>('.ui-dialog')!
  const openLook = () => {
    render(<Host firstRun={false} />)
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(lookHeading()).toBeTruthy()
  }

  it('no Stop TX over the box: the columns keep their own widths and the box its height', () => {
    openLook()
    expect(look().getAttribute('data-stop-side')).toBeNull()
    expect(look().querySelector<HTMLElement>('.wizard-look-side')!.style.getPropertyValue('--look-floor')).toBe('')
    expect(dialog().style.getPropertyValue('--look-max-h')).toBe('')
  })

  it("at the top of the box's right (Simple's Settings, a re-run): the words and picture stand there, wide enough", () => {
    mirror({ left: 610, top: 93, right: 689, bottom: 125 })
    openLook()
    expect(look().getAttribute('data-stop-side')).toBe('right')
    // The choices end before Stop TX begins: 735 - 610, and a pixel of rounding.
    expect(look().querySelector<HTMLElement>('.wizard-look-side')!.style.getPropertyValue('--look-floor')).toBe('126px')
    expect(dialog().style.getPropertyValue('--look-max-h')).toBe('')
  })

  it("part way down the box's left (Full FT): the words and picture stand on the left, past Stop TX", () => {
    mirror({ left: 190, top: 201, right: 252, bottom: 222 })
    openLook()
    expect(look().getAttribute('data-stop-side')).toBe('left')
    expect(look().querySelector<HTMLElement>('.wizard-look-side')!.style.getPropertyValue('--look-floor')).toBe('218px')
  })

  it("at the box's foot, across its Back, Skip and Next (Simple FT): the box ends above Stop TX, and gets its height back after", () => {
    mirror({ left: 343, top: 356, right: 452, bottom: 390 })
    openLook()
    expect(dialog().style.getPropertyValue('--look-max-h')).toBe('337px')
    // Ended above it, nothing of the box is under Stop TX: no column floor.
    expect(look().getAttribute('data-stop-side')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
    expect(dialog().style.getPropertyValue('--look-max-h')).toBe('')
  })

  it('Stop TX drawn after the step opened (the layer redraws a mirror) is read as it is drawn', async () => {
    openLook()
    expect(look().getAttribute('data-stop-side')).toBeNull()
    mirror({ left: 610, top: 93, right: 689, bottom: 125 })
    await waitFor(() => expect(look().getAttribute('data-stop-side')).toBe('right'))
  })
})
