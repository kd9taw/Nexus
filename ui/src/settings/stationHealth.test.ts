// My station's lights: each good, bad, unknown and stale. The rule under all of them is that GREEN is only a check that
// was made and came back good, so the unknown and stale rows matter as much as the failing ones.
import { describe, expect, it } from 'vitest'
import defaultSettings from '../components/__fixtures__/defaultSettings.json'
import type { CredStatus, FeedHealth, LogCopyView, RadioStatus, Settings } from '../types'
import type { RemoteStationStatus } from '../remote-native/types'
import { CREDS_STALE_MS, READ_STALE_MS, REPORT_STALE_MS, ROTOR_STALE_MS, stationHealth, type AlsoId, type PartId, type StationReads } from './stationHealth'

const NOW = 1_700_000_000_000
type Over = Omit<Partial<StationReads>, 'saved' | 'radio'> & { saved?: Record<string, unknown>; radio?: Record<string, unknown> }

/** RMS for a level in dB on the meter's scale. */
const rms = (db: number) => 10 ** ((db - 90.3) / 20)

/** Every check made and good, where a check exists. */
function healthy(over: Over = {}): StationReads {
  const { saved, radio, ...rest } = over
  const profile = { rigModel: 3073, rigModelName: 'IC-7300', serialPort: 'COM5', baud: 115200, rigConn: 'serial', audioIn: 'USB Audio CODEC', ampModel: 'spe', rotatorModel: 603, rotatorPort: 'COM9' }
  const base = { ...defaultSettings, mycall: 'N0CALL', mygrid: 'EN52', swrStopEnabled: true, swrStopThreshold: 2.5, clusterEnabled: true, ...profile, ...saved } as Record<string, unknown>
  base.radios = saved?.radios ?? [{ ...defaultSettings.radios[0], id: 0, enabled: true, ...profile, ...saved }]
  return {
    saved: base as unknown as Settings,
    radio: { catOk: true, catDetail: '', rxLevel: rms(40), swrScaleVerified: true, clockOffsetMs: 40, clockAgeSecs: 5, transmitting: false, amp: { linked: true, reason: '', family: 'spe', model: '13K' }, ...radio } as unknown as RadioStatus,
    radioAt: NOW - 300,
    creds: { at: NOW - 1000, value: [cred({ lastSuccessUnix: 100 })] },
    feeds: { at: NOW - 1000, value: feeds('live') },
    feedsDownSince: null,
    logCopy: { at: NOW - 1000, value: copy({ last: { at: 1_699_999_000, contacts: 3, path: '/x' } }) },
    remote: { at: NOW - 1000, value: remote('connected') },
    rotor: { at: NOW - 1000, state: { azDeg: 45, reading: 'position' } as never },
    now: NOW,
    deviceName: (d) => d,
    licenceName: (v) => v,
    ...rest,
  }
}
const cred = (o: Partial<CredStatus>): CredStatus => ({ id: 'lotw', connector: 'LoTW', stored: true, uploads: true, enabled: true, identity: '', ...o }) as CredStatus
const feeds = (state: string): FeedHealth => ({ cluster: { enabled: true, state }, phoneCluster: { enabled: false, state: 'off' } }) as unknown as FeedHealth
const copy = (o: Partial<LogCopyView>): LogCopyView => ({ on: true, folder: '/x', last: null, failed: null, kept: null, missing: null, held: 0, ...o })
const remote = (phase: string, o: object = {}): RemoteStationStatus => ({ phase, ...o }) as unknown as RemoteStationStatus

const part = (id: PartId, over?: Over) => stationHealth(healthy(over)).parts.find((p) => p.id === id)!
const also = (id: AlsoId, over?: Over) => stationHealth(healthy(over)).also.find((p) => p.id === id)!
const needs = (over?: Over) => stationHealth(healthy(over)).needs.map((n) => n.id)
const stale: Over = { radioAt: NOW - REPORT_STALE_MS - 1 }

