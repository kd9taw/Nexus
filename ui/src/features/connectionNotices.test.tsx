// @vitest-environment jsdom
//
// The corner notices for a radio that is not answering CAT and a service that will not connect
// (connectionNotices.ts). Each promise is held with the clock the hook actually reads: fake
// timers, advanced across the grace, and the toast bus the corner column draws.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from '../toast'
import { t } from '../i18n'
import type { CallbookLogins, FeedHealth, FeedStatus } from '../types'
import type { AprsIsStatus } from '../api'
import { RADIO_OPEN_ELSEWHERE } from '../radioRefusal'
import {
  CAT_GRACE_MS,
  SERVICE_SETTLE_MS,
  useConnectionNotices,
  type ConnectionNoticeInput,
} from './connectionNotices'

let toasts: Toast[] = []
let unsubscribe: () => void = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
})
afterEach(() => {
  cleanup()
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.useRealTimers()
})

const feed = (state: FeedStatus['state']): FeedStatus => ({
  enabled: state !== 'off',
  lastEventSecs: state === 'connecting' ? null : 5,
  state,
})
const health = (over: Partial<FeedHealth> = {}): FeedHealth => ({
  cluster: feed('live'),
  pskr: feed('live'),
  phoneCluster: feed('live'),
  phoneClusterHost: 'dxc.example.net',
  phoneSpotsSeen: 3,
  ...over,
})
const aprsIs = (over: Partial<AprsIsStatus> = {}): AprsIsStatus => ({
  enabled: true, connected: true, verified: false, packets: 10, lastPacketUnix: 1, uplinkEnabled: false,
  uploaded: 0, gateRejected: 0, lastReject: null, ...over,
})

const openSettingsAt = vi.fn()
const input = (over: Partial<ConnectionNoticeInput> = {}): ConnectionNoticeInput => ({
  catOk: true,
  catDetail: undefined,
  rigName: 'Icom IC-7300',
  feedHealth: health(),
  clusterOn: true,
  aprsIs: null,
  callbookLogins: null,
  openSettingsAt,
  ...over,
})

const catWords = t('shell.catNotice.named', { rig: 'Icom IC-7300' })
const cat = () => toasts.filter((x) => x.message === catWords)
const service = (name: string) => toasts.filter((x) => x.message === t('shell.serviceNotice.feed', { service: name }))

function mount(first: ConnectionNoticeInput) {
  return renderHook((p: ConnectionNoticeInput) => useConnectionNotices(p), { initialProps: first })
}
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

