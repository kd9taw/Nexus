// @vitest-environment jsdom
// The PTT's calls are numbered, so a release the engine hears before the press it ends still wins
// (`Engine::set_ptt_from_page`).
import { afterEach, expect, it, vi } from 'vitest'

const calls: Array<Record<string, unknown> | undefined> = []
const load = async () => {
  vi.resetModules()
  return { api: await import('./api') }
}
const bridge = (window as unknown as { __TAURI_INTERNALS__?: unknown })
bridge.__TAURI_INTERNALS__ = {
  invoke: async (_cmd: string, args?: Record<string, unknown>) => {
    calls.push(args)
    return {}
  },
}
afterEach(() => void calls.splice(0))

it('numbers each PTT call, in the order it was made', async () => {
  const { api } = await load()
  void api.setPtt(true)
  void api.setPtt(false)
  await api.setPtt(true)
  const page = calls[0]!.page
  expect(page).toMatch(/./)
  expect(calls).toEqual([
    { on: true, page, nth: 1 },
    { on: false, page, nth: 2 },
    { on: true, page, nth: 3 },
  ])
})

it('starts a count of its own after a reload', async () => {
  await (await load()).api.setPtt(false)
  await (await load()).api.setPtt(true)
  expect(calls.map((c) => c!.nth)).toEqual([1, 1])
  expect(calls[0]!.page).not.toBe(calls[1]!.page)
})


it('numbers CW, its stops, Stop TX and TX On/Off in the same count as the PTT', async () => {
  const { api } = await load()
  void api.sendCw('CQ')
  void api.stopCw()
  void api.sendCwArmed('TU')
  void api.haltTx()
  void api.setTxEnabled(false)
  await api.setPtt(true)
  const page = calls[0]!.page
  expect(page).toMatch(/./)
  expect(calls).toEqual([
    { text: 'CQ', reply: false, page, nth: 1 },
    { page, nth: 2 },
    { text: 'TU', reply: false, page, nth: 3 },
    { page, nth: 4 },
    { enabled: false, page, nth: 5 },
    { on: true, page, nth: 6 },
  ])
})

it("numbers the voice keyer's Play and Stop in the same count", async () => {
  const { api } = await load()
  void api.playVoiceMessage(1)
  await api.stopVoice()
  const page = calls[0]!.page
  expect(calls).toEqual([
    { slot: 1, page, nth: 1 },
    { page, nth: 2 },
  ])
})

it('numbers Tune on and off in the same count', async () => {
  const { api } = await load()
  void api.setTune(true)
  await api.setTune(false)
  const page = calls[0]!.page
  expect(calls).toEqual([
    { on: true, page, nth: 1 },
    { on: false, page, nth: 2 },
  ])
})

it('numbers TX On in the same count as TX Off', async () => {
  const { api } = await load()
  void api.setTxEnabled(true)
  await api.setTxEnabled(false)
  const page = calls[0]!.page
  expect(calls).toEqual([
    { enabled: true, page, nth: 1 },
    { enabled: false, page, nth: 2 },
  ])
})
