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
import { INTERACTIVE, SURFACE, controls, interactive, isSurface, letGoOfLastCopy, newControls, pressKey, readsWhatItShows, sig, snapshot, watchListeners } from './census.testkit'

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
    const before = snapshot()
    // The menu opens in the header, before the roster in document order.
    header.append(boxes('Dashboard rail', 'Waterfall', 'TX Meters'))
    expect(names(newControls(before))).toEqual(['Dashboard rail', 'Waterfall', 'TX Meters'])
  })

  it('reports them after the on-screen checkboxes too', () => {
    const roster = boxes('Hide blocked', 'Hide worked')
    document.body.append(roster)
    const before = snapshot()
    document.body.append(boxes('Dashboard rail'))
    expect(names(newControls(before))).toEqual(['Dashboard rail'])
  })

  it('tells checkboxes named by <label for> and by aria-labelledby apart from the ones already on screen', () => {
    const header = document.createElement('header')
    document.body.append(header, boxes('Hide worked'))
    const before = snapshot()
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
    const before = snapshot()
    // The roster re-renders its rows as new elements (a re-keyed list), and the menu adds one.
    roster.replaceChildren(wrapped('Hide blocked'), wrapped('Hide worked'))
    document.body.prepend(boxes('Waterfall'))
    expect(names(newControls(before))).toEqual(['Waterfall'])
  })

  it('reports a control drawn in place of one that went when it is not the same control', () => {
    const roster = boxes('Hide blocked', 'Hide worked')
    document.body.append(roster)
    const before = snapshot()
    roster.replaceChildren(wrapped('Hide blocked'), wrapped('Show worked'))
    expect(names(newControls(before))).toEqual(['Show worked'])
  })

  it('reads a control that left as it was while on screen, not as it is once taken out', () => {
    // A row's label stays and the field inside it is replaced: taken out of its label, the old field
    // has no name, and must not be taken for the new field that has none.
    const label = wrapped('Callsign')
    document.body.append(label)
    const before = snapshot()
    label.querySelector('input')!.remove()
    const unnamed = document.createElement('input')
    document.body.append(unnamed)
    expect(newControls(before)).toEqual([unnamed])
  })

  it('does not report a row control drawn again for another row, whose name differs only by its data', () => {
    const list = document.createElement('div')
    const row = (f: string) => {
      const b = document.createElement('button')
      b.textContent = `Tune to ${f} MHz`
      return b
    }
    list.append(row('14.074'), row('7.074'))
    document.body.append(list)
    const before = snapshot()
    list.replaceChildren(row('21.074'), row('7.074'), row('3.573'))
    // Three rows where two were: one more row control, the rest drawn again.
    expect(names(newControls(before))).toEqual(['Tune to 3.573 MHz'])
  })
  it('reports a new control identical to one still on screen as new', () => {
    const roster = boxes('Hide worked')
    document.body.append(roster)
    const before = snapshot()
    // A menu adds a checkbox named exactly as the one on screen: a lookalike, not the same control.
    const menu = boxes('Hide worked')
    document.body.append(menu)
    expect(newControls(before)).toEqual([menu.querySelector('input')])
  })

  it('returns the new lookalike itself when it opens before the one on screen', () => {
    const roster = boxes('Hide worked')
    document.body.append(roster)
    const before = snapshot()
    const menu = boxes('Hide worked')
    document.body.prepend(menu)
    const got = newControls(before)
    expect(got).toHaveLength(1)
    expect(got[0]).toBe(menu.querySelector('input'))
  })
})

