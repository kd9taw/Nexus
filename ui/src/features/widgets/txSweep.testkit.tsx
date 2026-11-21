// THE TRANSMIT-CONTROL SWEEP OVER WHAT A WIDGET DRAWS — the one reading of "this element is a transmit or
// stop control" that the widget registry's sweep (features/widgets/registry.test.tsx) and the generated-board
// safety tests (features/boards/boards.safety.test.tsx) both use, so the two cannot drift apart. It reads
// every element a pointer or a key can act on, and every word that element carries, against the stop line's
// name guard (registry `namesAStopControl`) and the senders' words (components/txControlNames.testkit).
// Nothing here is a test of its own.
//
// A WIDGET THAT MAY START A TRANSMISSION (registry `transmits: 'starts'`: FT's feeds and rosters, whose
// double-click works a station) is read against the stop line's name guard ONLY. Its rows and filters carry
// the senders' words by what they are (a "CQ" filter chip, a decode that reads "CQ K1CW FN42"), and that it
// may start a transmission is its declared class, held where it may stand (the board gate) and by the frame
// that hands it its one sender (features/widgets/ft/ftFrame). That it STOPS nothing, and draws no stop
// control, is read exactly as for every other widget.
//
// Moved here from registry.test.tsx unchanged, with two additions to ALLOWED_WORDS, each one exact
// catalogue string allowed only as a title on its own widget: the Spots board's and the Needed board's "My
// privileges" chip titles (spots.filter.privileges.title, needed.filter.privileges.title). They name
// transmitting to describe a licence-class filter, and are reached only with those boards' filters opened.
import { t } from '../../i18n'
import { MOD_LABEL } from '../../platform'
import { TIER_PILLS, tierTitle } from '../tierPills'
import { DF_TX } from '../../components/DfField'
import { T } from '../../i18n/T'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'

/** The words an element draws, as the DOM's textContent reads them (a jsdom document is at hand wherever this runs). */
function textOf(el: ReactElement): string {
  const box = document.createElement('div')
  box.innerHTML = renderToStaticMarkup(el)
  return box.textContent ?? ''
}
import { TX_CONTROL_NAME } from '../../components/txControlNames.testkit'
import { namesAStopControl, widgetById } from './registry'

/** Every kind of element a pointer or a key can act on: native controls, focusable elements, every
 *  interactive ARIA role, and (below) anything React gave a click or key handler. */
