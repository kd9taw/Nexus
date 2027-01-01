// THE SHELL'S NAVIGATION — the areas in the global bar, the sections in its second row, and the mode
// badge. The rail this replaces listed every section in one scrolling column; here the eight areas are
// always on screen and each area's sections are one row, so nothing is reached by scrolling.
//
// What it guarantees:
//   · A SECTION BUTTON DOES WHAT ITS RAIL BUTTON DID. The voice and key cockpits and every
//     non-operating section go through `onSelect`, the digital cockpits through `onDigitalMode`
//     (`openSection`): the same two handlers, each with the argument the rail gave it.
//   · AN AREA BUTTON OPENS A SECTION THE SAME WAY: the one the area was left on (areas.ts
//     `sectionToOpen`), through `openSection`. Pressing the area already on screen does nothing.
//   · AN AREA WITH MORE THAN ONE SECTION ON ALSO OPENS A LIST OF THEM (AreaMenu.tsx: the pointer
//     resting on it, ↓, or a long press), so every section is one move from every screen. The list
//     is made here from what the row is made from, so the two cannot differ.
//   · EVERY SECTION SWITCHED ON IS ONE PRESS FROM ITS AREA, AND ITS AREA IS ALWAYS IN THE BAR. An
//     area with no section switched on is not drawn; Networks, which has no screen in this build, is
//     drawn disabled and says why.
//   · THE ORDER IS THE OPERATOR'S: areas and the sections within one are dragged, saved in the list
//     the rail's order was saved in, and "Reset order" puts both back.
//   · SATELLITES TAKES ITS OWN PLACE IN THE BAR THE MOMENT A SATELLITE IS STARRED (areas.ts says why and
//     when): both navs hear the star, read the areas and the saved order again, and draw the bar with
//     Satellites after Hunt. Until then it is in Hunt's row and list, as it always was.
//   · A RIGHT-CLICK ON ANY OF THESE BUTTONS OPENS ITS SCREEN IN A WINDOW OF ITS OWN, and the screen on show
//     stays (`popOutOn`; the Menu key and Shift+F10 on the button do the same).
//   · A CONTACT LEFT IN A LOG LINE IS MARKED ON THE WAY BACK TO IT (#737): a dot on the tab of the screen that holds it,
//     and on its area's button from another area. The screen on show has none: its own log line says it.
import type { OpMode, Tier } from '../types'
import type { LucideIcon } from 'lucide-react'
import {
  Radio,
  Mic,
  Radar,
  Plane,
  Satellite,
  Target,
  Rss,
  MessageSquare,
  Tent,
  Trees,
  BookOpen,
  Trophy,
  BarChart3,
  Zap,
  Cable,
  CalendarDays,
  ClipboardList,
  Bookmark,
  Settings,
  Type,
  Keyboard,
  Image as ImageIcon,
  MapPin,
  RotateCcw,
  Users,
  MessagesSquare,
  Captions,
  Mail,
} from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Tooltip, TooltipProvider } from '../components/ui/Tooltip'
import { t, type MessageKey } from '../i18n'
import { type FeatureId, type View } from '../features/registry'
import { loadNavOrder, saveNavOrder, resetNavOrder } from '../navOrder'
import { SAT_CHASE_EVENT } from '../features/satChase'
import { contestBadgeName } from '../fdEvent'
import { useShellChrome, type DigitalMode } from '../features/selfFed/shell'
import {
  areaById,
  areaLabel,
  areaOf,
  decodeOrder,
  encodeOrder,
  isCustomOrder,
  moveInOrder,
  orderedAreas,
  orderedSections,
  satellitesOwnArea,
  sectionToOpen,
  syncSatellitesArea,
  type AreaDef,
  type AreaId,
  type ShellOrder,
} from './areas'
import { useLastSections } from './shellPrefs'
import { AreaMenu, useAreaMenus } from './AreaMenu'
import { useWaitingContacts } from '../features/logDraft'
import { isMenuKey } from '../components/CallRowMenu'

// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every button's
// TOOLTIP is prose and lives in the catalog. Its LABEL is prose only where the section is
// named for itself: the mode buttons (FT, Tempo, Phone, CW, RTTY, PSK, JTTY, SSTV, APRS, JS8) and
// the one named for a programme (POTA / SOTA) carry their names verbatim below, because a mode
// name and a programme name are the same letters in every language (`i18n/index.ts`, the
// invariant-token rule). "Contest" is a word, so it is a catalog entry; the contest its tooltip
// names is the sponsor's own name, carried into the entry as a value.

