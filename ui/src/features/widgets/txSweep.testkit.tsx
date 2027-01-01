// THE TRANSMIT-CONTROL SWEEP OVER WHAT A WIDGET DRAWS — the one reading of "this element is a transmit or
// stop control" that the widget registry's sweep (features/widgets/registry.test.tsx) and the generated-board
// safety tests (features/boards/boards.safety.test.tsx) both use, so the two cannot drift apart. It reads
// every element a pointer or a key can act on, and every word that element carries, against the stop line's
// name guard (registry `namesAStopControl`) and the senders' words (components/txControlNames.testkit).
// Nothing here is a test of its own.
//
// A WIDGET THAT MAY START A TRANSMISSION (registry `transmits: 'starts'`: FT's feeds and rosters, whose
// double-click works a station) is read with ONE word less: "CQ". Its rows and filters carry it by what they
// are (a "CQ" filter chip, a decode that reads "CQ K1CW FN42"). Every other sender word (Send, Transmit, TX,
// Key, Tune, Halt, Abort, PTT) is read as for every other widget, and so is every stop word. And "CQ" stays
// live in a BUTTON's own accessible name, so a "Call CQ" button is caught in a sender too. That it may start a
// transmission at all is its declared class, held where it may stand (the board gate) and by the frame that
// hands it its one sender (features/widgets/ft/ftFrame).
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
  // The Needed section's table is the same board (components/NeededPanel), the lead of its section's free board: the same chip.
  { widget: 'neededTable', text: () => t('needed.filter.privileges.title'), why: 'the My privileges filter’s title: it filters needs by licence class' },
  // The Spots section's table is the same board (components/SpotsPanel): the same chip.
  { widget: 'spotsTable', text: () => t('spots.filter.privileges.title'), why: 'the My privileges filter’s title: it filters spots by licence class' },
  // The same board's "Heard in my CQ zone" chip, in both: it names the zone its filter reads spots by. It keys nothing.
  ...(['spotsBoard', 'spotsTable'] as const).map((widget) => ({ widget, text: () => t('spots.filter.zone.title', { zone: 'CQ' }), why: 'the CQ zone filter’s title: it filters spots by who heard them' })),
  // The Spots section's band map: its legend toggle's title names the colour key it shows. It shows a key, keys nothing.
  { widget: 'bandMap', text: () => t('bandMap.legend.title'), why: 'the legend toggle’s title: it shows or hides the colour and type key' },
  // FT's decode windows and roster (senders): two filter titles that name transmitting to say what they do NOT touch.
  ...(['bandActivity', 'rxfreq'] as const).map((widget) => ({ widget, text: () => t('operate.decodes.search.title'), why: 'the search box’s title: it filters the list; decoding, alerts and transmitting are untouched' })),
  { widget: 'callRoster', text: () => t('operate.roster.filter.distance.title'), why: 'the distance filter’s title: “a station you have not heard SEND a grid”' },
  // FT's Stations (a sender): the band row's title. The row selects the band's own chat; in FT it does nothing.
  { widget: 'stations', text: () => t('roster.band.title'), why: 'the band row’s title (Tempo’s band chat); FT hands the row no handler' },
  // FT's waterfall: the picture's title says which click moves which audio offset. It moves the offset and keys nothing.
  { widget: 'waterfall', text: () => t('waterfall.canvas.title', { mod: MOD_LABEL }), why: 'click-to-tune’s title: it moves the RX or TX audio offset' },
]

/** A BUTTON'S OWN NAME a sender may carry although "CQ" is in it (see the header: "CQ" stays live in a
 *  button's name). Each exactly one string on one widget: the decode windows' CQ and CQ+73 filter chips (the
 *  pane's own tokens, which filter the list), the Stations band row (★ and its catalogue label), and the Spots
 *  board's CQ zone filter chip. */
export const ALLOWED_NAMES: ReadonlyArray<{ widget: string; text: () => string; why: string }> = [
  ...(['bandActivity', 'rxfreq'] as const).flatMap((widget) => [
    { widget, text: () => 'CQ', why: 'the CQ filter chip: shows only the CQ lines' },
    { widget, text: () => 'CQ+73', why: 'the CQ+73 filter chip: shows only the CQ and 73 lines' },
  ]),
  { widget: 'stations', text: () => `★${t('roster.band.label')}`, why: 'the band row (Tempo’s band chat); FT hands it no handler' },
  ...(['spotsBoard', 'spotsTable'] as const).map((widget) => ({ widget, text: () => t('spots.filter.zone.label', { zone: 'CQ' }), why: 'the CQ zone filter chip: shows only the spots my zone heard' })),
]

/** FT'S RADIO LINE (features/widgets/ft/RadioLine) is the FT header's frequency controls as a widget: its
 *  words name transmitting and tuning to say what each FREQUENCY control does, and none of them keys a
 *  transmitter or stops one. Each is one exact catalogue string, matched against a control's TITLE only
 *  (the aria-labels below are their own list), on the radio line only:
 *    · each mode pill's tooltip (what the mode does on the air: "Transmit and receive", "Transmits on a
 *      schedule"): a pill changes the tier;
 *    · the dial's per-digit tuning title, and the step pair's "Tune up / down N Hz" (the VFO, at the two
 *      steps the strip offers, its step and ten times it): they move the dial;
 *    · Split's titles ("TX off your RX frequency", "TX N kHz lower / higher"): they set the split offset;
 *    · the Tx offset field's name: it sets the audio offset the next over is sent on.
 *  Read in the catalogue's words, so a reworded string is a red here, never a silent pass. */
