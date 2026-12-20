// NEEDED ON THIS BAND — the FT widget that lists the stations the radio is decoding now that fill a need on
// the dial's band, most valuable first (the join: features/widgets/ft/neededBand). One card per station,
// two lines: the call and its lead need's tag; the grid, the entity and the SNR.
//
// WHAT IT GUARANTEES
//   · SELF-FED: its stations and needs from the FT slices (features/selfFed/ft), the highlight list, the
//     watch list and the hides from their own stores; its handlers from the FT frame it stands in.
//   · THE ROSTER'S CLICKS, EXACTLY: a single click selects the station on the widgets' selection bus and
//     hands it to the frame's `onSelectStation` (the roster's own two lines, features/widgets/ft/FtWidgets);
//     a double-click works it through the frame's `onCall` with the roster's own arguments (call, grid,
//     the offset it was heard on). Outside an FT frame `onCall` is inert (ftFrame), so it can start a
//     transmission only where the FT frame put it. By keyboard: the arrows move, Enter selects,
//     Shift+Enter works, as in the roster.
//   · A DOUBLE-CLICK WORKS THE CARD ITS FIRST CLICK LANDED ON (useFirstClick): that click opens the
//     callsign card above, which moves this list down, so the second lands one card up, or from the
//     first card on the title bar (where it must not open the board editor either).
//   · NEVER A BLANK BOX: with nothing needed it says so on one line, naming the band.
//   · NO TRANSMIT CONTROL: no Stop TX, no TX enable, no Tx row, no send. Working a station is the one
//     sender, and it is App's handler unchanged.
import { useMemo } from 'react'
import { t } from '../../../i18n'
import { NEED_CHIP } from '../../needVisuals'
import { useSignalHighlights } from '../../signalHighlights'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../../hideCalls'
import { isIgnored } from '../../../txMessages'
import { useWatchMatch, watchColorStyle, type WatchFilter, type WatchSubject } from '../../../watchlist'
import { firstClickRow, useFirstClick } from '../../../useFirstClick'
import { useRovingList } from '../../../useRovingList'
import { useScreenShown } from '../../../components/LiveMeters'
import { PaneCloseButton } from '../../../components/panes/PaneCloseButton'
import { useFtNeeds, useFtRoster } from '../../selfFed/ft'
import { selectStation, useWidgetSelection } from '../selectionBus'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { useFtFrame } from './ftFrame'
import { neededOnBand, type NeededCard } from './neededOnBand'
import { useSignalOrder } from '../../signalOrder'
import { leadSignal, stationSignals } from '../../needSignals'
import './neededBand.css'

const NO_IGNORES: ReadonlySet<string> = new Set()
const NO_CARDS: NeededCard[] = []

/** The cards for the frame's band, from the stores (see the header). The Guided board reads the same cards, so its
 *  "needed first" and this pane never disagree (features/widgets/ft/guided). `shown` false (this pane on a hidden
 *  screen): no cards, and none worked out. */
export function useNeededCards(shown = true): { cards: NeededCard[]; band: string; watchOf: (s: WatchSubject) => WatchFilter | null } | null {
  const r = useFtRoster()
  const needs = useFtNeeds()
  const frame = useFtFrame()
  const { rows } = useSignalHighlights()
  const watchOf = useWatchMatch()
  const hides = useHideCalls()
  const ignored = frame.ignoredCalls ?? NO_IGNORES
  const enabledKey = rows.filter((x) => x.enabled).map((x) => x.id).join(',')
  const cards = useMemo(() => {
    if (!r || !needs) return null
    if (!shown) return NO_CARDS
    const on = new Set(enabledKey.split(','))
    const now = Date.now()
    return neededOnBand({
      stations: r.stations,
      slot: r.slot,
      band: r.band,
      tier: r.tier,
      needByCall: needs.needByCall,
      needAlertsByCall: needs.needAlertsByCall,
      enabled: (s) => on.has(s),
      watched: (s) => watchOf({ call: s.call, entity: s.country, grid: s.grid }) != null,
      putAway: (call) => isIgnored(ignored, call) || isCallHidden(call, hides.entries) || isCallHiddenScoped(call, r.band, hides.scoped, now),
    })
  }, [shown, r, needs, enabledKey, watchOf, ignored, hides.entries, hides.scoped])
  return cards && r ? { cards, band: r.band, watchOf } : null
}