// `View` now lives in the feature registry (features ARE the views); re-export so
// existing imports of it from the navigation keep working.
export type { View }

export type { DigitalMode }

interface DigitalSub {
  mode: DigitalMode
  /** The mode's own name — an invariant token, carried verbatim. */
  label: string
  icon: LucideIcon
  /** Tooltip + accessible name: prose, so a catalog key. */
  titleKey: MessageKey
  /** Whether this sub-item is the active one, given the current view + tier. */
  active: (view: View, tier: Tier) => boolean
}

// One "Digital" button for the weak-signal cockpit (the FT8/FT4 pick lives in
// the top bar's tier pills — Fast · Robust · FT4 · FT8 — separate FT8/FT4 rail
// icons were redundant, operator request) and Tempo for the TempoFast/TempoDeep free-text
// cockpit. The active highlight is view-first so a global view (e.g. Map)
// leaves none of them lit.
const DIGITAL_SUBS: DigitalSub[] = [
  {
    mode: 'digital',
    label: 'FT',
    icon: Radio,
    titleKey: 'nav.digital.ft.title',
    active: (v) => v === 'operate',
  },
  {
    mode: 'tempo',
    label: 'Tempo',
    icon: MessageSquare,
    titleKey: 'nav.digital.tempo.title',
    active: (v) => v === 'chat',
  },
  // RTTY + SSTV are opt-in sections (feature-gated like Phone/CW, on by default) —
  // the render filters them out of the group when disabled.
  {
    mode: 'rtty',
    label: 'RTTY',
    icon: Type,
    titleKey: 'nav.digital.rtty.title',
    active: (v) => v === 'rtty',
  },
  {
    mode: 'psk',
    label: 'PSK',
    icon: Keyboard,
    titleKey: 'nav.digital.psk.title',
    active: (v) => v === 'psk',
  },
  // JTTY, WSJT-X's keyboard mode, beside PSK: the Keyboard section's other modem, with a cockpit
  // of its own. Hidden when switched off in Settings ▸ Features, like RTTY/PSK/SSTV.
  {
    mode: 'jtty',
    label: 'JTTY',
    icon: Captions,
    titleKey: 'nav.digital.jtty.title',
    active: (v) => v === 'jtty',
  },
  {
    mode: 'sstv',
    label: 'SSTV',
    icon: ImageIcon,
    titleKey: 'nav.digital.sstv.title',
    active: (v) => v === 'sstv',
  },
  {
    mode: 'aprs',
    label: 'APRS',
    icon: MapPin,
    titleKey: 'nav.digital.aprs.title',
    active: (v) => v === 'aprs',
  },
  // JS8 shows by default like RTTY/PSK/SSTV/APRS; the filter below hides it only when the
  // operator turns it off in Settings ▸ Features (its DigitalMode doubles as its FeatureId).
  {
    mode: 'js8',
    label: 'JS8',
    icon: MessagesSquare,
    titleKey: 'nav.digital.js8.title',
    active: (v) => v === 'js8',
  },
]

interface Item {
  id: View
  label: string
  icon: LucideIcon
  title: string
}

/**
 * One rail button, with its words looked up when they are READ rather than at import.
 *
 * These are module constants a dozen renders index directly, so resolving at import time
 * would freeze whichever locale loaded this module first and no re-render could move it —
 * the `features/needVisuals.ts` lesson. A getter keeps the record's SHAPE (`.label`,
 * `.title`) and does the lookup at the moment the string is read.
 */
function item(v: { id: View; icon: LucideIcon; labelKey: MessageKey; titleKey: MessageKey }): Item {
  return {
    id: v.id,
    icon: v.icon,
    get label() {
      return t(v.labelKey)
    },
    get title() {
      return t(v.titleKey)
    },
  }
}

// The two non-digital operating cockpits, first in the rail (operator order:
// Phone · CW · Digital group). Both opt-in (gated by `enabled`). Their labels are the
// MODES' own names, so they are carried here rather than in the catalog.
const PHONE: Item = {
  id: 'phone',
  label: 'Phone',
  icon: Mic,
  get title() {
    return t('nav.phone.title')
  },
}
const CW: Item = {
  id: 'cw',
  label: 'CW',
  icon: Zap,
  get title() {
    return t('nav.cw.title')
  },
}

