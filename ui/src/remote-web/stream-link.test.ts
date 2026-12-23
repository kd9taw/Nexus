import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { STREAM_EXACT_PX, STREAM_ICE_SERVERS, STREAM_RELAY_WAIT_MS, StreamLink, browserStream, exactSize } from './stream-link'
import type { AudioEnvironment } from './audio-listen'
import {
  MIC_CONSTRAINTS, MIC_ENDED, STREAM_UPLINK_BUDGET_BYTES, STREAM_VIEW_MAX, STREAM_VIEW_SETTLE_MS, parseHeld, parseMicState,
  parseReceivedMessage, parseStreamInput, secureAnswer, viewMessage,
} from './stream-protocol'
import { ANSWER, CHANNEL, FINGERPRINT, FakeMicTrack, LEASE, OFFER, OFFER_SIGNATURE, RELAY, SIGNAL, answerChecked, byName, harness, last } from './stream-link.testkit'
import { MIC_LEVEL_DB, MIC_PEAK, micGain } from './mic-level'

const stopCase = byName(CHANNEL.controlBrowserToStation, 'stopTransmit')
const TARGET = { stationBootId: stopCase.stationBootId as string, leaseId: LEASE, transmitEpoch: stopCase.transmitEpoch as string }
const keysOf = (value: Record<string, unknown>) => Object.keys(value).sort()

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('A3: without a lease it creates nothing and sends nothing; with one it offers under that lease', async () => {
  const h = harness()
  for (const lease of [null, '', 'not-a-lease', `${LEASE}x`]) await h.link.start(lease)
  expect(h.peers).toHaveLength(0)
  expect(h.signals).toHaveLength(0)
  expect(h.link.getSnapshot().phase).toBe('idle')
  // Positive control: the same link, given the lease this session holds, makes its offer - and the
  // message it would put on the socket is exactly the contract's offer.
  await h.link.start(LEASE)
  expect(h.peers).toHaveLength(1)
  expect(h.signals).toEqual([{ payload: { kind: 'offer', sdp: OFFER, ...OFFER_SIGNATURE }, leaseId: LEASE }])
  expect({ type: 'streamSignal', leaseId: LEASE, payload: h.signals[0].payload }).toEqual(byName(SIGNAL.browserToRoom, 'offer'))
  expect(h.link.getSnapshot().phase).toBe('connecting')
})

it('A5: signs its offer with the device key when it can, and offers unsigned when it cannot - the station says why', async () => {
  const signed = byName(SIGNAL.browserToRoom, 'offer'), unsigned = byName(SIGNAL.browserToRoom, 'offer from a browser without a device key (the station refuses it at admission)')
  for (const [what, sign] of [['no device key at all', false], ['a key that cannot sign', async () => null], ['a signer that fails', async () => { throw Error('no key') }]] as const) {
    const h = harness({ sign })
    await h.link.start(LEASE)
    expect({ type: 'streamSignal', leaseId: LEASE, payload: h.signals[0].payload }, what).toEqual(unsigned)
    expect(h.link.getSnapshot().phase, what).toBe('connecting')
  }
  // What it signs is the offer it sends.
  const seen: string[] = []
  const h = harness({ sign: async () => { seen.push('signed'); return OFFER_SIGNATURE } })
  await h.link.start(LEASE)
  expect(seen).toEqual(['signed'])
  expect({ type: 'streamSignal', leaseId: LEASE, payload: h.signals[0].payload }).toEqual(signed)
})

it('A5: a candidate found while the offer is being signed waits for it, so the station never hears one first', async () => {
  let release: (value: { publicKey: string; signature: string }) => void = () => {}
  const h = harness({ sign: () => new Promise(resolve => { release = resolve }) })
  const starting = h.link.start(LEASE)
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  const reflexive = byName(SIGNAL.browserToRoom, 'candidate (reflexive)').payload as { candidate: string; sdpMid: string }
  h.peer.onicecandidate?.({ candidate: { candidate: reflexive.candidate, sdpMid: reflexive.sdpMid } })
  expect(h.signals, 'nothing before the offer').toEqual([])
  release(OFFER_SIGNATURE)
  await starting
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer', 'candidate'])
  // And once the offer is out, a candidate goes at once.
  h.peer.onicecandidate?.({ candidate: { candidate: reflexive.candidate, sdpMid: reflexive.sdpMid } })
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer', 'candidate', 'candidate'])
})

it('offers VP8-only receive video, a microphone line it only sends, and the contract\'s three channels', async () => {
  const h = harness()
  await h.link.start(LEASE)
  expect(h.peer.transceivers).toEqual([{ kind: 'video', direction: 'recvonly' }, { kind: 'audio', direction: 'sendonly' }])
  expect(h.peer.preferences).toEqual([{ mimeType: 'video/VP8', clockRate: 90000 }])
  // S6: Opus only - the station decodes nothing else - and nothing on it until the operator asks.
  expect(h.peer.micPreferences).toEqual([expect.objectContaining({ mimeType: 'audio/opus', clockRate: 48000 })])
  expect(h.peer.mic.replaced, 'the microphone line carried something before the operator asked').toEqual([])
  expect(h.micAsks, 'the browser was asked for the microphone at the start').toEqual([])
  expect([...h.peer.channels.keys()]).toEqual(['control', 'ptt', 'audio'])
  expect(h.peer.channel('control').init).toEqual({ ordered: true })
  expect(h.peer.channel('ptt').init).toEqual({ ordered: false, maxRetransmits: 0 })
  expect(h.peer.channel('audio').init).toEqual({ ordered: false, maxRetransmits: 0 })
  // A browser that cannot list its codecs still offers; the station picks VP8 from the defaults.
  const bare = harness({ codecs: false })
  await bare.link.start(LEASE)
  expect(bare.peer.preferences).toBeNull()
  expect(bare.signals[0].payload.kind).toBe('offer')
})

it('says so when the browser has no WebRTC, rather than failing silently', async () => {
  const h = harness({ peerThrows: true })
  await h.link.start(LEASE)
  expect(h.link.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'streamUnsupported' })
})

it('A4: refuses an answer without a DTLS fingerprint, or with a plain-RTP line, before the browser sees it', async () => {
  // The positive control is str0m's own answer, from the contract.
  expect(secureAnswer(ANSWER)).toBe(true)
  for (const [what, sdp] of [
    ['no fingerprint (a stripped SDP)', ANSWER.split(`${FINGERPRINT}\r\n`).join('')],
    // str0m writes one per media section: the picture's stripped, the data channels' kept.
    ['one section stripped of its own fingerprint', ANSWER.replace(`${FINGERPRINT}\r\n`, '')],
    ['plain RTP', ANSWER.replace('m=video 9 UDP/TLS/RTP/SAVPF 96 97', 'm=video 9 RTP/AVP 96 97')],
    ['SDES-keyed SRTP', ANSWER.replace('m=video 9 UDP/TLS/RTP/SAVPF 96 97', 'm=video 9 RTP/SAVPF 96 97')],
    ['a truncated fingerprint', ANSWER.replace(FINGERPRINT, 'a=fingerprint:sha-256 AB:CD')],
    ['a SHA-1 fingerprint', ANSWER.replace(FINGERPRINT, 'a=fingerprint:sha-1 ' + FINGERPRINT.split(' ')[1].split(':').slice(0, 20).join(':'))],
  ] as const) {
    expect(sdp, what).not.toBe(ANSWER)
    const h = harness()
    await h.link.start(LEASE)
    h.link.receive({ type: 'streamSignal', payload: { kind: 'answer', sdp } })
    await Promise.resolve()
    expect(h.peer.remote, what).toBeNull()
    expect(h.link.getSnapshot(), what).toMatchObject({ phase: 'ended', reason: 'insecureAnswer' })
    expect(h.peer.closed, what).toBe(true)
    expect(last(h.signals)?.payload, what).toEqual({ kind: 'close' })
  }
  // The fingerprint may cover every section from session level instead.
  const sessionLevel = ANSWER.split(`${FINGERPRINT}\r\n`).join('').replace('t=0 0\r\n', `t=0 0\r\n${FINGERPRINT}\r\n`)
  expect(sessionLevel).not.toBe(ANSWER)
  expect(secureAnswer(sessionLevel)).toBe(true)
  // Positive control on the same path: the contract's answer is applied, unchanged.
  const h = harness()
  await h.link.start(LEASE)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await answerChecked()
  expect(h.peer.remote).toEqual({ type: 'answer', sdp: ANSWER })
  expect(h.link.getSnapshot().phase).toBe('connecting')
})

