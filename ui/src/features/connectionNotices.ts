// The corner notices for a connection that is down: the radio not answering CAT, and a service
// the operator switched on that will not connect or log in. Before them the first was only the header's CAT
// mark turning red, and the second only a Now-Bar pill or a line in Settings ▸ Services ▸
// Connections, so an operator found either mid-operation. Each is said the way the logbook's
// launch notice is (App.tsx, `logStoreProblem`): one sticky error toast in the pop-up corner,
// naming the thing and where to fix it, with a button that opens that place.
//
// ONE NOTICE PER EPISODE. An episode starts when the fault is first seen and ends when the thing
// answers again. The notice is raised once the fault has stood for the whole of its grace, and
// never again in that episode however many snapshots or polls repeat it — dismissed means gone
// until the next episode. When the thing answers, the notice is taken down.
//
// THE GRACES, and why they are these:
//  · CAT, 20 s. The backend already debounces a drop: the link is marked down only after
//    `FREQ_MISS_LIMIT` (3) failed reads in a row (crates/tempo-audio/src/service.rs). What it
//    does next is retry: a breaker re-probe after 2 s, then 4 s and 8 s, and a launch open that
//    failed is reopened after 10 s. A radio that is coming back (a slow USB enumeration, the
//    rigctld this launch spawned still starting, a network radio's login) answers inside those
//    first tries; one still silent at 20 s has missed them all and is not answering.
//  · A callbook sign-in, none. The kind is set by an answer the callbook gave, not by a link
//    that may yet come up: one refusal is the fault, and the 30 s poll is the only wait.
//  · A service, 180 s. The cluster loop's reconnect backoff doubles from 2 s to a 60 s ceiling
//    (crates/tempo-net/src/cluster.rs) and a node restarting takes a minute or two; the feeds are
//    read on the Now-Bar's 30 s poll. Three minutes is past a node's restart and one full wait at
//    the ceiling, so what is left is a failure that has settled, not a blip.
//
// WHAT CAN BE SAID:
//  · CAT: `radio.catOk` — `false` is "configured but failing"; `null`/absent is "no CAT here"
//    (VOX, no radio set up) or not known yet, and never raises anything. One `false` is not a
//    fault: a radio another Nexus window drives is refused to this one with `false` and the
//    one-window refusal as `catDetail` (radioRefusal.ts), and stays so while that window holds it.
//    The radio is working, in that window, and the header already says where; "check that the
//    radio is on and connected" would send the operator to the cables, so it raises nothing.
//  · RBN and the DX cluster nodes: `get_feed_health` (`FeedHealth`). `connecting`
//    (never had a session) and `reconnecting` (had one, now down) are the failures; a feed the
//    station did not start reads `off`. The cluster pair also needs the operator's cluster switch
//    on (`clusterOn`, Unassisted folded in): its RBN threads can run on after the switch goes off.
//    A window following another window's cluster logins leaves the cluster to that window, which
//    raises its own notice.
//  · APRS-IS: `get_aprs_is_status`, polled here only while the operator has the feed on.
//  · QRZ and HamQTH turning the callbook sign-in down: `get_callbook_logins` (`CallbookLogins`),
//    the kind of each one's last failed answer, polled here every 30 s. Only `loginRefused` is a
//    fault. QRZ's free-account record (`freeAccountOnly`) and a lookup with no record (`noRecord`)
//    paint the Connections row red too, but each is a sign-in that WORKED, so neither raises this
//    notice — and either one, arriving after a refusal, ends that episode. The status carries a
//    kind and nothing else: no password, key, session token or callbook wording.
//  PSK Reporter is NOT here, though `FeedHealth` reads it: its reception-report feed starts for any
//  real call whatever Settings says (the PSK Reporter switch is the upload, not this feed), so a
//  station offline by choice or behind a firewall that blocks MQTT would get an error it has no
//  switch to answer, every launch. Its Now-Bar pill says it is down.
//  The logging services are not here: they hold no session to fail, and each upload that fails
//  already raises its own toast (App.tsx, `uploadTick`).

// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) from birth. Every key is
// written literally. The service names RBN, APRS-IS, QRZ and HamQTH are names, the same in every
// language.

import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { dismissToast, pushToast } from '../toast'
import { getAprsIsStatus, getCallbookLogins, type AprsIsStatus } from '../api'
import { isRadioRefusal } from '../radioRefusal'
import type { CallbookLogins, FeedHealth, FeedStatus } from '../types'

export const CAT_GRACE_MS = 20_000
export const SERVICE_SETTLE_MS = 180_000
/** The APRS-IS and callbook sign-in polls, the Now-Bar's feed cadence. */
const POLL_MS = 30_000

