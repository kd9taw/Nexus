// @vitest-environment jsdom
//
// The prompt to log shows the park or summit Nexus took from the station's live spot, and the operator can take it
// out before the contact is logged or sent anywhere.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { LogConfirm } from './LogConfirm'
import { t } from '../i18n'
import type { LoggedQso } from '../types'

const qso = (ota: LoggedQso['ota']) =>
  ({ call: 'W8OH', grid: 'EN80', band: '20m', mode: 'FT8', rstSent: '-12', rstRcvd: '-09', ota }) as unknown as LoggedQso

afterEach(cleanup)

function open(ota: LoggedQso['ota']) {
  const onConfirm = vi.fn()
  render(<LogConfirm record={qso(ota)} onConfirm={onConfirm} onDiscard={() => {}} />)
  return {
    log: () => {
      fireEvent.click(screen.getByRole('button', { name: t('logPrompt.log') }))
      return onConfirm.mock.calls[0][0].ota
    },
    row: () => screen.queryByRole('group', { name: t('logPrompt.park.aria') }),
  }
}

describe('the park in the log prompt', () => {
  it('is shown and logged', () => {
    const p = open({ theirProgram: 'SOTA', theirRef: 'W7A/MN-001' })
    expect(p.row()!.textContent).toContain('SOTA')
    expect(p.row()!.textContent).toContain('W7A/MN-001')
    expect(p.log()).toMatchObject({ theirProgram: 'SOTA', theirRef: 'W7A/MN-001' })
  })

  it('is logged without once taken out, and nothing else of the contact’s changes', () => {
    const p = open({ myProgram: 'POTA', myRef: 'US-0500', theirProgram: 'POTA', theirRef: 'US-0001' })
    fireEvent.click(screen.getByRole('button', { name: t('logPrompt.park.remove') }))
    expect(p.row()).toBeNull()
    expect(p.log()).toMatchObject({ myProgram: 'POTA', myRef: 'US-0500', theirProgram: null, theirRef: null })
  })

  it('goes with a corrected call: it was the other station’s', () => {
    const p = open({ theirProgram: 'POTA', theirRef: 'US-0001' })
    fireEvent.change(screen.getByLabelText(t('logPrompt.call.label')), { target: { value: 'W8OHX' } })
    expect(p.row()).toBeNull()
    expect(p.log()).toMatchObject({ theirProgram: null, theirRef: null })
  })

  it('is absent on a contact with no park', () => {
    expect(open(undefined).row()).toBeNull()
  })
})