it('trickles candidates in the contract\'s shape, and holds one that overtakes its answer until the answer lands', async () => {
  const h = harness()
  await h.link.start(LEASE)
  const reflexive = byName(SIGNAL.browserToRoom, 'candidate (reflexive)').payload as { candidate: string; sdpMid: string }
  h.peer.onicecandidate?.({ candidate: { candidate: reflexive.candidate, sdpMid: reflexive.sdpMid } })
  // The contract has no end-of-candidates marker, and a candidate with no media id is refused there.
  h.peer.onicecandidate?.({ candidate: null })
  h.peer.onicecandidate?.({ candidate: { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: null } })
  expect(h.signals.slice(1).map(s => ({ type: 'streamSignal', leaseId: s.leaseId, payload: s.payload })))
    .toEqual([byName(SIGNAL.browserToRoom, 'candidate (reflexive)')])
  const early = byName(SIGNAL.roomToBrowser, 'candidate (reflexive)')
  h.link.receive(early)
  expect(h.peer.candidates).toHaveLength(0)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await answerChecked()
  const payload = early.payload as { candidate: string; sdpMid: string }
  expect(h.peer.candidates).toEqual([{ candidate: payload.candidate, sdpMid: payload.sdpMid }])
})

it('hands the browser the station\'s LAN address as it is, so a browser on the shack\'s network can connect to it', async () => {
  const h = harness()
  await h.link.start(LEASE)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await answerChecked()
  const lan = byName(SIGNAL.roomToBrowser, 'candidate (host: the shack\'s own LAN address, for a browser on its network)')
  const reflexive = byName(SIGNAL.roomToBrowser, 'candidate (reflexive)')
  const line = (c: typeof lan) => c.payload as { candidate: string; sdpMid: string }
  // Premise: a host candidate naming a private address, which a page filtering the shack's
  // network out would refuse.
  expect(line(lan).candidate).toMatch(/ 10\.0\.0\.5 61000 typ host /)
  h.link.receive(lan)
  h.link.receive(reflexive)
  expect(h.peer.candidates).toEqual([line(lan), line(reflexive)].map(c => ({ candidate: c.candidate, sdpMid: c.sdpMid })))
  expect(h.link.getSnapshot().phase).toBe('connecting')
})

it('reads every station message the contract names, and refuses the ones it says a page must refuse', async () => {
  for (const received of SIGNAL.roomToBrowser) expect(() => parseReceivedMessage(received.message), received.name).not.toThrow()
  for (const refused of SIGNAL.pageRefused) expect(() => parseReceivedMessage(refused.message), refused.name).toThrow()
  // `streaming: true` is admission, never an end; each refusal ends the stream in the station's word,
  // and is not answered back.
  const admitted = harness()
  await admitted.link.start(LEASE)
  admitted.link.receive(byName(SIGNAL.roomToBrowser, 'streaming'))
  expect(admitted.link.getSnapshot().phase).toBe('connecting')
  for (const refusal of SIGNAL.roomToBrowser.filter(c => c.name.startsWith('refused: '))) {
    const h = harness()
    await h.link.start(LEASE)
    const sent = h.signals.length
    h.link.receive(structuredClone(refusal.message))
    expect(h.link.getSnapshot(), refusal.name).toMatchObject({ phase: 'ended', reason: refusal.message.reason })
    expect(h.signals, refusal.name).toHaveLength(sent)
  }
  // A malformed message ends a running stream (and is ignored otherwise).
  for (const refused of SIGNAL.pageRefused) {
    const h = harness()
    h.link.receive(structuredClone(refused.message))
    expect(h.link.getSnapshot().phase, refused.name).toBe('idle')
    await h.link.start(LEASE)
    h.link.receive(structuredClone(refused.message))
    expect(h.link.getSnapshot(), refused.name).toMatchObject({ phase: 'ended', reason: 'streamFailed' })
  }
})

it('S9: heartbeats are the contract\'s shape and carry the RTP timestamp of the last presented frame', async () => {
  const h = harness()
  await h.link.start(LEASE)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await Promise.resolve()
  const control = h.peer.channel('control')
  control.open()
  expect(keysOf(control.sent[0])).toEqual(keysOf(byName(CHANNEL.controlBrowserToStation, 'heartbeat before the first decoded frame')))
  expect(control.sent[0]).toMatchObject({ type: 'heartbeat', leaseId: LEASE, decodedFrameAt: null })
  h.peer.ontrack?.({ track: 'track', streams: [] })
  expect(h.video.srcObject).toEqual({ wrapped: 'track' })
  const decoded = byName(CHANNEL.controlBrowserToStation, 'heartbeat with a decoded frame').decodedFrameAt as number
  h.video.present(decoded)
  h.advance(500)
  expect(last(control.sent)).toMatchObject({ type: 'heartbeat', leaseId: LEASE, decodedFrameAt: decoded })
  // The timestamp is reported as it is, stale or not: the station measures its age, not the page.
  h.advance(3000)
  expect(last(control.sent)).toMatchObject({ type: 'heartbeat', decodedFrameAt: decoded })
  expect(control.sent.filter(m => m.type === 'heartbeat')).toHaveLength(8)
})

it('view: tells the station the size it shows the picture at when control opens, then once each new size settles', async () => {
  const h = harness()
  h.resize(1920, 896)
  await h.link.start(LEASE)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await Promise.resolve()
  h.advance(1000)
  const control = h.peer.channel('control')
  control.open()
  const views = () => control.sent.filter(m => m.type === 'view')
  // After the heartbeat, which is still the first thing the station hears; in the contract's shape.
  expect(control.sent[0]).toMatchObject({ type: 'heartbeat' })
  expect(views()).toEqual([byName(CHANNEL.controlBrowserToStation, "view (the page's picture area, in its own device pixels)")])
  // A window being dragged is told once, where it stops.
  for (const width of [1800, 1700, 1600]) { h.resize(width, 896); h.advance(100) }
  expect(views()).toHaveLength(1)
  h.advance(STREAM_VIEW_SETTLE_MS)
  expect(views()).toEqual([expect.anything(), { type: 'view', width: 1600, height: 896 }])
  // The same size again is not news, and a size the contract cannot carry is never sent.
  for (const [width, height] of [[1600, 896], [0, 0], [1600.5, 896], [STREAM_VIEW_MAX + 1, 896]]) { h.resize(width, height); h.advance(1000) }
  expect(views()).toHaveLength(2)
  // CONTROL: a good size after a bad one goes.
  h.resize(2560, 1256); h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: 2560, height: 1256 })
})

it('view: a new stream\'s station is told the size again, and a detached picture is no longer watched', async () => {
  const h = harness()
  h.resize(1920, 896)
  await h.live()
  expect(h.peer.channel('control').sent.filter(m => m.type === 'view')).toHaveLength(1)
  h.link.close()
  await h.live()
  expect(h.peer.channel('control').sent.filter(m => m.type === 'view')).toEqual([{ type: 'view', width: 1920, height: 896 }])
  expect(h.watching).toBe(true)
  h.link.attachVideo(null)
  expect(h.watching).toBe(false)
})

it('view: zoomed into on this page, the station is asked for the area times the zoom, at most the contract\'s largest side, and for the area again at Fit', async () => {
  const h = harness()
  // A phone's stage in device pixels (412 x 594 CSS pixels at a ratio of 3).
  h.resize(1236, 1782)
  await h.live()
  const views = () => h.peer.channel('control').sent.filter(m => m.type === 'view')
  expect(views()).toEqual([{ type: 'view', width: 1236, height: 1782 }])
  // A pinch is told once, where it stops, as a drag is.
  for (const zoom of [1.5, 2, 2.5]) { h.link.setZoom(zoom); h.advance(100) }
  expect(views()).toHaveLength(1)
  h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: 3090, height: 4455 })
  // The phone turned while zoomed: the new area, times the zoom.
  h.resize(2745, 714); h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: 6863, height: 1785 })
  // Never past the contract's largest side.
  h.link.setZoom(8); h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: STREAM_VIEW_MAX, height: 5712 })
  // Fit, and anything that is not a zoom in, is the area itself again.
  h.link.setZoom(1); h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: 2745, height: 714 })
  const told = views().length
  for (const zoom of [0.5, Number.NaN, -3]) { h.link.setZoom(zoom); h.advance(STREAM_VIEW_SETTLE_MS) }
  expect(views(), 'not news').toHaveLength(told)
  // CONTROL: an area the contract cannot carry is still never sent, zoomed or not.
  h.link.setZoom(2); h.advance(STREAM_VIEW_SETTLE_MS)
  expect(last(views())).toEqual({ type: 'view', width: 5490, height: 1428 })
  for (const [width, height] of [[0, 0], [1600.5, 896], [STREAM_VIEW_MAX + 1, 896]]) { h.resize(width, height); h.advance(1000) }
  expect(views()).toHaveLength(told + 1)
})

