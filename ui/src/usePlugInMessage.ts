// A RADIO WAS PLUGGED IN: one small message in the pop-up corner, with Set it up, Not now and Never
// for this one (and the message's own ✕, which is Not now).
//
//   · WHAT IS NEW IS RUST'S ANSWER (`newUsbDevices`, plug_message.rs): a device that may be a radio,
//     that no setting names and that has no answer yet. Several at once are one message.
//   · IT SAYS WHAT IS KNOWN AND NO MORE. A model USB names is named; a likeness is called one; a
//     plain cable is a question, with why Nexus has not looked further: opening its port can key a
//     transmitter. Nothing here opens one.
//   · IT WAITS (`held`) while the radio is keyed, during a contact, and while Settings or the wizard
//     is open, and is shown afterwards. In a contest it waits too, and a dot on Settings says so
//     (what this hook returns: the dot's words).
//   · IT TAKES NO FOCUS AND NO KEY. The corner keeps off every transmit control (Toasts.tsx).
import { useCallback, useEffect, useRef, useState } from 'react'
import { answerUsbDevices, newUsbDevices } from './api'
import { onUsbDevicesChanged } from './features/usbDevices'
import { t } from './i18n'
import { dismissToast, pushToast, withErrorToast } from './toast'
import type { DetectedRig } from './types'

const nameOf = (r: DetectedRig): string | null => r.suggestedModelName ?? r.deviceName ?? null

/** The device in a list of several: what it is called, as far as USB says, and its port. */
function listed(r: DetectedRig): string {
  const port = r.portName
  const device = r.interfaceName ?? nameOf(r)
  if (device) return t('plugIn.listed', { device, port })
  return r.looksLike?.length
    ? t('plugIn.listed.looksLike', { radio: r.looksLike.join(' / '), port })
    : t('plugIn.listed.plain', { port })
}

/** What the message says of `devices`. `another`: a radio is set up here already. */
export function plugInWords(devices: DetectedRig[], another: boolean): string {
  const [r] = devices
  if (devices.length > 1) return t('plugIn.several', { list: devices.map(listed).join(' · ') })
  const port = r.portName
  const radio = nameOf(r)
  let words: string
  if (r.interfaceName) words = t('plugIn.interface', { cable: r.interfaceName, port })
  else if (radio) words = t('plugIn.radio', { radio, port })
  else if (r.looksLike?.length) {
    const like = r.looksLike.join(' / ')
    words = r.civSide === true ? t('plugIn.looksLike.cat', { radio: like, port }) : t('plugIn.looksLike', { radio: like, port })
  } else return t('plugIn.plain', { port })
  return another ? `${words} ${t('plugIn.another')}` : words
}

export function usePlugInMessage({
  ready,
  held,
  contest,
  another,
  onSetUp,
}: {
  /** The station is known, and this is the main window of the computer the radio is on. */
  ready: boolean
  /** The radio is keyed, a contact is under way, or Settings or the wizard is open. */
  held: boolean
  contest: boolean
  /** A radio is set up here already. */
  another: boolean
  /** Open the place to set up what is on `port` (null: several, so the list). */
  onSetUp: (port: string | null) => void
}): string | null {
  const [devices, setDevices] = useState<DetectedRig[]>([])
  const latest = useRef(onSetUp)
  latest.current = onSetUp

  const look = useCallback(() => {
    // Anything but a list is nothing to say: this message must never take a screen down with it. The
    // same list again leaves the message as it is.
    void Promise.resolve()
      .then(() => newUsbDevices())
      .then(
        (answer: unknown) => {
          const now = Array.isArray(answer) ? (answer as DetectedRig[]) : []
          setDevices((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now))
        },
        () => {},
      )
  }, [])

  useEffect(() => {
    if (!ready) return
    look()
    return onUsbDevicesChanged(look)
  }, [ready, look])

  // Settings and the wizard may have set it up, or taken a "Never" back: look again as `held` ends.
  const wasHeld = useRef(held)
  useEffect(() => {
    if (ready && wasHeld.current && !held) look()
    wasHeld.current = held
  }, [ready, held, look])

  useEffect(() => {
    if (!ready || held || contest || devices.length === 0) return
    const ports = devices.map((d) => d.portName)
    const answer = (never: boolean) => {
      setDevices([])
      void withErrorToast(() => answerUsbDevices(ports, never), t('plugIn.answer.failed'))
    }
    const id = pushToast(plugInWords(devices, another), 'info', 0, {
      action: () => {
        answer(false)
        latest.current(ports.length === 1 ? ports[0] : null)
      },
      actionLabel: t('plugIn.setUp'),
      secondaryAction: () => answer(false),
      secondaryLabel: t('reveal.notNow'),
      tertiaryAction: () => answer(true),
      tertiaryLabel: ports.length === 1 ? t('plugIn.never') : t('plugIn.neverThese'),
      onClose: () => answer(false),
    })
    return () => dismissToast(id)
  }, [ready, held, contest, another, devices])

  return ready && contest && devices.length > 0 ? t('plugIn.dot') : null
}
