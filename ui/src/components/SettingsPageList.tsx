// Settings' list of pages, down the side: the registry's four groups, each page one row.
//
// FOLDS. Modes is one line, naming its pages, until the operator is on one of them or opens it; it shuts again when they
// leave, unless they opened it. Where the list is taller than its place, Log and network and Nexus fold the same way
// while the operator is elsewhere, so no page is scrolled away unseen: a row is in sight, or its name is on its fold's
// line. My station never folds.
//
// A shut fold's rows stay on the page, `hidden`. The arrow keys walk all of them: a page opened by key opens its fold.
import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t, type MessageKey } from '../i18n'
import { tabById, type SettingsTabGroup, type SettingsTabId } from '../settings/registry'
import { StationHealthContext } from './StationHealth'
import { speaks } from '../settings/stationHealth'

export interface PageRow {
  id: SettingsTabId
  label: string
  labelKey?: MessageKey
}

export const pageName = (p: PageRow): string => (p.labelKey ? t(p.labelKey) : p.label)

/** The groups in order, each with its word (read when drawn, so a language switch takes). */
const GROUPS: { id: SettingsTabGroup; label: () => string }[] = [
  { id: 'station', label: () => t('settings.tabs.group.station') },
  { id: 'modes', label: () => t('settings.tabs.group.modes') },
  { id: 'logging', label: () => t('settings.tabs.group.logging') },
  { id: 'program', label: () => t('settings.tabs.group.program') },
]
const groupOfPage = (id: SettingsTabId | null): SettingsTabGroup => tabById(id ?? 'home')!.group
/** Room the groups' edges take, in rows: three hairlines with their gaps. */
const EDGES = 1

interface Props {
  pages: readonly PageRow[]
  /** Null while none of them is open (What I changed). */
  page: SettingsTabId | null
  onPick: (id: SettingsTabId) => void
  /** How many settings wait on each page for Apply or their own Save. */
  waiting: Partial<Record<SettingsTabId, number>>
}

export function SettingsPageList({ pages, page, onPick, waiting }: Props) {
  const health = useContext(StationHealthContext)
  const list = useRef<HTMLDivElement>(null)
  const walked = useRef(false)
  const here = groupOfPage(page)
  // What the operator opened or shut by hand. A fold shut while they stand in it is forgotten when they come or go.
  const [hand, setHand] = useState<Partial<Record<SettingsTabGroup, boolean>>>({})
  const [was, setWas] = useState(here)
  if (was !== here) {
    setWas(here)
    setHand((h) => Object.fromEntries(Object.entries(h).filter(([, open]) => open)))
  }
  const rowsOf = (g: SettingsTabGroup) => pages.filter((p) => groupOfPage(p.id) === g)

  // Worked out from the rows there would be with only Modes folded, never from what is drawn, so folding cannot make it
  // fit and unfold again.
  const [tight, setTight] = useState(false)
  const modesOpen = hand.modes ?? here === 'modes'
  // Each row's height as last drawn, for a row in a shut fold has none: a long name takes a second line.
  const heights = useRef<Partial<Record<string, number>>>({})
  const there = pages.filter((p) => modesOpen || groupOfPage(p.id) !== 'modes').map((p) => p.id).join(' ')
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const look = () => {
      for (const row of el.querySelectorAll<HTMLElement>('[role="tab"]')) if (row.offsetHeight > 0) heights.current[row.dataset.page!] = row.offsetHeight
      const line = Math.min(...Object.values(heights.current).map(Number))
      if (el.clientHeight === 0 || !Number.isFinite(line)) return
      const rows = there.split(' ').reduce((sum, id) => sum + (heights.current[id] ?? line), 0)
      setTight(rows + (EDGES + 1) * line > el.clientHeight)
    }
    look()
    if (typeof ResizeObserver === 'undefined') return
    const seen = new ResizeObserver(look)
    seen.observe(el)
    return () => seen.disconnect()
  }, [there])

  const isOpen = (g: SettingsTabGroup): boolean =>
    g === 'station' || (hand[g] ?? (here === g || (g !== 'modes' && !tight)))
  const folds = (g: SettingsTabGroup): boolean => g === 'modes' || (g !== 'station' && tight)

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).getAttribute('role') !== 'tab') return
    const at = pages.findIndex((p) => p.id === page)
    const n = pages.length
    const next =
      e.key === 'ArrowDown' ? (at + 1) % n
      : e.key === 'ArrowUp' ? (at - 1 + n) % n
      : e.key === 'Home' ? 0
      : e.key === 'End' ? n - 1
      : -1
    if (next < 0) return
    e.preventDefault()
    walked.current = true
    onPick(pages[next].id)
  }
  // The row a key opened may be in a fold that opens with it: focus it once it is drawn.
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!walked.current) return
    walked.current = false
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }, [page])

  return (
    <div className="settings-tabs" role="tablist" aria-orientation="vertical" aria-label={t('settings.panel.tabs.aria')} ref={list} onKeyDown={onKeyDown}>
      {GROUPS.map((g) => {
        const rows = rowsOf(g.id)
        const open = isOpen(g.id)
        const waits = rows.reduce((sum, p) => sum + (waiting[p.id] ?? 0), 0)
        return (
          <div key={g.id} className="settings-tabgroup" role="presentation" data-group={g.id}>
            {folds(g.id) ? (
              <button
                type="button"
                className="settings-tabfold"
                aria-expanded={open}
                title={rows.map(pageName).join(', ')}
                onClick={() => setHand((h) => ({ ...h, [g.id]: !open }))}
              >
                <span className="settings-tabfold-name">{g.label()}</span>
                {!open && <span className="settings-tabfold-holds">{rows.map(pageName).join(', ')}</span>}
                {!open && waits > 0 && <Waiting n={waits} />}
              </button>
            ) : (
              <span className="settings-tabgroup-label" aria-hidden="true">{g.label()}</span>
            )}
            <div className="settings-tabrows" role="presentation" hidden={!open}>
              {rows.map((p) => {
                const name = pageName(p)
                const own = health?.parts.find((x) => x.id === p.id)
                // Radio holds the radio's sound too, and its light shows a fault of either.
                const part = own && (p.id === 'radio' ? speaks(own, health!.parts.filter((x) => x.id === 'sound')) : own)
                const waitsHere = waiting[p.id] ?? 0
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    data-page={p.id}
                    aria-selected={page === p.id}
                    tabIndex={(page ?? pages[0].id) === p.id ? 0 : -1}
                    className={`settings-tab${page === p.id ? ' active' : ''}`}
                    aria-label={name}
                    title={[name, part?.claim, waitsHere > 0 && t('settings.tabs.waiting', { count: waitsHere })].filter(Boolean).join(' · ')}
                    onClick={() => onPick(p.id)}
                  >
                    {part && <span className="station-light" data-light={part.light} aria-hidden="true" />}
                    <span className="settings-tab-name">{name}</span>
                    {waitsHere > 0 && <Waiting n={waitsHere} />}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Waiting({ n }: { n: number }) {
  return (
    <span className="settings-tab-waits" title={t('settings.tabs.waiting', { count: n })}>
      ● {n}
    </span>
  )
}
