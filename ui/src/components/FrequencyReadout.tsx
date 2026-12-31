// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): the readout's
// name, its three tooltips and the two screen-reader announcements are in the catalog under
// `freq.readout.*`. Nothing here transmits.
//
// The units rule lands on the DIAL itself: the formatted MHz, every digit's decade, the step
// labels (`100 Hz`, `1 MHz`) and the `MHz` unit are measurements and stay in the code — a
// decimal comma in any of them would be an operating fault, not a wording one.
import { useEffect, useRef, useState } from 'react'
import { announce } from '../announce'
import { parseOperatorNumber } from '../numInput'
import { t } from '../i18n'

/** The unit printed beside the dial. A unit symbol, not a word. */
const MHZ = 'MHz'
/** The radio's own names for its two receivers, the same on every front panel. */
export const RECEIVER_NAME = { main: 'Main', sub: 'Sub' } as const
/** Trails a dial the station has not read back yet. A glyph, not prose: it says "still going",
 * the same in every language, and it is paired with `aria-busy` for a reader that cannot see it. */
const PENDING = '…'

/** Format a dial frequency (MHz) for DISPLAY — 5 decimals (10 Hz resolution). */
export function formatDialMhz(mhz: number): string {
  return mhz.toFixed(5)
}
/** "Essentially unchanged" tolerance for a committed edit (MHz) — 5 Hz. Skips a no-op QSY. */
const UNCHANGED_EPS = 5e-6

/** One character of a formatted dial plus the DECADE (power of ten, in Hz) that one wheel notch
 *  on it moves. `decade: null` = not a digit (the decimal point) — inert by construction. */
export interface DialDigit {
  ch: string
  decade: number | null
}

/**
 * Tag each digit of a formatted dial with its decade, read off the STRING'S OWN SHAPE.
 *
 * Never a fixed index: the integer part is 1 char on 160 m (`1.83400`) and 4 on 23 cm
 * (`1296.17400`), so "the 1 MHz digit is at index 1" is wrong on almost every band. The digit
 * immediately left of the '.' is 10^6 Hz; each step left is one decade up, each step right of
 * the '.' one decade down. `formatDialMhz` is 5 decimals, so 10^1 (10 Hz) is the finest digit
 * that exists.
 */
export function dialDigits(text: string): DialDigit[] {
  const dot = text.indexOf('.')
  const intLen = dot < 0 ? text.length : dot
  return [...text].map((ch, i) =>
    ch < '0' || ch > '9'
      ? { ch, decade: null }
      : { ch, decade: i < intLen ? 6 + (intLen - 1 - i) : 6 - (i - intLen) },
  )
}

/** Keys the per-digit keyboard equivalent claims (and therefore must not let bubble). */
const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

/** A decade as the operator reads it — the label on the hover tooltip and the announcement. */
function stepLabel(decade: number): string {
  const hz = 10 ** decade
  return hz >= 1e6 ? `${hz / 1e6} MHz` : hz >= 1e3 ? `${hz / 1e3} kHz` : `${hz} Hz`
}

