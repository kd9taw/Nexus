// @vitest-environment jsdom
//
// THE CENSUS'S READING OF WHAT A PRESS ADDED (census.testkit.tsx `newControls`): the controls on
// screen after a press that were not on it before. A control still on screen is the same control,
// whatever other controls share its look; only a control that is genuinely new is reported, under its
// own name. A census that matched by look alone could file a menu's checkboxes as the screen's own
// and report the screen's checkboxes in the menu's place: a control the menu holds would then vanish
// from the manifest unnoticed.
import { computeAccessibleName } from 'dom-accessibility-api'
import { afterEach, describe, expect, it } from 'vitest'
import { controls, newControls } from './census.testkit'

const names = (els: Element[]) => els.map((el) => computeAccessibleName(el))

/** A checkbox named by the label wrapped around it, as the app's filter rows and menus draw them. */
function wrapped(name: string): HTMLLabelElement {
  const label = document.createElement('label')
  const box = document.createElement('input')
  box.type = 'checkbox'
  label.append(box, document.createTextNode(` ${name}`))
  return label
}

/** A container of label-wrapped checkboxes. */
function boxes(...ns: string[]): HTMLDivElement {
  const div = document.createElement('div')
  div.append(...ns.map(wrapped))
  return div
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('newControls', () => {
  it("reports a menu's checkboxes as new, by name, when it opens before checkboxes already on screen", () => {
    const header = document.createElement('header')
    const roster = boxes('Hide blocked', 'Hide worked', 'Needed only')
    document.body.append(header, roster)
    const before = controls()
    // The menu opens in the header, before the roster in document order.
    header.append(boxes('Dashboard rail', 'Waterfall', 'TX Meters'))
    expect(names(newControls(before))).toEqual(['Dashboard rail', 'Waterfall', 'TX Meters'])
  })

  it('reports them after the on-screen checkboxes too', () => {
    const roster = boxes('Hide blocked', 'Hide worked')
    document.body.append(roster)
    const before = controls()
    document.body.append(boxes('Dashboard rail'))
    expect(names(newControls(before))).toEqual(['Dashboard rail'])
  })

  it('tells checkboxes named by <label for> and by aria-labelledby apart from the ones already on screen', () => {
    const header = document.createElement('header')
    document.body.append(header, boxes('Hide worked'))
    const before = controls()
    const label = document.createElement('label')
    label.htmlFor = 'menu-waterfall'
    label.textContent = 'Waterfall'
    const forBox = document.createElement('input')
    forBox.type = 'checkbox'
    forBox.id = 'menu-waterfall'
    const name = document.createElement('span')
    name.id = 'menu-rail-name'
    name.textContent = 'Dashboard rail'
    const ariaBox = document.createElement('div')
    ariaBox.setAttribute('role', 'checkbox')
    ariaBox.setAttribute('tabindex', '0')
    ariaBox.setAttribute('aria-labelledby', 'menu-rail-name')
    header.append(label, forBox, name, ariaBox)
    expect(names(newControls(before))).toEqual(['Waterfall', 'Dashboard rail'])
  })

  it('does not report a control drawn again as a fresh element in place of the one that went', () => {
    const roster = boxes('Hide blocked', 'Hide worked')
    document.body.append(roster)
    const before = controls()
    // The roster re-renders its rows as new elements (a re-keyed list), and the menu adds one.
    roster.replaceChildren(wrapped('Hide blocked'), wrapped('Hide worked'))
    document.body.prepend(boxes('Waterfall'))
    expect(names(newControls(before))).toEqual(['Waterfall'])
  })

  it('reports a control drawn in place of one that went when it is not the same control', () => {
    const roster = boxes('Hide blocked', 'Hide worked')
    document.body.append(roster)
    const before = controls()
    roster.replaceChildren(wrapped('Hide blocked'), wrapped('Show worked'))
    expect(names(newControls(before))).toEqual(['Show worked'])
  })
})
