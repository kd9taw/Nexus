// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog. What does NOT: the callsign and its initials, the grid squares,
// the band and mode of every prior contact, the RST pair, the operator's own notes and comments,
// and the distance/bearing line (`units.ts` formats that at the display edge). The month
// abbreviations in `fmtDate` are date formatting, not catalog prose — the same ruling the
// DXpedition calendar carries — so they stay here with the rest of the date handling.
import type { LoggedQso } from '../types'
import type { CallHistory } from '../features/callHistory'
import type { ContestDupeVerdict } from '../features/contestDupe'
import type { PotaDupe } from '../features/potaActivation'
import { openExternalUrl, openQrzPage } from '../api'
import { gridMapUrl } from '../grid'
import { withErrorToast } from '../toast'
import { useCallBearings } from '../features/callBearing'
import { pointedTo } from './rotorPointAt'
import { t } from '../i18n'
import { fmtDistanceKm, useUnits } from '../units'
import { useRovingList } from '../useRovingList'
import { FlagMark } from './FlagMark'
import { PaneCloseButton } from './panes/PaneCloseButton'
import { RecallCardPopover } from './RecallCardPopover'
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'

interface Props {
  call: string
  /** Current operating band, for the same-band dupe flag. */
  band?: string
  name?: string | null
  qth?: string | null
  /** Primary administrative subdivision (ADIF STATE) — a US state or Canadian province.
   *  The SAME hint the Needed board and WAS use, resolved from the callsign's FCC index or
   *  the heard grid (dto.rs `Station::state`), never a callbook lookup, so the card and the
   *  award maths can never disagree about where a station is. Absent outside those two
   *  countries, and absent rather than guessed when no resolver is wired. */
  state?: string | null
  grid?: string | null
  country?: string | null
  /** The call's DXCC entity, by its cty.dat name: the one its flag is found by. `country` is the
   *  callbook's own spelling. */
  entity?: string | null
  /** Callbook profile photo URL (QRZ/HamQTH). When present, replaces the initials avatar. */
  image?: string | null
  /** Operator's own Maidenhead grid: the distance/bearing line says when it is only a square. */
  myGrid?: string
  hist: CallHistory
  newEntity?: boolean
  newBandSlot?: boolean
  newModeSlot?: boolean
  /** Is this card in a BOUNDED rail that it shares with something else? Adds the
   *  `.cockpit-recall` placement class (cockpit-panes.css), which caps the card at a share
   *  of its column and lets it scroll inside itself. Only the Operate cockpit passes it:
   *  there the card shares `.cockpit-side` with the Stations roster and, unbounded, took
   *  the roster down to ~2 rows at 1024x768. The CW/Phone log panes pass nothing and are
   *  unchanged — their pane body is already the card's scroller and the operator asked for
   *  the full card there (2026-07-31). Default false. */
  bounded?: boolean
  /** In FT's ARRANGED columns (the operator's "Card keeps its size", 2026-10-07): the bounded card
   *  also never shrinks, and its column scrolls instead (`.cockpit-recall-kept`, cockpit-panes.css).
   *  Only with `bounded`; the stock screens pass nothing. Default false. */
  kept?: boolean
  /** On a board (FT's frame): the bounded card is capped by its em ceiling alone (`.cockpit-recall-board`,
   *  cockpit-panes.css), since a board item has no column height for the share to read. Only with `bounded`. */
  board?: boolean
  /** THE ONE-LINE CARD (FT's board at the 1366-class width, the operator's pick, 2026-11-22): the card's head as one
   *  line, the call, the name, the country and its badges, beside its ✕ and its ⤢, which opens the whole card in its
   *  floating box. Nothing the card offers is dropped: the rest is one click (or Enter) away. Only with `bounded`. */
  line?: boolean
  /** THE LAST CONTACT FIRST (FT's boards): its date, band and mode straight under the name and the call, over the place.
   *  That card is a set height, and in the list of earlier contacts, under all the rest, the date was out of sight. */
  lastFirst?: boolean
  /** Does the HOST offer a callbook Lookup button? The empty-QTH line is an instruction
   *  ("Tab or press Lookup for name / QTH") and it names a control that exists in the log
   *  strip and nowhere else. The FT cockpit resolves a call by itself and has no such
   *  button, so it passes false and the line is simply absent — a card that points at a
   *  control which is not on screen reads as a broken card. Default true: every host that
   *  says nothing is a log strip, unchanged. */
  hasLookup?: boolean
  /** Open the Logbook filtered to this callsign (#192, kr4fqg: "click a previous contact and
   *  land in the log") and, given the contact's id, with its editor open on that contact. When
   *  passed, the prior-contact rows become clickable and keyboard-reachable; when absent they stay
   *  inert, which is what a build with the Logbook section disabled gets — a row that navigates
   *  nowhere must not advertise that it can. */
  onOpenLog?: (call: string, id?: string | null) => void
  /** A bounded station result may carry a complete count and an older latest note. */
  latestNote?: string | null
  historyNotice?: ReactNode
  /** #204: who this station is calling (the addressee of its last frame), when known. */
  calling?: string | null
  /** #204: open that station's card. Both this and `calling` are needed for the button. */
  onShowCall?: (call: string) => void
  /** THE CARD'S OWN ✕ (panelHost.closeProps) — the SAME setPanelState the ⊞ Panels tick
   *  makes. Only the Operate cockpit passes it: there the card is a ⊞ entry of its own
   *  (`recall`, #204). In the CW/Phone log strips the card is part of the strip and has no
   *  entry, so it gets no button — a pane with no vocabulary id is not removable. */
  onRemove?: () => void
  /** What this hide ENDS. The card shows who a station is; hiding it ends nothing. */
  hideNote?: string
  /** The card's ⊞ label, for the ✕'s accessible name. */
  paneTitle?: string
  /** The pane's id, where its cockpit arranges by drag: its head is then the grip it is dragged by
   *  (panes/PaneDrag). Absent: nothing here can be dragged. */
  grip?: string
  /** ⭐ THE CONTEST-SCOPED DUPE, a SECOND verdict beside the lifetime `Dupe {band}` badge.
   *
   *  The two mean different things and both are wanted. The lifetime badge asks "have I ever
   *  worked this station on this band" — correct for general operating, and it stays in step
   *  with the solid B4 chip the roster, the decode feed and the station card show for the same
   *  station from `worked_band_set`. It lights for a 2019 QSO that is a perfectly fresh contest
   *  contact, which during a contest is exactly the wrong answer. This one asks the contest
   *  log: 'own' is the hard block the log will refuse, 'club' is another position's contact
   *  (a warning, logging still proceeds). Default 'none' — a host outside a contest passes
   *  nothing and the card is unchanged. */
  contestDupe?: ContestDupeVerdict
  /** ⭐ This contest KEEPS a duplicate and scores it zero, rather than refusing it
   *  (`FieldDayStatus.dupeRule.logDupes` — the ten cross-checked contests).
   *
   *  It changes what the badge ADVISES, which matters more than what it describes. CQ asks
   *  entrants not to drop a duplicate, because a contact missing from your log costs the
   *  station that worked you its credit; telling them here that logging "will be refused"
   *  would push them into exactly that. Default false — Field Day, the QSO parties and the
   *  VHF runnings do refuse one. */
  contestLogsDupes?: boolean
  /** ⭐ Whether THIS contest's dupe rule names the band at all (`FieldDayStatus.dupeRule.byBand`).
   *
   *  It decides only what the badge SAYS, never whether it lights — `contestDupe` has always
   *  applied exactly the components the rule names. Sweepstakes names none but the callsign
   *  (rule 2.2: a station is worked once, regardless of band), so the badge correctly lights
   *  for a 40 m contact while the operator is on 20 m — and the tooltip, which interpolated the
   *  CURRENT band, then sent him to look at 20 m, where by definition there was nothing. In the
   *  one shipped contest where a dupe cannot be on the band he is looking at.
   *
   *  ⚠️ Default TRUE, matching `contestDupe`'s own `LEGACY_TRIPLE`: a station too old to send a
   *  rule meant `(call, band, mode class)`, and a host outside a contest passes nothing and gets
   *  the sentence this card has always shown. */
  contestDupeByBand?: boolean
  /** An activation is running: the "worked ever on this band" Dupe badge is hidden, because a
   *  hunter worked last week is no dupe for today's activation — `potaDupe` is the one that
   *  speaks. Default false: the card is unchanged outside an activation. */
  activating?: boolean
  /** The warn-only POTA dupe ([`potaDupe`](../features/potaActivation.ts)): this call already
   *  worked today from the activation's park on this band and mode. Never blocks. */
  potaDupe?: PotaDupe | null
  /** This card IS the full card, drawn inside the ⤢'s floating box (RecallCardPopover): the photo larger,
   *  no ⤢ and no ✕ of its own (the box has its own close), no grip, and the name free to wrap. Only
   *  RecallPanel passes it, to itself. Default false. */
  full?: boolean
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Compact UTC date "14 Mar 26" for the prior-contact rows. */
function fmtDate(unix: number): string {
  const d = new Date(unix * 1000)
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`
}

/** UTC "HHMM" for the POTA dupe badge's earlier contact. */
function fmtTime(unix: number): string {
  const d = new Date(unix * 1000)
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** "59/59" sent/received, or "" when neither is present. */
function rstPair(q: LoggedQso): string {
  const s = (q.rstSent ?? '').trim()
  const r = (q.rstRcvd ?? '').trim()
  return s || r ? `${s || '—'}/${r || '—'}` : ''
}

/** Initials avatar from a callsign (e.g. "W1ABC" → "W1"). */
function initials(call: string): string {
  return call.trim().toUpperCase().slice(0, 2) || '?'
}

/**
 * The mid-rag-chew recall panel — a prominent "who is this + our history" card so the operator
 * can greet by name/QTH and pick the conversation back up. The identity header is surfaced big
 * (name · city · grid) for a quick glance; below it, a real list of prior contacts (date · band ·
 * mode · report · comment) gives durable relationship context, not just the last-QSO summary. Looks
 * complete with NO photo (initials avatar) — a QRZ photo is a later add-on, not a dependency.
 *
 * HISTORY OF THE `compact` VARIANT (0.18.0 → 2026-07-31, now deleted). The pre-overhaul cockpits
 * had no interposed scroller, so this card's height squeezed the operating panes directly the
 * moment 3 characters of a call were typed; 0.18.0 cut it to one line there, dropping the photo,
 * QTH, distance/bearing and note. The pane grid removed the mechanism: the cockpit log pane's
 * .pane-body is `flex:1; min-height:0; overflow:auto`, so a tall card scrolls inside the log
 * column and structurally cannot crush the cockpit — the operator asked for the full card back
 * (2026-07-31) and compact lost its last caller.
 *
 * ⚠️ Two lessons that must survive that deletion:
 *   - The previous-contacts list is a REAL list, never a "worked 3×" count (operator regression
 *     report, 2026-07-26): the question being asked on air is WHEN, on what BAND, and what did
 *     we exchange.
 *   - The list stays a BOUNDED internal scroller (.recall-log-list, fixed em ceiling): the pane
 *     body is the card's real scroller, and a nested full-length list fights it.
 */
/** The card's classes: `.cockpit-recall` where it is bounded in a rail it shares (`bounded`), and
 *  `.cockpit-recall-kept` as well in FT's arranged columns (`kept`). One spelling, for this card and
 *  the hosted page's placeholder that stands in its place. */
export function recallCardClass(bounded?: boolean, kept?: boolean, board?: boolean): string {
  return `recall-card${bounded ? ' cockpit-recall' : ''}${bounded && kept ? ' cockpit-recall-kept' : ''}${bounded && board ? ' cockpit-recall-board' : ''}`
}

/** THE CARD WITH NOBODY PICKED, on a board: the same box as the card with a station (one height, or the one line), its
 *  name, what fills it, and its ✕. */
export function RecallIdle({ line, hint, paneTitle, onRemove, hideNote }: { line: boolean; hint: string; paneTitle: string; onRemove?: () => void; hideNote?: string }) {
  return (
    <div className={`${recallCardClass(true, true, true)}${line ? ' recall-line' : ' cockpit-recall-hold'} recall-rail recall-idle`}>
      <div className="recall-head">
        <span className="recall-idle-title">{paneTitle}</span>
        {line && (
          <span className="recall-idle-hint" title={hint}>
            {hint}
          </span>
        )}
        <div className="recall-acts">
          <PaneCloseButton title={paneTitle} onRemove={onRemove} hideNote={hideNote} />
        </div>
      </div>
      {!line && <p className="recall-idle-hint">{hint}</p>}
    </div>
  )
}

export function RecallPanel(props: Props) {
  const { call, band, name, qth, state, grid, country, entity, image, myGrid, hist, newEntity, newBandSlot, newModeSlot, contestDupe = 'none', contestLogsDupes = false, contestDupeByBand = true, activating = false, potaDupe = null, hasLookup = true, bounded = false, kept = false, board = false, line = false, lastFirst = false, onOpenLog, latestNote, historyNotice, calling, onShowCall, onRemove, hideNote, paneTitle, grip, full = false } = props
  const units = useUnits()
  const c = call.trim()
  const cu = c.toUpperCase()
  // ⚠️ ABOVE the short-call early return, both of them, because a hook may not be conditional
  // and `useRovingList` needs the row count. `prior` is where it was in the render order
  // otherwise — newest first, and `lastNote` still reads it below.
  const prior = [...hist.qsos].sort((a, b) => b.whenUnix - a.whenUnix)
  // One Tab stop for the whole list, arrows to move, Enter/Space to activate — the same
  // `useRovingList` the decode and roster lists use, and for the same reason: 40 prior contacts
  // would otherwise be 40 tab stops on a list where every row does the identical thing. The
  // container keeps `role="list"` / `role="listitem"` rather than becoming a listbox: these rows
  // are not a selection, and the pane's tests pin the listitem count.
  const openLog = onOpenLog
  // A row names its contact by id (every contact a 1.14+ station serves has one): the Logbook opens
  // with its editor on that contact. A row without one only searches, as every row did before.
  const openRow = (q: LoggedQso | undefined) => (q?.id ? openLog?.(cu, q.id) : openLog?.(cu))
  const roving = useRovingList(prior.length, (i) => openRow(prior[i]))
  // #162: which prior-contact comments are open, keyed like the row itself. Same state shape
  // and same idiom as the Logbook's Comment column (1.13.0) — a `LoggedQso` has no stable id,
  // so the key is the instant plus the position, and a re-sorted list cannot carry an open
  // state onto a different contact. ⚠️ Above the short-call early return, like the hooks
  // beside it.
  const [openCmts, setOpenCmts] = useState<Set<string>>(() => new Set())
  const toggleCmt = useCallback((key: string) => {
    setOpenCmts((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])
  // The station's answer for the distance/bearing line (below), asked above the short-call return too.
  const aim = useCallBearings(c.length >= 3 ? [cu] : []).get(cu)
  // THE ⤢ (tester report, 2026-11-13): the capped card in the Operate rail opens in full in a floating box
  // (RecallCardPopover). Where it was opened from and whether by the keyboard; null while closed. Stable
  // close, because the box's listeners and placement key on it.
  const [opened, setOpened] = useState<{ anchor: HTMLElement; keyboard: boolean } | null>(null)
  const closeFull = useCallback(() => setOpened(null), [])
  if (c.length < 3) return null
  const nm = name?.trim()
  // "KEKAHA, HI (BL01dx)" — the state rides with the town, the way an operator says it.
  const st = state?.trim()
  const town = [qth?.trim(), st].filter(Boolean).join(', ')
  const place = [town, grid?.trim() ? `(${grid.trim()})` : ''].filter(Boolean).join(' ')
  const ctry = country?.trim()
  const where = [place, ctry].filter(Boolean).join(' · ')
  // #483: the square opens on OpenStreetMap in the browser, through the app's one external-link
  // opener (the QRZ photo's pattern, below). Only a real locator becomes a button (`gridMapUrl`);
  // the line reads exactly as the plain text it was.
  const sq = grid?.trim() ?? ''
  const mapUrl = sq ? gridMapUrl(sq) : null
  const whereNode: ReactNode = mapUrl ? (
    <>
      {town ? `${town} ` : ''}(
      <button
        type="button"
        className="recall-grid"
        title={t('recall.grid.map.title', { grid: sq })}
        // The QRZ photo's focus guard: a click must not pull the caret out of the log form.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void withErrorToast(() => openExternalUrl(mapUrl), t('recall.grid.map.error', { grid: sq }))}
      >
        {sq}
      </button>
      ){ctry ? ` · ${ctry}` : ''}
    </>
  ) : (
    where
  )
  // Distance + true bearing from the operator's QTH: the station's answer for where a point at this
  // call turns the antenna (features/callBearing), the number the Rotor box shows and its Point turns
  // to, never one worked out here. It is taken to the square typed into the log strip, sharpened by
  // the callbook's position where that lies inside it; else to a grid heard off the air, the
  // callbook's, or the one logged with the station; and only when none is known to the centre of its
  // country. The tooltip names which, in the point's own words (`pointedTo`): the square the card
  // shows may be the callbook's while the station is sending another. No bearing to give is said in
  // words, never drawn as a number; a seat without station control (a browser) draws no line.
  const bearing = aim && 'bearing' in aim ? aim.bearing : null
  const why = aim && 'why' in aim ? aim.why : null
  const geo = bearing ? `${fmtDistanceKm(bearing.km, units)} · ${Math.round(bearing.pointed.bearing) % 360}°` : ''
  const noGeo =
    why === 'unknownStation' ? t('rotor.pane.aim.unknown') : why === 'noGrid' ? t('rotor.pane.aim.noGrid') : ''
  // Name whichever side is still a SQUARE rather than a point. A 4-character locator is
  // ±1° of longitude — a degree or so on a DX path, but up to ~29° on a station ~125 miles
  // away, and the reason a grid-derived heading disagrees with QRZ's. Saying so is what
  // keeps that error visible instead of silently wrong.
  const coarse = (g: string | null | undefined) => Boolean(g?.trim()) && g!.trim().length < 6
  const theirs = bearing?.pointed.to === 'grid' ? bearing.pointed.grid : null
  const approx = [
    coarse(myGrid) ? t('recall.geo.approx.mine', { grid: myGrid!.trim().toUpperCase() }) : '',
    coarse(theirs) ? t('recall.geo.approx.theirs', { grid: theirs!.trim().toUpperCase() }) : '',
  ].filter(Boolean)
  // Whole sentences, never a clause glued onto a head: the "approximate" case is its own
  // message, and the word joining the two squares lives inside a message of its own — a
  // language that pairs them differently can only do that if the conjunction is translatable.
  const squares =
    approx.length === 2 ? t('recall.geo.approx.both', { mine: approx[0], theirs: approx[1] }) : approx[0]
  const to = bearing ? pointedTo(bearing.pointed) : ''
  const geoTitle =
    approx.length > 0 && bearing?.pointed.to !== 'country'
      ? t('recall.geo.title.approx', { to, squares })
      : t('recall.geo.title', { to })
  const confirmed = hist.confirmedCount > 0
  const needed = newEntity
    ? t('recall.need.entity')
    : newBandSlot
      ? t('recall.need.band')
      : newModeSlot
        ? t('recall.need.mode')
        : null
  const lastNote = latestNote === undefined ? prior.find((q) => (q.notes ?? '').trim())?.notes?.trim() : latestNote?.trim()
  // The link needs only the CALLSIGN (operator, 2026-07-31: open the call's QRZ page from the
  // recall photo "to look at the page while you're working them"). It used to ride on CS
  // RESOLUTION — `nm || where || image` — and that was backwards, reported 2026-08-05 as "the
  // lookup button for qrz is not popping open a webpage": it withheld the link in exactly the
  // cases an operator reaches for the browser. No QRZ subscription (grid and state are
  // subscriber-only), no credentials configured, a lookup that failed, a call the callbook does
  // not know — an empty in-app lookup is a REASON to open the web page, not grounds to hide it.
  // Nothing here ever needed the lookup: qrz_url() builds and sanitizes the URL from the call
  // alone. The card still says "Tab or press Lookup for name / QTH" below, so an active link is
  // not mistaken for a resolution.

  const avatarInner = (
    <>
      <span className="recall-avatar-initials" aria-hidden>
        {initials(cu)}
      </span>
      {image && (
        // CSP is null (tauri.conf.json) so the remote callbook image loads directly. Keyed by
        // URL so a new call's photo starts fresh; on a broken/hotlink-blocked URL it hides
        // itself, revealing the initials underneath.
        <img
          key={image}
          className="recall-avatar-img"
          src={image}
          alt=""
          loading="lazy"
          onError={(e) => {
            e.currentTarget.style.display = 'none'
          }}
        />
      )}
    </>
  )

  // The card capped in the rail it shares (Operate's `bounded`), not the full card drawn from it.
  const rail = bounded && !full
  const badges = (
    <div className="recall-badges">
      {/* ⭐ FIRST in the row, and SOLID where the lifetime badge beside it is tinted — the
          same idiom `.b4-chip.b4-band` already uses in this cockpit's roster and decode
          feed, where solid means the narrower scope. Two chips both reading "Dupe" in the
          same red is the misread this ordering and weight exist to prevent: at contest
          speed the eye takes the solid one first, and that is the one that blocks. */}
      {contestDupe === 'own' && (
        <span
          className="recall-badge contest-dupe"
          /* FOUR literal call sites rather than one with a computed key: the i18n
             extractor reads keys statically, and a ternary INSIDE `t()` hides them
             from it — they read as orphan entries nobody references, and the
             unreadable-call-site ratchet ticks up. Both guards caught it.
             The `…AnyBand` pair takes no {{band}} at all, which is the fix: under a
             ruleset that works a station once regardless of band, the band the
             operator is sitting on is the one place the contact is NOT. */
          title={
            contestDupeByBand
              ? contestLogsDupes
                ? t('recall.contestDupe.titleLogged', { band: band ?? '' })
                : t('recall.contestDupe.title', { band: band ?? '' })
              : contestLogsDupes
                ? t('recall.contestDupe.titleLoggedAnyBand')
                : t('recall.contestDupe.titleAnyBand')
          }
        >
          {t('recall.contestDupe.label')}
        </span>
      )}
      {contestDupe === 'club' && (
        <span
          className="recall-badge club-dupe"
          title={t('recall.clubDupe.title', { band: band ?? '' })}
        >
          {t('recall.clubDupe.label')}
        </span>
      )}
      {potaDupe && (
        <span
          className="recall-badge dupe"
          title={t('recall.potaDupe.title', {
            park: potaDupe.park,
            band: potaDupe.qso.band ?? '',
            mode: potaDupe.qso.mode ?? '',
            time: fmtTime(potaDupe.qso.whenUnix),
          })}
        >
          {t('recall.potaDupe.label', { park: potaDupe.park })}
        </span>
      )}
      {!activating && hist.dupeThisBand && band && (
        <span className="recall-badge dupe" title={t('recall.dupe.title', { band })}>
          {t('recall.dupe.label', { band })}
        </span>
      )}
      {confirmed && (
        <span
          className="recall-badge ok"
          title={t('recall.confirmed.title', {
            confirmed: hist.confirmedCount,
            count: hist.count,
          })}
        >
          ✓
        </span>
      )}
      {needed && (
        <span className="recall-badge need" title={t('recall.need.title')}>
          ★ {needed}
        </span>
      )}
    </div>
  )
  const expand = rail && (
    <button
      type="button"
      className="recall-expand"
      aria-haspopup="dialog"
      aria-expanded={opened != null}
      aria-label={t('recall.full.open', { call: cu })}
      title={t('recall.full.open', { call: cu })}
      // The avatar's focus guard: a click must not pull the caret out of whatever has it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        const el = e.currentTarget
        setOpened((o) => (o ? null : { anchor: el, keyboard: e.detail === 0 }))
      }}
    >
      ⤢
    </button>
  )
  const close = <PaneCloseButton title={paneTitle ?? cu} onRemove={onRemove} hideNote={hideNote} />
  const fullCard = opened && (
    <RecallCardPopover anchor={opened.anchor} keyboard={opened.keyboard} label={t('recall.full.aria', { call: cu })} onClose={closeFull}>
      <RecallPanel {...props} bounded={false} kept={false} board={false} line={false} lastFirst={false} onRemove={undefined} grip={undefined} full />
    </RecallCardPopover>
  )

  // The one-line card: the head's words on one line, its ✕ and its ⤢; the whole card behind the ⤢.
  if (rail && line)
    return (
      <div className={`${recallCardClass(true, kept, board)} recall-rail recall-line`}>
        <div className="recall-head" data-pane-grip={grip}>
          <div className="recall-id">
            <div className="recall-name-row">
              <span className="recall-name" title={nm || cu}>
                {nm || cu}
              </span>
              {nm && <span className="recall-call mono">{cu}</span>}
              <FlagMark call={cu} entity={entity} named={ctry !== entity} />
              {ctry && (
                <span className="recall-line-country" title={ctry}>
                  {ctry}
                </span>
              )}
              {badges}
            </div>
          </div>
          <div className="recall-acts">
            {close}
            {expand}
          </div>
        </div>
        {fullCard}
      </div>
    )

  return (
    <div className={`${recallCardClass(bounded && !full, kept && !full, board && !full)}${rail && board ? ' cockpit-recall-hold' : ''}${rail ? ' recall-rail' : ''}${lastFirst ? ' recall-dated' : ''}${full ? ' recall-card-full' : ''}`}>
      <div className="recall-head" data-pane-grip={full ? undefined : grip}>
        {/* Same open_qrz_page path as the roster/logbook ↗ buttons: the Rust command derives
            and sanitizes https://www.qrz.com/db/<base call>, so nothing URL-shaped is built
            here. Failures are TOASTED, not swallowed — there is no global unhandledrejection
            handler in this app, so a `.catch(() => {})` here (the old AprsStationCard-style
            fire-and-forget) turned a browser that refused to launch into "nothing happened",
            which is indistinguishable from a dead button. */}
        <button
          type="button"
          className="recall-avatar"
          title={t('recall.qrz.title', { call: cu })}
          aria-label={t('recall.qrz.title', { call: cu })}
          // preventDefault on mousedown (the park-picker guard, above in LogEntry): the
          // browser-default focus-on-mousedown must not yank the caret out of the log form
          // mid-entry — the opened browser window takes over; nothing in-app moves or scrolls.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            void withErrorToast(() => openQrzPage(cu), t('recall.qrz.error', { call: cu }))
          }
        >
          {avatarInner}
          <span className="recall-avatar-qrz" aria-hidden>
            ↗
          </span>
        </button>
        <div className="recall-id">
          <div className="recall-name-row">
            {/* One line, an ellipsis only when it truly cannot fit; the whole name in the tooltip. */}
            <span className="recall-name" title={nm || cu}>
              {nm || cu}
            </span>
            {nm && <span className="recall-call mono">{cu}</span>}
            <FlagMark call={cu} entity={entity} named={ctry !== entity} />
            {/* In the rail the badges join the name's row, after the call: beside the whole head they took up
                to 42% of a ~260 px card and squeezed the name to a word a line. The row wraps, so on a wide
                card they sit beside the call and add no height; on a narrow one they wrap under the name. */}
            {rail && badges}
          </div>
          {lastFirst && prior[0] && (
            <div className="recall-last">
              <span className="recall-log-date mono">{fmtDate(prior[0].whenUnix)}</span>
              <span className="recall-log-bm">{[prior[0].band, prior[0].mode].filter(Boolean).join(' ')}</span>
            </div>
          )}
          <div className="recall-where">
            {/* Names the button the operator actually sees: the log strip's callbook button is
                "Lookup" (it answers from QRZ or HamQTH), not "QRZ". */}
            {(where && whereNode) ||
              (hasLookup ? <span className="recall-where-empty">{t('recall.where.empty')}</span> : null)}
          </div>
          {geo && (
            <div className="recall-geo mono" title={geoTitle}>
              {geo}
            </div>
          )}
          {noGeo && <div className="recall-geo">{noGeo}</div>}
          {/* #204: the station this one is calling — one click to that station's card. */}
          {calling && onShowCall && calling.trim().toUpperCase() !== cu && (
            <button
              type="button"
              className="recall-calling mono"
              title={t('recall.calling.title', { call: calling.trim().toUpperCase() })}
              onClick={() => onShowCall(calling.trim().toUpperCase())}
            >
              {t('recall.calling.label', { call: calling.trim().toUpperCase() })}
            </button>
          )}
        </div>
        {!rail && badges}
        {/* Last in the identity row, after the badges — the card's head IS its pane head,
            and `.cockpit-popout`'s margin-left:auto parks the ✕ at the top-right corner
            where every other pane in the app keeps it. In the rail the ✕ and the ⤢ (only there:
            everywhere else the card is drawn whole in a pane that scrolls) stand in ONE narrow
            column, ✕ over ⤢, so the two cost the name one button's width, not two. The full card
            has neither: its box closes. */}
        {rail ? (
          <div className="recall-acts">
            {close}
            {expand}
          </div>
        ) : (
          !full && close
        )}
      </div>

      {historyNotice}
      {lastNote && (
        <div className="recall-note" title={t('recall.note.title')}>
          📝 {lastNote}
        </div>
      )}

      {prior.length > 0 && (
        <div className="recall-log">
          <div className="recall-log-head">
            {t('recall.log.head')} <span className="recall-log-count">{hist.count}</span>
          </div>
          {/* role=list: jsdom/AT reachability for rows scrolled under the em ceiling —
              carried over from the compact variant's list when compact was deleted. */}
          <div
            className="recall-log-list"
            role="list"
            aria-label={t('recall.log.aria', { call: cu })}
            onKeyDown={openLog ? roving.containerProps.onKeyDown : undefined}
          >
            {prior.map((q, i) => {
              // Comment only — the private note is surfaced once, in the 📝 line above (showing
              // it here too would duplicate the newest QSO's note).
              const cmt = (q.comment ?? '').trim()
              const rp = roving.rowProps(i)
              // THIS contact, by its id (`openRow`): the Logbook searches the call and opens its
              // editor on the row. An id follows the contact wherever the list moves it.
              return (
                <div
                  className={`recall-log-row${openLog ? ' clickable' : ''}`}
                  role="listitem"
                  key={`${q.whenUnix}-${i}`}
                  title={openLog ? (q.id ? t('logbook.row.edit', { call: cu }) : t('recall.log.row.title', { call: cu })) : undefined}
                  tabIndex={openLog ? rp.tabIndex : undefined}
                  ref={openLog ? (rp.ref as (el: HTMLDivElement | null) => void) : undefined}
                  onFocus={openLog ? rp.onFocus : undefined}
                  onClick={
                    openLog
                      ? () => {
                          rp.onClick()
                          openRow(q)
                        }
                      : undefined
                  }
                >
                  <span className="recall-log-date mono">{fmtDate(q.whenUnix)}</span>
                  <span className="recall-log-bm">{[q.band, q.mode].filter(Boolean).join(' ')}</span>
                  <span className="recall-log-rst mono">{rstPair(q)}</span>
                  {/* #162, the last half: this line was a clipped comment with the rest only
                      in the tooltip — the very thing the Logbook's Comment column stopped
                      doing in 1.13.0. Same fix, same shape: the comment is its own toggle, the
                      CELL is the clip container so `expanded` goes there, and the text is the
                      button's accessible name.
                      Both handlers stop the event, which the Logbook's does not have to. The
                      row underneath is a control of its own (#192 — open the Logbook filtered
                      to this call), and `useRovingList`'s handler on the LIST preventDefault()s
                      Enter/Space before a nested button is ever activated. Unhandled, reading a
                      comment throws the operator out of the card mid-contact, and on the
                      keyboard it never opens at all. */}
                  <span
                    className={`recall-log-cmt${openCmts.has(`${q.whenUnix}-${i}`) ? ' expanded' : ''}`}
                    title={cmt}
                  >
                    {cmt && (
                      <>
                        <span className="recall-log-cmt-text">{cmt}</span>
                        {/* ⚠️ THE TEXT IS NOT THE CONTROL, AND THAT IS THE POINT. It was, and it
                            broke #192: the row underneath opens the Logbook filtered to this
                            call, a comment-shaped button spanning the cell put itself under that
                            click, and `stopPropagation` then swallowed it — so clicking a prior
                            contact stopped opening the Logbook wherever a comment existed. The
                            compiled-browser suite caught it; nothing in jsdom could, because
                            jsdom does not lay out and the defect was a button covering a click
                            target. A small affordance takes the click for itself and leaves the
                            rest of the row doing what it has always done. */}
                        <button
                          type="button"
                          className="recall-log-cmt-toggle"
                          aria-expanded={openCmts.has(`${q.whenUnix}-${i}`)}
                          aria-label={t('recall.log.comment.readAria')}
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleCmt(`${q.whenUnix}-${i}`)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
                          }}
                        />
                      </>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {fullCard}
    </div>
  )
}
