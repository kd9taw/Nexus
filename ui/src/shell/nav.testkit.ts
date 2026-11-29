// TEST HELPERS FOR THE SHELL'S NAVIGATION, as an operator uses it in the real App: a section is
// reached by its button in the second row when its area is on screen, and otherwise by its area's
// button in the bar first.
//
// `pressNav(label)` makes the FEWEST presses the screen allows, and each is a real click on a real
// button:
//   · the section's own button, where the row shows it (as the rail's button was);
//   · else its area's button — which reopens the area where it was left, so going BACK to a section
//     is one press — and then the section's button only if the area opened on another one.
// A test that counts what a press sent must know which of those it made: `pressNav` returns them.
//
// ⚠️ THE AREA'S BUTTON OPENS A SECTION TOO, with everything opening it does (an operating section
// asserts its mode on the rig). A test whose subject is one cockpit, reached from another area, says
// where the operator last was in that area before it mounts the app (`lastSection`), as a real window
// remembers it; then the area's button opens that cockpit and nothing else.
import { fireEvent } from '@testing-library/react'
import { expect } from 'vitest'
import type { View } from '../features/registry'
import { surfaceSet } from '../features/windowScope'
import { areaLabel, areas } from './areas'
import { sectionWords } from './ShellNav'

const sectionButtons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.shell-sections > .shell-section[data-section]')]
const areaButton = (id: string) => document.querySelector<HTMLButtonElement>(`.shell-areas > .shell-area[data-area="${id}"]`)

/** Before the app is mounted: this window was last on `view` in its area, so the area's button reopens
 *  it (shell/shellPrefs, the window's own memory). */
export function lastSection(...views: View[]): void {
  const last = Object.fromEntries(views.map((v) => [areas().find((a) => a.sections.includes(v))!.id, v]))
  surfaceSet('nexus.shell.last', JSON.stringify(last))
}

/** The section a visible label names, and its area. */
function find(label: string): { view: View; area: string; single: boolean } | undefined {
  for (const area of areas())
    for (const view of area.sections)
      if (sectionWords(view).label === label || (area.sections.length === 1 && areaLabel(area) === label))
        return { view, area: area.id, single: area.sections.length === 1 }
  return undefined
}

/** The section on screen, by its visible label (an area of one screen: the area's own). */
export function shownSection(): string | undefined {
  const section = document.querySelector('.shell-sections > .shell-section[aria-current="page"]')?.textContent
  return section ?? document.querySelector('.shell-areas > .shell-area[aria-current="page"] .shell-area-label')?.textContent ?? undefined
}

/** The button a press of `label` would use RIGHT NOW: the section's in the row, or the area's for an
 *  area of one screen. Undefined where the section's area is not on screen (press its area first). */
export function navButton(label: string): HTMLButtonElement | undefined {
  const target = find(label)
  if (!target) return undefined
  if (target.single) return areaButton(target.area) ?? undefined
  return sectionButtons().find((b) => b.dataset.section === target.view)
}

/** Open the section labelled `label` the way an operator does (see the header). Returns the
 *  buttons pressed, in order. */
export function pressNav(label: string): HTMLButtonElement[] {
  const target = find(label)
  expect(target, `no section labelled ${label}`).toBeTruthy()
  const direct = navButton(label)
  if (direct) {
    fireEvent.click(direct)
    return [direct]
  }
  const area = areaButton(target!.area)
  expect(area, `no area button for ${label}`).toBeTruthy()
  fireEvent.click(area!)
  const section = sectionButtons().find((b) => b.dataset.section === target!.view)
  expect(section, `the ${target!.area} area does not list ${label}`).toBeTruthy()
  if (section!.getAttribute('aria-current') === 'page') return [area!]
  fireEvent.click(section!)
  return [area!, section!]
}

/** Every section the navigation can reach from here, by visible label: the row's, then one per
 *  other area's sections as the areas list them. */
export function navLabels(): string[] {
  return areas().flatMap((a) => (a.sections.length === 1 ? [areaLabel(a)] : a.sections.map((v) => sectionWords(v).label)))
}