describe('pressKey', () => {
  /** A memory row of a kind, with its ✎, as the Memories screen draws it. */
  const edit = (kind: string) => {
    const row = document.createElement('li')
    row.className = 'mv-row'
    row.dataset.kind = kind
    const b = document.createElement('button')
    b.className = 'mv-row-edit'
    b.title = 'Edit'
    b.textContent = '✎'
    row.append(b)
    document.body.append(row)
    return b
  }

  it("presses a memory's ✎ once per kind of memory, so every variant of the editor is read", () => {
    const [net, repeater, other, net2] = ['hfnet', 'repeater', 'other', 'hfnet'].map(edit)
    expect(new Set([net, repeater, other].map(pressKey)).size).toBe(3)
    expect(pressKey(net2)).toBe(pressKey(net))
  })

  it('presses any other repeated control once per name, whatever row it is on', () => {
    const a = document.createElement('button')
    a.textContent = '✎'
    const b = a.cloneNode(true) as Element
    const row = document.createElement('li')
    row.className = 'mv-row'
    row.dataset.kind = 'repeater'
    row.append(b)
    document.body.append(a, row)
    expect(pressKey(a)).toBe(pressKey(b))
  })
})

describe('controls', () => {
  it("reads a native <select> as one control, and none of its options", () => {
    // Settings draws most of its choices as native selects (Phone's mode, CW's keyer): a census that
    // skipped them would let a whole setting go unseen.
    const label = document.createElement('label')
    label.append('Phone mode ')
    const select = document.createElement('select')
    for (const v of ['SSB', 'FM']) {
      const o = document.createElement('option')
      o.textContent = v
      select.append(o)
    }
    label.append(select)
    document.body.append(label)
    expect(controls()).toEqual([select])
  })

  it('skips a disabled field inside an aria-hidden subtree: a drawn sample is not a control anyone can reach', () => {
    const sample = document.createElement('span')
    sample.setAttribute('aria-hidden', 'true')
    const box = document.createElement('input')
    box.disabled = true
    sample.append(box)
    const real = document.createElement('button')
    real.textContent = 'Save'
    document.body.append(sample, real)
    expect(controls()).toEqual([real])
  })

  it('still counts an operable control inside aria-hidden: a mouse can use it, so the operator can lose it', () => {
    const hidden = document.createElement('div')
    hidden.setAttribute('aria-hidden', 'true')
    const button = document.createElement('button')
    button.textContent = 'Stop TX'
    hidden.append(button)
    document.body.append(hidden)
    expect(controls()).toEqual([button])
  })

  it('finds what the INTERACTIVE selector finds, element for element, in document order', () => {
    // `interactive` tests the selector by hand for speed; it must never read another set of controls.
    document.body.innerHTML = `
      <button>b</button><a>no href</a><a href="#x">link</a><input><input type="hidden"><input type="HIDDEN">
      <input type="text"><select><option>o</option></select><textarea></textarea><details><summary>s</summary></details>
      <div contenteditable="true">e</div><div contenteditable="false">f</div><div contenteditable="">g</div>
      <div role="button">r</div><div role="Button">R</div><div role="menuitemradio">m</div><div role="dialog">d</div>
      <div role="button link">two</div><div tabindex="0">t</div><div tabindex="-1">n</div><div tabindex="">blank</div>
      <svg><a href="#s"><text>svg link</text></a><g tabindex="0"></g></svg><span>plain</span>`
    const all = [...document.body.querySelectorAll('*')]
    expect(all.filter(interactive)).toEqual([...document.body.querySelectorAll(INTERACTIVE)])
    expect(all.filter(interactive).length).toBeGreaterThan(10)
  })

  it('leaves out a control under a hidden ancestor (the attribute or an inline style), at any depth', () => {
    document.body.innerHTML = `
      <div hidden><span><button>a</button></span></div>
      <div style="display: none"><button>b</button></div><div style="display:none"><button>c</button></div>
      <div style="color: red; visibility: hidden"><p><button>d</button></p></div>
      <div style="visibility:hidden"><button>e</button></div><button hidden>f</button>
      <div style="display: block"><button>shown</button></div>`
    expect(controls().map((el) => el.textContent)).toEqual(['shown'])
  })
})

