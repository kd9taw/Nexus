// THE SPACE-WEATHER CHIP STACK — one column at the map's top-left, beside the Layers panel, on the
// 2-D map and the 3-D globe alike: the replay bar or the flare chip, the proton chip, the aurora
// chip, then NOAA's storm-watch chip (`.wx-chip-stack` in styles.css places it).
//
// On a narrow map (narrower than the Layers panel and the Conditions rail side by side, the 1024
// floor) a big-event day can put four chips over most of the map cell. There the stack shows the
// first two (the replay bar, when there is one, is always first: a replay is never mistaken for now)
// and one "+N more" chip for the rest. That chip opens every chip it stands for, whole, in a list
// (a portaled ui/Dialog: focus trap, Escape, the keyboard back on the chip when it closes). When
// everything fits there is no "+N more" chip, and a wide map shows every chip as before.
//
// The storm-watch chip decides for itself whether it has something to say, so the stack reads the
// same text (`useArrivalChipText`) to count it, and draws it from that text.
//
// EVERY CARD CAN BE CLOSED (the X on it), the replay bar and the simulated flare excepted: they are not the sky's, and
// each has its own way out. The closed ones are one small button under the cards, with their count, and a
// press brings them back. When a closed card comes back by itself: features/wxCardsClosed. The button is in the stack,
// so it stands where the cards stand, clear of the Layers panel and of everything else on the map.

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Sun, X } from 'lucide-react'
import { t } from '../../i18n'
import { Dialog } from '../ui/Dialog'
import { useFocusReturn } from '../../focusReturn'
import { ARRIVAL_OUTLOOK, useFeed } from '../../features/connectFeeds'
import { closeCard, isClosed, noteCards, reopenCards, useCloses, type CardNow, type WxCard } from '../../features/wxCardsClosed'
import { ArrivalChipView, useArrivalChipText } from './ArrivalChip'

/** The chips a narrow map shows before the rest go behind "+N more" (the plan's "at most two"). */
export const WX_STACK_NARROW_SHOWN = 2

export interface WxChip {
  key: string
  node: ReactNode
  /** What the card shows, for a card that can be closed. */
  now?: CardNow
}

const cardName = (card: WxCard): string =>
  card === 'flare' ? t('map.wx.card.flare') : card === 'pca' ? t('map.wx.card.pca') : card === 'aurora' ? t('map.wx.card.aurora') : t('map.wx.card.watch')

export function WxChipStack({
  compact,
  chips,
}: {
  /** The map is narrower than the Layers panel and the Conditions rail side by side. */
  compact: boolean
  /** In stack order; `false`/`null` for a chip that is not showing. */
  chips: Array<WxChip | false | null | undefined>
}) {
  const arrival = useArrivalChipText()
  const outlook = useFeed(ARRIVAL_OUTLOOK).value
  const closes = useCloses()
  const [open, setOpen] = useState(false)

  type Item = { key: string; now?: CardNow; render: (inList: boolean) => ReactNode }
  const all: Item[] = chips.filter((c): c is WxChip => !!c).map((c) => ({ key: c.key, now: c.now, render: () => c.node }))
  if (arrival) {
    const w = outlook?.watch
    all.push({
      key: 'arrival',
      now: { card: 'watch', watch: w ? { id: `${w.code} ${w.serial}`, g: w.maxG } : null, arrivedAt: outlook?.l1?.jump?.at ?? null },
      render: (inList) => <ArrivalChipView text={arrival} compact={compact && !inList} />,
    })
  }
  const live = all.flatMap((it) => (it.now ? [it.now] : []))
  const closed = live.filter((c) => isClosed(c, closes, Date.now() / 1000)).map((c) => c.card)
  const items = all.filter((it) => !it.now || !closed.includes(it.now.card))
  useEffect(() => noteCards(live))

  // The keyboard goes with the card: from the X to the button that brings it back, and from there to the first card.
  const stackRef = useRef<HTMLDivElement>(null)
  const focusNext = useRef<string | null>(null)
  useEffect(() => {
    if (!focusNext.current) return
    stackRef.current?.querySelector<HTMLElement>(focusNext.current)?.focus({ preventScroll: true })
    focusNext.current = null
  })

  const shown = compact ? items.slice(0, WX_STACK_NARROW_SHOWN) : items
  const hidden = compact ? items.slice(WX_STACK_NARROW_SHOWN) : []
  // The list closes for good when the last chip it held goes (it does not spring open again with
  // the next one).
  if (open && hidden.length === 0) setOpen(false)
  const listOpen = open && hidden.length > 0
  const returnFocus = useFocusReturn(listOpen)

  const draw = (it: Item, inList: boolean) => {
    const { now } = it
    if (!now) return <Fragment key={it.key}>{it.render(inList)}</Fragment>
    return (
      <div className="wx-card" key={it.key}>
        {it.render(inList)}
        <button
          type="button"
          className="wx-card-x"
          aria-label={t('map.wx.close.aria', { card: cardName(now.card) })}
          title={t('map.wx.close.title')}
          onClick={() => {
            // In the list, the dialog keeps the keyboard; the last card in it takes the list away too.
            if (!inList) focusNext.current = '.wx-closed'
            closeCard(now)
          }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    )
  }

  const closedNames = closed.map(cardName).join(', ')
  return (
    <div className={items.length > 0 ? 'wx-chip-stack' : 'wx-chip-stack all-closed'} ref={stackRef}>
      {/* The cards scroll in here on a map too low for them; the button for the closed ones stays in sight under them. */}
      {items.length > 0 && (
        <div className="wx-chip-cards">
          {shown.map((it) => draw(it, false))}
          {hidden.length > 0 && (
            <button
              type="button"
              className="wx-chip-more"
              aria-haspopup="dialog"
              aria-expanded={listOpen}
              aria-label={t('map.wx.more.aria', { n: hidden.length })}
              onClick={(e) => {
                // WebKit (the macOS window) does not focus a button on click, so the list would not
                // know where to give the keyboard back: put it on the chip first.
                e.currentTarget.focus({ preventScroll: true })
                setOpen(true)
              }}
            >
              {t('map.wx.more', { n: hidden.length })}
            </button>
          )}
        </div>
      )}
      {closed.length > 0 && (
        <button
          type="button"
          className="wx-closed"
          aria-label={t('map.wx.closed.aria', { n: closed.length, cards: closedNames })}
          title={t('map.wx.closed.title', { cards: closedNames })}
          onClick={() => {
            focusNext.current = '.wx-card-x'
            reopenCards(closed)
          }}
        >
          <Sun size={14} aria-hidden="true" />
          {closed.length}
        </button>
      )}
      <Dialog
        open={listOpen}
        onOpenChange={setOpen}
        title={t('map.wx.more.title')}
        className="wx-more-dialog"
        onCloseAutoFocus={(e) => {
          // Its last card closed: the "+N more" chip that opened it is gone, and the closed cards' button has them.
          const button = hidden.length === 0 ? stackRef.current?.querySelector<HTMLElement>('.wx-closed') : null
          if (!button) return returnFocus(e)
          e.preventDefault()
          button.focus({ preventScroll: true })
        }}
      >
        <div className="wx-more-list">
          {hidden.map((it) => draw(it, true))}
        </div>
      </Dialog>
    </div>
  )
}