describe('the CAT notice', () => {
  it('a launch with the radio not answering says so once, sticky, naming the rig and where to fix it', () => {
    const h = mount(input({ catOk: false }))
    advance(CAT_GRACE_MS - 1)
    expect(cat(), 'not inside the grace').toHaveLength(0)
    advance(1)
    expect(cat()).toHaveLength(1)
    const n = cat()[0]
    expect(n.kind).toBe('error')
    expect(n.message).toContain('Icom IC-7300')
    expect(n.message).toContain('Settings ▸ Radio ▸ Rig & CAT')
    // Sticky: an hour later it is still up, and every poll after it raises no second one.
    for (let i = 0; i < 20; i++) {
      h.rerender(input({ catOk: false }))
      advance(180_000)
    }
    expect(cat()).toHaveLength(1)
    // Its button opens the place it names.
    n.action?.()
    expect(openSettingsAt).toHaveBeenCalledWith('rig-control')
  })

  it('a normal connect inside the grace raises nothing', () => {
    // Unknown, then not answering while the link comes up, then answering: what a slow launch looks like.
    const h = mount(input({ catOk: null }))
    h.rerender(input({ catOk: false }))
    advance(CAT_GRACE_MS - 1000)
    expect(cat(), 'nothing while the link is coming up').toHaveLength(0)
    h.rerender(input({ catOk: true }))
    advance(CAT_GRACE_MS * 10)
    expect(cat()).toHaveLength(0)
  })

  it('a drop mid-session says so once, not once a poll, and a second drop after recovery says so again', () => {
    const h = mount(input({ catOk: true }))
    advance(600_000)
    h.rerender(input({ catOk: false }))
    for (let i = 0; i < 10; i++) {
      advance(CAT_GRACE_MS)
      h.rerender(input({ catOk: false }))
    }
    expect(cat(), 'once per drop').toHaveLength(1)
    // Dismissed by the operator while the radio stays silent: it does not come back.
    act(() => dismissToast(cat()[0].id))
    advance(CAT_GRACE_MS * 5)
    h.rerender(input({ catOk: false }))
    expect(cat()).toHaveLength(0)
    // Back, then down again: a new drop, a new notice.
    h.rerender(input({ catOk: true }))
    h.rerender(input({ catOk: false }))
    advance(CAT_GRACE_MS)
    expect(cat()).toHaveLength(1)
  })

  it('the radio answering again takes the notice away', () => {
    const h = mount(input({ catOk: false }))
    advance(CAT_GRACE_MS)
    expect(cat()).toHaveLength(1)
    h.rerender(input({ catOk: true }))
    expect(cat()).toHaveLength(0)
  })

  it('no radio configured (CAT not applicable) raises nothing, ever', () => {
    const h = mount(input({ catOk: null }))
    advance(CAT_GRACE_MS * 10)
    h.rerender(input({ catOk: undefined }))
    advance(CAT_GRACE_MS * 10)
    expect(toasts).toHaveLength(0)
    // The control: the same hook handed a failing radio does say it.
    h.rerender(input({ catOk: false }))
    advance(CAT_GRACE_MS)
    expect(cat()).toHaveLength(1)
  })

  it('a radio another Nexus window drives raises nothing: it is working, in that window', () => {
    // The one-radio-one-window claim refuses this window with `catOk: false` and the refusal as
    // the detail, and keeps it so while the other window holds the radio. The header already says
    // where the radio is; "check that the radio is on and connected" would send the operator to
    // the cables for a radio that is working.
    const h = mount(input({ catOk: false, catDetail: RADIO_OPEN_ELSEWHERE }))
    advance(CAT_GRACE_MS * 10)
    h.rerender(input({ catOk: false, catDetail: RADIO_OPEN_ELSEWHERE }))
    advance(CAT_GRACE_MS * 10)
    expect(toasts).toHaveLength(0)
    // The control: the other window lets go, this one opens the radio, and it does not answer.
    h.rerender(input({ catOk: false, catDetail: 'no reply from the radio' }))
    advance(CAT_GRACE_MS)
    expect(cat()).toHaveLength(1)
  })

  it('without a rig name it still says which setting to open', () => {
    mount(input({ catOk: false, rigName: '' }))
    advance(CAT_GRACE_MS)
    expect(toasts.map((x) => x.message)).toEqual([t('shell.catNotice.unnamed')])
    expect(toasts[0].message).toContain('Settings ▸ Radio ▸ Rig & CAT')
  })
})

