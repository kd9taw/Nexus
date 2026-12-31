// @vitest-environment jsdom
// The Contests box names its source: the calendar's own name, a link to its site, under the list it
// belongs to. Where the line stands (on screen however far the list is scrolled, and no contest lost for
// it) is a matter of boxes, which jsdom has none of: `scripts/browser-probe --desktop contestbox`.
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { ContestCalendarPane, type ContestEvent } from './ContestCalendarPane'
import { externalLinkHref } from '../externalLinks'

afterEach(cleanup)

const NAME = 'WA7BNM Contest Calendar'
const now = Math.floor(Date.now() / 1000)
const one: ContestEvent = { name: 'Sprint', startUnix: now + 3600, endUnix: now + 7200, url: 'https://www.contestcalendar.com/weeklycontdetails.php?ref=1' }

it('names the calendar under the list, as a link to its site that opens as the others do', async () => {
  const { container } = render(<ContestCalendarPane load={async () => [one]} />)
  await screen.findByText('Sprint')
  const link = screen.getByRole('link', { name: NAME })
  expect(link.textContent).toBe(NAME)
  expect(externalLinkHref(link)).toBe('https://www.contestcalendar.com/')
  expect(container.querySelector('.contest-pane')!.lastElementChild!.contains(link), 'the last line of the list').toBe(true)
})

it('names no source over an empty box: no list, or one with nothing left to come', async () => {
  for (const load of [async () => null, async () => [], async () => [{ ...one, startUnix: now - 7200, endUnix: now - 3600 }]]) {
    const { container, unmount } = render(<ContestCalendarPane load={load} />)
    await waitFor(() => expect(container.querySelector('.pane-basic')).not.toBeNull())
    expect(screen.queryByRole('link', { name: NAME })).toBeNull()
    unmount()
  }
})
