// THE RADIO, SELF-FED (features/selfFed/sliceStore's pattern): the radio status the Phone and CW
// widgets draw (features/widgets/radio) — the meters, the filter, the dial and the band — read here
// instead of taken as a prop from a cockpit, so a widget draws the same wherever a board puts it.
//
// ONE SLICE: the snapshot's `RadioStatus`, the object App already builds, unchanged. Its per-poll meter
// fields wake no hidden reader (keepAliveProps `quietlyEqual`), so a hidden cockpit's widget renders for
// the radio exactly when the cockpit would have; a widget on screen renders with App and reads the latest.
//
// ⛔ NO HANDLER RIDES THIS SLICE. It is data only: nothing a widget reads here can move the rig, key a
// transmitter or stop one.
//
// App stages it on every render (the Phone and CW readouts and the Spots section's band map read it). Where nothing
// stages it (a pop-out window, the hosted page), the widgets that read it draw nothing, never a made-up radio. A test
// or a probe page publishes it.
import type { RadioStatus } from '../../types'
import { sliceStore } from './sliceStore'

const radio = sliceStore<RadioStatus>()

/** App, during its render, where it has the snapshot's radio (see sliceStore `stage`). */
export function stageRadio(r: RadioStatus | undefined): void {
  radio.stage(r)
}

/** Outside a render (a test, a probe page): the radio, readers told at once. */
export function publishRadio(r: RadioStatus | undefined): void {
  radio.publish(r)
}

/** The radio status, or undefined where nothing is staged. */
export function useRadio(): RadioStatus | undefined {
  return radio.use()
}
