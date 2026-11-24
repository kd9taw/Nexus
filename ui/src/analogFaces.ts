// THE ANALOG FACES, AND WHERE A DIGITAL COCKPIT MAY DRAW ONE: the vocabulary of the "no analog in digital" rule.
//
// THE RULE (UI redesign spec, the digital cockpits, and the redesign's ledger): no analog meter and no segment digits
// in any digital cockpit (every FT tier, Tempo, RTTY, PSK, JTTY, JS8, SSTV, APRS), in the stock layout and in every
// default, and under every setting. Bars and plain digits there. The needle S-meter, the needle TX meters and the
// seven-segment VFO belong to Phone and CW only. NO EXCEPTION (the operator, 2026-11-22: strict separation): the
// large TX Meters pane of FT and SSTV draws bars and numbers too, and Settings ▸ TX meters ▸ Needle, which is Phone's
// and CW's look, reads as Bars in every digital cockpit (TxMeters `digital`).
//
// WHAT COUNTS AS AN ANALOG FACE is this module's selector, and nothing else: the needle TX meters (TxNeedles, the
// strip's faces and the large pane's), the CW zero-beat needle (ZeroBeat), and any element that declares itself
// with `data-analog-face` ("needle", "dial" or "segment"). A NEW ANALOG FACE (the Phone/CW needle S-meter, a
// seven-segment VFO) MUST CARRY `data-analog-face` on its root, or the test and the probe cannot see it.
// noAnalogDigital.test.tsx renders each face that exists and fails if this selector stops finding it, so a class
// rename cannot blind the rule silently.
//
// THE ONE DIAL ALLOWED: the rotator's compass (features/widgets/radio/CompassDial, in FT's strip and the Rotor box,
// `ROTATOR_DIAL_SELECTOR`). It is a bearing, where the antenna points, not a meter of the radio's signal or output;
// the operator kept it. It carries no `data-analog-face`, and the selector above does not find it.
//
// Read by noAnalogDigital.test.tsx (jsdom) and by ui/probe/analog-probe.mjs (real Chrome, loaded through Vite), so
// the two judge with one definition.

/** Every element that draws an analog face. */
export const ANALOG_FACE_SELECTOR = '.ph-txneedle-face, .zb-needle, [data-analog-face]'

/** The digital cockpits, by the route (`#<view>`) App draws each at. `chat` is Tempo. */
export const DIGITAL_VIEWS = ['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs'] as const
export type DigitalView = (typeof DIGITAL_VIEWS)[number]

/** The rotator's compass, the one dial a digital cockpit may draw (see the header): a bearing, not a meter. */
export const ROTATOR_DIAL_SELECTOR = '.rw-compass, .rw-compass-compact'

/** A short description of one offending face, for a failure message. */
export interface AnalogOffence {
  face: string
  where: string
}

/**
 * The analog faces under `root`: every one is an offence in a digital cockpit (see the header). Hidden subtrees
 * count: a face kept mounted in a hidden host is one a re-show would put on screen.
 */
export function analogOffences(root: ParentNode): AnalogOffence[] {
  const out: AnalogOffence[] = []
  for (const el of Array.from(root.querySelectorAll(ANALOG_FACE_SELECTOR))) {
    const host = el.closest('[data-pane], [class*="cockpit-"], section, header, footer')
    out.push({
      face: el.getAttribute('data-analog-face') ?? (el.getAttribute('class') ?? el.tagName).split(' ')[0],
      where: host ? (host.getAttribute('data-pane') ?? (host.getAttribute('class') ?? host.tagName).split(' ')[0]) : 'document',
    })
  }
  return out
}
