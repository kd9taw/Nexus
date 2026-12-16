// @vitest-environment jsdom
//
// THE SHELL'S SHEET, COMPUTED (shell/shell.css over styles.css and cockpit-panes.css, in import order):
// the contract at the head of the sheet, read through the real selector engine with the cascade
// resolved (cssCascade.testkit: importance, then specificity, then source order), on the DOM the
// components build. Never a presence match: each case names an element and reads what wins on it.
//
// jsdom lays nothing out, so this is the cascade's half. The geometry (the bar on one line at 1366 px
// in nine languages, nothing clipped, navigation never scrolled to, Stop TX where it was) is real
// Chrome's: scripts/browser-probe --desktop nav, topbar, stopvisible.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { loadSheets, css, pxOf, atToken } from '../cssCascade.testkit'
import { VIEWPORT_TIERS } from '../useViewport'

beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css', 'shell/shell.css']))

const BAR_CHILDREN = ['shell-brand', 'mycall', 'shell-areas', 'shell-opslot topbar-opchip', 'status-lane', 'txrx-indicator rx', 'shell-dial', 'shell-cat cockpit-cat ok', 'shell-now', 'nb-chip nb-rail shell-dash', 'mode-current', 'utc-clock', 'shell-layout nb-chip']

/** The two bars as the components build them, on a screen with the four transmit buttons. */
function mount(viewport: string, fit = 0) {
  document.documentElement.setAttribute('data-viewport', viewport)
  document.body.innerHTML =
    '<div class="app">' +
    `<header class="shell-bar" data-fit="${fit}">` +
    BAR_CHILDREN.map((c) => (c === 'shell-areas' ? '<nav class="shell-areas"><button class="shell-area active">A</button><button class="shell-area">B</button></nav>' : `<span class="${c}"></span>`)).join('') +
    '</header>' +
    '<div class="shell-row">' +
    '<span class="shell-row-label">LOG</span>' +
    '<nav class="shell-sections"><button class="shell-section active">A</button><button class="shell-section">B</button></nav>' +
    '<div class="shell-tools"><button class="theme-chip">Help</button><div class="rx-level"></div></div>' +
    '<div class="op-controls shell-tx"><button class="op-btn monitor">TX Off</button><button class="op-btn tune">Tune</button>' +
    '<button class="op-btn stop" data-stop-control="stop-tx">Stop TX</button><button class="op-btn hold">Hold Tx</button></div>' +
    '</div>' +
    '<div class="shell"><main class="layout single"></main><aside class="shell-stage" hidden></aside></div>' +
    '</div>'
  const q = (sel: string) => document.querySelector(sel)!
  return { bar: q('.shell-bar'), row: q('.shell-row'), tx: q('.shell-tx'), q }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('two bars: 44 and 34 px, never a fixed height, never a scroller, never clipped', () => {
  it.each(VIEWPORT_TIERS)('[data-viewport=%s]', (vp) => {
    const { bar, row } = mount(vp)
    expect(pxOf(bar, 'min-height')).toBe(44)
    expect(pxOf(row, 'min-height')).toBe(34)
    for (const el of [bar, row]) {
      // `min-height`, so larger text grows it: a fixed height would clip.
      expect(css(el, 'height'), `${el.className}: a fixed height`).toBeNull()
      for (const prop of ['overflow', 'overflow-x', 'overflow-y'])
        expect(css(el, prop), `${el.className}: ${prop}`).toBeNull()
      // When a line cannot hold its things it wraps, at any size: navigation is never scrolled to.
      expect(css(el, 'flex-wrap'), `${el.className}`).toBe('wrap')
      expect(css(el, 'flex'), `${el.className} never grows or shrinks in the window's column`).toBe('0 0 auto')
    }
  })

  it('the navs wrap inside themselves rather than run past the window, and never scroll', () => {
    const { q } = mount('sm')
    for (const sel of ['.shell-areas', '.shell-sections']) {
      expect(css(q(sel), 'flex-wrap'), sel).toBe('wrap')
      expect(pxOf(q(sel), 'min-width'), sel).toBe(0)
      expect(css(q(sel), 'overflow'), sel).toBeNull()
    }
  })
})

describe('the narrowest window: one flow per bar', () => {
  it('at xs the navs make no box, so their buttons wrap in the bar’s and the row’s own lines; at every other size they keep it', () => {
    for (const vp of VIEWPORT_TIERS) {
      const { q } = mount(vp, 6)
      for (const sel of ['.shell-areas', '.shell-sections'])
        if (vp === 'xs') expect(css(q(sel), 'display'), `${vp} ${sel}`).toBe('contents')
        else expect(css(q(sel), 'display'), `${vp} ${sel}`).toBe('flex')
    }
  })

  it('at xs the buttons themselves stay drawn, 28 px tall and 12 px text', () => {
    const { q } = mount('xs', 6)
    for (const sel of ['.shell-area', '.shell-section']) {
      expect(css(q(sel), 'display'), sel).not.toBe('none')
      expect(pxOf(q(sel), 'min-height'), sel).toBeGreaterThanOrEqual(28)
    }
    atToken('--text-scale', '1', () => expect(pxOf(q('.shell-area'), 'font-size')).toBeGreaterThanOrEqual(12))
  })
})

describe('what fits is decided in one place: the bar’s children are rigid, the lane and the chip take only free room', () => {
  it('every child of the bar but the status lane keeps its own width', () => {
    const { bar } = mount('md')
    for (const el of bar.children) {
      const cls = el.className.split(' ')[0]
      // The lane and the operator's cell take the bar's free room only (their rules are cockpit-panes.css's).
      if (cls === 'status-lane' || cls === 'shell-opslot') continue
      if (cls === 'shell-areas') {
        // The areas may shrink only to wrap their own buttons (alone on a line narrower than them).
        expect(css(el, 'flex')).toBe('0 1 auto')
        continue
      }
      // `flex: none`, as the engine spells it.
      expect(css(el, 'flex'), `.${cls} is not rigid: it would be squeezed before the fit level changes`).toBe('0 0 auto')
    }
  })

  it('the status lane is zero wide to the bar’s line: the bar’s gap and the lane’s margin are one property, at the stock level and the tight one', () => {
    for (const [fit, gap] of [[0, 10], [4, 10], [5, 6], [6, 6]] as const) {
      const { bar, q } = mount('md', fit)
      const lane = q('.status-lane')
      const declared = css(bar, '--chrome-bar-gap')
      expect(declared, `fit ${fit}`).toBe(`${gap}px`)
      atToken('--chrome-bar-gap', declared!, () => {
        expect(pxOf(bar, 'column-gap'), `fit ${fit}: the bar spaces its children by it`).toBe(gap)
        expect((css(lane, 'margin') ?? '').replace(/\s+/g, ''), `fit ${fit}: and the lane cancels it`).toContain(`calc(-1*${gap}px)`)
        expect(pxOf(lane, 'width')).toBe(0)
        // (That it is the bar's one grower, `flex: 1 1 0`, is cockpit-panes.test.ts's, on the sheet that declares it.)
      })
    }
  })

  it('the station picker’s overhang is the bar’s gap (the picker reaches 10 px past the call, into it)', () => {
    const { bar } = mount('md')
    expect(css(bar, '--chrome-bar-gap')).toBe('10px')
  })

  it('no fit level, and no size class, hides the callsign, an area, the TX lamp, CAT, the clock, the Dashboard switch or the layout switch', () => {
    const NEVER = ['.mycall', '.shell-areas', '.shell-area', '.txrx-indicator', '.shell-cat', '.utc-clock', '.shell-dash', '.shell-layout']
    for (const vp of VIEWPORT_TIERS)
      for (const fit of [0, 1, 2, 3, 4, 5, 6]) {
        const { q } = mount(vp, fit)
        for (const sel of NEVER) {
          expect(css(q(sel), 'display'), `${vp} fit ${fit}: ${sel}`).not.toBe('none')
          expect(css(q(sel), 'visibility'), `${vp} fit ${fit}: ${sel}`).toBeNull()
        }
      }
  })
})

describe('the room the Dashboard switch keeps', () => {
  it('the Now button draws its arrow alone at every size class: its word is clipped out of the line and kept for a screen reader', () => {
    for (const vp of VIEWPORT_TIERS) {
      mount(vp, 3)
      const now = document.querySelector('.shell-now')!
      now.className = 'shell-now shell-now-folded'
      now.innerHTML = '<button class="shell-now-btn"><span class="shell-now-word">NOW</span></button>'
      const word = now.querySelector('.shell-now-word')!
      expect(css(word, 'position'), vp).toBe('absolute')
      expect(css(word, 'width'), vp).toBe('1px')
      expect(css(word, 'clip-path'), vp).toBe('inset(50%)')
      // Clipped, never removed: `display: none` would take the word from a screen reader too.
      expect(css(word, 'display'), vp).not.toBe('none')
      expect(css(word, 'visibility'), vp).toBeNull()
    }
  })

  it('the switch is rigid and 28 px, and its icon form is a square cell', () => {
    const { q } = mount('lg', 3)
    const dash = q('.shell-dash')
    // Rigid either way it is written: it neither grows into the bar's free room nor gives any up.
    expect(['none', '0 0 auto']).toContain(css(dash, 'flex'))
    expect(pxOf(dash, 'min-height')).toBe(28)
    dash.className += ' nb-rail-compact'
    expect(pxOf(dash, 'min-width')).toBe(28)
  })
})

describe('the layout switch, the bar’s last thing', () => {
  it('is rigid and 28 px wherever it is drawn, and its icon form is a square cell', () => {
    // Its rule names no width class: below md the bar does not draw it at all (ShellBars.layout.test.tsx), so no
    // rule here makes it smaller there.
    for (const vp of VIEWPORT_TIERS) {
      const { q, bar } = mount(vp, 3)
      const sw = q('.shell-layout')
      expect(bar.lastElementChild, vp).toBe(sw)
      expect(['none', '0 0 auto'], vp).toContain(css(sw, 'flex'))
      expect(pxOf(sw, 'min-height'), vp).toBe(28)
      expect(css(sw, 'height'), vp).toBeNull()
      expect(css(sw, 'order'), 'never reordered').toBeNull()
      sw.className += ' shell-layout-compact'
      expect(pxOf(sw, 'min-width'), vp).toBe(28)
    }
  })

  it('while the layout cannot switch it reads as unavailable and still takes the press that says why', () => {
    const { q } = mount('md')
    const sw = q('.shell-layout')
    sw.setAttribute('aria-disabled', 'true')
    expect(css(sw, 'cursor')).toBe('not-allowed')
    // Never `pointer-events: none`: the press is what says "On the air".
    expect(css(sw, 'pointer-events')).toBeNull()
    expect(css(sw, 'display')).not.toBe('none')
  })
})

describe('⛔ the row’s four transmit buttons: last, at the right end, 32 px, at every size class', () => {
  it.each(VIEWPORT_TIERS)('[data-viewport=%s]', (vp) => {
    const { row, tx } = mount(vp)
    expect(row.lastElementChild, 'the row’s last item').toBe(tx)
    expect(css(tx, 'flex'), 'never squeezed').toBe('0 0 auto')
    expect(css(tx, 'display')).not.toBe('none')
    expect(css(tx, 'order'), 'never reordered').toBeNull()
    for (const b of tx.querySelectorAll('button')) {
      expect(pxOf(b, 'min-height'), `${b.textContent}: the floor for anything that transmits`).toBeGreaterThanOrEqual(32)
      expect(css(b, 'display'), `${b.textContent}`).not.toBe('none')
      expect(css(b, 'visibility'), `${b.textContent}`).toBeNull()
    }
    // Every line of the row packs to the right, and the sections are its one grower: on the sections'
    // line or on a line of their own, the four stand at the right end.
    expect(css(row, 'justify-content')).toBe('flex-end')
    expect(css(document.querySelector('.shell-sections')!, 'flex')).toBe('1 1 auto')
    for (const sel of ['.shell-tools', '.shell-tx'])
      expect(css(document.querySelector(sel)!, 'margin-left'), `${sel}: no margin that would split the free room`).toBeNull()
    // The tools never grow; narrower than themselves they wrap inside, to the right, and are never cut.
    const tools = document.querySelector('.shell-tools')!
    expect(css(tools, 'flex')).toBe('0 1 auto')
    expect(css(tools, 'flex-wrap')).toBe('wrap')
    expect(css(tools, 'justify-content')).toBe('flex-end')
    expect(css(tools, 'overflow')).toBeNull()
  })

  it('TX On and TX Off are one button with a floor for its wider word, so the latch never moves Stop TX', () => {
    // The floor is the wider word's text plus the button's own padding and hairlines, so it holds at
    // every text size; that the box really is the same with either word is real Chrome's to hold
    // (scripts/browser-probe --desktop shell).
    const { tx } = mount('md')
    expect(css(tx.querySelector('.op-btn.monitor')!, 'min-width')).toBe('calc(3.7em + 26px)')
  })

  it('Hold Tx has a floor for its ON wording in every language, so toggling it never moves Stop TX', () => {
    // As above: the widths themselves are real Chrome's to hold, in all nine languages.
    const { tx } = mount('md')
    const hold = tx.querySelector('.op-btn.hold')!
    const floor = (lang: string) => { document.documentElement.lang = lang; return css(hold, 'min-width') }
    try {
      for (const lang of ['en', 'es', 'fr', 'it', 'ja']) expect(floor(lang), lang).toBe('calc(6.7em + 26px)')
      for (const lang of ['de', 'zh-Hans', 'zh-Hant']) expect(floor(lang), lang).toBe('calc(7.8em + 26px)')
      expect(floor('ru')).toBe('calc(8.5em + 26px)')
    } finally {
      document.documentElement.removeAttribute('lang')
    }
  })
})

describe('readability floors in the chrome: 12 px text, 28 px controls', () => {
  it('the navigation’s buttons and the row’s tools', () => {
    const { q } = mount('md')
    expect(pxOf(q('.shell-area'), 'min-height')).toBeGreaterThanOrEqual(28)
    expect(pxOf(q('.shell-section'), 'min-height')).toBeGreaterThanOrEqual(28)
    expect(pxOf(q('.shell-row .theme-chip'), 'min-height')).toBeGreaterThanOrEqual(28)
  })
})

describe('the side stage', () => {
  it.each(VIEWPORT_TIERS)('[data-viewport=%s] a slot after the screen: what it holds is the shell’s own column, in flow, never an overlay; empty, it takes no room', (vp) => {
    const { q } = mount(vp)
    const stage = q('.shell-stage')
    expect(q('.shell').lastElementChild).toBe(stage)
    expect(css(stage, 'display'), 'empty and hidden').toBe('none')
    stage.removeAttribute('hidden')
    stage.setAttribute('data-stage', vp === 'xxl' || vp === 'xxxl' ? 'full' : 'narrow')
    // A slot: no box of its own, so the column it holds is the shell's flex item, sized as the rail always was.
    expect(css(stage, 'display')).toBe('contents')
    stage.innerHTML = '<section class="dash-rail"><div class="dash-rail-col"></div></section>'
    const col = q('.dash-rail')
    // Its basis is `--dash-rail-w` (the fitted width the rail writes inline; this reads the sheet's fallback).
    expect(css(col, 'flex'), 'the column’s width is its fitted width, shrinking first').toBe('0 1 300px')
    expect(css(col, 'position'), 'in flow beside the screen').toBe('relative')
    expect(css(col, 'min-width')).toBe('200px')
  })
})
