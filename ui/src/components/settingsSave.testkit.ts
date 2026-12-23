// SAVE EVERYTHING ON THE PAGE, as an operator who is done would: leave the box being typed in, press each transmit
// safety value's own Save, and each waiting group's Apply. For the tests written when Settings had one Save button:
// what they check is what a save carries, which is still the question; how it is asked for is `SettingsPanel.saving`'s.
import { act, fireEvent, screen } from '@testing-library/react'
import type { vi } from 'vitest'

const press = (sel: string, words: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>(`${sel} button`)].filter((b) => words.test(b.textContent ?? '')).forEach((b) => fireEvent.click(b))

export async function saveAll(): Promise<void> {
  const form = document.querySelector('form.settings-form')
  if (!form) throw new Error('Settings is not on the page')
  await act(async () => {
    fireEvent.focusOut(form.querySelector(':focus') ?? form)
    await Promise.resolve()
  })
  await act(async () => {
    press('.settings-notsaved', /^Save /)
    press('.settings-savebar', /^Apply/)
    // Saves go one after the other; a few turns see the last one out.
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0))
  })
}

/** Press Change on every settled group, so its boxes are drawn. */
export function openSettled(): void {
  document.querySelectorAll<HTMLButtonElement>('.settings-settled button[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
}

/** Save with nothing on the page changed but the operator's name: every save carries the whole of the station's
 *  settings, so this shows what a save does to all the others. */
export async function saveSomethingElse(): Promise<void> {
  fireEvent.click(await screen.findByRole('tab', { name: 'Station' }))
  const name = (await screen.findByRole('textbox', { name: /^Operator name/ })) as HTMLInputElement
  fireEvent.change(name, { target: { value: `${name.value}x` } })
  fireEvent.blur(name)
  await saveAll()
}

/** A station that keeps what it is sent, for a mocked api whose `getSettings` always answers the same: each save reads
 *  the settings first, so two changes saved one after the other are both in the last one. A radio's own save is kept in
 *  that radio. */
export function keepsWhatItIsSent(api: { get: (name: string) => ReturnType<typeof vi.fn> }): void {
  type Station = { radios?: { id: number }[] }
  const was = (name: string) => api.get(name).getMockImplementation() as ((...a: unknown[]) => unknown) | undefined
  const [first, set, patch] = [was('getSettings'), was('setSettings'), was('updateRadioProfile')]
  let kept: Station | undefined
  const now = async () => structuredClone(kept ?? ((await first?.()) as Station))
  api.get('getSettings').mockImplementation(now)
  api.get('setSettings').mockImplementation(async (...a: unknown[]) => {
    kept = structuredClone(a[0]) as Station
    return set?.(...a)
  })
  api.get('updateRadioProfile').mockImplementation(async (...a: unknown[]) => {
    const s = await now()
    kept = { ...s, radios: s.radios?.map((r) => (r.id === a[0] ? { ...r, ...(a[1] as object) } : r)) }
    return patch?.(...a)
  })
}
