// THE CENSUS'S SECOND READ, FOR THE SIMPLE LAYOUT — the shape of its ledger and the rule it will hold.
// ui/census/simple-ledger.json is the file; nothing here renders, so its checks run without the app.
//
// Full stays the census's subject, unchanged (census.ledger.ts): every control on main has a home in Full, and
// a removal still needs the maintainer's yes on its row. Simple hides; it never removes. So it gets a second
// read of each screen with the layout set, and ONE rule:
//
//     EVERY CONTROL FULL HAS IS, IN SIMPLE, DRAWN, OR ONE NAMED PRESS AWAY, OR ONE ⊞ PANELS TICK AWAY.
//
// THE THREE WAYS A FULL ENTRY IS FOUND IN SIMPLE (`reach`):
//   · drawn  the same key is in Simple's read of the same job. It needs no row.
//   · press  it is behind one of Simple's NAMED presses (`PRESSES`: a closed list, each a control of the frame
//            or the shell that opens a sheet and moves nothing). The row maps the Full entry to the Simple state
//            it is read in, one ` › ` step deeper, as a `folded` row of the main ledger does.
//   · tick   it belongs to a panel that is not on the Simple board and that one ⊞ Panels tick adds. The row names
//            the panel, which must be placeable (features/widgets/placeable.manifest): a transmit control has no
//            panel id, so `tick` can never be the answer for one.
// A Full entry that is none of the three is MISSING IN SIMPLE: a red, as MISSING is in the main census. There
// is no "Full only" kind and no row that could say it.
//
// WHAT THE FILE HOLDS
//   · `screens`: one entry per census section Simple redraws. Each carries the DRAFT of where things go, in the
//     operator's words (`placements`), and a `status`. The operator approves the table ONCE PER SCREEN: an
//     approval of where things go, not of a removal, and it touches no row of the main ledger. Until a screen is
//     `approved` (with the maintainer's recorded yes, the same `approved` shape the main ledger uses), its rows
//     are PROPOSED: read by a reviewer, enforced by nothing.
//   · `rows`: one per Full entry that is not drawn in Simple, generated from the two reads and then read by a
//     reviewer. Empty until Simple's screens exist to be read.
//
// WHAT THIS MODULE CHECKS (validateSimpleLedger): the shapes; a press from the closed list; a tick's panel on the
// placeable list AND able to stand on that screen's own board (a Phone-only panel is not one CW can tick on); a `to` one step deeper than its `from` in the same section; no two rows for one entry; a row
// only for a section the file has a screen for; an approval well formed and not dated in the future. And the
// rule itself, as a pure function over two reads (`missingInSimple`), for the shards to call once Simple's
// screens are built.
import { entryKey, type Entry } from './census.plan'
import type { Approval, Key } from './census.ledger'

/** A placeable panel as the check reads it (features/widgets/placeable.manifest `PlaceableEntry`). */
export interface PlaceablePanel {
  readonly id: string
  readonly frames: 'any' | readonly string[]
}

/** The board frame a census section's screen draws: an operating mode's own, else the free frame. FT's section is
 *  `operate`, Tempo's is `chat`; every other operating section is named as its frame is. */
const OPERATING_SECTIONS: Readonly<Record<string, string>> = { operate: 'ft', chat: 'tempo', phone: 'phone', cw: 'cw', rtty: 'rtty', psk: 'psk', jtty: 'jtty', sstv: 'sstv', aprs: 'aprs', js8: 'js8' }
export const sectionFrame = (section: string): string => OPERATING_SECTIONS[section] ?? 'free'

export const REACHES = ['press', 'tick'] as const
export type Reach = (typeof REACHES)[number]

/** Simple's named presses, each a control of the frame or the shell that opens a sheet over the screen and
 *  moves nothing under it. Closed: a new press is a change to this list, read with the screen it is on. */
export const PRESSES = {
  radio: 'Radio (the radio line’s more sheet)',
  scope: 'the waterfall’s or the scope’s gear',
  filters: 'Filters (a feed’s own fold)',
  tx: 'Tx (the dock’s six rows, opened upward)',
  strip: 'the transmit strip’s more',
  dock: 'the dock’s more (the keyer picker, the log form)',
  menu: 'the shell’s menu (areas, sections, Help, Field, the board menu, Panels, Settings)',
  toolbar: 'the Logbook toolbar’s more',
} as const
export type PressId = keyof typeof PRESSES

export type ScreenStatus = 'proposed' | 'approved'

/** One line of a screen's draft table: what is not drawn in Simple, and how it is reached. */
export interface Placement {
  /** The controls, in the operator's words. */
  what: string
  reach: Reach
  /** For a press: which one. */
  via?: PressId
  /** For a tick: the panels, by their placeable ids. */
  panels?: string[]
}

