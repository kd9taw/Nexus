// THE ACTIVATING STRIP'S BOX — the head of the POTA/SOTA board's Activation column: a panel the POTA/SOTA view draws
// its activating strip into (features/sections/activateSlot), above the Activation box that counts what the strip
// starts. It draws no control of its own: Start, Spot me and Stop are the view's, with the view's handlers. Spot me
// posts to pota.app and the cluster after its own confirmation; nothing here keys the radio.
import { setActivateSlot } from '../../sections/activateSlot'
import type { CockpitWidgetProps } from '../cockpitWidgets'

export function OtaActivateWidget(_props: CockpitWidgetProps) {
  return <section className="panel section-activate" ref={setActivateSlot} />
}
