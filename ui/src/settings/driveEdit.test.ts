// @vitest-environment jsdom
//
// What the drive command carries: the slider in Settings names its form, every other slider sends the
// level alone, and the Save says which radio it is of. The station's half: `engine/ft_drive.rs`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveDriveEdit, setTxLevel } from '../api'
import { asDriveForm, newDriveForm } from './driveEdit'

describe('the drive command says which slider moved', () => {
  const invoke = vi.fn(async (_cmd: string, _args: unknown) => ({}))
  const page = window as unknown as { __TAURI_INTERNALS__?: unknown }
  beforeEach(() => {
    invoke.mockClear()
    page.__TAURI_INTERNALS__ = { invoke }
  })
  afterEach(() => {
    delete page.__TAURI_INTERNALS__
  })

  it('names the Settings form for its own move only', async () => {
    const form = newDriveForm()
    await asDriveForm(form, () => setTxLevel(0.16))
    await setTxLevel(0.25)
    expect(invoke.mock.calls).toEqual([
      ['set_tx_level', { level: 0.16, settings: { form, first: true } }],
      ['set_tx_level', { level: 0.25 }],
    ])
  })

  // The station may have restarted since the form's first move, and has to know that there was one.
  it("says which move is the form's first, whatever else moved between", async () => {
    const [here, next] = [newDriveForm(), newDriveForm()]
    const sent = []
    for (const form of [here, here, next, here]) {
      await asDriveForm(form, () => setTxLevel(0.16))
      sent.push((invoke.mock.lastCall as [string, { settings: { form: string; first: boolean } }])[1].settings)
    }
    expect(sent).toEqual([
      { form: here, first: true },
      { form: here, first: false },
      { form: next, first: true },
      { form: here, first: false },
    ])
  })

  it('a move that throws leaves no name behind', async () => {
    expect(() => asDriveForm('a', () => { throw new Error('no') })).toThrow('no')
    await setTxLevel(0.25)
    expect(invoke.mock.calls).toEqual([['set_tx_level', { level: 0.25 }]])
  })

  it('the Save carries the level, the form and the radio', async () => {
    await saveDriveEdit(0.16, 'a', 1)
    expect(invoke.mock.calls).toEqual([['set_tx_level', { level: 0.16, settings: { form: 'a', savedRadio: 1 } }]])
  })

  it('no two forms share a name', () => {
    expect(newDriveForm()).not.toBe(newDriveForm())
  })
})
