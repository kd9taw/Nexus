// @vitest-environment jsdom
// THE CLUB BAND BOARD IS A NAV DESTINATION, not a panel buried at the bottom of a
// busy page. The operator's report: "On the networking window, it needs to be
// dedicated, popped out, not some burried feature in another busy window. This is
// what operators are using to see where people are so they can move to the right
// bands when multiple stations are operating."
//
// The findability defect this file pins is narrow and exact. The board used to
// exist ONLY as a block inside ContestView that renders when `fieldDay.club` is
// non-null — which requires club sync to already be ON. An operator who has not
// switched sync on saw nothing, was told nothing, and had no way to discover the
// board existed. So the rail button is gated on the FIELD DAY MASTER SWITCH
// (`enabled.fieldDay`, which App overrides with `settings.fdActive`) and on
// nothing else: ModeNav is handed no club state at all, which is the guarantee.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ChromeNav as ModeNav } from '../shell/chrome.testkit'
import type { FeatureId } from '../features/registry'

// (import.meta.url is an http: URL under the jsdom environment — resolve from the
// vitest cwd, which is the ui/ project root, the index-preseed.test.ts idiom.)
const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')

function renderNav(enabled: Partial<Record<FeatureId, boolean>>, onClubBoard = vi.fn()) {
  const onSelect = vi.fn()
  render(
    <ModeNav
      view="fieldDay"
      mode="fieldDay"
      enabled={enabled as Record<FeatureId, boolean>}
      onSelect={onSelect}
      tier="FT8"
      onDigitalMode={vi.fn()}
      onClubBoard={onClubBoard}
    />,
  )
  return { onSelect, onClubBoard }
}

describe('the club band board has its own way in', () => {
  it('the Events row carries it, and pressing it opens the window rather than changing view', () => {
    const { onSelect, onClubBoard } = renderNav({ fieldDay: true })
    const btn = screen.getByRole('button', { name: /club band board/i })
    fireEvent.click(btn)
    expect(onClubBoard).toHaveBeenCalledTimes(1)
    // It is a WINDOW, not a section: nothing in the main window changes.
    expect(onSelect).not.toHaveBeenCalled()
    cleanup()
  })

  it('it is visible with club sync off — the whole point', () => {
    // ModeNav is handed no club/sync state, so there is nothing it COULD gate on.
    // Stated as a case because the bug was exactly this: a board only reachable
    // once you had already found the setting that fills it.
    renderNav({ fieldDay: true })
    expect(screen.queryByRole('button', { name: /club band board/i })).toBeTruthy()
    cleanup()
  })

  it('with the Contest section switched off in Features it goes with the section', () => {
    renderNav({ fieldDay: false })
    expect(screen.queryByRole('button', { name: /club band board/i })).toBeNull()
    // POSITIVE CONTROL: the query above matches something when FD is on, so the
    // null is the gate rather than a stale accessible name.
    cleanup()
    renderNav({ fieldDay: true })
    expect(screen.queryByRole('button', { name: /club band board/i })).toBeTruthy()
    cleanup()
  })

  it('it sits with the Contest section in the row, not stranded at the end', () => {
    renderNav({ fieldDay: true })
    const buttons = [...document.querySelectorAll('.shell-sections button')]
    // The contest screen's section, which the row calls "Contest" (its id is still `fieldDay`).
    const fd = buttons.findIndex((b) => /^Contest/.test(b.getAttribute('aria-label') ?? ''))
    const club = buttons.findIndex((b) => /club band board/i.test(b.getAttribute('aria-label') ?? ''))
    expect(fd).toBeGreaterThanOrEqual(0)
    expect(club).toBe(fd + 1)
    cleanup()
  })

  it('rides the master switch, not the Contest item: the item stays with the mode off, the board does not', () => {
    // The Contest item is on the rail with Field Day mode off (its screen is where the mode
    // is turned on), so the board is gated on the switch itself.
    render(
      <ModeNav
        view="pota"
        mode="chat"
        enabled={{ fieldDay: true } as Record<FeatureId, boolean>}
        onSelect={vi.fn()}
        tier="FT8"
        onDigitalMode={vi.fn()}
        onClubBoard={vi.fn()}
        clubBoard={false}
      />,
    )
    expect(screen.getByRole('button', { name: 'Contest' })).toBeTruthy()
    // GREYED IN PLACE, never absent: it keeps its place after Contest, says what turns it on, and a
    // press opens nothing. (A button that came and went with the switch re-flowed the row.)
    const off = screen.getByRole('button', { name: /club band board/i })
    expect(off.getAttribute('aria-disabled')).toBe('true')
    expect(off.getAttribute('aria-label')).toMatch(/turn contest mode on/i)
    expect(off.previousElementSibling!.getAttribute('aria-label')).toBe('Contest')
    cleanup()
  })

  it('greyed, a press opens no window; with the switch on the same button in the same place does', () => {
    const open = vi.fn()
    const at = () => [...document.querySelectorAll('.shell-sections button')].findIndex((b) => /club band board/i.test(b.getAttribute('aria-label') ?? ''))
    const draw = (clubBoard: boolean) =>
      render(<ModeNav view="pota" mode="chat" enabled={{ fieldDay: true } as Record<FeatureId, boolean>} onSelect={vi.fn()} tier="FT8" onDigitalMode={vi.fn()} onClubBoard={open} clubBoard={clubBoard} />)
    draw(false)
    const offAt = at()
    fireEvent.click(screen.getByRole('button', { name: /club band board/i }))
    expect(open).not.toHaveBeenCalled()
    cleanup()
    draw(true)
    expect(at(), 'the same place in the row').toBe(offAt)
    fireEvent.click(screen.getByRole('button', { name: /club band board/i }))
    expect(open).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it('App wires the button to the club-board window', () => {
    // The navigation is presentational (it takes callbacks, it never calls the API);
    // the seam that actually opens the OS window lives in App.
    expect(app).toMatch(/onClubBoard: \(\) => void openPanelWindow\('fdclub'\)/)
  })
})