// Everything below the operating group: global situational/logging surfaces + opt-in
// extras (all `core: false`, so they appear only when enabled in Settings ▸ Features).
// `operate` and `chat` are NOT here — they live in the Digital group above as FT8/FT4
// and Tempo. ('qso' stays retired from the nav; the Digital cockpit sequences inline.)
// 'band' (Broadcasts) and 'log' (Field Log) have been removed — deleted sections.
export const ITEMS: Item[] = [
  item({ id: 'connect', icon: Radar, labelKey: 'nav.connect.label', titleKey: 'nav.connect.title' }),
  item({ id: 'needed', icon: Target, labelKey: 'nav.needed.label', titleKey: 'nav.needed.title' }),
  item({ id: 'spots', icon: Rss, labelKey: 'nav.spots.label', titleKey: 'nav.spots.title' }),
  item({ id: 'dxped', icon: Plane, labelKey: 'nav.dxped.label', titleKey: 'nav.dxped.title' }),
  item({ id: 'sats', icon: Satellite, labelKey: 'nav.sats.label', titleKey: 'nav.sats.title' }),
  item({ id: 'logbook', icon: BookOpen, labelKey: 'nav.logbook.label', titleKey: 'nav.logbook.title' }),
  item({ id: 'awards', icon: Trophy, labelKey: 'nav.awards.label', titleKey: 'nav.awards.title' }),
  item({ id: 'stats', icon: BarChart3, labelKey: 'nav.stats.label', titleKey: 'nav.stats.title' }),
  item({ id: 'mail', icon: Mail, labelKey: 'nav.mail.label', titleKey: 'nav.mail.title' }),
  // The contest screen, whichever contest is picked. Its tooltip names that contest, which only
  // the render knows (`titleOf` below); this title is what shows before the settings arrive.
  {
    id: 'fieldDay',
    icon: Tent,
    get label() {
      return t('nav.fieldDay.label')
    },
    get title() {
      return t('nav.fieldDay.label')
    },
  },
  // The two programmes' own names — tokens, not prose.
  {
    id: 'pota',
    label: 'POTA/SOTA',
    icon: Trees,
    get title() {
      return t('nav.pota.title')
    },
  },
  item({ id: 'memories', icon: Bookmark, labelKey: 'nav.memories.label', titleKey: 'nav.memories.title' }),
  item({ id: 'program', icon: Cable, labelKey: 'nav.program.label', titleKey: 'nav.program.title' }),
  item({ id: 'card', icon: ClipboardList, labelKey: 'nav.card.label', titleKey: 'nav.card.title' }),
  item({ id: 'calendar', icon: CalendarDays, labelKey: 'nav.calendar.label', titleKey: 'nav.calendar.title' }),
]

// Roam is no longer a rail section — it lives INSIDE the Tempo cockpit
// (header chip + settings panel), per operator request.

// The operating-mode badge. `QSO` is a Q-code, and Contest mode reads the running contest's short
// form, the one the Contest screen's header shows, in the badge's capitals (`FIELD DAY`, `NYQP`;
// `contestBadgeName` has the VHF contests' shorter ones): the sponsor's own name, invariant, so only
// the conversational mode's word resolves from the catalog. A contest the picker does not list reads
// its rules-file id, as that header does. With the contest switch on and the station in plain QSO
// mode (a contest worked with standard FT8 messages, before S&P or Run starts) it names the picked
// contest the same way, not `QSO`: an operator read `QSO` there and did not know a contest was on.
function modeLabel(mode: OpMode, runningContest: string | undefined, contestOn: string | undefined): string {
  if (mode === 'chat') return t('nav.mode.chat')
  if (mode === 'qso') return contestOn === undefined ? 'QSO' : contestBadgeName(contestOn || 'arrlfd').toUpperCase()
  return contestBadgeName(runningContest || 'arrlfd').toUpperCase()
}


/** The digital cockpits, by the argument App's digital-mode handler opens each with. Every other
 *  section opens through `onSelect`. */
