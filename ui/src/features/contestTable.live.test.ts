// A rules file the station puts in use while it runs (`fd-rules-changed`) is read again, so the
// picker, the names and the while-typing lists follow it with no restart.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', () => ({
  listContests: vi.fn(),
  contestDomainLists: vi.fn(),
}))

import { contestDomainLists, listContests, type ContestEntry } from '../api'
import { contestEntry, FD_RULES_CHANGED_EVENT, followContestTableChanges } from './contestTable'

type Handler = (e: { payload: unknown }) => void

afterEach(() => {
  vi.mocked(listContests).mockReset()
  vi.mocked(contestDomainLists).mockReset()
})

describe('the contest table follows a rules file put in use live', () => {
  it('reads the station again when it says the rules changed', async () => {
    const handlers = new Map<string, Handler>()
    const listen = vi.fn(async (event: string, handler: Handler) => {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    })
    const zz = { id: 'zzqp', name: 'Zed QSO Party' } as ContestEntry
    vi.mocked(listContests).mockResolvedValue([zz])
    vi.mocked(contestDomainLists).mockResolvedValue([])

    followContestTableChanges(listen)
    await vi.waitFor(() => expect(handlers.has(FD_RULES_CHANGED_EVENT)).toBe(true))
    expect(contestEntry('zzqp')).toBeUndefined()

    handlers.get(FD_RULES_CHANGED_EVENT)!({ payload: null })
    await vi.waitFor(() => expect(contestEntry('zzqp')?.name).toBe('Zed QSO Party'))
    expect(listContests).toHaveBeenCalledTimes(1)
  })

  it('does nothing without the event bridge', () => {
    expect(() => followContestTableChanges(undefined)).not.toThrow()
    expect(listContests).not.toHaveBeenCalled()
  })
})