export const ALLOWED_RADIO_LINE_TITLES: () => readonly string[] = () => [
  ...TIER_PILLS.map(tierTitle),
  t('freq.readout.title.digitTune'),
  t('phone.split.off.title'),
  t('phone.split.lower.title', { step: 1 }),
  t('phone.split.higher.title', { step: 1 }),
  t('operate.header.df.title', { label: DF_TX }),
]
/** …and the radio line's aria-labels that carry such a word (the step pair's and the Tx offset field's),
 *  matched against a control's aria-label only, never its content or title. */
export const ALLOWED_RADIO_LINE_LABELS: () => readonly string[] = () => [
  ...[100, 1000].flatMap((hz) => [t('cockpit.tuning.down.aria', { hz }), t('cockpit.tuning.up.aria', { hz })]),
  t('operate.header.df.aria', { label: DF_TX }),
]

/** The radio line's decode tools' own words (the Tx offset field), where they stand in the waterfall's title bar. */
export const ALLOWED_DECODE_TOOLS_TITLES: () => readonly string[] = () => [t('operate.header.df.title', { label: DF_TX })]
export const ALLOWED_DECODE_TOOLS_LABELS: () => readonly string[] = () => [t('operate.header.df.aria', { label: DF_TX })]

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

/** THE CONDITIONS MAP'S OWN WORDS (features/widgets/conditions): layer names that carry "CQ" or "TX" because
 *  that is what the layer draws, and the flare preview's ■ stop, which stops the preview's animation. None of
 *  them keys a transmitter or stops one. Each one exact catalogue string, on the map only, in the one place
 *  it stands (a slider's aria-label, a picker's title, a button's own name). */
export const ALLOWED_MAP: ReadonlyArray<{ text: () => string; where: 'label' | 'title' | 'name'; why: string }> = [
  { text: () => t('map.layer.opacity.aria', { layer: t('map.layer.cqzones.label') }), where: 'label', why: 'the CQ-zone layer’s opacity slider' },
  { text: () => t('map.layer.opacity.aria', { layer: t('map.layer.txPaths.label') }), where: 'label', why: 'the heard-you (TX) paths layer’s opacity slider' },
  { text: () => t('map.coverage.dim.title'), where: 'title', why: 'the coverage layer’s grid-or-CQ-zone picker' },
  { text: () => t('map.flare.preview.stop'), where: 'name', why: 'the flare preview’s stop: it stops the preview animation' },
]

/** Every control in `root` the stop line would treat as a transmit or stop control, as "widget: string".
 *  Every word a control carries is read, TOGETHER and not first-non-empty: its accessible name, its
 *  aria-label, its content, its title, its id and its name attribute — a label saying "Hold" over content
 *  saying "PTT" is caught. The Rotor's STOP is allowed only as its accessible name; its id, title and the
 *  rest are still read. */
export function txControls(widget: string, root: Element): string[] {
  const out: string[] = []
  // A sender reads "CQ" only in a button's own name (see the header).
  const sender = widgetById(widget)?.transmits === 'starts'
  const isButton = (el: Element) => el.tagName === 'BUTTON' || el.getAttribute('role') === 'button'
  for (const el of controlsIn(root)) {
    const name = nameOf(el)
    const strings = [name, el.getAttribute('aria-label'), el.textContent?.trim(), el.getAttribute('title'), el.id, el.getAttribute('name')]
    for (const str of new Set(strings.filter((x): x is string => !!x))) {
      const words = sender && !(isButton(el) && str === name) ? str.replace(/\bcq\b/gi, ' ') : str
      if (!(namesAStopControl(str) || TX_CONTROL_NAME.test(words))) continue
      if (widget === ANTENNA_STOP.widget && str === name && ANTENNA_STOP.name.test(str)) continue
      if (str === el.getAttribute('title') && ALLOWED_WORDS.some((a) => a.widget === widget && a.text() === str)) continue
      if (str === el.textContent?.trim() && ALLOWED_CONTENT.some((a) => a.widget === widget && a.text() === str)) continue
      if (str === name && isButton(el) && ALLOWED_NAMES.some((a) => a.widget === widget && a.text() === str)) continue
      const asTitle = str === el.getAttribute('title')
      const asLabel = str === el.getAttribute('aria-label')
      if (widget === 'radioLine' && ((asTitle && ALLOWED_RADIO_LINE_TITLES().includes(str)) || (asLabel && ALLOWED_RADIO_LINE_LABELS().includes(str)))) continue
      // The waterfall's title bar holds the radio line's decode tools where the line has no room (toolHomes).
      if (widget === 'waterfall' && ((asTitle && ALLOWED_DECODE_TOOLS_TITLES().includes(str)) || (asLabel && ALLOWED_DECODE_TOOLS_LABELS().includes(str)))) continue
      if (widget === 'conditionsMap' && ALLOWED_MAP.some((a) => a.text() === str && (a.where === 'label' ? asLabel : a.where === 'title' ? asTitle : str === name && isButton(el)))) continue
      out.push(`${widget}: ${str}`)
    }
  }
  return out
}
