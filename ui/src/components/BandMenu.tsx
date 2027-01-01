// THE BAND MENU — the band dropdown as a Nexus menu, every band carrying its opening.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Band names, channel labels, dial
// frequencies and the HF/VHF/UHF group names are invariant tokens handed in by the caller; the
// condition word is the backend's `BandModeled` enum (see `dualStateLabel`) or a catalog string.
//
// WHY A MENU AND NOT THE SYSTEM <select>. A native popup is drawn by the OS — on Linux as a
// separate GTK toplevel that never sees the app's CSS (#169) — so it cannot carry a coloured dot
// and it looks different on each platform. Radix DropdownMenu is portaled, re-applies the
// operator's zoom (the `Menu.tsx` pattern), and gives roving keyboard focus, typeahead and
// `menuitemradio` + `aria-checked` semantics for free.
//
// WHAT EACH ROW SAYS. The band, then a dot AND a word for its condition from `bandConditions.ts`
// — the same cell the Band conditions strip draws. A dot alone would be a colour-only signal; the
// word is what makes it readable to a colour-blind operator and to a screen reader.
//
// MY BANDS (#588). A row whose band the station has hidden (features/myBands) is left out; the
// checked row and the rows of the band the radio is on never are. A menu left with no row says
// "All bands hidden" and offers Show all bands as its one item.
//
// STRAIGHT BELOW ITS BUTTON, ON EVERY SCREEN (`overStops`): the band menu may be drawn over Stop TX while it is open, by
// the operator's ruling (ui/MenuParts.tsx, its header); Esc or a press outside closes it. A list longer than the room
// under its button scrolls inside itself. Radix would open it above the button instead where there is more room there
// (a radio line moved low on its board), so the list is capped to the room below as it opens; only where less than
// about two rows would be left (`LEAST_PX`) is Radix's choice kept: above the button, with all the height there.
//
// A list that has to scroll opens with its ticked row in sight (`bringTickedIntoSight`): its own scrollTop alone moves.
//
// A PRESS ON A HEADING, THE NOTE OR A GAP CLOSES THE LIST and picks nothing. The list may stand over Stop TX, and a press
// aimed there that lands between the rows would otherwise do nothing, however often: now the next one reaches Stop TX.
// For the same reason the list draws NO SCROLL BAR (styles.css, `.band-menu`): a press on one reaches no handler here.
//
// CHANNELS UNDER A BAND (`BandMenuItem.channels`, RADEV2's on Phone): rows of their own, set in. The one the dial is on is
// ticked beside its band. A row that cannot be picked says why in its own words, not in a tooltip, which a row without
// pointer events has none of; a press on it closes the list like one between the rows, for the reason above.
//
// Nothing on this surface keys, unkeys or stops a transmission: a pick is a band QSY exactly as
// the select it replaces sent (BandPicker → `pickBand`, FrequencyControl → `onSet`).
import * as RM from '@radix-ui/react-dropdown-menu'
import { MenuContent, MenuRoot } from './ui/MenuParts'
import { Fragment, useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useBandConditions } from '../bandConditions'
import { showAllBands, useMyBands } from '../features/myBands'
import { pushToast } from '../toast'
import { t } from '../i18n'

export interface BandMenuItem {
  /** The value handed back on pick (a band id or a channel key). */
  value: string
  label: ReactNode
  /** The band whose condition this row shows ('20m', '6m'). */
  conditionBand: string
  /** Optional group heading (HF/VHF/UHF) — consecutive items with the same group share one. */
  group?: string
  title?: string
  channels?: BandMenuChannel[]
}

export interface BandMenuChannel {
  /** The dial, as the row's name. */
  label: string
  /** Why it cannot be picked, or what to know before. */
  words?: string
  title: string
  ticked: boolean
  disabled: boolean
  onPick: () => void
}

interface Props {
  items: BandMenuItem[]
  /** The checked item's value, or null when the dial matches none. */
  value: string | null
  onPick: (value: string) => void
  disabled?: boolean
  triggerLabel: ReactNode
  triggerClassName: string
  triggerStyle?: CSSProperties
  ariaLabel: string
  title?: string
  /** A line at the top of the menu, above the channels (what "(custom)" means). */
  note?: string
}

/** The menu's gap to its button, and its distance from the window's edge. */
const GAP_PX = 4
const EDGE_PX = 8
/** The shortest list worth opening below the button: about two rows. */
const LEAST_PX = 72

/** Scrolls the list that holds `body` to its ticked row (the channel under its band), once: the first time it is shorter than its rows (Radix sizes it
 *  after it mounts). Returns the cleanup. */
function bringTickedIntoSight(body: HTMLElement): () => void {
  const list = body.parentElement
  if (!list || typeof ResizeObserver === 'undefined') return () => {}
  const sized = new ResizeObserver(() => {
    if (list.scrollHeight <= list.clientHeight) return
    sized.disconnect()
    const ticked = list.querySelectorAll('[aria-checked="true"]')
    const past = (ticked[ticked.length - 1]?.getBoundingClientRect().bottom ?? 0) - list.getBoundingClientRect().bottom
    if (past > 0) list.scrollTop += past + GAP_PX
  })
  sized.observe(list)
  return () => sized.disconnect()
}

