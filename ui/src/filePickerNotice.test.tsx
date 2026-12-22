// @vitest-environment jsdom
//
// A FILE BUTTON IS NEVER SILENT WHEN NEXUS RUNS AS ADMINISTRATOR (#678). Import ADIF did nothing at all
// there. Whether a file window opened is not something the page can see, so the message says what to do if
// none did, and the press still goes through.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { installFilePickerNotice } from './filePickerNotice'
import { openLogGroup } from './components/Logbook.testkit'
import { t } from './i18n'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => []) : actual[k]
  return {
    ...auto,
    askLog: vi.fn(async (q: never) => (await import('./features/logAnswers.testkit')).answerAs(q, [])),
  }
})

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

let uninstall = () => {}
afterEach(() => {
  uninstall()
  cleanup()
})
const install = (elevated: () => Promise<boolean>) => {
  const say = vi.fn()
  uninstall = installFilePickerNotice(elevated, say)
  return say
}
const settle = () => new Promise((ok) => setTimeout(ok, 0))

describe('Import ADIF', () => {
  const press = async () => {
    const { Logbook } = await import('./components/Logbook')
    render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
    await openLogGroup('Import')
    const picker = vi.fn()
    document.querySelector<HTMLInputElement>('input[type="file"][accept*=".adx"]')!.addEventListener('click', picker)
    fireEvent.click(await screen.findByRole('button', { name: t('logbook.import.adif.label') }))
    expect(picker, 'the file window is still asked for').toHaveBeenCalledTimes(1)
  }

  it('says what to do when Nexus runs as administrator', async () => {
    const say = install(async () => true)
    await press()
    await waitFor(() => expect(say).toHaveBeenCalledTimes(1))
  })

  it('CONTROL — says nothing when it does not', async () => {
    const say = install(async () => false)
    await press()
    await settle()
    expect(say).not.toHaveBeenCalled()
  })
})

describe('the notice', () => {
  it('is for file inputs only, and asks nothing for any other press', async () => {
    const elevated = vi.fn(async () => true)
    const say = install(elevated)
    render(<><button type="button">Go</button><input type="checkbox" /></>)
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByRole('checkbox'))
    await settle()
    expect(elevated).not.toHaveBeenCalled()
    expect(say).not.toHaveBeenCalled()
  })

  it('says nothing when the question itself fails', async () => {
    const say = install(async () => {
      throw new Error('no bridge')
    })
    const { container } = render(<input type="file" />)
    fireEvent.click(container.querySelector('input')!)
    await settle()
    expect(say).not.toHaveBeenCalled()
  })
})