describe('the chain', () => {
  it.each<[string, PartId, Over, string]>([
    // You
    ['filled in', 'station', {}, 'good'],
    ['no callsign', 'station', { saved: { mycall: ' ' } }, 'look'],
    ['no grid', 'station', { saved: { mygrid: '' } }, 'look'],
    ['a grid that is none', 'station', { saved: { mygrid: 'ZZ99' } }, 'look'],
    // Sound
    ['a normal level', 'sound', {}, 'good'],
    ['silence', 'sound', { radio: { rxLevel: 0 } }, 'bad'],
    ['a device that will not open', 'sound', { radio: { audioError: 'x', audioErrorKind: 'soundCard' } }, 'bad'],
    ['a device sending nothing, whatever the last level', 'sound', { radio: { audioError: 'x', audioErrorKind: 'noReceiveAudio' } }, 'bad'],
    ['an engine that stopped', 'sound', { radio: { audioError: 'x', audioErrorKind: 'engineStopped' } }, 'bad'],
    ['a kind not known here', 'sound', { radio: { audioError: 'x', audioErrorKind: 'new' } }, 'bad'],
    ['a kind receive works through', 'sound', { radio: { audioError: 'x', audioErrorKind: 'monitor' } }, 'look'],
    ['too quiet', 'sound', { radio: { rxLevel: rms(8) } }, 'look'],
    ['too loud', 'sound', { radio: { rxLevel: rms(80) } }, 'look'],
    ['transmitting', 'sound', { radio: { transmitting: true } }, 'unknown'],
    ['tuning', 'sound', { radio: { tuning: true, rxLevel: 0 } }, 'unknown'],
    ['no report yet', 'sound', { radioAt: null }, 'unknown'],
    ['a stale report', 'sound', stale, 'unknown'],
    // Radio
    ['the radio answers', 'radio', {}, 'good'],
    ['the radio is silent', 'radio', { radio: { catOk: false, catDetail: 'timeout' } }, 'bad'],
    ['nothing to ask', 'radio', { radio: { catOk: null } }, 'unknown'],
    ['keying failed', 'radio', { radio: { audioError: 'x', audioErrorKind: 'ptt' } }, 'bad'],
    ['the unkey was not confirmed', 'radio', { radio: { audioError: 'x', audioErrorKind: 'unkeyUnconfirmed' } }, 'bad'],
    ['the key was not confirmed', 'radio', { radio: { audioError: 'x', audioErrorKind: 'pttUnconfirmed' } }, 'look'],
    ['the engine stopped with catOk left true', 'radio', { radio: { audioError: 'x', audioErrorKind: 'engineStopped' } }, 'bad'],
    ['no report yet', 'radio', { radioAt: null }, 'unknown'],
    ['a stale report', 'radio', stale, 'unknown'],
    // Power
    ['the SWR stop can act', 'power', {}, 'good'],
    ['the SWR stop is off', 'power', { saved: { swrStopEnabled: false } }, 'look'],
    ['off, on a scale nobody verified', 'power', { saved: { swrStopEnabled: false }, radio: { swrScaleVerified: false } }, 'unknown'],
    ['on, where it cannot act', 'power', { radio: { swrScaleVerified: false } }, 'look'],
    ['a Flex with no meter stream', 'power', { saved: { rigModel: 23005 } }, 'look'],
    ['a Flex with its meter stream', 'power', { saved: { rigModel: 23005 }, radio: { flexMeterStream: true } }, 'good'],
    ['the radio is silent', 'power', { radio: { catOk: false } }, 'unknown'],
    ['the watchdog is off', 'power', { saved: { txWatchdogMin: 0 } }, 'look'],
    ['the amplifier is silent', 'power', { radio: { amp: { linked: false, reason: 'noAnswer' } } }, 'bad'],
    ['the amplifier has an alarm', 'power', { radio: { amp: { linked: true, alarmRaised: true } } }, 'bad'],
    ['the amplifier has a warning', 'power', { radio: { amp: { linked: true, warningRaised: true } } }, 'look'],
    ['a stale report', 'power', stale, 'unknown'],
    // Antenna
    ['the rotator answered just now', 'antenna', {}, 'good'],
    ['the rotator is silent', 'antenna', { rotor: { at: NOW, state: { azDeg: null, reading: 'notAnswering' } as never } }, 'bad'],
    ['nobody asked the rotator', 'antenna', { rotor: null }, 'unknown'],
    ['a reading not known here', 'antenna', { rotor: { at: NOW, state: { azDeg: null, reading: 'new' } as never } }, 'unknown'],
    ['no rotator', 'antenna', { saved: { rotatorModel: 0, rotatorPort: '' } }, 'unknown'],
    ['a stale answer', 'antenna', { rotor: { at: NOW - ROTOR_STALE_MS - 1, state: { azDeg: 45, reading: 'position' } as never } }, 'unknown'],
  ])('%s: %s', (_n, id, over, light) => {
    expect(part(id, over).light).toBe(light)
  })

  it('lists what is not checked under a green light, and never as good', () => {
    const { parts } = stationHealth(healthy({ saved: { radios: [{ ...healthy().saved!.radios![0] }, { ...healthy().saved!.radios![0], id: 1, name: 'Second', enabled: true }] } }))
    const said = parts.flatMap((p) => p.others.filter((o) => o.light === 'unknown').map((o) => o.claim))
    expect(said).toEqual([
      'Transmit audio: not checked',
      'Keying: not checked',
      'Not in use, not checked: Second',
      'The antenna itself: not checked, Nexus cannot see it',
    ])
    expect(parts.map((p) => p.light)).toEqual(['good', 'good', 'good', 'good', 'good'])
  })

  it('says since when a stale light is not known', () => {
    expect(part('radio', stale).claim).toMatch(/^Not checked since \d\d:\d\d$/)
  })

  it('an amplifier nobody reports on is not checked, and the light beside it stays its own', () => {
    const p = part('power', { radio: { amp: null } })
    expect(p.light).toBe('good')
    expect(p.others.map((o) => [o.light, o.claim])).toEqual([['unknown', 'Amplifier: not checked']])
  })

  it('judges the radio in use, not the flat fields of another', () => {
    const s = healthy().saved!
    const over = { ...s, rigModel: 0, rigModelName: 'None / VOX' } as unknown as Record<string, unknown>
    expect(part('radio', { saved: over }).facts).toEqual(['IC-7300', 'COM5 · 115200'])
  })
})