describe('the reading kept between two changes', () => {
  // The census reads the screen once per change of it (census.testkit.tsx `reading`). A reading that outlived a
  // change would leave a control that was taken away in the manifest: every kind of change must be seen by the
  // very next question, with nothing awaited in between.
  const screen = () => {
    document.body.innerHTML = '<div id="pane"><label id="l">Power <input id="i"></label><button id="b">Stop TX</button><select id="s"></select></div>'
    expect(ids()).toEqual(['i', 'b', 's'])
  }
  const ids = () => controls().map((el) => el.id)
  const by = (id: string) => document.getElementById(id)!

  it('sees a control taken away, put back and hidden, by attribute and by style, at once', () => {
    screen()
    const stop = by('b')
    stop.remove()
    expect(ids()).toEqual(['i', 's'])
    by('pane').prepend(stop)
    expect(ids()).toEqual(['b', 'i', 's'])
    stop.hidden = true
    expect(ids()).toEqual(['i', 's'])
    stop.hidden = false
    expect(ids()).toEqual(['b', 'i', 's'])
    by('pane').style.display = 'none'
    expect(ids()).toEqual([])
  })

  it('sees an element become a control, or stop being one, by an attribute alone, at once', () => {
    screen()
    by('pane').setAttribute('role', 'button')
    expect(ids()).toEqual(['pane', 'i', 'b', 's'])
    by('pane').removeAttribute('role')
    expect(ids()).toEqual(['i', 'b', 's'])
    by('pane').setAttribute('aria-hidden', 'true')
    ;(by('b') as HTMLButtonElement).disabled = true
    expect(ids()).toEqual(['i', 's'])
  })

  it("sees a control's name change, in its own text or in its label's, at once", () => {
    screen()
    const now = () => controls().map(sig)
    const before = now()
    by('b').firstChild!.nodeValue = 'Stop'
    const renamed = now()
    expect(renamed.map((s, i) => s !== before[i])).toEqual([false, true, false])
    by('l').firstChild!.nodeValue = 'Drive '
    expect(now().map((s, i) => s !== renamed[i])).toEqual([true, false, false])
  })

  it('reads a surface alone, on screen and once it has left it', () => {
    screen()
    const pane = by('pane')
    pane.tabIndex = 0
    document.body.append(document.createElement('button'))
    expect(controls(pane).map((el) => el.id)).toEqual(['i', 'b', 's'])
    pane.remove()
    expect(controls(pane).map((el) => el.id)).toEqual(['i', 'b', 's'])
    expect(controls()).toHaveLength(1)
  })

  it('finds the surfaces the SURFACE selector finds, element for element', () => {
    document.body.innerHTML = `
      <div role="dialog">a</div><div role="alertdialog"><div role="menu">b</div></div><dialog open>c</dialog>
      <dialog>shut</dialog><div role="Dialog">case</div><div role="dialog menu">two</div><div open>d</div><div role="menuitem">e</div>`
    const all = [...document.body.querySelectorAll('*')]
    expect(all.filter(isSurface)).toEqual([...document.body.querySelectorAll(SURFACE)])
    expect(all.filter(isSurface)).toHaveLength(4)
  })
})

describe('letGoOfLastCopy', () => {
  it("takes off what the last copy of the app left listening, and leaves what was there before", () => {
    const heard: string[] = []
    const target = new EventTarget()
    const on = (who: string) => () => heard.push(who)
    target.addEventListener('storage', on('before'))
    watchListeners(target)
    target.addEventListener('storage', on('last copy'))
    target.addEventListener('keydown', on('another kind'))
    letGoOfLastCopy()
    target.addEventListener('storage', on('this copy'))
    target.dispatchEvent(new Event('storage'))
    target.dispatchEvent(new Event('keydown'))
    expect(heard).toEqual(['before', 'this copy', 'another kind'])
  })
})

describe('readsWhatItShows', () => {
  const button = (expanded?: string) => {
    const b = document.createElement('button')
    b.textContent = 'Advanced'
    if (expanded !== undefined) b.setAttribute('aria-expanded', expanded)
    return b
  }

  it('reads what a collapsed disclosure shows when pressed one level down (Radio ▸ Advanced)', () => {
    expect(readsWhatItShows(button('false'))).toBe(true)
  })

  it("does not read what any other item changes in place (a menu item's filter chip is its effect)", () => {
    expect(readsWhatItShows(button())).toBe(false)
    expect(readsWhatItShows(button('true'))).toBe(false)
  })
})
