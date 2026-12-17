// @vitest-environment jsdom
//
// The Countries chip keeps the face it had as its menu opened, until the menu closes. A tick
// changes the chip's label ("Countries · 1") and lights it, which widens it; in a full chip row
// that wrapped it onto the next line, and the menu, anchored to it, leapt with it (770 px across a
// 1920-wide window, measured in real Chrome). jsdom cannot see the leap; this holds the cause: the
// chip does not change under its open menu, and shows the new count once it closes.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { CountryExcludePicker } from './CountryExclude'
import { t } from '../i18n'

function Harness() {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set())
  const [paused, setPaused] = useState(false)
  return (
    <CountryExcludePicker
      keys={keys}
      onToggle={(k) =>
        setKeys((was) => {
          const next = new Set(was)
          if (!next.delete(k)) next.add(k)
          return next
        })
      }
      paused={paused}
      onPauseChange={setPaused}
    />
  )
}

const chip = () => screen.getByRole('button', { name: new RegExp(`^${t('hideCountries.chip.label')}`) })
const open = () => fireEvent.keyDown(chip(), { key: 'Enter' })

afterEach(cleanup)

describe('the Countries chip under its open menu', () => {
  it('keeps its label and its weight while the menu is open, and shows the change once it closes', () => {
    render(<Harness />)
    open()
    const rows = screen.getAllByRole('menuitemcheckbox')
    fireEvent.click(rows[0])
    expect(rows[0].getAttribute('aria-checked'), 'the tick itself shows at once').toBe('true')
    expect(chip().textContent).toBe(t('hideCountries.chip.label'))
    expect(chip().classList.contains('active')).toBe(false)

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(chip().textContent).toBe(`${t('hideCountries.chip.label')} · 1`)
    expect(chip().classList.contains('active')).toBe(true)

    // Opened again, it holds the face it now has: pausing does not change it until the close.
    open()
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: t('hideCountries.pause') }))
    expect(chip().textContent).toBe(`${t('hideCountries.chip.label')} · 1`)
    expect(chip().classList.contains('active')).toBe(true)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(chip().textContent).toBe(`${t('hideCountries.chip.label')} · ${t('hideCountries.chip.paused')}`)
    expect(chip().classList.contains('active')).toBe(false)
  })
})
