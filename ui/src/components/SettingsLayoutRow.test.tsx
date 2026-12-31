// @vitest-environment jsdom
//
// Why Full and Simple cannot be switched is on the page, not behind the row's "?".
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const lock = vi.hoisted(() => ({ now: null as null | 'air' | 'contest' }))
vi.mock('../features/layout', async (o) => ({ ...(await o<Record<string, unknown>>()), layoutLock: () => lock.now }))
import { SettingsLayoutRow } from './SettingsLayoutRow'
import { SettingsHelpAlways } from './SettingsHelp'
import { t } from '../i18n'

afterEach(cleanup)

const draw = () => render(<SettingsHelpAlways.Provider value={false}><SettingsLayoutRow /></SettingsHelpAlways.Provider>)

it.each(['air', 'contest'] as const)('says why the layout cannot switch (%s), without a press', (why) => {
  lock.now = why
  const { container } = draw()
  expect(container.querySelector('[aria-disabled=true]')).not.toBeNull()
  expect(screen.getByText(t(why === 'air' ? 'layout.lock.air' : 'layout.lock.contest')).closest('[hidden]')).toBeNull()
})

it('keeps its ordinary help behind the "?"', () => {
  lock.now = null
  draw()
  expect(screen.getByText(t('settings.workspace.layout.hint')).closest('[hidden]')).not.toBeNull()
})
