// The station's word that a USB serial device was plugged in or unplugged (`plug_message.rs`). It says
// only that something changed: whoever hears it asks for what is there now. A Remote browser and a
// computer driving another station hear nothing: the devices are the shack computer's.
import type { RadioProfile, Settings } from '../types'

/** Is this a radio the operator set up: is anything about it unlike a new one? Not its model alone. OmniRig needs none
 *  here, and nor does a radio without CAT, keyed by VOX or a line, with a sound card. The plug-in message must know
 *  them all, or "Set it up" would write over the radio in use. */
export const isSetUp = (r: Settings | RadioProfile): boolean =>
  r.rigModel > 0 ||
  (r.rigConn || 'serial') !== 'serial' ||
  (r.pttMethod || 'vox') !== 'vox' ||
  !!(r.serialPort || r.pttSerialPort || r.audioIn || r.audioOut)

const USB_DEVICES_EVENT = 'usb-devices-changed'

/** Call `changed` at every such word. Returns the way to stop. */
export function onUsbDevicesChanged(changed: () => void): () => void {
  let stopped = false
  let stop: (() => void) | undefined
  void (async () => {
    try {
      // The global bridge api.ts uses for invoke (`withGlobalTauri`).
      const listen = window.__TAURI__?.event?.listen
      if (!listen) return
      const off = await listen(USB_DEVICES_EVENT, () => changed())
      if (stopped) off()
      else stop = off
    } catch {
      // No events here: Detect in Settings and in the wizard still looks.
    }
  })()
  return () => {
    stopped = true
    stop?.()
  }
}