const DIGITAL_OF: Partial<Record<View, DigitalMode>> = {
  operate: 'digital',
  chat: 'tempo',
  rtty: 'rtty',
  psk: 'psk',
  jtty: 'jtty',
  sstv: 'sstv',
  aprs: 'aprs',
  js8: 'js8',
}

/** Open a section: the handler its rail button called, with the argument the rail gave it. */
export function openSection(
  nav: { onSelect: (v: View) => void; onDigitalMode: (m: DigitalMode) => void },
  view: View,
): void {
  const digital = DIGITAL_OF[view]
  if (digital) nav.onDigitalMode(digital)
  else nav.onSelect(view)
}

/** A section's button words: its label, and its tooltip and accessible name (the rail's own). */
export function sectionWords(view: View, contest?: string): { label: string; title: string } {
  if (view === 'phone') return PHONE
  if (view === 'cw') return CW
  const digital = DIGITAL_OF[view]
  if (digital) {
    const sub = DIGITAL_SUBS.find((d) => d.mode === digital)!
    return { label: sub.label, title: t(sub.titleKey) }
  }
  // One word for the gear: tooltip, accessible name and visible label are the same claim.
  if (view === 'settings') return { label: t('nav.settings.label'), title: t('nav.settings.label') }
  const it = ITEMS.find((i) => i.id === view)!
  // The Contest section's tooltip names the picked contest.
  return { label: it.label, title: view === 'fieldDay' && contest ? t('nav.fieldDay.title', { contest }) : it.title }
}

// ── a screen in a window of its own ──────────────────────────────────────────────────────────────
type PopOutProps = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onContextMenu' | 'onKeyDown'>
/** A RIGHT-CLICK ON A SCREEN'S BUTTON OPENS THE SCREEN IN A WINDOW OF ITS OWN, and so do the Menu key and Shift+F10 on
 *  it; the screen on show stays (features/popOutScreens has the rest: a screen with no window says so). `before` runs
 *  as it opens. No menu is drawn, so nothing is laid over a stop control. */
export function popOutOn(onPopOut: ((view: View, screen: string) => void) | undefined, view: View | null, before?: () => void): PopOutProps {
  if (!onPopOut || !view) return {}
  const open = () => {
    before?.()
    onPopOut(view, sectionWords(view).label)
  }
  return {
    onContextMenu: (e) => {
      e.preventDefault()
      open()
    },
    onKeyDown: (e) => {
      if (!isMenuKey(e)) return
      e.preventDefault()
      open()
    },
  }
}

// ── the contacts waiting in a log line ───────────────────────────────────────────────────────────
/** The screens whose log line keeps its contact while they are away, and the key each keeps it under (`LogEntry` `draft`). */
const KEEPS_CONTACT: Partial<Record<View, string>> = { phone: 'phone', cw: 'cw', sats: 'sats' }
/** What a dot says for these screens: each contact waiting there, or null for none. A band change while the operator was
 *  away sets Phone's and CW's line aside on the way back (LogEntry `clearCallOnBandChange`; Satellites has no such rule),
 *  so that contact is no longer the one waiting in the line. Nothing waits while a contest runs: its log line takes no
 *  kept contact up (`LogEntry`, the draft effect). */
function useWaitingWords(): (views: readonly View[]) => string | null {
  const contacts = useWaitingContacts()
  const snap = useShellChrome()?.now.snap
  const tick = snap?.bandChangeTick
  return (views) => {
    if (snap?.fieldDay != null) return null
    const words = views.flatMap((view) => {
      const w = contacts.get(KEEPS_CONTACT[view] ?? '')
      if (!w || (view !== 'sats' && w.bandChangeTick != null && tick != null && w.bandChangeTick !== tick)) return []
      const { label } = sectionWords(view)
      return w.startedUnix == null
        ? t('frame.waiting.plain', { call: w.call, screen: label })
        : t('frame.waiting.started', { call: w.call, screen: label, time: new Date(w.startedUnix * 1000).toISOString().slice(11, 16) })
    })
    return words.length ? words.join(' · ') : null
  }
}
/** `titled`: for a button with no tooltip of its own to carry the words. */
function WaitingDot({ words, titled }: { words: string; titled?: boolean }) {
  return <span className="shell-waiting-dot" role="img" aria-label={words} title={titled ? words : undefined} />
}