it('view: a picture sized to its area is drawn one pixel to a device pixel, and nothing else is', () => {
  // The station cut 1919 to 1918; the area's edge rounded the other way. Both drawn at their own size.
  expect(exactSize({ width: 1918, height: 802 }, { width: 1919, height: 896 }, 1)).toEqual({ width: 1918, height: 802 })
  expect(exactSize({ width: 1920, height: 802 }, { width: 1920, height: 897 }, 1)).toEqual({ width: 1920, height: 802 })
  // In CSS pixels: a Retina screen's 2880 device pixels are 1440, a 125 % screen's 1918 are 1534.4.
  expect(exactSize({ width: 2880, height: 1204 }, { width: 2880, height: 1590 }, 2)).toEqual({ width: 1440, height: 602 })
  expect(exactSize({ width: 1918, height: 802 }, { width: 1919, height: 884 }, 1.25)).toEqual({ width: 1534.4, height: 641.6 })
  // Limited by its height this time.
  expect(exactSize({ width: 1592, height: 896 }, { width: 1920, height: 896 }, 1)).toEqual({ width: 1592, height: 896 })
  for (const [picture, area, what] of [
    [{ width: 1920, height: 1080 }, { width: 2560, height: 1256 }, 'a smaller window: fitted, enlarged, as before'],
    [{ width: 3440, height: 1440 }, { width: 1920, height: 896 }, 'a larger picture: fitted, shrunk'],
    [{ width: 1921, height: 802 }, { width: 1920, height: 896 }, 'a pixel too wide: shrunk, never cut'],
    [{ width: 1920 - STREAM_EXACT_PX - 1, height: 800 }, { width: 1920, height: 896 }, 'short of both sides'],
    [{ width: 0, height: 0 }, { width: 1920, height: 896 }, 'no picture yet'],
  ] as const) expect(exactSize(picture, area, 1), what).toBeNull()
})

it('view: the builder carries exactly what the contract does', () => {
  expect(viewMessage(1920, 896)).toEqual(byName(CHANNEL.controlBrowserToStation, "view (the page's picture area, in its own device pixels)"))
  for (const refused of CHANNEL.controlRefused.filter(c => c.message.type === 'view')) {
    const { width, height } = refused.message as { width: number; height?: number }
    expect(viewMessage(width, height as number), refused.name).toBeNull()
  }
  expect(viewMessage(1, STREAM_VIEW_MAX)).toEqual({ type: 'view', width: 1, height: STREAM_VIEW_MAX })
})

it('S9: without a frame timestamp it falls back to the receiver\'s, and only while frames are shown', async () => {
  const h = harness()
  await h.link.start(LEASE)
  h.link.receive(byName(SIGNAL.roomToBrowser, 'answer'))
  await Promise.resolve()
  h.peer.ontrack?.({ track: 'track', streams: ['media'], receiver: { getSynchronizationSources: () => [{ rtpTimestamp: 4242 }] } })
  h.peer.channel('control').open()
  h.video.present()
  h.advance(500)
  expect(last(h.peer.channel('control').sent)).toMatchObject({ decodedFrameAt: 4242 })
  // A browser that can say neither sends null, never an estimate.
  const blind = harness()
  await blind.live()
  blind.video.present()
  blind.advance(500)
  expect(last(blind.peer.channel('control').sent)).toMatchObject({ type: 'heartbeat', decodedFrameAt: null })
})

it('shows the station\'s word on transmit presence from its heartbeat replies', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  const answering = (name: string) => ({ ...byName(CHANNEL.controlStationToBrowser, name), requestId: last(control.sent)!.requestId })
  expect(h.link.getSnapshot().presence).toBeNull()
  control.deliver(answering('heartbeat reply, presence held'))
  expect(h.link.getSnapshot().presence).toBe(true)
  h.advance(500)
  control.deliver(answering('heartbeat reply, picture stale'))
  expect(h.link.getSnapshot().presence).toBe(false)
  // A reply to something this page never asked is not read as an answer.
  control.deliver(byName(CHANNEL.controlStationToBrowser, 'heartbeat reply, presence held'))
  expect(h.link.getSnapshot().presence).toBe(false)
})

it('shows a stalled picture after two seconds without a frame, and live again when one arrives', async () => {
  const h = harness()
  await h.live()
  expect(h.link.getSnapshot().phase).toBe('live')
  h.advance(1900)
  expect(h.link.getSnapshot().phase).toBe('live')
  h.advance(250)
  expect(h.link.getSnapshot()).toMatchObject({ phase: 'stalled', reason: 'pictureStalled' })
  h.video.present(2000)
  expect(h.link.getSnapshot()).toMatchObject({ phase: 'live', reason: null })
})

it('S7: a held PTT is re-asserted every 100 ms under one hold id, and stops the moment it is released', async () => {
  const h = harness()
  await h.live()
  const ptt = h.peer.channel('ptt')
  const holds = () => ptt.sent.filter(m => m.type === 'pttHold')
  h.link.holdPtt()
  expect(h.link.getSnapshot().ptt).toBe(true)
  expect(keysOf(holds()[0])).toEqual(keysOf(byName(CHANNEL.pttBrowserToStation, 'first hold of a press')))
  for (let i = 0; i < 5; i++) { h.video.present(3000 + i); h.advance(100) }
  expect(holds().map(m => m.seq)).toEqual([0, 1, 2, 3, 4, 5])
  const holdId = holds()[0].holdId
  expect(new Set(holds().map(m => m.holdId))).toEqual(new Set([holdId]))
  h.link.releasePtt()
  expect(last(ptt.sent)).toEqual({ type: 'pttRelease', holdId, seq: 6 })
  expect(keysOf(last(ptt.sent)!)).toEqual(keysOf(byName(CHANNEL.pttBrowserToStation, 'release')))
  h.advance(1000)
  expect(holds()).toHaveLength(6)
  expect(h.link.getSnapshot().ptt).toBe(false)
  // A new press is a new hold id: a press the station has ended never keys again.
  h.link.holdPtt()
  expect(last(holds())!.holdId).not.toBe(holdId)
  expect(last(holds())!.seq).toBe(0)
})

it('S7: shows what the station did with the press, and only for this press', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  h.link.holdPtt()
  const holdId = h.peer.channel('ptt').sent[0].holdId as string
  // Another press's news does not key this one: the contract's case names a different hold id.
  const other = byName(CHANNEL.controlStationToBrowser, 'ptt keyed')
  expect(other.holdId).not.toBe(holdId)
  control.deliver(other)
  expect(h.link.getSnapshot().keyed).toBe(false)
  control.deliver({ ...other, holdId })
  expect(h.link.getSnapshot().keyed).toBe(true)
  control.deliver({ ...byName(CHANNEL.controlStationToBrowser, 'ptt ended: lapsed'), holdId })
  expect(h.link.getSnapshot().keyed).toBe(false)
})

it('S7: a blind picture lets go of PTT, and no hold is possible without an open ptt channel', async () => {
  const h = harness()
  await h.link.start(LEASE)
  h.link.holdPtt()
  expect(h.link.getSnapshot().ptt).toBe(false)
  const live = harness()
  await live.live()
  live.link.holdPtt()
  live.advance(2200)
  expect(live.link.getSnapshot()).toMatchObject({ phase: 'stalled', ptt: false })
  const count = live.peer.channel('ptt').sent.filter(m => m.type === 'pttHold').length
  live.advance(500)
  expect(live.peer.channel('ptt').sent.filter(m => m.type === 'pttHold')).toHaveLength(count)
})