describe('the service notice', () => {
  it('a settled failure says so once, naming the service and where to fix it', () => {
    const h = mount(input({ feedHealth: health({ cluster: feed('connecting') }) }))
    advance(SERVICE_SETTLE_MS - 1)
    expect(service('RBN')).toHaveLength(0)
    advance(1)
    expect(service('RBN')).toHaveLength(1)
    const n = service('RBN')[0]
    expect(n.kind).toBe('error')
    expect(n.message).toContain('Settings ▸ Services ▸ Integrations & Feeds ▸ Spot Sources')
    // Every 30 s poll after it: still one.
    for (let i = 0; i < 10; i++) {
      h.rerender(input({ feedHealth: health({ cluster: feed('connecting') }) }))
      advance(30_000)
    }
    expect(service('RBN')).toHaveLength(1)
    n.action?.()
    expect(openSettingsAt).toHaveBeenCalledWith('integrations-feeds')
    // It connects: the notice goes.
    h.rerender(input())
    expect(service('RBN')).toHaveLength(0)
  })

  it('PSK Reporter raises nothing: its feed has no switch, so a station offline by choice would see it every launch', () => {
    // The reception-report feed starts for any real call whatever Settings says (the PSK Reporter
    // switch is the upload). Its Now-Bar pill says it is down; a notice would be an error nobody
    // can act on.
    const h = mount(input({ feedHealth: health({ pskr: feed('connecting') }) }))
    advance(SERVICE_SETTLE_MS * 3)
    h.rerender(input({ feedHealth: health({ pskr: feed('reconnecting') }) }))
    advance(SERVICE_SETTLE_MS * 3)
    expect(toasts).toHaveLength(0)
    // The control: a feed the operator did switch on, down as long, does say it.
    h.rerender(input({ feedHealth: health({ pskr: feed('reconnecting'), cluster: feed('reconnecting') }) }))
    advance(SERVICE_SETTLE_MS)
    expect(service('RBN')).toHaveLength(1)
    expect(toasts).toHaveLength(1)
  })

  it('a reconnect blip raises nothing', () => {
    const h = mount(input())
    h.rerender(input({ feedHealth: health({ cluster: feed('reconnecting') }) }))
    advance(30_000)
    h.rerender(input({ feedHealth: health({ cluster: feed('reconnecting') }) }))
    advance(30_000)
    expect(toasts, 'nothing during the blip').toHaveLength(0)
    h.rerender(input())
    advance(SERVICE_SETTLE_MS * 3)
    expect(toasts).toHaveLength(0)
  })

  it('names the DX cluster node being tried, and RBN, each once', () => {
    mount(
      input({
        feedHealth: health({ cluster: feed('reconnecting'), phoneCluster: feed('reconnecting'), phoneClusterHost: 've7cc.net' }),
      }),
    )
    advance(SERVICE_SETTLE_MS)
    expect(service('RBN')).toHaveLength(1)
    expect(service(`${t('shell.serviceNotice.clusterName')} (ve7cc.net)`)).toHaveLength(1)
    expect(toasts).toHaveLength(2)
  })

  it('a service the operator has not enabled never raises one', () => {
    // The cluster switch off (or Unassisted): its lingering RBN thread is not the operator's service.
    const h = mount(input({ clusterOn: false, feedHealth: health({ cluster: feed('reconnecting'), phoneCluster: feed('reconnecting') }) }))
    advance(SERVICE_SETTLE_MS * 2)
    expect(toasts, 'the cluster switch off').toHaveLength(0)
    // A feed the station never started, and APRS-IS switched off.
    h.rerender(input({ feedHealth: health({ pskr: feed('off') }), aprsIs: aprsIs({ enabled: false, connected: false }) }))
    advance(SERVICE_SETTLE_MS * 2)
    expect(toasts).toHaveLength(0)
    // The control: the same feeds, switched on, do say it.
    h.rerender(input({ feedHealth: health({ cluster: feed('reconnecting') }), aprsIs: aprsIs({ connected: false }) }))
    advance(SERVICE_SETTLE_MS)
    expect(service('RBN')).toHaveLength(1)
    expect(toasts.filter((x) => x.message === t('shell.serviceNotice.aprsIs'))).toHaveLength(1)
  })

  it('a window following another window\'s cluster logins leaves the cluster notices to that window', () => {
    mount(input({ feedHealth: health({ cluster: feed('reconnecting'), phoneCluster: feed('reconnecting'), clusterViaOtherWindow: true }) }))
    advance(SERVICE_SETTLE_MS * 2)
    expect(toasts).toHaveLength(0)
  })

  it('APRS-IS that will not connect points at Settings ▸ APRS', () => {
    mount(input({ aprsIs: aprsIs({ connected: false }) }))
    advance(SERVICE_SETTLE_MS)
    const n = toasts.find((x) => x.message === t('shell.serviceNotice.aprsIs'))
    expect(n?.message).toContain('Settings ▸ APRS')
    n?.action?.()
    expect(openSettingsAt).toHaveBeenCalledWith('aprs')
  })
})

