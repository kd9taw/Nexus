// THE TRANSMITTER ALARM, ON SCREEN UNTIL THE OPERATOR DISMISSES IT (operator ruling 2026-10-04,
// "Sticky until dismissed"). The radio loop raises one whenever Nexus's Flex client says what the
// operator must know about the transmitter: an unkey the radio did not confirm, a session lost
// during a transmission, an earlier session of ours still holding the transmitter, an unkey sent
// on a missed ping. The same words reach the CAT status, but that line is latest-wins: the next
// CAT message replaced the alarm, and it could scroll off unseen.
//
// WHERE (operator pick 2026-11-07, "One line inside the strip"): ONE LINE IN THE TX STRIP'S ROW, beside
// the TX state, never a row of its own. As the cockpit header's last row, every alarm that came or went
// moved Stop TX 26 to 38 px; as a line of the strip, where the panes below were already at their floor
// the scope above shrank and Stop TX moved up instead. So the cell is ALWAYS DRAWN, alarms or none, at
// one constant minimum width (cockpit-panes.css `.ch-txalarm`): what it holds can never change where the
// strip breaks its lines, so nothing on the strip moves when an alarm comes or goes. It grows into the
// room left on its line, shortens its words with an ellipsis, and keeps the whole alarm on hover. It
// sits beside the controls, never over one. CockpitTxStrip and OperateQsoStrip place it (`alarm`).
//
// WHAT IT SHOWS, IN ORDER, ON THE ONE LINE (the top bar's lane may cut its chips, operator pick
// "Never wraps, alarms also shown by Stop", so every CRITICAL lane item is shown here as well and is
// never hidden anywhere):
//   1. the station's transmitter alarm, oldest first, with its Dismiss (✕, named "Dismiss");
//   2. the critical status-lane items (status.ts), in the lane's order, each as `headline — detail`, or as
//      its shorter `brief` where it has one (a refused PTT: the advice first, as the line otherwise
//      repeated the headline and its ellipsis cut the advice), whole on hover either way. An item with `short`
//      words shows those where its headline does not fit whole (`AlarmWords`, operator decision 2026-12-23);
//   3. "+N" when there are more ("1 of N" to a screen reader, as hidden text), every other entry whole on hover.
// THE FLOOR THE WORDS GET (cockpit-panes.css): beside the TX state the cell's minimum is 4.5em, the room
// that line has at 900x600 175 %, so it never takes a line of its own (a 13em floor did, and the taller sticky strip
// covered controls at 900x600 175 %). That keeps the ⚠, the ✕ and the start of the words; the cell grows
// into the line's room, which is far more at most sizes. (FT's strip says its alarms in its own note cell, with
// these words: `alarmWords`.) The count and the ✕ never shrink. Dismiss clears exactly the transmitter alarm shown (by its id), never one raised
// since; a lane item clears when its condition does. The Remote shows it without the button: the
// dismissal is the station's.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The alarm's own words are
// the station's, as the CAT status's are, and pass through verbatim, except for an alarm the station
// names (`words`), which this words itself; the radio's name and the time are invariant tokens.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { dismissTxAlarm } from '../api'
import { withErrorToast } from '../toast'
import { subscribeStatus, type StatusItem } from '../status'
import { t } from '../i18n'
import type { AppSnapshot, TxAlarm } from '../types'

/** When an alarm was raised, as UTC HH:MM:SS: the clock a station logs by. */
const utc = (atMs: number) => new Date(atMs).toISOString().slice(11, 19)

/** The words of one transmitter alarm, its lead first: the station's own, or, for an alarm the station
 *  names (`words`), the screen's in the operator's language (a radio whose keying line Nexus let go of before it
 *  confirmed its unkey, operator decision 2026-12-20). */
export function alarmWords(a: TxAlarm): string {
  const time = utc(a.atMs)
  const lead = a.radioName
    ? t('cockpit.txAlarm.lead.radio', { radio: a.radioName, time })
    : t('cockpit.txAlarm.lead.noRadio', { time })
  const text = a.words === 'unkeyLeftUnconfirmed' ? t('cockpit.txAlarm.unkeyLeftUnconfirmed') : a.text
  return `${lead} ${text}`
}

/** The status-lane item for the alarms about a radio that has not confirmed its unkey (`words`), on a screen with
 *  NO alarm cell (`alarmCell` false): there the lane is the only place a critical item shows, and these alarms
 *  stand in for the PTT OFF NOT CONFIRMED line the station takes down when it raises one, so leaving them to the
 *  cockpits' TX strip made that warning vanish from Settings, where the change that raises one is saved. Critical,
 *  under the same headline as that line, every such alarm's words whole on hover; `null` with none, and on a
 *  screen whose TX strip shows the alarms themselves. It clears with the alarm (a dismissal, or the radio
 *  confirming); the ✕ stays the TX strip's. */
export function unkeyAlarmLane(alarms: TxAlarm[] | undefined, alarmCell: boolean): Omit<StatusItem, 'id'> | null {
  const unkey = (alarms ?? []).filter((a) => a.words === 'unkeyLeftUnconfirmed')
  if (alarmCell || unkey.length === 0) return null
  return { tier: 'critical', message: t('shell.lane.audio.unkeyUnconfirmed'), short: t('shell.lane.unkey.short'), detail: unkey.map(alarmWords).join('\n') }
}

/** The critical lane items, live (the lane's own store). */
export function useCriticalLane(): StatusItem[] {
  const [items, setItems] = useState<StatusItem[]>([])
  useEffect(() => subscribeStatus((all) => setItems(all.filter((i) => i.tier === 'critical'))), [])
  return items
}