interface Props {
  dialMhz: number
  /** The number the entry field opens with, where that is not the one shown: the Sked frequency while the Moon steers. */
  typeMhz?: number
  /** Band chip label rendered beside the number; omit to hide (e.g. when the caller shows its own). */
  band?: string
  /** hero = big focal readout (var(--fs-display)); compact = strip-sized (17px). */
  size?: 'hero' | 'compact'
  /** When set, clicking (or Enter/Space) swaps to a MHz entry input; onCommit fires on Enter, or
   * when the operator clicks elsewhere in the app with a valid frequency in it. Esc cancels. On a
   * dial whose digits tune (`digitTune` + `onTuneHz`), a click ON A DIGIT steps it instead, and
   * the click that opens the input is one on the readout's non-digit parts. */
  editable?: boolean
  onCommit?: (mhz: number) => void
  /** Out-of-band / TX-inhibited — the number renders in the TX (red) color. */
  txBlocked?: boolean
  title?: string
  /** Disable entry (e.g. CAT down) — still shows the number, just not clickable. */
  disabled?: boolean
  /** PER-DIGIT tuning (the main dial only). Each digit becomes its own hit region carrying
   * `data-decade` — the power of ten in Hz one wheel notch on it moves — and the readout gains
   * Left/Right digit selection + Up/Down stepping for the keyboard.
   *
   * OFF by default, and that is load-bearing: the WHEEL listener lives in the PARENT (one
   * listener, one coalescer — see CockpitHeader), and the readouts the operator excluded
   * (TopBar, Settings, the memory rows) sit inside scrollable lists where capturing the wheel
   * would trap normal page scrolling. With it off this renders the single text node it always
   * did, byte for byte. */
  digitTune?: boolean
  /** Apply a signed Hz delta — the KEYBOARD half of per-digit tuning. Route it through the same
   * coalesced target the wheel uses (CockpitHeader passes `useWheelTune`'s applier): two
   * optimistic targets on one dial is the failure this whole design avoids. */
  onTuneHz?: (hz: number) => void
  /** THE OPTIMISTIC DIAL, and the only thing in this app that is one. The MHz this browser has
   * asked a remote station for, shown at once so the digits follow the wheel at frame rate instead
   * of waiting a round trip. It is a DISPLAY value and it is kept out of every shared object on
   * purpose: `dialMhz` above — the station's own reading — is what the band, the mode, the
   * privilege shading, the TX controls and the S-meter go on reading, here and everywhere else.
   *
   * While it differs from `dialMhz` the station has not shown it yet, so it renders dimmed with a
   * trailing ellipsis and `aria-busy`: what you see is what was asked for, not what the radio has
   * confirmed. When the station's reading catches up the two agree and it renders as any other
   * dial. Nothing passes it since the hosted page's wheel tuning went; whatever passes it next must
   * not leave it standing: revert it, and say so, if the station never confirms it. */
  provisionalMhz?: number
  /** The receiver this dial belongs to, on a radio that says which one is selected: named above the unit, out of the
   *  row's flow, so it never moves a digit or the header. Omitted on every other radio. */
  receiver?: 'main' | 'sub' | null
}

/**
 * The shared, prominent frequency readout for all three mode families (digital, CW, Phone): big
 * accent-colored MHz, monospace + tabular-nums so digits don't jitter while tuning. When `editable`,
 * activating it (click or Enter/Space) swaps in a decimal MHz input — Enter commits, and so does
 * leaving the field with a valid frequency in it; Esc cancels.
 *
 * #511/#454 — BLUR COMMITS, on every surface. It used to cancel on a live rig, so typing a
 * frequency and clicking anywhere else threw it away without a word (SSTV, the cockpit headers);
 * only the staged Settings form committed on blur. Something that is not a frequency still
 * commits nothing, exactly as Enter refuses it. Two blurs the operator did not cause never
 * commit: the window losing focus, and a dialog opening by itself and taking focus. Both leave
 * the draft open for the operator to finish or Esc.
 */