export const CONTROL = [
  'button', 'input', 'select', 'textarea', 'summary', 'a', '[tabindex]',
  ...['button', 'switch', 'checkbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'radio', 'slider', 'tab', 'combobox', 'option', 'link', 'treeitem', 'gridcell', 'spinbutton'].map((r) => `[role="${r}"]`),
].join(', ')

/** Handlers that make an element act on a press, as React attaches them (its props on the DOM node). */
const PRESS_HANDLERS = ['onClick', 'onMouseDown', 'onMouseUp', 'onPointerDown', 'onPointerUp', 'onKeyDown', 'onKeyUp', 'onDoubleClick'] as const

function hasReactPressHandler(el: Element): boolean {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
  if (!key) return false
  const props = (el as unknown as Record<string, Record<string, unknown>>)[key]
  return PRESS_HANDLERS.some((h) => typeof props?.[h] === 'function')
}

/** Every element in `root` that can be acted on. */
export function controlsIn(root: Element): Element[] {
  const out = new Set<Element>(root.querySelectorAll(CONTROL))
  for (const el of root.querySelectorAll('*')) if (hasReactPressHandler(el)) out.add(el)
  return [...out]
}

/** The accessible name as a screen reader computes it (aria-labelledby, aria-label, content, title). */
export function nameOf(el: Element): string {
  const by = el.getAttribute('aria-labelledby')
  const labelled = by ? by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ') : ''
  return (labelled || el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim()
}

/** The one stop a widget may draw: the Rotor's ■ STOP, which stops the antenna and keys nothing. */
export const ANTENNA_STOP = { widget: 'rotor', name: /^(■\s*)?stop$/i }

/** The words a widget's control may carry although they name a stop, each EXACTLY one catalogue string on
 *  one widget, and why: a description that names a stop to say what the control is not, or the antenna's.
 *  Read in the catalogue's words, so a reworded string is a red here, not a silent pass. */
export const ALLOWED_WORDS: ReadonlyArray<{ widget: string; text: () => string; why: string }> = [
  { widget: 'rotor', text: () => t('rotor.pane.stop.title'), why: 'the title of the antenna’s ■ STOP: it stops the rotator' },
  { widget: 'amp', text: () => t('amp.strip.toStandby.title'), why: 'Standby’s title, which says it does NOT stop a transmission' },
  // Reached only with the boards' filters OPENED (boards.safety.test.tsx): the "My privileges" chip filters
  // a list by the licence class, and its title says which spots or needs one may transmit to. It keys nothing.
  { widget: 'spotsBoard', text: () => t('spots.filter.privileges.title'), why: 'the My privileges filter’s title: it filters spots by licence class' },
  { widget: 'neededBoard', text: () => t('needed.filter.privileges.title'), why: 'the My privileges filter’s title: it filters needs by licence class' },
  // FT's waterfall: the picture's title says which click moves which audio offset. It moves the offset and keys nothing.
  { widget: 'waterfall', text: () => t('waterfall.canvas.title', { mod: MOD_LABEL }), why: 'click-to-tune’s title: it moves the RX or TX audio offset' },
]

/** FT'S RADIO LINE (features/widgets/ft/RadioLine) is the FT header's frequency controls as a widget: its
 *  words name transmitting and tuning to say what each FREQUENCY control does, and none of them keys a
 *  transmitter or stops one. Each is one exact catalogue string, matched against a control's title, its
 *  aria-label or its accessible name, on the radio line only:
 *    · each mode pill's tooltip (what the mode does on the air: "Transmit and receive", "Transmits on a
 *      schedule"): a pill changes the tier;
 *    · the dial's per-digit tuning title, and the step pair's "Tune up / down N Hz" (the VFO, at the two
 *      steps the strip offers, its step and ten times it): they move the dial;
 *    · Split's titles ("TX off your RX frequency", "TX N kHz lower / higher"): they set the split offset;
 *    · the Tx offset field's name: it sets the audio offset the next over is sent on.
 *  Read in the catalogue's words, so a reworded string is a red here, never a silent pass. */
export const ALLOWED_RADIO_LINE: () => readonly string[] = () => {
  const steps = [100, 1000]
  return [
    ...TIER_PILLS.map(tierTitle),
    t('freq.readout.title.digitTune'),
    ...steps.flatMap((hz) => [t('cockpit.tuning.down.aria', { hz }), t('cockpit.tuning.up.aria', { hz }), t('cockpit.tuning.down.title', { hz }), t('cockpit.tuning.up.title', { hz })]),
    t('phone.split.off.title'),
    t('phone.split.lower.title', { step: 1 }),
    t('phone.split.higher.title', { step: 1 }),
    t('operate.header.df.aria', { label: DF_TX }),
    t('operate.header.df.title', { label: DF_TX }),
  ]
}

/** The radio line's decode tools' own words (the Tx offset field), where they stand in the waterfall's title bar. */
export const ALLOWED_DECODE_TOOLS: () => readonly string[] = () => [t('operate.header.df.aria', { label: DF_TX }), t('operate.header.df.title', { label: DF_TX })]

/** The same, for a control's CONTENT rather than its title: a disclosure whose words describe a stop in
 *  order to say the control is not one. Each exactly one catalogue text on one widget. */
export const ALLOWED_CONTENT: ReadonlyArray<{ widget: string; text: () => string; why: string }> = [
  // FT's decode windows, with their Hide calls picker OPENED: its note says that hiding a call is a view
  // filter and that stopping the auto-CQ answering one is Alt-double-click instead. It hides rows; it keys nothing.
  ...(['bandActivity', 'rxfreq'] as const).map((widget) => ({
    widget,
    text: () => t('hideCalls.head') + textOf(<T k="hideCalls.note" tags={{ code: <code /> }} />),
    why: 'the Hide calls picker’s heading and note: a view filter',
  })),
]

/** Every control in `root` the stop line would treat as a transmit or stop control, as "widget: string".
 *  Every word a control carries is read, TOGETHER and not first-non-empty: its accessible name, its
 *  aria-label, its content, its title, its id and its name attribute — a label saying "Hold" over content
 *  saying "PTT" is caught. The Rotor's STOP is allowed only as its accessible name; its id, title and the
 *  rest are still read. */
export function txControls(widget: string, root: Element): string[] {
  const out: string[] = []
  // A sender's own words are its declared class (see the header); a stop word never is.
  const sender = widgetById(widget)?.transmits === 'starts'
  for (const el of controlsIn(root)) {
    const name = nameOf(el)
    const strings = [name, el.getAttribute('aria-label'), el.textContent?.trim(), el.getAttribute('title'), el.id, el.getAttribute('name')]
    for (const str of new Set(strings.filter((x): x is string => !!x))) {
      if (!(namesAStopControl(str) || (!sender && TX_CONTROL_NAME.test(str)))) continue
      if (widget === ANTENNA_STOP.widget && str === name && ANTENNA_STOP.name.test(str)) continue
      if (str === el.getAttribute('title') && ALLOWED_WORDS.some((a) => a.widget === widget && a.text() === str)) continue
      if (str === el.textContent?.trim() && ALLOWED_CONTENT.some((a) => a.widget === widget && a.text() === str)) continue
      if (widget === 'radioLine' && (str === el.getAttribute('title') || str === el.getAttribute('aria-label') || str === name) && ALLOWED_RADIO_LINE().includes(str)) continue
      // The waterfall's title bar holds the radio line's decode tools where the line has no room (toolHomes).
      if (widget === 'waterfall' && (str === el.getAttribute('title') || str === el.getAttribute('aria-label') || str === name) && ALLOWED_DECODE_TOOLS().includes(str)) continue
      out.push(`${widget}: ${str}`)
    }
  }
  return out
}