it('THE DEAD-MAN: re-asserts what the picture holds every 100 ms on ptt, from 0 each stream, and nothing once let go', async () => {
  const h = harness()
  await h.live()
  const ptt = h.peer.channel('ptt'), control = h.peer.channel('control')
  const helds = () => ptt.sent.filter(m => m.type === 'held')
  h.link.holdInput(['Space'], 0)
  expect(helds()).toEqual([{ type: 'held', keys: ['Space'], buttons: 0, seq: 0 }])
  for (let i = 0; i < 5; i++) { h.video.present(3000 + i); h.advance(100) }
  expect(helds().map(m => m.seq)).toEqual([0, 1, 2, 3, 4, 5])
  // A change goes at once; the same set again does not.
  h.link.holdInput(['Space'], 1)
  h.link.holdInput(['Space'], 1)
  expect(helds().slice(6)).toEqual([{ type: 'held', keys: ['Space'], buttons: 1, seq: 6 }])
  // Never past the contract's 16 keys, and never on `control`.
  h.link.holdInput(Array.from({ length: 20 }, (_, i) => `Key${String.fromCharCode(65 + i)}`), 0)
  expect(last(helds())!.keys).toHaveLength(16)
  expect(control.sent.filter(m => m.type === 'held')).toEqual([])
  // Nothing held: nothing sent.
  h.link.holdInput([], 0)
  const count = helds().length
  h.advance(1000)
  expect(helds()).toHaveLength(count)
  // A new stream counts from 0 again, and an ended one stops re-asserting.
  h.link.holdInput(['KeyA'], 0)
  h.link.close()
  const ended = ptt.sent.length
  h.advance(500)
  expect(ptt.sent).toHaveLength(ended)
  await h.live()
  h.link.holdInput(['KeyA'], 0)
  expect(h.peer.channel('ptt').sent).toEqual([{ type: 'held', keys: ['KeyA'], buttons: 0, seq: 0 }])
})

it('re-asserts in the contract\'s own shape: every held case it names parses, and every one it refuses is refused', async () => {
  const helds = CHANNEL.pttBrowserToStation.filter(c => c.message.type === 'held')
  expect(helds.length, 'the contract names re-assertions').toBeGreaterThan(0)
  for (const accepted of helds) expect(() => parseHeld(accepted.message), accepted.name).not.toThrow()
  const refused = CHANNEL.pttRefused.filter(c => c.message.type === 'held')
  expect(refused.length).toBeGreaterThan(0)
  for (const bad of refused) expect(() => parseHeld(bad.message), bad.name).toThrow()
  // And what this page sends has exactly the contract's fields.
  const h = harness()
  await h.live()
  h.link.holdInput(['Space'], 0)
  expect(keysOf(last(h.peer.channel('ptt').sent)!)).toEqual(keysOf(byName(CHANNEL.pttBrowserToStation, 'held: a key')))
})

it('sends Stop in the contract\'s shape on the control channel, past every budget', async () => {
  const h = harness()
  expect(h.link.stopTransmit(TARGET)).toBe(false)
  await h.live()
  const control = h.peer.channel('control')
  control.bufferedAmount = 10 * 1024 * 1024
  expect(h.link.stopTransmit(TARGET)).toBe(true)
  expect(last(control.sent)).toMatchObject({ type: 'stopTransmit', ...TARGET })
  expect(keysOf(last(control.sent)!)).toEqual(keysOf(stopCase))
  expect(h.link.stopTransmit(null)).toBe(false)
})

// The station answers a Stop on `control` as it answers one on the socket. The page used to drop
// that answer, so a Stop refused there was shown as nothing at all.
it('reads the station\'s answer to its own Stop on the control channel: accepted, or refused', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  const answer = (requestId: unknown, reply: Record<string, unknown>) => { control.deliver({ ...reply, requestId }) }
  const accepted = byName(CHANNEL.controlStationToBrowser, 'stop accepted'), refusal = byName(CHANNEL.controlStationToBrowser, 'refusal')
  expect(h.link.getSnapshot().stop).toBe('idle')
  expect(h.link.stopTransmit(TARGET)).toBe(true)
  expect(h.link.getSnapshot().stop).toBe('sending')
  // Another request's answer, the contract's refusal included, is not this Stop's.
  answer('10000000-0000-4000-8000-0000000000ff', refusal)
  expect(h.link.getSnapshot().stop).toBe('sending')
  answer(last(control.sent)!.requestId, refusal)
  expect(h.link.getSnapshot().stop, 'the refusal went unread').toBe('refused')
  // The next press starts again, and its acceptance is read as such.
  expect(h.link.stopTransmit(TARGET)).toBe(true)
  expect(h.link.getSnapshot().stop).toBe('sending')
  answer(last(control.sent)!.requestId, accepted)
  expect(h.link.getSnapshot().stop).toBe('accepted')
  // A press the channel cannot carry leaves no earlier answer standing for it.
  control.close()
  expect(h.link.stopTransmit(TARGET)).toBe(false)
  expect(h.link.getSnapshot().stop).toBe('idle')
})

it('sends input only in shapes the contract accepts, and the contract\'s refused input never passes', () => {
  const inputs = CHANNEL.controlBrowserToStation.filter(c => ['pointer', 'wheel', 'key', 'text'].includes(c.message.type as string))
  expect(inputs.length).toBeGreaterThanOrEqual(10)
  for (const accepted of inputs) expect(parseStreamInput(accepted.message), accepted.name).toEqual(accepted.message)
  const refused = CHANNEL.controlRefused.filter(c => ['pointer', 'wheel', 'key', 'text'].includes(c.message.type as string))
  expect(refused.length).toBeGreaterThanOrEqual(10)
  for (const bad of refused) expect(() => parseStreamInput(bad.message), bad.name).toThrow()
})

it('coalesces moves and wheel deltas to one message a frame, and never reorders a press behind a move', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  const inputs = () => control.sent.filter(m => m.type !== 'heartbeat')
  const move = (x: number) => ({ ...byName(CHANNEL.controlBrowserToStation, 'pointer move (no button change)'), x }) as never
  h.link.input(move(0.1)); h.link.input(move(0.2)); h.link.input(move(0.3))
  h.advance(16)
  expect(inputs()).toEqual([move(0.3)])
  const wheel = (deltaY: number, modifiers = 0) => ({ ...byName(CHANNEL.controlBrowserToStation, 'wheel'), deltaY, modifiers }) as never
  h.link.input(wheel(40)); h.link.input(wheel(60)); h.link.input(wheel(10, 2))
  h.advance(16)
  expect(inputs().slice(1)).toEqual([wheel(100), wheel(10, 2)])
  h.link.input(move(0.4))
  const down = byName(CHANNEL.controlBrowserToStation, 'pointer down') as never
  h.link.input(down)
  expect(inputs().slice(3)).toEqual([move(0.4), down])
})

it('drops moves, never presses, keys or text, when the control channel is backed up', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  control.bufferedAmount = 1024 * 1024
  h.link.input(byName(CHANNEL.controlBrowserToStation, 'pointer move (no button change)') as never)
  h.advance(16)
  h.link.input(byName(CHANNEL.controlBrowserToStation, "key down, Space (an ordinary key: the window's own handlers decide what it does)") as never)
  h.link.input(byName(CHANNEL.controlBrowserToStation, 'committed text') as never)
  expect(control.types().filter(type => type !== 'heartbeat')).toEqual(['key', 'text'])
})

it('sends no input before the picture is live, and none the contract would refuse', async () => {
  const h = harness()
  await h.link.start(LEASE)
  h.peer.channel('control').open()
  h.link.input(byName(CHANNEL.controlBrowserToStation, 'key up, Space') as never)
  expect(h.peer.channel('control').types()).toEqual(['heartbeat'])
  const live = harness()
  await live.live()
  live.link.input(byName(CHANNEL.controlRefused, 'pointer outside the frame') as never)
  expect(live.peer.channel('control').types().filter(type => type !== 'heartbeat')).toEqual([])
})

it('ends when the socket goes, when the control channel closes, or when the link fails', async () => {
  const socket = harness()
  await socket.live()
  socket.link.disconnected()
  expect(socket.link.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'streamUnavailable' })
  expect(socket.peer.closed).toBe(true)
  const channel = harness()
  await channel.live()
  channel.peer.channel('control').onclose?.()
  expect(channel.link.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'connectionFailed' })
  const failed = harness()
  await failed.live()
  failed.peer.connectionState = 'failed'
  failed.peer.onconnectionstatechange?.()
  expect(failed.link.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'connectionFailed' })
  expect(last(failed.signals)?.payload).toEqual({ kind: 'close' })
})