/** A critical item's words on an alarm line, `headline — detail`, or its `short` words where the line has no room for
 *  the whole headline: "PTT OFF NOT CONFIRMED" cut to "PTT OFF…" said the opposite of what it warns of (operator
 *  decision 2026-12-23). Fitted by what the line measures, so no size, language or font needs a number here: the full
 *  words are laid out, and stay when every word of the headline is drawn. A screen reader has the full words either
 *  way, and the hover is the caller's. `short` is out of the way while the full words are measured, so what is measured
 *  never depends on what is shown. */
export function AlarmWords({ item, short }: { item: StatusItem; short: string }) {
  const full = useRef<HTMLSpanElement>(null)
  const headline = useRef<HTMLSpanElement>(null)
  const shortWords = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  const measure = useCallback(() => {
    const words = full.current
    const line = words?.parentElement
    if (!words || !line || !headline.current) return
    const shown = words.className
    words.className = ''
    if (shortWords.current) shortWords.current.hidden = true
    const box = line.getBoundingClientRect()
    // Off the end of its line, or on a line the box does not draw. The last line drawn ends in an ellipsis, as wide
    // as the words are high at most, which takes the letters under it.
    const isCut = Array.from(headline.current.getClientRects()).some((r) => {
      const last = r.bottom + r.height / 2 > box.bottom
      return (r.top + r.bottom) / 2 > box.bottom || r.right + (last ? r.height : 0) > box.right
    })
    words.className = shown
    if (shortWords.current) shortWords.current.hidden = false
    setCut(isCut)
  }, [])
  // Before paint, at every render: the alarm, the language or what stands beside the words may have changed.
  useLayoutEffect(measure)
  // And when the cell around the line changes size.
  useEffect(() => {
    const cell = full.current?.parentElement?.parentElement
    if (!cell || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(cell)
    return () => observer.disconnect()
  }, [measure])
  return (
    <>
      <span ref={full} className={cut ? 'sr-only' : ''}>
        <span ref={headline}>{item.message}</span>
        {item.detail ? ` — ${item.detail}` : ''}
      </span>
      {cut && (
        <span ref={shortWords} className="alarm-short" aria-hidden="true">
          {short}
        </span>
      )}
    </>
  )
}


/** Whether the cell has words to show: a station alarm, or a critical lane item (Phone's strip gives them the readout's
 *  room, CockpitTxStrip `alarmUp`). */
export function useTxAlarmUp(alarms: TxAlarm[] | undefined): boolean {
  const critical = useCriticalLane()
  return (alarms?.length ?? 0) + critical.length > 0
}

export function TxAlarmBanner({
  alarms,
  onSnap,
}: {
  alarms?: TxAlarm[]
  /** Takes the snapshot the dismissal answers with. */
  onSnap?: (s: AppSnapshot) => void
}) {
  const critical = useCriticalLane()
  const shown = alarms?.[0]
  const whole = (i: StatusItem) => (i.detail ? `${i.message} — ${i.detail}` : i.message)
  // Each entry's words on the line, and whole for the hover: a lane item may carry shorter words for the
  // line (`brief`, a refused PTT's advice first) where `message — detail` would repeat itself.
  const entries: { line: ReactNode; whole: string }[] = [
    ...(alarms ?? []).map((a) => ({ line: alarmWords(a), whole: alarmWords(a) })),
    ...critical.map((i) => ({ line: i.short ? <AlarmWords key={i.id} item={i} short={i.short} /> : (i.brief ?? whole(i)), whole: whole(i) })),
  ]
  const first = entries[0]
  const rest = entries.slice(1).map((e) => e.whole)
  // Short words have the cell to themselves (styles.css): "+N" is not drawn, so its hover is theirs.
  const title = !shown && critical[0]?.short ? [first?.whole, ...rest].join('\n') : first?.whole
  return (
    // The always-drawn cell is no alert itself (an empty one would be a standing alert region); the words
    // are, so each alarm is announced as it arrives.
    <div className="ch-txalarm">
      {first != null && (
        <span className="ch-txalarm-text" role="alert" title={title}>
          <span className="ch-txalarm-mark" aria-hidden="true">⚠ </span>
          {first.line}
        </span>
      )}
      {rest.length > 0 && (
        // "+N", the same width in every language, so the words keep the cell's room: the localized "1 of N"
        // ("共 4 条中的第 1 条" in Chinese) left the alarm's own words 9 px at FT 900x600. The sentence is what a
        // screen reader reads (visually hidden text, `.sr-only`, out of flow: a name on a role-less span is not
        // valid ARIA, and browse mode would read "+3"), and it heads the hover, which lists every other entry.
        <span className="ch-txalarm-queue" title={[t('cockpit.txAlarm.queue', { total: entries.length }), ...rest].join('\n')}>
          <span className="ch-txalarm-more" aria-hidden="true">+{rest.length}</span>
          <span className="sr-only">{t('cockpit.txAlarm.queue', { total: entries.length })}</span>
        </span>
      )}
      {shown && (
        <button
          type="button"
          className="ch-txalarm-dismiss"
          aria-label={t('common.dismiss')}
          title={t('cockpit.txAlarm.dismiss.title')}
          onClick={() =>
            void withErrorToast(() => dismissTxAlarm(shown.id), t('cockpit.txAlarm.dismiss.failed')).then((s) => {
              if (s) onSnap?.(s)
            })
          }
        >
          ✕
        </button>
      )}
    </div>
  )
}
