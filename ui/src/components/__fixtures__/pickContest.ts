// Settings ▸ Contesting's Event card, driven the way an operator does: a Field Day is a chip on the
// Event switch; every other contest is a row of the list the Contest field opens.
import { fireEvent } from '@testing-library/react'

const card = () => document.getElementById('settings-contest-pick')!

/** The Event switch's chips, in order. */
export const eventChips = () => [...card().querySelectorAll<HTMLButtonElement>('.theme-switcher button')]
export const eventChip = (name: string) => eventChips().find((b) => b.textContent === name)!
/** The Contest field (the picker's button), or null on a Field Day. */
export const contestField = () => card().querySelector<HTMLButtonElement>('.contest-picker-trigger')
/** The open list's box, or null. */
export const contestList = () => document.querySelector<HTMLElement>('.contest-picker-box')
/** The open list's rows, by name. */
export const contestRows = () =>
  [...(contestList()?.querySelectorAll<HTMLButtonElement>('button[role="radio"]') ?? [])]

/** Open the list (through "Contest" on the Event switch when a Field Day is the pick). */
export function openContestList() {
  if (contestList()) return
  fireEvent.click(contestField() ?? eventChip('Contest'))
}

/** Pick an event by its name: a Field Day on the switch, any other contest from the list. */
export function pickContest(name: string) {
  const fd = eventChips().find((b) => b.textContent === name && name !== 'Contest')
  if (fd) return void fireEvent.click(fd)
  openContestList()
  const row = contestRows().find((r) => r.querySelector('.contest-setup-pick-name')?.textContent === name)
  if (!row) throw new Error(`no contest named "${name}" in the list: ${contestRows().map((r) => r.textContent).join(' | ')}`)
  fireEvent.click(row)
}