it('an operator\'s own close tells the station, lets go of PTT, and returns to idle with the timers gone', async () => {
  const h = harness()
  await h.live()
  h.link.holdPtt()
  const control = h.peer.channel('control'), ptt = h.peer.channel('ptt')
  h.link.close()
  expect(last(h.signals)?.payload).toEqual({ kind: 'close' })
  expect(last(ptt.sent)).toMatchObject({ type: 'pttRelease' })
  expect(h.link.getSnapshot()).toEqual({ phase: 'idle', reason: null, control: false, ptt: false, keyed: false, presence: null,
    mic: 'off', micDenied: null, micProcessing: false, station: null, uplinkStalled: false, stop: 'idle' })
  expect(h.video.srcObject).toBeNull()
  const sent = control.sent.length + ptt.sent.length
  h.advance(5000)
  expect(control.sent.length + ptt.sent.length).toBe(sent)
})

it('plays receive audio from the audio channel through the existing player, muted until asked', async () => {
  const decoded: Uint8Array[] = []
  const h = harness()
  ;(h.env.audio as { decoder: AudioEnvironment['decoder'] }).decoder = () => ({ configure: () => {}, decode: chunk => { decoded.push(chunk.data) }, close: () => {} })
  await h.live()
  const audio = h.peer.channel('audio')
  const bundle = byName(CHANNEL.audioStationToBrowser, 'receive audio bundle (the relay\'s audioRx, unchanged)')
  // Arriving before the operator asks: dropped, never played.
  audio.deliver(bundle)
  await vi.advanceTimersByTimeAsync(0)
  expect(decoded).toHaveLength(0)
  h.link.audio.listen(LEASE)
  await vi.advanceTimersByTimeAsync(0)
  audio.deliver({ ...bundle, seq: 1235 })
  await vi.advanceTimersByTimeAsync(0)
  expect(decoded.length).toBeGreaterThan(0)
  expect(h.link.audio.getSnapshot().phase).toBe('live')
  // Listening never leaves this page: nothing about it went to the station.
  expect(h.peer.channel('control').types().filter(type => type !== 'heartbeat')).toEqual([])
})

it('the station saying its audio started turns nothing on: Listen waits for the operator', async () => {
  const h = harness()
  await h.live()
  // Every stream's station says this the moment the audio channel opens. Nobody has asked to
  // listen, so nothing may play and the control must still offer Listen - not "Stop listening"
  // over a player that was never opened.
  h.peer.channel('audio').deliver(byName(CHANNEL.audioStationToBrowser, 'audio started'))
  await vi.advanceTimersByTimeAsync(0)
  expect(h.link.audio.getSnapshot().phase).toBe('off')
  h.link.audio.listen(LEASE)
  await vi.advanceTimersByTimeAsync(0)
  expect(h.link.audio.getSnapshot().phase).toBe('connecting')
})

it('a refusal the station already sent is what the operator hears about when they ask to listen', async () => {
  const h = harness()
  await h.live()
  h.peer.channel('audio').deliver(byName(CHANNEL.audioStationToBrowser, 'audio refused (a station from before the shared encoder, with a browser already listening)'))
  h.link.audio.listen(LEASE)
  await vi.advanceTimersByTimeAsync(0)
  expect(h.link.audio.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'audioInUse' })
})

it('ends rather than waits when its offer cannot be sent', async () => {
  const h = harness()
  const link = new StreamLink(() => { throw Error('socket budget') }, h.env)
  await link.start(LEASE)
  expect(link.getSnapshot()).toMatchObject({ phase: 'ended', reason: 'streamUnsupported' })
})

function paged() {
  const listeners = new Map<string, Set<() => void>>()
  let visibilityState = 'visible'
  const target = {
    addEventListener: (type: string, f: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(f) },
    removeEventListener: (type: string, f: () => void) => { listeners.get(type)?.delete(f) },
  }
  return {
    document: { get visibilityState() { return visibilityState }, ...target },
    window: target,
    fire: (type: string) => { if (type === 'hidden') { visibilityState = 'hidden'; type = 'visibilitychange' } for (const f of [...(listeners.get(type) ?? [])]) f() },
    count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  }
}

it('ends the stream when the tab hides or the page is left, and only lets go of PTT when focus goes', async () => {
  for (const event of ['hidden', 'pagehide']) {
    const page = paged(), h = harness()
    h.env.document = page.document; h.env.window = page.window
    await h.live()
    page.fire(event)
    expect(h.link.getSnapshot(), event).toMatchObject({ phase: 'ended', reason: 'streamHidden' })
    expect(last(h.signals)?.payload, event).toEqual({ kind: 'close' })
    expect(page.count(), 'the listeners go with the stream').toBe(0)
  }
  const page = paged(), h = harness()
  h.env.document = page.document; h.env.window = page.window
  await h.live()
  h.link.holdPtt()
  page.fire('blur')
  expect(h.link.getSnapshot()).toMatchObject({ phase: 'live', ptt: false })
  expect(last(h.peer.channel('ptt').sent)).toMatchObject({ type: 'pttRelease' })
})

// ── The microphone ──────────────────────────────────────────────────────────────────────────────────

it('the microphone is off until the operator turns it on, and only then is the browser asked, with the design\'s settings', async () => {
  const h = harness()
  await h.live()
  expect(h.micAsks, 'asked before the operator turned it on').toEqual([])
  expect(h.link.getSnapshot().mic).toBe('off')
  await h.link.setMic(true)
  expect(h.micAsks).toEqual([MIC_CONSTRAINTS])
  expect(MIC_CONSTRAINTS).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 })
  expect(h.peer.mic.track, 'the track is not on the microphone line').toBe(h.micTracks[0])
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'on', micProcessing: false })
  // Off takes it off the line and stops it, so the browser's microphone indicator goes out.
  await h.link.setMic(false)
  expect(h.peer.mic.track).toBeNull()
  expect(h.micTracks[0].stopped).toBe(true)
  expect(h.link.getSnapshot().mic).toBe('off')
})

it('a microphone the browser refuses is said, and nothing is sent', async () => {
  const h = harness({ microphone: 'denied', micPermission: 'denied' })
  await h.live()
  await h.link.setMic(true)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'denied', micDenied: { why: 'site', name: 'NotAllowedError' } })
  expect(h.peer.mic.replaced).toEqual([])
  // A browser with no way to capture at all says so too.
  const none = harness({ microphone: 'none' })
  await none.live()
  await none.link.setMic(true)
  expect(none.link.getSnapshot()).toMatchObject({ mic: 'unavailable', micDenied: null })
})

// Every way a browser gives no microphone read "the browser did not allow the microphone" (the operator,
// 2026-10-03), and each is fixed in a different place. Chromium names them (user_media_request.cc): NotFoundError
// for no microphone, NotReadableError for one that would not start (another program holding it), NotAllowedError
// for a refusal. A refusal comes from the site's setting, the prompt closed without a choice, or the computer's
// privacy settings below a site the operator allowed, and this site's permission, read after the refusal, says
// which: denied, still prompt, or granted.
it('says why the browser gave no microphone: the error\'s name, and for a refusal the site\'s permission after it', async () => {
  const cases = [
    ['NotAllowedError', 'denied', 'site'],
    ['NotAllowedError', 'granted', 'system'],
    ['NotAllowedError', 'prompt', 'dismissed'],
    // A browser that cannot say: a refusal from either place, so the page says it cannot tell them apart.
    ['NotAllowedError', null, 'other'],
    ['NotFoundError', 'prompt', 'noDevice'],
    ['NotReadableError', 'granted', 'busy'],
    ['AbortError', 'granted', 'other'],
    ['SecurityError', 'granted', 'other'],
  ] as const
  for (const [name, permission, why] of cases) {
    const h = harness({ microphone: 'denied', micRefusal: name, micPermission: permission })
    await h.live()
    await h.link.setMic(true)
    expect(h.link.getSnapshot(), `${name}, the site's permission ${permission}`).toMatchObject({ mic: 'denied', micDenied: { why, name } })
    expect(h.peer.mic.replaced).toEqual([])
  }
  // A page that cannot ask for the permission reads as one the browser will not answer.
  const unasked = harness({ microphone: 'denied' })
  await unasked.live()
  await unasked.link.setMic(true)
  expect(unasked.link.getSnapshot().micDenied).toEqual({ why: 'other', name: 'NotAllowedError' })
})

it('the site\'s permission is read after the refusal: Block answered in the prompt is the site, not a prompt closed', async () => {
  const h = harness({ microphone: 'denied' })
  await h.live()
  // Chrome 140, measured: before the request the permission is `prompt`; Block refuses with NotAllowedError
  // and leaves it `denied`.
  let site: 'prompt' | 'denied' = 'prompt'
  h.env.micPermission = async () => site
  h.env.microphone = () => { site = 'denied'; return Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) }
  await h.link.setMic(true)
  expect(h.link.getSnapshot().micDenied).toEqual({ why: 'site', name: 'NotAllowedError' })
})