export function BandMenu({ items, value, onPick, disabled = false, triggerLabel, triggerClassName, triggerStyle, ariaLabel, title, note }: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  /** The room under the button as the menu opened, in window px; null where it is too little to open there. */
  const [room, setRoom] = useState<number | null>(null)
  const onOpenChange = (next: boolean) => {
    if (next && trigger.current) {
      const below = window.innerHeight - trigger.current.getBoundingClientRect().bottom - GAP_PX - EDGE_PX
      setRoom(below < LEAST_PX ? null : Math.floor(below))
    }
    setOpen(next)
  }
  const unwatch = useRef<(() => void) | null>(null)
  const bodyRef = useCallback((body: HTMLDivElement | null) => {
    unwatch.current?.()
    unwatch.current = body && bringTickedIntoSight(body)
  }, [])
  const condition = useBandConditions()
  const my = useMyBands()

  const groups: { group?: string; items: BandMenuItem[] }[] = []
  for (const it of items) {
    if (it.value !== value && !my.shows(it.conditionBand)) continue
    const last = groups[groups.length - 1]
    if (last && last.group === it.group) last.items.push(it)
    else groups.push({ group: it.group, items: [it] })
  }

  return (
    <MenuRoot open={open && !disabled} onOpenChange={onOpenChange}>
      <RM.Trigger asChild disabled={disabled}>
        <button ref={trigger} type="button" className={`band-menu-trigger ${triggerClassName}`} style={triggerStyle} aria-label={ariaLabel} title={title} disabled={disabled}>
          <span className="band-menu-value">{triggerLabel}</span>
          <span className="band-menu-caret" aria-hidden="true" />
        </button>
      </RM.Trigger>
      <RM.Portal>
        <MenuContent
          className="ui-menu band-menu"
          align="start"
          sideOffset={GAP_PX}
          collisionPadding={EDGE_PX}
          overStops
          style={room == null ? undefined : ({ '--menu-room': `${room}px` } as CSSProperties)}
          onClick={(e) => {
            if (!(e.target as Element).closest('[role^="menuitem"]:not([data-disabled])')) setOpen(false)
          }}
        >
          {/* The portal escapes `.app`'s zoom; re-apply it (Menu.tsx / Tooltip.tsx). */}
          <div ref={bodyRef} style={{ zoom: 'var(--ui-zoom, 1)' }}>
            {note && <RM.Label className="band-menu-note">{note}</RM.Label>}
            {groups.length === 0 && items.length > 0 && (
              <>
                <RM.Label className="band-menu-note">{t('myBands.allHidden')}</RM.Label>
                <RM.Item className="ui-menu-item" onSelect={() => void showAllBands().catch(() => pushToast(t('settings.save.failed'), 'error'))}>
                  {t('myBands.menu.showAll')}
                </RM.Item>
              </>
            )}
            <RM.RadioGroup value={value ?? ''}>
              {groups.map((g, gi) => (
                <Fragment key={`${g.group ?? ''}-${gi}`}>
                  {g.group && <RM.Label className="band-menu-group">{g.group}</RM.Label>}
                  {g.items.map((it) => {
                    const c = condition(it.conditionBand)
                    const row = (
                      <RM.RadioItem
                        key={it.value}
                        value={it.value}
                        className="ui-menu-item band-menu-item"
                        data-condition={c.state}
                        title={it.title ? `${it.title}\n${c.title}` : c.title}
                        onSelect={() => onPick(it.value)}
                      >
                        <span className="band-menu-label">{it.label}</span>
                        <span className="band-menu-cond">
                          <span className="band-menu-dot" style={c.color ? { background: c.color } : undefined} aria-hidden="true" />
                          {c.word}
                        </span>
                      </RM.RadioItem>
                    )
                    if (!it.channels?.length) return row
                    return (
                      <Fragment key={it.value}>
                        {row}
                        <RM.RadioGroup value={it.channels.find((ch) => ch.ticked)?.label ?? ''}>
                          {it.channels.map((ch) => (
                            <RM.RadioItem key={ch.label} value={ch.label} className="ui-menu-item band-menu-item band-menu-channel" disabled={ch.disabled} title={ch.title} onSelect={ch.onPick}>
                              <span className="band-menu-label">{ch.label}</span>
                              {ch.words && <span className="band-menu-words">{ch.words}</span>}
                            </RM.RadioItem>
                          ))}
                        </RM.RadioGroup>
                      </Fragment>
                    )
                  })}
                </Fragment>
              ))}
            </RM.RadioGroup>
          </div>
        </MenuContent>
      </RM.Portal>
    </MenuRoot>
  )
}