describe('also checked', () => {
  it.each<[string, AlsoId, Over, string]>([
    ['close', 'clock', {}, 'good'],
    ['over a second out', 'clock', { radio: { clockOffsetMs: -1400 } }, 'look'],
    ['far out', 'clock', { radio: { clockGrossMs: 90_000, clockOffsetMs: null } }, 'bad'],
    ['never measured', 'clock', { radio: { clockOffsetMs: null, clockAgeSecs: null } }, 'unknown'],
    ['a measurement gone old', 'clock', { radio: { clockOffsetMs: null, clockAgeSecs: 9000 } }, 'unknown'],
    ['a stale report', 'clock', stale, 'unknown'],
    ['the last upload went through', 'uploads', {}, 'good'],
    ['a failure since', 'uploads', { creds: { at: NOW, value: [cred({ lastSuccessUnix: 1, lastFailureUnix: 2 })] } }, 'bad'],
    ['one good and one failing', 'uploads', { creds: { at: NOW, value: [cred({ lastSuccessUnix: 1 }), cred({ id: 'eqsl', lastFailureUnix: 2 })] } }, 'bad'],
    ['stored and never tried', 'uploads', { creds: { at: NOW, value: [cred({})] } }, 'look'],
    ['nothing set up', 'uploads', { creds: { at: NOW, value: [cred({ stored: false })] } }, 'unknown'],
    ['a lookup is not an upload', 'uploads', { creds: { at: NOW, value: [cred({ id: 'qrz-xml', uploads: false, lastSuccessUnix: 5 })] } }, 'unknown'],
    ['not read', 'uploads', { creds: null }, 'unknown'],
    ['a good answer gone old', 'uploads', { creds: { at: NOW - CREDS_STALE_MS - 1, value: [cred({ lastSuccessUnix: 1 })] } }, 'unknown'],
    ['connected', 'spots', {}, 'good'],
    ['down for a moment', 'spots', { feeds: { at: NOW, value: feeds('reconnecting') }, feedsDownSince: NOW - 5000 }, 'look'],
    ['down for minutes', 'spots', { feeds: { at: NOW, value: feeds('reconnecting') }, feedsDownSince: NOW - 180_000 }, 'bad'],
    ['switched off', 'spots', { saved: { clusterEnabled: false } }, 'unknown'],
    ['not read', 'spots', { feeds: null }, 'unknown'],
    ['an answer without the feeds', 'spots', { feeds: { at: NOW, value: {} as never } }, 'unknown'],
    ['an answer without one of them', 'spots', { feeds: { at: NOW, value: { cluster: { enabled: true, state: 'live' } } as never } }, 'unknown'],
    ['a state not known here', 'spots', { feeds: { at: NOW, value: feeds('new') } }, 'unknown'],
    ['a feed with no state', 'spots', { feeds: { at: NOW, value: feeds(undefined as never) } }, 'unknown'],
    ['a stale read', 'spots', { feeds: { at: NOW - READ_STALE_MS - 1, value: feeds('live') } }, 'unknown'],
    ['copied', 'logCopy', {}, 'good'],
    ['the newest try failed', 'logCopy', { logCopy: { at: NOW, value: copy({ last: { at: 1, contacts: 1, path: '' }, failed: { at: 2, why: 'x' as never, detail: '' } }) } }, 'bad'],
    ['the last copy is gone', 'logCopy', { logCopy: { at: NOW, value: copy({ missing: { at: 1, path: '' } }) } }, 'look'],
    ['off', 'logCopy', { logCopy: { at: NOW, value: copy({ on: false }) } }, 'unknown'],
    ['no copy yet', 'logCopy', { logCopy: { at: NOW, value: copy({}) } }, 'unknown'],
    ['a stale read', 'logCopy', { logCopy: { at: NOW - READ_STALE_MS - 1, value: copy({ last: { at: 1, contacts: 1, path: '' } }) } }, 'unknown'],
    ['connected', 'remote', {}, 'good'],
    ['a fault', 'remote', { remote: { at: NOW, value: remote('reconnecting', { error: 'x' }) } }, 'bad'],
    ['the key refused', 'remote', { remote: { at: NOW, value: remote('connected', { keyRefused: true }) } }, 'bad'],
    ['connecting', 'remote', { remote: { at: NOW, value: remote('connecting') } }, 'look'],
    ['off', 'remote', { remote: { at: NOW, value: remote('disabled') } }, 'unknown'],
    ['never paired', 'remote', { remote: { at: NOW, value: remote('unpaired') } }, 'unknown'],
    ['a window on its own logbook, which has no Remote', 'remote', { remote: { at: NOW, value: remote('unpaired', { error: 'ownLogbook' }) } }, 'unknown'],
    ['a stale read', 'remote', { remote: { at: NOW - READ_STALE_MS - 1, value: remote('connected') } }, 'unknown'],
    ['reports on', 'heard', {}, 'unknown'],
    ['reports off', 'heard', { saved: { pskreporter: false } }, 'unknown'],
  ])('%s: %s', (_n, id, over, light) => {
    expect(also(id, over).light).toBe(light)
  })
})