it('turning the microphone on again forgets the last refusal while the browser asks; off forgets it too', async () => {
  const h = harness({ microphone: 'denied', micRefusal: 'NotFoundError' })
  await h.live()
  await h.link.setMic(true)
  expect(h.link.getSnapshot().micDenied?.why).toBe('noDevice')
  // A microphone plugged in: the next turn on asks again, says nothing old while it waits, and works.
  let answer!: (track: FakeMicTrack) => void
  h.env.microphone = () => new Promise<FakeMicTrack>(resolve => { answer = resolve })
  const asking = h.link.setMic(true)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'asking', micDenied: null })
  answer(new FakeMicTrack())
  await asking
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'on', micDenied: null })
  // Refused again, then turned off: nothing is left to say.
  await h.link.setMic(false)
  h.env.microphone = () => Promise.reject(new DOMException('Device in use', 'NotReadableError'))
  await h.link.setMic(true)
  expect(h.link.getSnapshot().micDenied?.why).toBe('busy')
  await h.link.setMic(false)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'off', micDenied: null })
})

it('the browser\'s microphone: a stream with no audio track is no microphone, and the permission comes from the Permissions API, or null', async () => {
  const queried: unknown[] = []
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [] }) },
    permissions: { query: async (descriptor: unknown) => { queried.push(descriptor); return { state: 'denied' } } },
  })
  try {
    const env = browserStream()
    await expect(env.microphone!(MIC_CONSTRAINTS)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await env.micPermission!()).toBe('denied')
    expect(queried).toEqual([{ name: 'microphone' }])
    // A browser that does not know the name (Firefox before 132) refuses the query; one with no API has none.
    vi.stubGlobal('navigator', { permissions: { query: () => Promise.reject(new TypeError('not a valid PermissionName')) } })
    expect(await env.micPermission!()).toBeNull()
    vi.stubGlobal('navigator', {})
    expect(await env.micPermission!()).toBeNull()
  } finally { vi.unstubAllGlobals() }
})

it('§4.7: processing the browser kept on despite the ask is said; CONTROL: none kept on, nothing said', async () => {
  const h = harness({ micSettings: { echoCancellation: false, noiseSuppression: true, autoGainControl: false } })
  await h.live()
  await h.link.setMic(true)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'on', micProcessing: true })
  const clean = harness()
  await clean.live()
  await clean.link.setMic(true)
  expect(clean.link.getSnapshot()).toMatchObject({ mic: 'on', micProcessing: false })
})

it('the stream ending stops the microphone and takes it off the line', async () => {
  const h = harness()
  await h.live()
  await h.link.setMic(true)
  h.link.close()
  expect(h.micTracks[0].stopped).toBe(true)
  expect(h.peer.mic.track).toBeNull()
  expect(h.link.getSnapshot().mic).toBe('off')
})

it('M8: a window that loses focus lets go of PTT and stops the microphone; focus back, it sends again', async () => {
  const h = harness()
  const listeners = new Map<string, () => void>()
  h.env.window = { addEventListener: (type, f) => { listeners.set(type, f) }, removeEventListener: type => { listeners.delete(type) } }
  await h.live()
  await h.link.setMic(true)
  h.link.holdPtt()
  expect(h.link.getSnapshot().ptt).toBe(true)
  expect(h.micTracks[0].enabled).toBe(true)
  listeners.get('blur')!()
  expect(h.link.getSnapshot().ptt, 'the blur kept PTT held').toBe(false)
  expect(h.micTracks[0].enabled, 'the blur left the microphone sending').toBe(false)
  listeners.get('focus')!()
  expect(h.micTracks[0].enabled, 'focus back and the microphone stays silent').toBe(true)
})

it('M6: an uplink that backs up lets go of the over within 250 ms and stops the microphone, and says so', async () => {
  const h = harness()
  await h.live()
  await h.link.setMic(true)
  h.link.holdPtt()
  const ptt = h.peer.channel('ptt')
  // CONTROL: a backlog shorter than the stall does not release.
  ptt.bufferedAmount = STREAM_UPLINK_BUDGET_BYTES + 1
  h.advance(100)
  ptt.bufferedAmount = 0
  h.advance(100)
  expect(h.link.getSnapshot()).toMatchObject({ ptt: true, uplinkStalled: false })
  // Now it stays backed up.
  ptt.bufferedAmount = STREAM_UPLINK_BUDGET_BYTES + 1
  h.advance(100); h.advance(100); h.advance(100)
  expect(h.link.getSnapshot()).toMatchObject({ ptt: false, uplinkStalled: true })
  expect(h.micTracks[0].enabled, 'the backed-up page kept sending its microphone').toBe(false)
  expect(last(ptt.sent)?.type, 'the release was not tried').toBe('pttRelease')
  // Drained: the next press clears the stall and the microphone sends again.
  ptt.bufferedAmount = 0
  h.link.holdPtt()
  expect(h.link.getSnapshot()).toMatchObject({ ptt: true, uplinkStalled: false })
  expect(h.micTracks[0].enabled).toBe(true)
})

// "Outbound is a little quiet" (the operator, 2026-10-03). The station plays what arrives at unity, so the
// operator's level is applied here, between the browser's microphone and the line, and kept by this browser.
it('Mic level: the microphone goes through the operator\'s level, built from the browser\'s own track, and the line carries what comes out', async () => {
  const h = harness({ micLevel: 'ok', storedLevel: '6' })
  await h.live()
  expect(h.link.micLevel, 'the level this browser kept').toBe(6)
  await h.link.setMic(true)
  expect(h.levelGraphs).toHaveLength(1)
  const [graph] = h.levelGraphs
  expect(graph.from, 'the level was not built from the browser\'s microphone').toBe(h.micTracks[0])
  expect(graph.gains).toEqual([micGain(6)])
  expect(h.peer.mic.track, 'the line does not carry the microphone through its level').toBe(graph.track)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'on', micProcessing: false })
  expect(h.link.micMeter.getSnapshot().live).toBe(true)
  // Off: the line empties, the browser's microphone stops (its indicator goes out), and so does the level.
  await h.link.setMic(false)
  expect(h.peer.mic.track).toBeNull()
  expect({ microphone: h.micTracks[0].stopped, line: graph.track.stopped, level: graph.closed }).toEqual({ microphone: true, line: true, level: true })
  expect(h.link.micMeter.getSnapshot().live).toBe(false)
})

it('Mic level: kept by this browser inside its range and applied at once; one it cannot read is today\'s level', async () => {
  const h = harness({ micLevel: 'ok' })
  await h.live()
  expect(h.link.micLevel).toBe(MIC_LEVEL_DB.default)
  await h.link.setMic(true)
  const [graph] = h.levelGraphs
  let told = 0
  h.link.subscribe(() => { told++ })
  h.link.setMicLevel(12)
  expect({ level: h.link.micLevel, kept: h.savedLevels, applied: last(graph.gains) }).toEqual({ level: 12, kept: [12], applied: micGain(12) })
  expect(told, 'the control was not told').toBeGreaterThan(0)
  h.link.setMicLevel(40)
  expect({ level: h.link.micLevel, kept: last(h.savedLevels), applied: last(graph.gains) }).toEqual({ level: MIC_LEVEL_DB.max, kept: MIC_LEVEL_DB.max, applied: micGain(MIC_LEVEL_DB.max) })
  h.link.setMicLevel(-40)
  expect(h.link.micLevel).toBe(MIC_LEVEL_DB.min)
  for (const stored of ['loud', null, '']) expect(harness({ micLevel: 'ok', storedLevel: stored }).link.micLevel).toBe(MIC_LEVEL_DB.default)
  expect(harness({ micLevel: 'ok', storedLevel: '99' }).link.micLevel, 'a kept level past the ceiling').toBe(MIC_LEVEL_DB.max)
})

