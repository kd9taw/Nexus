// @vitest-environment jsdom
//
// THE CONTROL CENSUS, shard 12 of the census's sixteen (census.testkit.tsx says what it guarantees). The
// shards are identical but for the number: one file each, so vitest runs them on separate workers.
import { it, vi } from 'vitest'

vi.mock('../api', async (importOriginal) =>
  (await import('./census.api')).censusApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), pushToast: vi.fn() }))

import { installCensusEnvironment, runShard } from './census.testkit'
import { shardJobs } from './census.plan'

vi.setConfig({ testTimeout: 900_000 })
installCensusEnvironment()

it('every control in this shard\'s sections and fixtures matches ui/census/manifest.json', async () => {
  await runShard(12, shardJobs(12))
})