describe('nothing known', () => {
  const nothing: StationReads = { ...healthy(), saved: null, radio: undefined, radioAt: null, creds: null, feeds: null, logCopy: null, remote: null, rotor: null }
  it('has no green light, and asks for nothing', () => {
    const h = stationHealth(nothing)
    expect([...h.parts, ...h.also].map((x) => x.light)).toEqual(Array(11).fill('unknown'))
    expect(h.parts.flatMap((p) => p.others).filter((o) => o.light !== 'unknown')).toEqual([])
    expect(h.needs).toEqual([])
  })

  it('every read old at once leaves only what is set, not what was measured', () => {
    const h = stationHealth({ ...healthy(), now: NOW + 3_600_000 })
    expect([...h.parts, ...h.also].filter((x) => x.light === 'good').map((x) => x.id)).toEqual(['station'])
    expect(h.needs.map((n) => n.id)).toEqual(['station-silent'])
  })
})

describe('what needs the operator', () => {
  it('is nothing on a healthy station', () => expect(needs()).toEqual([]))

  it('a silent radio and no sound are one thing to put right, with the radio first', () => {
    const h = stationHealth(healthy({ radio: { catOk: false, rxLevel: 0 } }))
    expect(h.needs.map((n) => n.id)).toEqual(['radio'])
    expect(h.needs[0].why).toEqual(['No sound arrives either, so the radio may simply be off.'])
    expect(h.needs[0].causes).toEqual([
      "The radio is off, or its cable is out.",
      "The connection set here is not the radio's: COM5 · 115200.",
      'Another program is holding the connection.',
    ])
    expect(h.needs[0].to).toEqual({ where: 'rig-control', help: 'settings.rigControl.serialPort.hint.other' })
  })

  it('no sound alone leads to the input', () => {
    const [n] = stationHealth(healthy({ radio: { rxLevel: 0 } })).needs
    expect([n.id, n.to]).toEqual(['sound', { where: 'audio', help: 'settings.audio.input.hint' }])
  })

  it('an SWR stop that is on and cannot act is said, one that is off is not', () => {
    expect(needs({ radio: { swrScaleVerified: false } })).toEqual(['swr'])
    expect(needs({ saved: { swrStopEnabled: false } })).toEqual([])
    // Trusted, answering, and yet no SWR came in while it transmitted.
    expect(needs({ radio: { swrStopUnread: true } })).toEqual(['swr'])
    expect(part('power', { radio: { swrStopUnread: true } }).light).toBe('look')
    expect(needs({ radio: { swrStopUnread: true }, saved: { swrStopEnabled: false } })).toEqual([])
  })

  it('names every failing part and check', () => {
    expect(
      needs({
        saved: { mycall: '' },
        radio: { rxLevel: 0, clockGrossMs: 90_000, amp: { linked: false } },
        rotor: { at: NOW, state: { azDeg: null, reading: 'notAnswering' } as never },
        creds: { at: NOW, value: [cred({ lastFailureUnix: 2 })] },
      }),
    ).toEqual(['you', 'sound', 'amplifier', 'rotator', 'clock', 'uploads'])
  })
})

describe('transmit safety', () => {
  it('shows the values as saved', () => {
    const s = stationHealth(healthy({ saved: { maxPowerDigital: 0.3, tuneTimeoutSecs: 12, txWatchdogMin: 6, licenseClass: 'general' } })).safety
    expect(s.map((x) => x.value)).toEqual(['general', 'Phone full · CW full · Digital 30%', 'Above 2.5:1', '12 s', '6 min'])
  })
  it('says a guard that is off is off', () => {
    const s = stationHealth(healthy({ saved: { swrStopEnabled: false, txWatchdogMin: 0 } })).safety
    expect([s[2].value, s[4].value]).toEqual(['Off', 'Off'])
  })
})