export function FrequencyReadout({
  dialMhz,
  typeMhz,
  band,
  size = 'hero',
  editable = false,
  onCommit,
  txBlocked = false,
  title,
  disabled = false,
  digitTune = false,
  onTuneHz,
  provisionalMhz,
  receiver,
}: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // Closed by Enter or Esc. Removing the focused input fires a blur in Chromium (WebView2), and
  // that blur must not commit after an Esc, or commit a second time after an Enter.
  const closedRef = useRef(false)
  const canEdit = editable && !disabled
  // The number ON SCREEN: what was asked for while the station catches up, its own reading
  // otherwise. Every judgement in this file that is not the digits themselves — TX blocking, the
  // band chip, what is announced — keeps reading `dialMhz`, which is the station's.
  const shown = provisionalMhz ?? dialMhz
  const opens = typeMhz ?? shown
  const awaiting = provisionalMhz !== undefined && Math.round(provisionalMhz * 1e6) !== Math.round(dialMhz * 1e6)
  const text = formatDialMhz(shown)
  const digits = digitTune ? dialDigits(text) : null
  // The digit the KEYBOARD spins (the wheel takes the one under the pointer instead). null until
  // the operator asks for one, so a mouse user never sees a selection they did not make.
  const [selDecade, setSelDecade] = useState<number | null>(null)
  // Announce the DIAL, never the digit: a spin that reads "four… five… six" is a stutter, and
  // the bus already coalesces a burst into one utterance (announce.ts). Fires off the committed
  // dial, so it says where the rig actually landed, not where we aimed.
  const kbTunedRef = useRef(false)
  useEffect(() => {
    if (!kbTunedRef.current) return
    kbTunedRef.current = false
    announce(t('freq.readout.announce.dial', { dial: formatDialMhz(dialMhz) }))
  }, [dialMhz])

  const startEdit = () => {
    if (!canEdit) return
    // Seed at 10 Hz, as displayed. From the number ON SCREEN, so opening the field never rewrites
    // the digits the operator was looking at (identical to the dial wherever there is no
    // provisional value, which is everywhere but the remote main dial).
    setDraft(opens.toFixed(5))
    closedRef.current = false
    setEditing(true)
  }
  const commit = () => {
    // The comma-decimal handling used to live HERE and only here, as a bare
    // `.replace(',', '.')` — correct, undocumented, and unshared, so the three other numeric
    // input sites in the tree each got it wrong (see `numInput.ts`). Same behaviour, one
    // implementation, and now stricter: a valid PREFIX like `14.0.74` is refused instead of
    // silently tuning the rig to 14 MHz.
    if (closedRef.current) return
    closedRef.current = true
    const v = parseOperatorNumber(draft)
    setEditing(false)
    if (!canEdit) return
    // Skip a no-op commit (opened + Enter/blur without changing) so it never fires a spurious QSY.
    if (Number.isFinite(v) && v > 0 && Math.abs(v - opens) >= UNCHANGED_EPS) onCommit?.(v)
  }

  // ── The keyboard equivalent of hover-and-scroll ───────────────────────────────────────────
  // A screen-reader user cannot hover. The readout is ALREADY one tab stop when editable, and it
  // stays one: ARIA gives `button` presentational children, so nine focusable digits inside it
  // would be both a violation and nine tab stops ahead of Stop TX in every cockpit header
  // (PanelsMenu.tsx:139 records what that costs). Left/Right pick the digit, Up/Down spin it.
  const decades = digits?.flatMap((d) => (d.decade == null ? [] : [d.decade])) ?? [] // high→low
  const canTuneDigits = !disabled && digits != null && onTuneHz != null && decades.length > 0
  const stepDigit = (key: string) => {
    if (!canTuneDigits) return
    const hi = decades[0]
    const lo = decades[decades.length - 1]
    // No selection yet ⇒ the 100 Hz digit, the strip's default step. The FIRST arrow only selects; it never also moves the selection.
    const cur = selDecade == null ? Math.max(lo, 2) : Math.min(hi, Math.max(lo, selDecade))
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const next =
        selDecade == null ? cur : Math.min(hi, Math.max(lo, cur + (key === 'ArrowLeft' ? 1 : -1)))
      setSelDecade(next)
      announce(t('freq.readout.announce.digit', { step: stepLabel(next) }))
      return
    }
    setSelDecade(cur)
    kbTunedRef.current = true
    // Exactly `10 ** decade` Hz — the carry a real VFO does falls out of the arithmetic
    // (14.1990 + 1 kHz = 14.2000), with no digit-by-digit logic to get wrong.
    onTuneHz(10 ** cur * (key === 'ArrowUp' ? 1 : -1))
  }

  if (editing) {
    return (
      <span className={`readout ${size} editing`}>
        <input
          className="readout-input mono"
          inputMode="decimal"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Keep typing keys (Space, Esc, PgUp…) from reaching the cockpit's global shortcuts
            // (spacebar-PTT, Esc-abort) while entering a frequency.
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              closedRef.current = true
              setEditing(false)
            }
          }}
          onBlur={(e) => {
            // The WINDOW lost focus (alt-tab, a notification, another program): not the operator leaving the
            // field. Keep the draft open and uncommitted; Chromium refocuses this input when the window returns
            // (measured: blur with document.hasFocus() false, focus again on return).
            if (!document.hasFocus()) return
            // A dialog that opened by itself (the log prompt's autoFocus) took focus: never tune on that.
            // The draft stays open, uncommitted, for the operator to finish or Esc. A dialog the field is
            // itself inside (a staged Settings form) still commits as before.
            const to = e.relatedTarget instanceof Element ? e.relatedTarget : null
            const dialog = to?.closest('[role="dialog"],[role="alertdialog"]')
            if (dialog && !dialog.contains(e.currentTarget)) return
            commit()
          }}
          aria-label={t('freq.readout.dial.label')}
        />
        <span className="readout-unit">{MHZ}</span>
      </span>
    )
  }

  return (
    <span
      className={`readout ${size}${txBlocked ? ' blocked' : ''}${canEdit ? ' editable' : ''}${awaiting ? ' awaiting' : ''}`}
      aria-busy={awaiting || undefined}
      title={
        title ??
        (canTuneDigits
          ? t('freq.readout.title.digitTune')
          : canEdit
            ? t('freq.readout.title.editable')
            : t('freq.readout.dial.label'))
      }
      role={canEdit || canTuneDigits ? 'button' : undefined}
      tabIndex={canEdit || canTuneDigits ? 0 : undefined}
      onClick={(e) => {
        // THE FLDIGI CLICK: on a tuneable dial, a click on a DIGIT steps it by its place value —
        // up from the digit's top half, down from its bottom half — through the same applier the
        // wheel and the arrows use, so the same gates and band-edge parking apply. Every click
        // counts (three quick clicks are three steps), which is why typing a frequency is NOT on
        // double-click: it stays on the readout's non-digit parts (the MHz unit, the '.', the
        // band chip) and on Enter/Space.
        const digit = canTuneDigits ? (e.target as Element).closest?.('[data-decade]') : null
        if (digit && e.currentTarget.contains(digit)) {
          const box = digit.getBoundingClientRect()
          const up = e.clientY < box.top + box.height / 2
          onTuneHz!(10 ** Number(digit.getAttribute('data-decade')) * (up ? 1 : -1))
          return
        }
        startEdit()
      }}
      onKeyDown={(e) => {
        if (canTuneDigits && ARROW_KEYS.includes(e.key)) {
          e.preventDefault()
          // Same reason as the Space guard below: an arrow this readout handled must never ALSO
          // reach the cockpit's window-level shortcuts. Arrows are free there today (CW uses
          // PageUp/PageDown for WPM, Phone uses Space) — that is luck, not a contract.
          e.stopPropagation()
          stepDigit(e.key)
          return
        }
        if (canEdit && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          // CRITICAL: stop Space from reaching the Phone cockpit's window-level spacebar-PTT — the
          // readout is a role=button span (not exempted by its INPUT/TEXTAREA field check), so
          // without this, Space here would key the transmitter (and mounting the edit input moves
          // focus so the keyup is swallowed → a stuck open carrier).
          e.stopPropagation()
          startEdit()
        }
      }}
    >
      <span className="readout-val" data-digit-tune={digits ? (canTuneDigits ? 'on' : 'off') : undefined}>
        {/* One `.map()` inside ONE JSX expression: no whitespace text nodes between the digits,
            which is the only way span-splitting could open a visible gap. The '.' stays a bare
            string child — smaller DOM, and it is deliberately not a hit region. */}
        {digits
          ? digits.map((d, i) =>
              d.decade == null ? (
                d.ch
              ) : (
                <span
                  key={i}
                  className={`readout-digit${d.decade === selDecade ? ' sel' : ''}`}
                  data-decade={d.decade}
                >
                  {d.ch}
                </span>
              ),
            )
          : text}
      </span>
      {/* Mounted for as long as this readout HAS a provisional dial, not only while one is
          unconfirmed: it is a flex item, so appearing and disappearing per burst would shift the
          unit and the band chip beside it on every wheel step. One appearance per spin, and the
          digits themselves never move (they are the first item in the row). Decoration — the
          meaning is on `aria-busy` above. */}
      {provisionalMhz !== undefined &&
        <span className={`readout-awaiting${awaiting ? '' : ' settled'}`} aria-hidden="true">{PENDING}</span>}
      <span className="readout-unit">
        {receiver && (
          <span className="readout-receiver" title={t('freq.readout.receiver.title', { receiver: RECEIVER_NAME[receiver] })}>
            {RECEIVER_NAME[receiver]}
          </span>
        )}
        {MHZ}
      </span>
      {band && <span className="band-chip active">{band}</span>}
    </span>
  )
}