export interface SimpleScreen {
  /** The census section (census.plan `SECTIONS`). */
  section: string
  status: ScreenStatus
  /** The maintainer's recorded yes to this screen's table. Required once `approved`, absent while `proposed`. */
  approved?: Approval
  placements: Placement[]
}

/** One Full entry that Simple does not draw, and where it is found instead. */
export interface SimpleRow {
  from: Key
  reach: Reach
  via?: PressId
  /** For a press: the key as Simple's read has it, in the state the press opens. */
  to?: Key
  /** For a tick: the panel's placeable id. */
  panel?: string
  note: string
}

export interface SimpleLedger {
  version: 1
  screens: SimpleScreen[]
  rows: SimpleRow[]
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const depth = (state: string) => state.split(' › ').length

function readKey(raw: unknown): Key | string {
  if (!isObject(raw)) return 'not an object'
  for (const f of ['section', 'state', 'role'] as const) if (typeof raw[f] !== 'string' || !raw[f]) return `no "${f}"`
  if (typeof raw.name !== 'string') return 'no "name"'
  if (raw.shortcut !== undefined && typeof raw.shortcut !== 'string') return '"shortcut" is not a string'
  return { section: raw.section as string, state: raw.state as string, role: raw.role as string, name: raw.name, shortcut: (raw.shortcut as string | undefined) ?? '' }
}

function readApproval(raw: unknown, today: string): Approval | string {
  if (!isObject(raw)) return 'it must be { "by": "maintainer", "on": "YYYY-MM-DD", "where": "<in words>" }'
  if (raw.by !== 'maintainer') return '"by" must be "maintainer" (no personal names: the ledger is committed)'
  const on = typeof raw.on === 'string' ? raw.on : ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(on) ? new Date(`${on}T00:00:00Z`) : null
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== on) return '"on" must be the date of the yes, YYYY-MM-DD'
  if (on > today) return `"on" ${on} is later than today (${today}); a yes is recorded once it is given`
  if (typeof raw.where !== 'string' || !raw.where.trim()) return '"where" must say where the yes was given, in words'
  return { by: 'maintainer', on, where: raw.where }
}

/** The file, checked (see the header): throws naming every bad screen and row. `placeable`: the ids a tick may
 *  name. `sections`: the census's sections. `today` (YYYY-MM-DD) bounds an approval's date. */
