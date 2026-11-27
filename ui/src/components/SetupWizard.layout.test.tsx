// @vitest-environment jsdom
//
// THE SETUP WIZARD'S LAYOUT STEP (components/WizardLayoutStep): asked where the host hands it over, between the log
// and the finish; a picture of each operating screen in each layout; a new install on a small screen opens on
// Simple; nothing is applied until Finish, and Skip applies nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { SetupWizard } from './SetupWizard'
import { EN } from '../i18n'
import type { Layout } from '../features/layout'

vi.mock('../api', () => ({
  importAdif: vi.fn(),
  detectRigs: vi.fn(() => Promise.resolve([])),
  discoverFlex: vi.fn(() => Promise.resolve([])),
  tciProbe: vi.fn(() => Promise.resolve({ host: '127.0.0.1', resolved: true, tried: [], found: null })),
  getAudioDevices: vi.fn(() => Promise.resolve({ input: [], output: [] })),
  getRigModels: vi.fn(() => Promise.resolve([])),
  getAllRigModels: vi.fn(() => Promise.resolve([])),
  probeCatPorts: vi.fn(() => Promise.resolve({ found: false, detail: 'no rig answered' })),
  addRadio: vi.fn(() => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ radios: [] })),
  updateRadioProfile: vi.fn(() => Promise.resolve(null)),
  getCredentialsStatus: vi.fn(() => Promise.resolve([])),
}))

beforeEach(() => {
  localStorage.clear()
})
afterEach(cleanup)

function renderWizard(layoutChoice?: { current: Layout; suggested: Layout }, rerun = false) {
  const onApply = vi.fn()
  const onSkip = vi.fn()
  const onPick = vi.fn()
  render(
    <SetupWizard
      settings={null as never}
      onApply={onApply}
      onTestCat={vi.fn(() => Promise.resolve({} as never)) as never}
      onSkip={onSkip}
      rerun={rerun}
      layoutChoice={layoutChoice ? { ...layoutChoice, onPick } : undefined}
    />,
  )
  return { onApply, onSkip, onPick }
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /Next/ }))
const dots = () => [...document.querySelectorAll('.wizard-dot')].map((d) => d.getAttribute('title'))
const card = (l: Layout) => document.querySelector<HTMLButtonElement>(`[data-layout-card="${l}"]`)!
const toLayout = () => {
  for (let i = 0; i < 3; i++) next()
}

describe('where the step stands', () => {
  it('not asked (no host handed it over): the four steps, exactly as they were', () => {
    renderWizard()
    expect(dots()).toEqual([EN['setup.steps.station'], EN['setup.steps.rig'], EN['setup.steps.log'], EN['setup.steps.finish']])
    toLayout()
    expect(screen.getByRole('heading', { name: EN['setup.finish.title'] })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: EN['setup.layout.title'] })).toBeNull()
  })

  it('asked: a fifth step between the log and the finish, and the finish is still the last', () => {
    renderWizard({ current: 'full', suggested: 'full' })
    expect(dots()).toEqual([EN['setup.steps.station'], EN['setup.steps.rig'], EN['setup.steps.log'], EN['setup.steps.layout'], EN['setup.steps.finish']])
    toLayout()
    expect(screen.getByRole('heading', { name: EN['setup.layout.title'] })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Finish/ }), 'Finish is offered on the last step only').toBeNull()
    next()
    expect(screen.getByRole('heading', { name: EN['setup.finish.title'] })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Finish/ })).toBeTruthy()
    // Back returns to it.
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(screen.getByRole('heading', { name: EN['setup.layout.title'] })).toBeTruthy()
  })
})

describe('the choice, by looking', () => {
  it('two cards, each with a picture of FT8, CW and Phone in that layout, each picture named for what it shows', () => {
    renderWizard({ current: 'full', suggested: 'full' })
    toLayout()
    for (const l of ['full', 'simple'] as const) {
      const imgs = within(card(l)).getAllByRole('img') as HTMLImageElement[]
      const name = EN[l === 'simple' ? 'layout.simple' : 'layout.full']
      expect(imgs.map((i) => i.alt)).toEqual(['FT8', 'CW', 'Phone'].map((mode) => `${mode} in the ${name} layout`))
      // Six different pictures: a card never shows the other layout's.
      for (const i of imgs) expect(i.getAttribute('src')).toBeTruthy()
      for (const i of imgs) expect([i.width, i.height], 'a size on the element, so nothing jumps as it loads').toEqual([480, 270])
    }
    const all = [...document.querySelectorAll<HTMLImageElement>('.wizard-layout-shot img')].map((i) => i.getAttribute('src'))
    expect(new Set(all).size).toBe(6)
  })

  it('says how to change it afterwards', () => {
    renderWizard({ current: 'full', suggested: 'full' })
    toLayout()
    expect(screen.getByText(EN['setup.layout.later'])).toBeTruthy()
  })

  it('a new install on a small screen opens on Simple, marked as suggested; on a big one on Full, unmarked', () => {
    renderWizard({ current: 'full', suggested: 'simple' })
    toLayout()
    expect(card('simple').getAttribute('aria-pressed')).toBe('true')
    expect(card('full').getAttribute('aria-pressed')).toBe('false')
    expect(card('simple').textContent).toContain(EN['setup.layout.suggested'])
    cleanup()
    renderWizard({ current: 'full', suggested: 'full' })
    toLayout()
    expect(card('full').getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).not.toContain(EN['setup.layout.suggested'])
  })

  it('a re-run opens on the layout that is on now, whatever the screen suggests: an existing install is never switched by walking through', () => {
    const { onPick } = renderWizard({ current: 'full', suggested: 'simple' }, true)
    toLayout()
    expect(card('full').getAttribute('aria-pressed')).toBe('true')
    next()
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    expect(onPick).not.toHaveBeenCalled()
  })
})

describe('nothing is applied by looking', () => {
  it('Finish applies the pick, once, and only where it is a change', () => {
    const a = renderWizard({ current: 'full', suggested: 'simple' })
    toLayout()
    expect(a.onPick).not.toHaveBeenCalled()
    next()
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    expect(a.onPick.mock.calls).toEqual([['simple']])
    expect(a.onApply).toHaveBeenCalledTimes(1)
    cleanup()
    // The operator picks Full instead on the small screen: nothing to change.
    const b = renderWizard({ current: 'full', suggested: 'simple' })
    toLayout()
    fireEvent.click(card('full'))
    expect(card('full').getAttribute('aria-pressed')).toBe('true')
    next()
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    expect(b.onPick).not.toHaveBeenCalled()
  })

  it('Skip applies nothing, from the layout step with Simple picked', () => {
    const { onPick, onSkip, onApply } = renderWizard({ current: 'full', suggested: 'simple' })
    toLayout()
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.skip'] }))
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
    expect(onApply).not.toHaveBeenCalled()
  })

  it('a pick made on the step is kept across Back and Next', () => {
    renderWizard({ current: 'full', suggested: 'full' })
    toLayout()
    fireEvent.click(card('simple'))
    next()
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    expect(card('simple').getAttribute('aria-pressed')).toBe('true')
  })
})