// ── the order, shared by the bar's areas and the row's sections ──────────────────────────────────
// One value for the window, read from the saved list on first use (module state + listeners, the
// codebase's store pattern): the two navs are separate components and must never disagree.
let order: ShellOrder | null = null
const orderListeners = new Set<() => void>()
const readOrder = (): ShellOrder => (order ??= decodeOrder(loadNavOrder()))
function writeOrder(next: ShellOrder | null): void {
  if (next) saveNavOrder(encodeOrder(next))
  else resetNavOrder()
  order = next ? next : null
  for (const l of [...orderListeners]) l()
}
function useShellOrder(): ShellOrder {
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    orderListeners.add(l)
    return () => {
      orderListeners.delete(l)
    }
  }, [])
  return readOrder()
}

/** Whether Satellites is an area of its own, kept current: a star set anywhere in the window is heard
 *  here. When it has just become one, the saved order is read again against the new areas (a section's
 *  order belongs to the area it stands in) and every nav is redrawn. */
export function useSatellitesArea(): boolean {
  const [own, setOwn] = useState(satellitesOwnArea)
  useEffect(() => {
    const onStar = () => {
      if (syncSatellitesArea()) {
        order = null
        for (const l of [...orderListeners]) l()
      }
      setOwn(satellitesOwnArea())
    }
    // A star set between the first draw and this effect.
    onStar()
    window.addEventListener(SAT_CHASE_EVENT, onStar)
    return () => window.removeEventListener(SAT_CHASE_EVENT, onStar)
  }, [])
  return own
}
/** Tests: the order is read from storage again (src/test-setup.ts runs these between tests). */
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  order = null
})

/** Drag-to-reorder for one list of buttons. The drag SOURCE is the button itself: a button inside a
 *  `draggable` ancestor swallows the press, so the ancestor's drag never starts. */
function useDragOrder(ids: string[], onMove: (next: string[]) => void) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const end = () => {
    setDragId(null)
    setOverId(null)
  }
  const props = (id: string): ButtonHTMLAttributes<HTMLButtonElement> => ({
    draggable: true,
    onDragStart: (e) => {
      setDragId(id)
      e.dataTransfer.effectAllowed = 'move'
      // Required by some engines (and harmless elsewhere) for the drag to begin.
      e.dataTransfer.setData('text/plain', id)
    },
    onDragOver: (e) => {
      // Only a button of THIS list takes the drop: an area is not dropped among sections.
      if (dragId && dragId !== id && ids.includes(dragId)) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOverId(id)
      }
    },
    onDragLeave: () => setOverId((o) => (o === id ? null : o)),
    onDrop: (e) => {
      e.preventDefault()
      if (dragId && ids.includes(dragId)) onMove(moveInOrder(ids, dragId, id))
      end()
    },
    onDragEnd: end,
  })
  const cls = (id: string) => `${dragId === id ? ' dragging' : ''}${overId === id ? ' dragover' : ''}`
  return { props, cls }
}

