// @vitest-environment jsdom
//
// A VERTICAL LABEL IS WRITTEN BY A SPAN, NEVER BY THE BUTTON THAT HOLDS IT. WebKitGTK (Nexus on Linux) computes
// `writing-mode` on a <button> as horizontal-tb whatever the sheet says, while it still applies a `transform`: so the
// voice keyer's spine label, `writing-mode: vertical-rl` + `rotate(180deg)` on the fold button, came out as horizontal
// text turned upside down, and the folded map pills laid their words out sideways past a 2rem-wide button. A span
// inside the button takes the vertical writing in every engine. The guard, computed through the real sheets in the
// order the app loads them: wherever these labels stand vertical, the vertical writing (and the keyer's half turn)
// wins on the span, and no form control wins a vertical writing-mode or a transform of its own.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { chainOf, parseRules, winnerAt } from '../cssCascade'
import { VoiceKeyerFold } from './radioScreen'
import { MapLayersPanel } from './MapLayersPanel'
import { MapInsightRail } from './prop/MapInsightRail'
import type { PropagationSnapshot } from '../types'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
const RULES = parseRules([read('./radioScreen.css'), read('../styles.css'), read('../cockpit-panes.css')].join('\n'))

const won = (el: Element, ...props: string[]) => winnerAt(RULES, 'dark', chainOf(el), ...props)?.value ?? null
const FORM_CONTROLS = 'button, input, select, textarea'

/** No form control in `root` (itself included) wins a vertical writing-mode or a transform. */
function expectNoVerticalControl(root: Element, where: string) {
  const controls = [...(root.matches(FORM_CONTROLS) ? [root] : []), ...root.querySelectorAll(FORM_CONTROLS)]
  expect(controls.length, `${where}: the fixture has a control to check`).toBeGreaterThan(0)
  for (const c of controls) {
    const wm = won(c, 'writing-mode')
    expect(wm == null || wm === 'horizontal-tb', `${where}: <${c.tagName.toLowerCase()} class="${c.className}"> wins writing-mode ${wm}`).toBe(true)
    const tf = won(c, 'transform')
    expect(tf == null || tf === 'none', `${where}: <${c.tagName.toLowerCase()} class="${c.className}"> wins transform ${tf}`).toBe(true)
  }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("the voice keyer's fold label", () => {
  const renderIn = (dock: (d: HTMLElement) => void) => {
    const { container } = render(
      <div className="radio-dock">
        <VoiceKeyerFold open onToggle={() => {}}>
          <div className="vk" />
        </VoiceKeyerFold>
      </div>,
    )
    const d = container.querySelector<HTMLElement>('.radio-dock')!
    dock(d)
    const fold = container.querySelector('.ph-keyer-fold')!
    return { fold, label: fold.querySelector('.ph-keyer-fold-label') }
  }

  it("in the dock's row: the span reads bottom to top, the button stays horizontal", () => {
    const { fold, label } = renderIn(() => {})
    expect(label, 'the fold button writes its words through a label span').not.toBeNull()
    expect(won(label!, 'writing-mode')).toBe('vertical-rl')
    expect(won(label!, 'transform')).toBe('rotate(180deg)')
    // The button is a flex box: its span is then a block (a transform does not apply to a plain inline box), and
    // WebKit sizes the button around the span's columns (as an inline-block it sized it for one and the second spilled).
    expect(won(fold, 'display')).toBe('flex')
    expectNoVerticalControl(fold, "the dock's row")
    // The accessible name is the label's text, unchanged.
    expect(fold.textContent).toBe(label!.textContent)
  })

  for (const [form, apply] of [
    ['stacked on a narrow frame', (d: HTMLElement) => d.classList.add('radio-dock-stack')],
    ['folded into the flow', (d: HTMLElement) => d.setAttribute('data-fold', 'on')],
  ] as const) {
    it(`${form}: the label is horizontal and upright`, () => {
      const { fold, label } = renderIn(apply)
      expect(won(label!, 'writing-mode')).toBeNull()
      expect(won(label!, 'transform')).toBeNull()
      expectNoVerticalControl(fold, form)
    })
  }
})

describe('the folded map pills', () => {
  it('Layers: its label span is vertical, the button is not', () => {
    for (const cls of ['map-layers', 'globe3d-layers']) {
      const { container } = render(
        <MapLayersPanel className={cls} title="Layers" narrow>
          <div />
        </MapLayersPanel>,
      )
      const pill = container.querySelector(`button.${cls}.collapsed`)!
      expect(pill, `${cls}: folded`).not.toBeNull()
      expect(won(pill.querySelector('.ml-pill-label')!, 'writing-mode')).toBe('vertical-rl')
      expectNoVerticalControl(pill, `${cls} pill`)
      cleanup()
    }
  })

  it('Conditions rail: its label span is vertical, the button is not', () => {
    const { container } = render(<MapInsightRail prop={{} as PropagationSnapshot} foldedByDefault />)
    const pill = container.querySelector('button.map-insights.collapsed')!
    expect(pill, 'folded').not.toBeNull()
    expect(won(pill.querySelector('.mi-pill-label')!, 'writing-mode')).toBe('vertical-rl')
    expectNoVerticalControl(pill, 'Conditions rail pill')
  })
})