export function validateSimpleLedger(
  raw: unknown,
  opts: { placeable: readonly PlaceablePanel[]; sections: readonly string[]; today?: string },
): SimpleLedger {
  const today = opts.today ?? new Date().toISOString().slice(0, 10)
  const errors: string[] = []
  if (!isObject(raw) || raw.version !== 1 || !Array.isArray(raw.screens) || !Array.isArray(raw.rows))
    throw new Error('simple ledger: the file must be { "version": 1, "screens": [...], "rows": [...] }')
  const fail = (msg: string): null => {
    errors.push(msg)
    return null
  }
  const reachOf = (o: Record<string, unknown>, at: string, panelsField: 'panels' | 'panel'): { reach: Reach; via?: PressId } | null => {
    if (!(REACHES as readonly unknown[]).includes(o.reach)) return fail(`${at}: "reach" must be one of ${REACHES.join(', ')} (a drawn control needs no row, and nothing is Full-only)`)
    const reach = o.reach as Reach
    if (reach === 'press') {
      if (typeof o.via !== 'string' || !(o.via in PRESSES)) return fail(`${at}: a press names one of Simple's presses in "via" (${Object.keys(PRESSES).join(', ')})`)
      if (o[panelsField] !== undefined) return fail(`${at}: a press names no panel`)
      return { reach, via: o.via as PressId }
    }
    if (o.via !== undefined) return fail(`${at}: a tick names no press`)
    return { reach }
  }
  const panels = new Map(opts.placeable.map((p) => [p.id, p]))
  const panelOk = (id: unknown, at: string, section: string): id is string => {
    const panel = typeof id === 'string' ? panels.get(id) : undefined
    if (!panel) {
      errors.push(`${at}: "${String(id)}" is not a placeable panel (a transmit control has no panel id, so a tick can never reach one)`)
      return false
    }
    const frame = sectionFrame(section)
    if (panel.frames !== 'any' && !panel.frames.includes(frame)) {
      errors.push(`${at}: "${panel.id}" cannot stand on the ${frame} board (it stands on ${panel.frames.join(', ')}), so no tick on this screen adds it`)
      return false
    }
    return true
  }

  const screens: SimpleScreen[] = []
  const seenScreens = new Set<string>()
  raw.screens.forEach((s: unknown, i: number) => {
    const at = `screen ${i + 1}`
    if (!isObject(s)) return void errors.push(`${at}: not an object`)
    if (typeof s.section !== 'string' || !opts.sections.includes(s.section)) return void errors.push(`${at}: "${String(s.section)}" is not a census section`)
    if (seenScreens.has(s.section)) return void errors.push(`${at}: a second screen for "${s.section}"`)
    seenScreens.add(s.section)
    if (s.status !== 'proposed' && s.status !== 'approved') return void errors.push(`${at}: "status" must be proposed or approved`)
    let approved: Approval | undefined
    if (s.status === 'approved') {
      const a = readApproval(s.approved, today)
      if (typeof a === 'string') return void errors.push(`${at}: approved without the maintainer's recorded yes: ${a}`)
      approved = a
    } else if (s.approved !== undefined) return void errors.push(`${at}: a proposed screen carries no "approved"`)
    if (!Array.isArray(s.placements)) return void errors.push(`${at}: no "placements"`)
    const placements: Placement[] = []
    s.placements.forEach((p: unknown, j: number) => {
      const pat = `${at}, placement ${j + 1}`
      if (!isObject(p)) return void errors.push(`${pat}: not an object`)
      if (typeof p.what !== 'string' || !p.what.trim()) return void errors.push(`${pat}: no "what"`)
      const r = reachOf(p, pat, 'panels')
      if (!r) return
      if (r.reach === 'tick') {
        if (!Array.isArray(p.panels) || p.panels.length === 0) return void errors.push(`${pat}: a tick names its panels`)
        if (!p.panels.map((id) => panelOk(id, pat, s.section as string)).every(Boolean)) return
        placements.push({ what: p.what, reach: 'tick', panels: p.panels as string[] })
      } else placements.push({ what: p.what, reach: 'press', via: r.via })
    })
    screens.push({ section: s.section, status: s.status, ...(approved ? { approved } : {}), placements })
  })

  const rows: SimpleRow[] = []
  const seenRows = new Set<string>()
  raw.rows.forEach((r: unknown, i: number) => {
    const at = `row ${i + 1}`
    if (!isObject(r)) return void errors.push(`${at}: not an object`)
    const from = readKey(r.from)
    if (typeof from === 'string') return void errors.push(`${at}: from: ${from}`)
    if (!seenScreens.has(from.section)) return void errors.push(`${at}: no screen for section "${from.section}"`)
    if (seenRows.has(entryKey(from))) return void errors.push(`${at}: a second row for the same entry`)
    seenRows.add(entryKey(from))
    if (typeof r.note !== 'string' || !r.note.trim()) return void errors.push(`${at}: no "note"`)
    const reach = reachOf(r, at, 'panel')
    if (!reach) return
    if (reach.reach === 'tick') {
      if (r.to !== undefined) return void errors.push(`${at}: a tick has no "to" (the panel is not on the board until it is ticked)`)
      if (!panelOk(r.panel, at, from.section)) return
      rows.push({ from, reach: 'tick', panel: r.panel, note: r.note })
      return
    }
    const to = readKey(r.to)
    if (typeof to === 'string') return void errors.push(`${at}: to: ${to}`)
    if (to.section !== from.section || to.role !== from.role || to.name !== from.name || to.shortcut !== from.shortcut)
      return void errors.push(`${at}: a press finds the SAME control (section, role, name and shortcut unchanged)`)
    if (depth(to.state) !== depth(from.state) + 1) return void errors.push(`${at}: one named press away is exactly one " › " step deeper than "${from.state}"`)
    rows.push({ from, reach: 'press', via: reach.via, to, note: r.note })
  })
  if (errors.length) throw new Error(`simple ledger:\n  ${errors.join('\n  ')}`)
  return { version: 1, screens, rows }
}

/** The sections whose tables the maintainer approved: the only ones the rule is enforced on. */
export function enforcedSections(ledger: SimpleLedger): string[] {
  return ledger.screens.filter((s) => s.status === 'approved').map((s) => s.section)
}

/**
 * THE RULE (see the header), over two reads of one section: the Full entries that Simple neither draws (the same
 * key, with a count at least Full's) nor reaches by a row (a press whose `to` Simple's read holds with that count,
 * or a tick). An empty answer is the rule holding. Pure: the shards hand it the two reads.
 */
export function missingInSimple(full: readonly Entry[], simple: readonly Entry[], rows: readonly SimpleRow[]): Entry[] {
  const inSimple = new Map(simple.map((e) => [entryKey(e), e.count]))
  const rowOf = new Map(rows.map((r) => [entryKey(r.from), r]))
  return full.filter((e) => {
    if ((inSimple.get(entryKey(e)) ?? 0) >= e.count) return false
    const row = rowOf.get(entryKey(e))
    if (!row) return true
    if (row.reach === 'tick') return false
    return (inSimple.get(entryKey(row.to!)) ?? 0) < e.count
  })
}