export interface ConnectionNoticeInput {
  /** `radio.catOk` from the snapshot. */
  catOk: boolean | null | undefined
  /** `radio.catDetail`: the one-window refusal here means another Nexus window has the radio. */
  catDetail: string | undefined
  /** The radio's model name, or '' when it is not known. */
  rigName: string
  feedHealth: FeedHealth | null
  /** The operator's cluster switch, Unassisted folded in (`clusterEnabled && !unassistedMode`). */
  clusterOn: boolean
  /** `useAprsIsStatus`: null while the operator has APRS-IS off. */
  aprsIs: AprsIsStatus | null
  /** `useCallbookLogins`: null until the first answer. */
  callbookLogins: CallbookLogins | null
  openSettingsAt: (where: string) => void
}

/** A fault to say: the words, and the Settings section its button opens. */
interface Fault {
  message: string
  where: string
}

/** A feed the station started that has no session (one it did not start reads `off`). */
const down = (f: FeedStatus | undefined): boolean => f?.state === 'connecting' || f?.state === 'reconnecting'

function feedFault(service: string): Fault {
  return { message: t('shell.serviceNotice.feed', { service }), where: 'integrations-feeds' }
}

/** Raise `fault`'s notice once it has stood for `graceMs`, once an episode; take it down when it
 *  clears. Keyed on WHETHER there is a fault, not on its object, which every render rebuilds. */
function useFaultNotice(fault: Fault | null, graceMs: number, openSettingsAt: (where: string) => void): void {
  const latest = useRef(fault)
  latest.current = fault
  const open = useRef(openSettingsAt)
  open.current = openSettingsAt
  const shown = useRef<number | null>(null)
  const faulty = fault != null
  useEffect(() => {
    if (!faulty) return
    const timer = window.setTimeout(() => {
      const f = latest.current
      if (!f) return
      shown.current = pushToast(f.message, 'error', 0, {
        action: () => open.current(f.where),
        actionLabel: t('shell.notice.openSettings'),
      })
    }, graceMs)
    return () => {
      window.clearTimeout(timer)
      // The episode is over: its notice goes with it (dismissing one already closed is a no-op).
      if (shown.current != null) dismissToast(shown.current)
      shown.current = null
    }
  }, [faulty, graceMs])
}

/** The CAT notice and one per service, each from what the UI already reads. */
export function useConnectionNotices(p: ConnectionNoticeInput): void {
  const fh = p.feedHealth
  const cluster = p.clusterOn && fh != null && !fh.clusterViaOtherWindow
  const host = fh?.phoneClusterHost
  const nodes = host ? `${t('shell.serviceNotice.clusterName')} (${host})` : t('shell.serviceNotice.clusterName')

  useFaultNotice(
    p.catOk === false && !isRadioRefusal(p.catDetail ?? '')
      ? {
          message: p.rigName ? t('shell.catNotice.named', { rig: p.rigName }) : t('shell.catNotice.unnamed'),
          where: 'rig-control',
        }
      : null,
    CAT_GRACE_MS,
    p.openSettingsAt,
  )
  useFaultNotice(cluster && down(fh.cluster) ? feedFault('RBN') : null, SERVICE_SETTLE_MS, p.openSettingsAt)
  useFaultNotice(cluster && down(fh.phoneCluster) ? feedFault(nodes) : null, SERVICE_SETTLE_MS, p.openSettingsAt)
  useFaultNotice(
    p.aprsIs?.enabled && !p.aprsIs.connected ? { message: t('shell.serviceNotice.aprsIs'), where: 'aprs' } : null,
    SERVICE_SETTLE_MS,
    p.openSettingsAt,
  )
  const cb = p.callbookLogins
  useFaultNotice(
    cb?.qrzFailureKind === 'loginRefused' ? { message: t('shell.callbookNotice.qrz'), where: 'callbook' } : null,
    0,
    p.openSettingsAt,
  )
  useFaultNotice(
    cb?.hamqthFailureKind === 'loginRefused' ? { message: t('shell.callbookNotice.hamqth'), where: 'callbook' } : null,
    0,
    p.openSettingsAt,
  )
}

/** The APRS-IS feed's status, polled while the operator has it on; null while it is off. */
export function useAprsIsStatus(on: boolean): AprsIsStatus | null {
  const [status, setStatus] = useState<AprsIsStatus | null>(null)
  useEffect(() => {
    if (!on) {
      setStatus(null)
      return
    }
    let live = true
    const load = () =>
      getAprsIsStatus()
        .then((s) => live && setStatus(s))
        .catch(() => {})
    load()
    const id = window.setInterval(load, POLL_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [on])
  return status
}

/** QRZ's and HamQTH's sign-in status, polled for the life of the window: a cheap read of two kinds
 *  that are null until a lookup is refused. Null until the first answer. */
export function useCallbookLogins(): CallbookLogins | null {
  const [status, setStatus] = useState<CallbookLogins | null>(null)
  useEffect(() => {
    let live = true
    const load = () =>
      getCallbookLogins()
        .then((s) => live && setStatus(s))
        .catch(() => {})
    load()
    const id = window.setInterval(load, POLL_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [])
  return status
}
