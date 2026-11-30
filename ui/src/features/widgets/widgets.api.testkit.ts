// THE API ANSWERS FOR A WIDGET RENDERED ALONE (features/widgets/registry.test.tsx, features/boards/
// boards.safety.test.tsx): every api function a mock that settles empty, and the ones the widgets read on
// mount answering with enough to draw their full panels. Each file builds its `vi.mock('…/api', …)` from
// this, inside the factory:
//
//   vi.mock('../../api', async (importOriginal) =>
//     (await import('../widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))
//
// so every file that renders widgets answers alike. It imports nothing of the app: it is loaded while the
// api module is being mocked, before any widget.
import { vi } from 'vitest'

export function widgetApi(actual: Record<string, unknown>): Record<string, unknown> {
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getGettingOut: vi.fn(async () => ({
      count: 2,
      maxKm: 3200,
      reports: [
        { call: 'K1ABC', octant: 'E', km: 1500, band: '20m', snr: -12 },
        { call: 'G4XYZ', octant: 'NE', km: 3200, band: '20m', snr: -18 },
      ],
    })),
    getBandOutlook: vi.fn(async () => ({ bands: [], mufNow: 0 })),
    getSpaceWxScales: vi.fn(async () => ({ scales: { r: 0, s: 0, g: 0 }, alerts: [] })),
    getKc2gMuf: vi.fn(async () => []),
    getXrayNow: vi.fn(async () => ({ flux: 1e-7, asOf: 0 })),
    getDxpedWindows: vi.fn(async () => []),
    getKpForecast: vi.fn(async () => ({ points: [] })),
    getSolarIndices: vi.fn(async () => ({ days: [] })),
    getPathOutlook: vi.fn(async () => null),
    getDxccEntityLocations: vi.fn(async () => []),
    getOpeningsLog: vi.fn(async () => []),
    getSatellites: vi.fn(async () => null),
    getContests: vi.fn(async () => []),
    getSpectrumRow: vi.fn(() => Promise.reject(new Error('no spectrum here'))),
    // A configured rotator, so the Rotor widget draws its own ■ STOP (the antenna's, never a transmitter's).
    getSettings: vi.fn(async () => ({ rotatorModel: 202, rotatorHost: '' })),
    readRotator: vi.fn(async () => 180),
    readRotatorState: vi.fn(async () => null),
    getMoonStatus: vi.fn(async () => null),
    startMoonTrack: vi.fn(async () => ({ state: 'following', elevation: true, azDeg: null, elDeg: null })),
    getDeclination: vi.fn(async () => null),
    // The log entry's call (the live fixture lends one), for the Rotor widget's second line.
    rotatorBearingToCall: vi.fn(async () => ({ pointed: { bearing: 45, to: 'grid', grid: 'JO40', country: null }, km: 6500 })),
    getSatTrackStatus: vi.fn(async () => null),
    getOtaSpots: vi.fn(async () => []),
    getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
    parksCount: vi.fn(async () => 0),
    huntedParksCount: vi.fn(async () => 0),
    // FT's callsign card: the entity cty.dat gives the call, and no callbook answer.
    resolveEntity: vi.fn(async () => 'United States'),
    qrzLookup: vi.fn(async () => null),
    // The log is not asked here: every log answer stays the empty log's (features/logAnswers `emptyAnswer`).
    askLog: vi.fn(() => Promise.reject(new Error('no log here'))),
  }
}
