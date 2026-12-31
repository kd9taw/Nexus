// What Settings ▸ My station reads beyond what the panel already holds, while it is open: the spot feeds' standing, the
// log copy's and Remote's. Each is the station's own record of itself.
//
// ⛔ NOTHING HERE ASKS THE RADIO, THE ROTATOR, A SOUND DEVICE, THE KEYRING OR A SERVICE. Opening the page must not:
// a question on a serial line can wait behind a Stop, and the keyring crashed when it was asked on a timer. A new read
// goes in only when its command answers from memory or this computer's own files.
//
// Each answer carries when it came: one that stops coming goes out of date (stationHealth.ts), it is never the last good
// one for ever.
import { useEffect, useRef, useState } from 'react'
import { getFeedHealth, getLogCopy, getRemoteStationStatus } from '../api'
import { rotorSeen } from '../features/rotorSeen'
import type { FeedHealth, FeedStatus, LogCopyView, RadioStatus } from '../types'
import type { RemoteStationStatus } from '../remote-native/types'
import type { Read, StationReads } from './stationHealth'

const READ_EVERY_MS = 30_000
const TICK_MS = 2_000

/** Asks `ask` now and every 30 s; a refusal or an empty answer leaves the last one to grow old. */
function useRead<T>(ask: () => Promise<T | null>): Read<T> | null {
  const [read, setRead] = useState<Read<T> | null>(null)
  useEffect(() => {
    let live = true
    const look = () =>
      ask()
        .then((value) => {
          if (live && value) setRead({ value, at: Date.now() })
        })
        .catch(() => {})
    void look()
    const id = window.setInterval(look, READ_EVERY_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [ask])
  return read
}

const down = (f: FeedStatus | undefined): boolean => f?.state === 'connecting' || f?.state === 'reconnecting'

export function useStationReads(
  radio: RadioStatus | undefined,
): Pick<StationReads, 'radioAt' | 'feeds' | 'feedsDownSince' | 'logCopy' | 'remote' | 'rotor' | 'now'> {
  const feeds = useRead<FeedHealth>(getFeedHealth)
  const logCopy = useRead<LogCopyView>(getLogCopy)
  const remote = useRead<RemoteStationStatus>(getRemoteStationStatus)

  // Every report is a new object. The one held when the page opened may be an old one, so nothing counts as reported
  // until the next comes, a third of a second later.
  const held = useRef(radio)
  const [radioAt, setRadioAt] = useState<number | null>(null)
  useEffect(() => {
    if (held.current === radio) return
    held.current = radio
    if (radio) setRadioAt(Date.now())
  }, [radio])

  const isDown = feeds != null && (down(feeds.value.cluster) || down(feeds.value.phoneCluster))
  const [feedsDownSince, setFeedsDownSince] = useState<number | null>(null)
  useEffect(() => setFeedsDownSince(isDown ? Date.now() : null), [isDown])

  // The page's own clock: it is what makes a report that stopped coming show as old.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(id)
  }, [])

  return { radioAt, feeds, feedsDownSince, logCopy, remote, rotor: rotorSeen(), now: Math.max(now, radioAt ?? 0) }
}
