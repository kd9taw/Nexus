// THE ANALOG FACES, AND WHERE A DIGITAL COCKPIT MAY DRAW ONE: the vocabulary of the "no analog in digital" rule.
//
// THE RULE (UI redesign spec, the digital cockpits, and the redesign's ledger): no analog meter and no segment digits
// in any digital cockpit (every FT tier, Tempo, RTTY, PSK, JTTY, JS8, SSTV, APRS), in the stock layout and in every
// default. Bars and plain digits there. The needle S-meter and the seven-segment VFO belong to Phone and CW only.
// ONE NAMED EXCEPTION: the large TX Meters pane of FT and SSTV, which ships hidden, may draw its needle faces once
// the operator switches them on.
//
// WHAT COUNTS AS AN ANALOG FACE is this module's selector, and nothing else: the needle TX meters (TxNeedles, the
// strip's faces and the large pane's), the CW zero-beat needle (ZeroBeat), and any element that declares itself
// with `data-analog-face` ("needle", "dial" or "segment"). A NEW ANALOG FACE (the Phone/CW needle S-meter, a
// seven-segment VFO) MUST CARRY `data-analog-face` on its root, or the test and the probe cannot see it.
// noAnalogDigital.test.tsx renders each face that exists and fails if this selector stops finding it, so a class
// rename cannot blind the rule silently.
//
// OUT OF SCOPE: the rotator's azimuth needle (RotorStrip, the Rotor box). It is a bearing, where the antenna points,
// not a meter of the radio's signal or output: the rule is about meters, and the spec keeps the rotator's dial as a
// bearing-only widget. It draws only with a rotator configured.
//
// Read by noAnalogDigital.test.tsx (jsdom) and by ui/probe/analog-probe.mjs (real Chrome, loaded through Vite), so
// the two judge with one definition.

/** Every element that draws an analog face. */
export const ANALOG_FACE_SELECTOR = '.ph-txneedle-face, .zb-needle, [data-analog-face]'

/** The digital cockpits, by the route (`#<view>`) App draws each at. `chat` is Tempo. */
export const DIGITAL_VIEWS = ['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs'] as const
export type DigitalView = (typeof DIGITAL_VIEWS)[number]

/** THE ONE EXCEPTION: the views whose large TX Meters pane may draw needles, and that pane's box. */
export const NEEDLE_PANE_VIEWS: readonly DigitalView[] = ['operate', 'sstv']
export const NEEDLE_PANE_SELECTOR = '[data-pane="txMetersPane"]'

/** A short description of one offending face, for a failure message. */
export interface AnalogOffence {
  face: string
  where: string
}

/**
 * The analog faces under `root` that the rule forbids in `view`: every face, save (in FT and SSTV, when
 * `allowNeedlePane`) one inside the large TX Meters pane. Hidden subtrees count: a face kept mounted in a hidden
 * host is one a re-show would put on screen.
 */
export function analogOffences(root: ParentNode, view: DigitalView, allowNeedlePane: boolean): AnalogOffence[] {
  const out: AnalogOffence[] = []
  for (const el of Array.from(root.querySelectorAll(ANALOG_FACE_SELECTOR))) {
    if (allowNeedlePane && NEEDLE_PANE_VIEWS.includes(view) && el.closest(NEEDLE_PANE_SELECTOR)) continue
    const host = el.closest('[data-pane], [class*="cockpit-"], section, header, footer')
    out.push({
      face: el.getAttribute('data-analog-face') ?? (el.getAttribute('class') ?? el.tagName).split(' ')[0],
      where: host ? (host.getAttribute('data-pane') ?? (host.getAttribute('class') ?? host.tagName).split(' ')[0]) : 'document',
    })
  }
  return out
}