it('Mic level never asks for the microphone and never keys anything: moving it sends nothing on any channel', async () => {
  const h = harness({ micLevel: 'ok' })
  await h.live()
  const sent = () => ['control', 'ptt', 'audio'].map(label => h.peer.channel(label).sent.length)
  const before = sent()
  h.link.setMicLevel(12)
  expect(h.micAsks, 'a level moved with the microphone off asked the browser for it').toEqual([])
  expect(sent()).toEqual(before)
  expect(h.link.getSnapshot()).toMatchObject({ mic: 'off', ptt: false, keyed: false })
  await h.link.setMic(true)
  const on = sent()
  h.link.setMicLevel(3)
  h.link.setMicLevel(MIC_LEVEL_DB.max)
  expect(sent(), 'a level moved with the microphone on sent something').toEqual(on)
  expect(h.link.getSnapshot()).toMatchObject({ ptt: false, keyed: false })
  expect(h.micAsks).toHaveLength(1)
})

it('Mic level: a browser that cannot build the level sends the microphone as it is, and offers no level', async () => {
  const h = harness({ micLevel: 'fails' })
  await h.live()
  await h.link.setMic(true)
  expect(h.peer.mic.track).toBe(h.micTracks[0])
  expect(h.link.getSnapshot().mic).toBe('on')
  expect(h.link.micMeter.getSnapshot().live).toBe(false)
  // CONTROL: a page with no level at all is the same microphone, unchanged.
  const none = harness()
  await none.live()
  await none.link.setMic(true)
  expect(none.peer.mic.track).toBe(none.micTracks[0])
  expect(none.link.micMeter.getSnapshot().live).toBe(false)
})

it('Mic level: turned off while the level is being built, nothing goes on the line and the microphone stops', async () => {
  const h = harness({ micLevel: 'slow' })
  await h.live()
  const turningOn = h.link.setMic(true)
  for (let i = 0; i < 20 && !h.levelGraphs.length; i++) await Promise.resolve()
  expect(h.levelGraphs).toHaveLength(1)
  await h.link.setMic(false)
  h.releaseLevel()
  await turningOn
  expect(h.peer.mic.replaced.filter(track => track !== null), 'something went on the line').toEqual([])
  expect({ microphone: h.micTracks[0].stopped, level: h.levelGraphs[0].closed }).toEqual({ microphone: true, level: true })
  expect(h.link.getSnapshot().mic).toBe('off')
  expect(h.link.micMeter.getSnapshot().live).toBe(false)
})

it('M8 and M6 through the level: focus and a backed-up uplink switch the microphone and its line together', async () => {
  const h = harness({ micLevel: 'ok' })
  const listeners = new Map<string, () => void>()
  h.env.window = { addEventListener: (type, f) => { listeners.set(type, f) }, removeEventListener: type => { listeners.delete(type) } }
  await h.live()
  await h.link.setMic(true)
  const both = () => [h.micTracks[0].enabled, h.levelGraphs[0].track.enabled]
  expect(both()).toEqual([true, true])
  listeners.get('blur')!()
  expect(both(), 'a blurred window kept sending').toEqual([false, false])
  listeners.get('focus')!()
  expect(both()).toEqual([true, true])
  h.link.holdPtt()
  const ptt = h.peer.channel('ptt')
  ptt.bufferedAmount = STREAM_UPLINK_BUDGET_BYTES + 1
  h.advance(100); h.advance(100); h.advance(100)
  expect(h.link.getSnapshot().uplinkStalled).toBe(true)
  expect(both(), 'a backed-up page kept sending').toEqual([false, false])
  ptt.bufferedAmount = 0
  h.link.holdPtt()
  expect(both()).toEqual([true, true])
})

it('Mic level: the meter hears what the level sends while the microphone is on, and nothing once it is off', async () => {
  const h = harness({ micLevel: 'ok' })
  await h.live()
  await h.link.setMic(true)
  const [graph] = h.levelGraphs
  graph.meter(0.5, false)
  expect(h.link.micMeter.getSnapshot()).toEqual({ live: true, peak: 0.5, limited: false })
  graph.meter(MIC_PEAK, true)
  expect(h.link.micMeter.getSnapshot()).toEqual({ live: true, peak: MIC_PEAK, limited: true })
  await h.link.setMic(false)
  graph.meter(0.7, true)
  expect(h.link.micMeter.getSnapshot()).toEqual({ live: false, peak: 0, limited: false })
})

it('shows the station\'s microphone over as the contract carries it, and refuses anything else', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  control.deliver(byName(CHANNEL.controlStationToBrowser, "mic armed, no audio yet (a held PTT keys nothing until the operator's voice arrives)"))
  expect(h.link.getSnapshot().station).toEqual({ armed: true, keyed: false, noPowerOut: false, ended: null })
  control.deliver(byName(CHANNEL.controlStationToBrowser, 'mic keyed, and the rig reports no power out (display only)'))
  expect(h.link.getSnapshot().station).toEqual({ armed: true, keyed: true, noPowerOut: true, ended: null })
  for (const why of MIC_ENDED) {
    control.deliver(byName(CHANNEL.controlStationToBrowser, `mic over ended: ${why}`))
    expect(h.link.getSnapshot().station).toEqual({ armed: false, keyed: false, noPowerOut: false, ended: why })
  }
  // Outside the contract: ignored, never guessed at.
  for (const bad of [
    { type: 'micState', armed: true, keyed: false, noPowerOut: false, ended: 'nonsense' },
    { type: 'micState', armed: true, keyed: false },
    { type: 'micState', armed: 'yes', keyed: false, noPowerOut: false },
    { type: 'micState', armed: true, keyed: false, noPowerOut: false, extra: 1 },
  ]) {
    expect(() => parseMicState(bad)).toThrow()
    control.deliver(bad)
    expect(h.link.getSnapshot().station?.ended, JSON.stringify(bad)).toBe('routeChanged')
  }
})

it('takes the end of an over whose reason it does not know: the page never goes on showing it on the air', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  control.deliver({ type: 'micState', armed: true, keyed: true, noPowerOut: false })
  control.deliver({ type: 'micState', armed: false, keyed: false, noPowerOut: false, ended: 'aReasonOfTomorrow' })
  expect(h.link.getSnapshot().station).toEqual({ armed: false, keyed: false, noPowerOut: false, ended: 'other' })
  // CONTROL: only the word may be unknown. Anything else outside the contract is still ignored.
  control.deliver({ type: 'micState', armed: true, keyed: true, noPowerOut: false })
  for (const bad of [
    { type: 'micState', armed: false, keyed: false, noPowerOut: false, ended: 7 },
    { type: 'micState', armed: false, keyed: false, ended: 'aReasonOfTomorrow' },
    { type: 'micState', armed: false, keyed: false, noPowerOut: false, ended: 'aReasonOfTomorrow', extra: 1 },
  ]) {
    control.deliver(bad)
    expect(h.link.getSnapshot().station, JSON.stringify(bad)).toEqual({ armed: true, keyed: true, noPowerOut: false, ended: null })
  }
})

it('takes the station\'s own word for a stall from the message before the end, and only for that end', async () => {
  const h = harness()
  await h.live()
  const control = h.peer.channel('control')
  const ended = () => h.link.getSnapshot().station?.ended
  const gap = byName(CHANNEL.controlStationToBrowser, 'mic over ended: audioGap')
  for (const why of ['radioSlow', 'stationSlow']) {
    control.deliver({ type: 'micState', armed: true, keyed: true, noPowerOut: false })
    control.deliver(byName(CHANNEL.stallStationToBrowser, `mic over stalled: ${why}`))
    expect(h.link.getSnapshot().station?.keyed, 'the word alone ends nothing').toBe(true)
    control.deliver(gap)
    expect(h.link.getSnapshot().station).toEqual({ armed: false, keyed: false, noPowerOut: false, ended: why })
  }
  // CONTROL: an audio gap with no such word before it is one, and the word is not kept for a later over.
  control.deliver({ type: 'micState', armed: true, keyed: true, noPowerOut: false })
  control.deliver(gap)
  expect(ended()).toBe('audioGap')
  control.deliver(byName(CHANNEL.stallStationToBrowser, 'mic over stalled: radioSlow'))
  control.deliver({ type: 'micState', armed: true, keyed: true, noPowerOut: false })
  control.deliver(gap)
  expect(ended(), 'a word from before the press').toBe('audioGap')
  // Another end keeps its own word.
  control.deliver(byName(CHANNEL.stallStationToBrowser, 'mic over stalled: radioSlow'))
  control.deliver(byName(CHANNEL.controlStationToBrowser, 'mic over ended: stopped'))
  expect(ended()).toBe('stopped')
  // A word the page does not know: it ended, and it was not the operator's audio.
  control.deliver({ type: 'micStalled', why: 'aReasonOfTomorrow' })
  control.deliver(gap)
  expect(ended()).toBe('other')
  control.deliver({ type: 'micStalled' })
  control.deliver(gap)
  expect(ended(), 'outside the contract').toBe('audioGap')
})