/** THE AREAS, in the global bar. */
export function AreaNav() {
  const c = useShellChrome()
  useSatellitesArea()
  const saved = useShellOrder()
  const last = useLastSections(c?.view)
  const areas = orderedAreas(saved)
  const drag = useDragOrder(
    areas.map((a) => a.id),
    (next) => writeOrder({ ...saved, areas: next }),
  )
  const menus = useAreaMenus()
  const menuId = useId()
  const buttons = useRef(new Map<AreaId, HTMLButtonElement>())
  const waitingWords = useWaitingWords()
  if (!c) return null
  const isOn = (v: View) => c.enabled[v as FeatureId] !== false
  const here = areaOf(c.view)
  const openArea = menus.open ? areas.find((a) => a.id === menus.open!.area) : undefined
  const openItems = openArea ? orderedSections(openArea, saved).filter(isOn) : []
  // THE TABS' DESCRIPTIONS OPEN BELOW THEM AND LET THE POINTER THROUGH (#627): opened to the side, one covered the
  // tab beside it, and a tooltip that stays open under the pointer caught the move to that tab.
  return (
    <TooltipProvider passThrough>
      <nav className="shell-areas" aria-label={t('frame.areas.aria')}>
        {areas.map((area) => {
          const target = sectionToOpen(area, saved, last, isOn)
          // Nothing in it is on: greyed in its place if it holds one, else it has nowhere to go and is not drawn.
          const reserved = target == null && area.holdsPlace === true
          if (!reserved && target == null) return null
          const active = area.id === here
          const label = areaLabel(area)
          // An area of one screen IS that screen's button, so it keeps the name the rail gave it. Where the area's
          // word is not the screen's (Networks, whose one screen so far is Mail), the area's word stays its name and
          // the tooltip leads with it, so the name says what the bar shows.
          const words = area.sections.length === 1 && !reserved ? sectionWords(area.sections[0], c.contest) : undefined
          const named = words?.label === label
          const on = orderedSections(area, saved).filter(isOn)
          const waiting = active ? null : (waitingWords(on) ?? (area.id === 'settings' ? c.pluggedIn : null))
          const alone = words && (named ? words.title : `${label} — ${words.title}`)
          const single = alone && waiting ? `${alone} — ${waiting}` : alone
          // More than one section to choose from: the area opens their list (AreaMenu.tsx).
          const hasMenu = on.length > 1
          const title = reserved ? t('frame.networks.soon') : (single ?? `${label} — ${on.map((v) => sectionWords(v).label).join(' · ')}`)
          const dragProps = drag.props(area.id)
          const isOpen = menus.open?.area === area.id
          const trigger = hasMenu ? menus.trigger(area.id) : undefined
          // The window of the screen a press on it opens: for the area on show, the screen on show.
          const popOut = popOutOn(c.onPopOut, target, menus.close)
          const button = (
            <button
              key={area.id}
              type="button"
              {...dragProps}
              {...trigger}
              onContextMenu={(e) => {
                // A finger held on an area with a list opens the list, and its right-click event is that press's.
                if (hasMenu && ((e.nativeEvent as PointerEvent).pointerType === 'touch' || menus.longPressed())) e.preventDefault()
                else popOut.onContextMenu?.(e)
              }}
              onKeyDown={(e) => {
                trigger?.onKeyDown?.(e)
                popOut.onKeyDown?.(e)
              }}
              // A drag is not a rest: the list is put away as the drag begins.
              onDragStart={(e) => {
                menus.close()
                dragProps.onDragStart?.(e)
              }}
              ref={(el) => {
                if (el) buttons.current.set(area.id, el)
                else buttons.current.delete(area.id)
              }}
              className={`shell-area${active ? ' active' : ''}${reserved ? ' reserved' : ''}${drag.cls(area.id)}`}
              data-area={area.id}
              aria-current={active ? 'page' : undefined}
              aria-label={named ? single : undefined}
              aria-haspopup={hasMenu ? 'menu' : undefined}
              aria-expanded={isOpen || undefined}
              aria-controls={isOpen ? menuId : undefined}
              // Greyed in place: it keeps its name and its place, takes the keyboard, and says why.
              aria-disabled={reserved || undefined}
              title={reserved ? title : undefined}
              onClick={() => {
                // The tap that ends a long press opened the list; it is not a press on the area.
                if (hasMenu && menus.takeClick()) return
                menus.close()
                if (!active && target) openSection(c, target)
              }}
            >
              {area.id === 'settings' && <Settings size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="shell-area-label">{label}</span>
              {waiting && <WaitingDot words={waiting} titled={hasMenu} />}
            </button>
          )
          // An area with a list needs no tooltip naming its sections: the list is them.
          return hasMenu ? (
            button
          ) : (
            <Tooltip key={area.id} side="bottom" content={title}>
              {button}
            </Tooltip>
          )
        })}
        {menus.open && openArea && openItems.length > 1 && (
          <AreaMenu
            key={openArea.id}
            id={menuId}
            label={t('frame.sections.aria', { area: areaLabel(openArea) })}
            items={openItems.map((view) => ({ view, ...sectionWords(view, c.contest) }))}
            current={c.view}
            last={sectionToOpen(openArea, saved, last, isOn)}
            how={menus.open.how}
            anchor={buttons.current.get(openArea.id) ?? null}
            onGo={(view) => openSection(c, view)}
            popOutOn={(view, before) => popOutOn(c.onPopOut, view, before)}
            onClose={menus.close}
            onPointerEnter={menus.keep}
            onPointerLeave={menus.leave}
          />
        )}
      </nav>
    </TooltipProvider>
  )
}

/** THE SECTIONS of the area on screen, in the second row. An area of one screen lists nothing: its
 *  button in the bar is the screen.
 *
 *  `over`: what stands over the sections' box while a board is edited (the edit bar). THE BOX IS THE SAME BOX: the
 *  tabs stay in it, unseen and out of the tab order, so the row keeps its lines and its height and the transmit strip
 *  under it does not move when edit mode begins or ends. */
export function SectionNav({ over }: { over?: ReactNode }) {
  const c = useShellChrome()
  useSatellitesArea()
  const saved = useShellOrder()
  const area: AreaDef | null = c ? areaById(areaOf(c.view)) : null
  const sections = area && area.sections.length > 1 ? orderedSections(area, saved) : []
  const waitingWords = useWaitingWords()
  const drag = useDragOrder(sections, (next) => {
    if (area) writeOrder({ ...saved, sections: { ...saved.sections, [area.id as AreaId]: next } })
  })
  if (!c || !area) return null
  const isOn = (v: View) => c.enabled[v as FeatureId] !== false
  const clubBoardOn = c.fdActive && c.onClubBoard != null
  // Under the edit bar a tab keeps its box and is otherwise not there: unseen, unfocusable, not announced.
  const unseen = over ? { tabIndex: -1, 'aria-hidden': true, disabled: true, style: { visibility: 'hidden' as const } } : {}
  // Below the tab and letting the pointer through, as the areas' (AreaNav).
  return (
    <TooltipProvider passThrough>
      <nav className="shell-sections" data-fit-content="" aria-label={t('frame.sections.aria', { area: areaLabel(area) })} data-editing={over ? '' : undefined}>
        {sections.filter(isOn).map((view) => {
          const { label, title: name } = sectionWords(view, c.contest)
          const active = view === c.view
          const waiting = active ? null : waitingWords([view])
          const title = waiting ? `${name} — ${waiting}` : name
          return (
            <Fragment key={view}>
              <Tooltip side="bottom" content={title}>
                <button
                  type="button"
                  {...drag.props(view)}
                  className={`shell-section${active ? ' active' : ''}${drag.cls(view)}`}
                  data-section={view}
                  aria-current={active ? 'page' : undefined}
                  aria-label={title}
                  onClick={() => openSection(c, view)}
                  {...popOutOn(c.onPopOut, view)}
                  {...unseen}
                >
                  {label}
                  {waiting && <WaitingDot words={waiting} />}
                </button>
              </Tooltip>
              {/* The club band board, straight to its own window. It rides WITH the Contest
                  section (including through a drag-reorder) because that is the only place an
                  operator looks for it, and it follows the Field Day master switch, never club
                  sync: gated on sync, an operator who had not already turned sync on had no way to
                  learn the board was there.
                  GREYED IN PLACE with the master switch off, never absent: it keeps its place in
                  the row and says what turns it on. A button that came and went with the switch
                  re-flowed the row on a narrow window, and the row's Stop TX moved a line while
                  the operator was on the very screen that holds the switch. */}
              {view === 'fieldDay' && (
                <Tooltip side="bottom" content={clubBoardOn ? t('nav.fdClub.title') : t('frame.clubBoard.off')}>
                  <button
                    type="button"
                    className={`shell-section shell-section-window${clubBoardOn ? '' : ' unavailable'}`}
                    aria-label={clubBoardOn ? t('nav.fdClub.title') : t('frame.clubBoard.off')}
                    aria-disabled={!clubBoardOn || undefined}
                    onClick={() => {
                      if (clubBoardOn) c.onClubBoard?.()
                    }}
                    {...unseen}
                  >
                    <Users size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('nav.fdClub.label')}
                  </button>
                </Tooltip>
              )}
            </Fragment>
          )
        })}
        {isCustomOrder(saved) && (
          <button type="button" className="shell-order-reset" title={t('nav.order.reset.title')} onClick={() => writeOrder(null)} {...unseen}>
            <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>{t('nav.order.reset.label')}</span>
          </button>
        )}
        {over}
      </nav>
    </TooltipProvider>
  )
}

/** The operating-mode badge, in the global bar. */
export function ModeBadge() {
  const c = useShellChrome()
  if (!c) return null
  return (
    <span className="mode-current" title={t('nav.mode.title')}>
      <span className="mode-current-dot" aria-hidden="true" />
      {modeLabel(c.mode, c.runningContest, c.contestOn)}
    </span>
  )
}