describe('the callbook sign-in notice', () => {
  const logins = (over: Partial<CallbookLogins> = {}): CallbookLogins => ({
    qrzFailureKind: null,
    hamqthFailureKind: null,
    ...over,
  })
  const qrz = () => toasts.filter((x) => x.message === t('shell.callbookNotice.qrz'))
  const hamqth = () => toasts.filter((x) => x.message === t('shell.callbookNotice.hamqth'))

  it('QRZ turning the sign-in down says so once, naming QRZ and where to fix it, gone when a sign-in works', () => {
    const refused = input({ callbookLogins: logins({ qrzFailureKind: 'loginRefused' }) })
    const h = mount(refused)
    advance(0)
    expect(qrz()).toHaveLength(1)
    const n = qrz()[0]
    expect(n.kind).toBe('error')
    expect(n.message).toContain('QRZ')
    expect(n.message).toContain('Settings ▸ Logbook ▸ Callbook lookups')
    // Every poll after it: still one.
    for (let i = 0; i < 10; i++) {
      h.rerender(input({ callbookLogins: logins({ qrzFailureKind: 'loginRefused' }) }))
      advance(30_000)
    }
    expect(qrz()).toHaveLength(1)
    n.action?.()
    expect(openSettingsAt).toHaveBeenCalledWith('callbook')
    // A later lookup signs in (here: no record, which is a sign-in that worked): the notice goes.
    h.rerender(input({ callbookLogins: logins({ qrzFailureKind: 'noRecord' }) }))
    expect(qrz()).toHaveLength(0)
    // Turned down again: a new episode, a new notice.
    h.rerender(refused)
    advance(0)
    expect(qrz()).toHaveLength(1)
  })

  it('HamQTH turning the sign-in down names HamQTH', () => {
    mount(input({ callbookLogins: logins({ hamqthFailureKind: 'loginRefused' }) }))
    advance(0)
    expect(hamqth()).toHaveLength(1)
    expect(hamqth()[0].message).toContain('HamQTH')
    expect(hamqth()[0].message).toContain('Settings ▸ Logbook ▸ Callbook lookups')
    expect(qrz()).toHaveLength(0)
  })

  it("a free account's record raises nothing: the sign-in worked", () => {
    const h = mount(input({ callbookLogins: logins({ qrzFailureKind: 'freeAccountOnly', hamqthFailureKind: 'freeAccountOnly' }) }))
    advance(SERVICE_SETTLE_MS * 3)
    h.rerender(input({ callbookLogins: logins({ qrzFailureKind: 'freeAccountOnly', hamqthFailureKind: 'freeAccountOnly' }) }))
    advance(SERVICE_SETTLE_MS)
    expect(toasts).toHaveLength(0)
    // The control: the same hook handed a refusal does say it.
    h.rerender(input({ callbookLogins: logins({ qrzFailureKind: 'loginRefused' }) }))
    advance(0)
    expect(qrz()).toHaveLength(1)
  })

  it('a lookup with no record raises nothing: the sign-in worked', () => {
    const h = mount(input({ callbookLogins: logins({ qrzFailureKind: 'noRecord', hamqthFailureKind: 'noRecord' }) }))
    advance(SERVICE_SETTLE_MS * 3)
    expect(toasts).toHaveLength(0)
    // The control.
    h.rerender(input({ callbookLogins: logins({ hamqthFailureKind: 'loginRefused' }) }))
    advance(0)
    expect(hamqth()).toHaveLength(1)
  })
})