// THE RELAY. The service mints Cloudflare TURN credentials for this stream, and the page hands
// them to its peer beside the STUN server it always has. ICE tries every direct path before a relayed
// one, so the relay carries the stream only where nothing direct works; and whatever stops the page
// getting one leaves the stream exactly as it was before the relay existed: direct.
it('the relay the service mints rides beside STUN; a page with no relay to ask builds the peer it always did', async () => {
  let asked = 0
  const h = harness({ relay: async () => { asked++; return { iceServers: [RELAY] } } })
  await h.link.start(LEASE)
  expect(asked).toBe(1)
  expect(h.peer.iceServers).toEqual([...STREAM_ICE_SERVERS, RELAY])
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer'])
  const direct = harness()
  await direct.link.start(LEASE)
  expect(direct.peer.iceServers).toEqual(STREAM_ICE_SERVERS)
})

// A LAN-ONLY SESSION (Remote on the shack's own network, free once internet use has ended): no relay
// is asked for and no STUN server is given, so the browser gathers only its own host candidates, and of
// those only a private or mDNS one goes, the ones the service lets such a session carry.
it('a LAN-only stream asks for no relay, has no ICE server, and sends only private host candidates', async () => {
  let asked = 0
  const h = harness({ lanOnly: true, relay: async () => { asked++; return { iceServers: [RELAY] } } })
  await h.link.start(LEASE)
  expect(asked).toBe(0)
  expect(h.peer.iceServers).toEqual([])
  const sent = (candidate: string) => h.peer.onicecandidate?.({ candidate: { candidate, sdpMid: '0' } })
  sent('candidate:1 1 udp 2122260223 4d2a8f1e-8c1b-4f3a-9e2d-2c3b4a5d6e7f.local 54321 typ host generation 0')
  sent('candidate:2 1 udp 2122260223 192.168.1.20 54322 typ host generation 0')
  sent('candidate:3 1 udp 1677729535 198.51.100.23 51234 typ srflx raddr 0.0.0.0 rport 0 generation 0')
  sent('candidate:4 1 udp 2122260223 198.51.100.23 54323 typ host generation 0')
  expect(h.signals.filter(s => s.payload.kind === 'candidate').map(s => (s.payload as { candidate: string }).candidate.split(' ')[0]))
    .toEqual(['candidate:1', 'candidate:2'])
  // The control: the same page off the LAN-only switch asks for its relay and keeps STUN.
  const internet = harness({ lanOnly: false, relay: async () => { asked++; return { iceServers: [RELAY] } } })
  await internet.link.start(LEASE)
  expect(asked).toBe(1)
  expect(internet.peer.iceServers).toEqual([...STREAM_ICE_SERVERS, RELAY])
})

it('a relay the service will not or cannot give leaves the stream direct', async () => {
  for (const [what, relay] of [
    ['refused: signed out, not entitled, no relay key, the provider down', () => Promise.reject(Error('relayUnavailable'))],
    ['an answer with no TURN in it', async () => ({ iceServers: [{ urls: ['stun:stun.example.invalid:3478'] }] })],
    ['a TURN entry without its credential', async () => ({ iceServers: [{ urls: RELAY.urls, username: RELAY.username }] })],
    ['a TURN URL that is not one', async () => ({ iceServers: [{ ...RELAY, urls: ['turn:has a space:3478'] }] })],
    ['not an answer at all', async () => 'relay'],
  ] as const) {
    const h = harness({ relay })
    await h.link.start(LEASE)
    expect(h.peer.iceServers, what).toEqual(STREAM_ICE_SERVERS)
    expect(h.signals.map(s => s.payload.kind), what).toEqual(['offer'])
    expect(h.link.getSnapshot().phase, what).toBe('connecting')
  }
})

it('a relay slow to answer costs the relay, never the stream', async () => {
  let answer: (value: unknown) => void = () => {}
  const h = harness({ relay: () => new Promise(resolve => { answer = resolve }) })
  const starting = h.link.start(LEASE)
  await vi.advanceTimersByTimeAsync(STREAM_RELAY_WAIT_MS - 1)
  expect(h.peers, 'still waiting for the relay').toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  await starting
  expect(h.peer.iceServers).toEqual(STREAM_ICE_SERVERS)
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer'])
  // Its answer arriving after all changes nothing about the stream already offered.
  answer({ iceServers: [RELAY] })
  await vi.advanceTimersByTimeAsync(0)
  expect(h.peers).toHaveLength(1)
})

it('a browser that will not build a peer with the relay still streams direct', async () => {
  const h = harness({ relay: async () => ({ iceServers: [RELAY] }), refuseRelay: true })
  await h.link.start(LEASE)
  expect(h.peers).toHaveLength(1)
  expect(h.peer.iceServers).toEqual(STREAM_ICE_SERVERS)
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer'])
  expect(h.link.getSnapshot().phase).toBe('connecting')
})

it('a stream ended while its relay was being asked for creates nothing and sends nothing', async () => {
  for (const end of ['close', 'disconnected', 'dispose'] as const) {
    let answer: (value: unknown) => void = () => {}
    const h = harness({ relay: () => new Promise(resolve => { answer = resolve }) })
    const starting = h.link.start(LEASE)
    await Promise.resolve()
    h.link[end]()
    answer({ iceServers: [RELAY] })
    await starting
    expect(h.peers, end).toHaveLength(0)
    expect(h.signals, end).toEqual([])
  }
  // And one started again meanwhile is the only one that goes on.
  const answers: ((value: unknown) => void)[] = []
  const h = harness({ relay: () => new Promise(resolve => { answers.push(resolve) }) })
  const first = h.link.start(LEASE)
  await Promise.resolve()
  h.link.close()
  const second = h.link.start(LEASE)
  await Promise.resolve()
  answers[0]({ iceServers: [RELAY] })
  await first
  expect(h.peers, 'the stream that was closed').toHaveLength(0)
  answers[1]({ iceServers: [] })
  await second
  expect(h.peers).toHaveLength(1)
  expect(h.signals.map(s => s.payload.kind)).toEqual(['offer'])
})

it('the browser builds its peer with exactly the servers it is given, and no relay-only policy', () => {
  const built: unknown[] = []
  vi.stubGlobal('RTCPeerConnection', class { constructor(config: unknown) { built.push(config) } })
  try {
    browserStream().peer([...STREAM_ICE_SERVERS, RELAY])
    expect(built).toEqual([{ iceServers: [...STREAM_ICE_SERVERS, RELAY], bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' }])
  } finally { vi.unstubAllGlobals() }
})

// The relay's test switch, set in the browser's console. Forced, the browser offers relay candidates
// alone, so a live picture can only have come through the relay, even on a network where a direct path
// works; with no relay from the service such a stream cannot connect at all, which is what a test of the
// relay needs to see. Anything but the exact word leaves the default, and it is read as each peer is built.
it('the relay test switch: only nexus.remote.relay = force builds a peer that uses the relay alone', () => {
  const built: unknown[] = []
  vi.stubGlobal('RTCPeerConnection', class { constructor(config: unknown) { built.push(config) } })
  const relayed = [...STREAM_ICE_SERVERS, RELAY], env = browserStream()
  const plain = (iceServers: unknown) => ({ iceServers, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' })
  try {
    for (const value of ['on', 'Force', 'relay', 'force ', '1']) { localStorage.setItem('nexus.remote.relay', value); env.peer(relayed) }
    localStorage.setItem('nexus.remote.relay', 'force')
    env.peer(relayed)
    env.peer([...STREAM_ICE_SERVERS])
    localStorage.removeItem('nexus.remote.relay')
    env.peer(relayed)
    expect(built).toEqual([...Array(5).fill(plain(relayed)),
      { ...plain(relayed), iceTransportPolicy: 'relay' },
      // The service gave no relay: still the relay alone, never a direct path.
      { ...plain([...STREAM_ICE_SERVERS]), iceTransportPolicy: 'relay' },
      // Taken away, the next peer is the default again, with no reload.
      plain(relayed)])
    // Storage the browser refuses to read is no switch.
    built.length = 0
    vi.stubGlobal('localStorage', { getItem: () => { throw new DOMException('denied', 'SecurityError') } })
    env.peer(relayed)
    expect(built).toEqual([plain(relayed)])
  } finally { vi.unstubAllGlobals(); localStorage.removeItem('nexus.remote.relay') }
})