/** The widget (see the header). */
export function NeededBandWidget(_: CockpitWidgetProps) {
  const frame = useFtFrame()
  const { station } = useWidgetSelection()
  const shown = useScreenShown()
  const got = useNeededCards(shown)
  const cards = got?.cards ?? []
  const signalOrder = useSignalOrder()
  const select = (call: string) => {
    selectStation(call)
    frame.onSelectStation?.(call)
  }
  const work = (c: NeededCard) => frame.onCall(c.call, c.grid ?? undefined, undefined, undefined, c.freqHz)
  const firstClick = useFirstClick((call) => cards.find((c) => c.call === call))
  const roving = useRovingList(
    cards.length,
    (i, mods) => {
      const c = cards[i]
      if (!c) return
      if (mods.shift) work(c)
      else select(c.call)
    },
    { shown, keyOf: (i) => cards[i].call },
  )
  if (!got) return null
  const title = t('neededBand.title')
  return (
    <div
      className="needed-band"
      {...firstClick.containerProps}
      onDoubleClick={(e) => {
        const key = (e.target as Element).closest('.nb-card')?.getAttribute('data-first-click')
        const c = firstClick.double(key ?? '')
        if (!c) return
        e.stopPropagation()
        work(c)
      }}
    >
      <div className="panel-header">
        <h2>{title}</h2>
        <span className="count-badge">{t('neededBand.count', { count: cards.length })}</span>
        {frame.onOpenNeeded && (
          <button type="button" className="nb-board" onClick={frame.onOpenNeeded} title={t('neededBand.board.title')}>
            {t('neededBand.board.label')}
          </button>
        )}
        <PaneCloseButton title={title} {...frame.paneClose?.('neededBand')} />
      </div>
      {/* Hidden, the list stays and only its cards go: it is the scroller, and its place is the operator's. */}
      {cards.length === 0 && shown ? (
        <p className="nb-empty">{t('neededBand.empty', { band: got.band })}</p>
      ) : (
        <div className="nb-list" role="listbox" aria-label={t('neededBand.list.aria')} onKeyDown={roving.containerProps.onKeyDown}>
          {cards.map((c, i) => {
            const chip = c.lead ? NEED_CHIP[c.lead] : NEED_CHIP.Wanted
            const rp = roving.rowProps(i)
            const signal = signalOrder ? leadSignal(stationSignals(c.tags, c.watch), signalOrder) : null
            const meta = [c.grid, c.entity, `${c.snr > 0 ? '+' : ''}${c.snr}`].filter(Boolean).join(' · ')
            return (
              <div
                key={c.call}
                {...firstClickRow(c.call)}
                role="option"
                data-signal={signal ?? undefined}
                aria-selected={c.call === station}
                aria-label={t('neededBand.card.aria', { call: c.call, need: chip.label, meta })}
                className={`nb-card need-${chip.cls}${c.call === station ? ' selected' : ''}`}
                tabIndex={rp.tabIndex}
                ref={rp.ref as (el: HTMLDivElement | null) => void}
                onFocus={rp.onFocus}
                onClick={(e) => {
                  if (!firstClick.click(c.call, e.detail)) return
                  roving.setActive(i)
                  select(c.call)
                }}
                title={t('neededBand.card.title', { call: c.call })}
                // #634 — a watched card wears its watch entry's colour (the WATCH chip and the signal bar
                // read `--need-watch`), as the roster does.
                style={c.watch ? watchColorStyle(got.watchOf({ call: c.call, entity: c.entity, grid: c.grid })?.color) : undefined}
              >
                <span className="nb-line">
                  <span className="nb-call">{c.call}</span>
                  <span className={`need-chip need-${chip.cls}`} title={chip.label}>
                    {chip.short}
                  </span>
                </span>
                <span className="nb-meta">{meta}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
