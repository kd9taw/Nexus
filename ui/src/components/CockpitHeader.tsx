// ⚠️ THIS FILE IS **PARTIAL** ON THE i18n LIST (i18n/hardcoded-strings.test.ts) for the CAT
// pill's two plates alone. The TX-enable latch, Tune, ATU and Stop TX it used to draw for six
// cockpits — and their deferred labels — moved to the TX strip under the scope
// (`CockpitTxStrip`, 2026-10-01); nothing in this header starts or stops a transmission.
//
// Everything else in the header is migrated under `cockpit.header.*`: the wheel-tune tooltips,
// the band-edge toast, the power slider (a CONFIGURATION control on the transmit path, which
// moves exactly as PTT Method and the drive slider did) and the CAT pill's two states.
import { localizeRefusal } from '../radioRefusal'
import { useEffect, useRef } from 'react'
import { AmpStrip } from './AmpStrip'
import { WheelRange } from './WheelRange'
import type { ReactNode, RefObject } from 'react'
import type { AppSnapshot } from '../types'
import { isOnAir } from '../types'
import { bandLabelForMhz, bandRangeForLabel } from '../band'
import { pushToast } from '../toast'
import { FrequencyReadout } from './FrequencyReadout'
import { useWheelTune } from '../useWheelTune'
import { wheelDialOf, wheelTuneOpen } from '../wheelTuningPolicy'
import { zeroLowerDigits } from '../features/zeroLowerDigits'
import { t } from '../i18n'
import { catDetailText } from '../features/catDetail'
import { txOtherDialWords } from '../features/txOtherDial'
import { steeredDialMhz } from '../features/widgets/ft/moonSteer'

/** The header's annunciator plates — state, not prose: the CAT link's ✓/✗ pill. */
const CAT_OK = 'CAT ✓'
const CAT_BAD = 'CAT ✗'

/**
 * Shared cockpit header for the Phone, Digital (FT8/FT4) and CW cockpits.
 *
 * The design goal (operator request): the BASE cross-mode controls — the big frequency readout,
 * power and the CAT status — render in the SAME screen position in every cockpit,
 * so an operator switching modes finds them where they left them. The MODE-SPECIFIC controls stay
 * unique per mode and are injected through slots (`modeIndicator`, `bandControl`, `frequencyExtras`,
 * and `children` for the rest) — never forced to look identical, only positioned consistently.
 *
 * Layout regions (left→right, wrapping): identity · frequency(+extras+band) ·
 * mode-extras(elastic) · actions(power·CAT, pinned right). Every region wraps + has min-width:0 so
 * nothing clips off-screen at a non-maximized width or 110–125% UI zoom.
 *
 * NOTHING HERE MAY COME AND GO WITH THE RADIO'S STATE (2026-11-07). The header stands above the TX
 * strip, so a box it adds or drops re-wraps it and moves Stop TX: Split drawn only with CAT, a state
 * word appearing, and the transmitter alarm's own row each moved it 26 to 56 px. A control CAT cannot
 * serve is drawn disabled; state words stand in `.ch-statecell` (zero wide to the line breaker); the
 * transmitter alarm is the TX strip's last line (`CockpitTxStrip` `alarm`), under Stop TX.
 *
 * NO TRANSMIT CONTROLS (2026-10-01). The TX-enable latch, Tune, the rig's ATU
 * and Stop TX left this header for the TX strip under the scope (`CockpitTxStrip`), FT's cluster
 * in FT's order on every screen: a header that wraps put Stop TX at four different places, Tune at
 * seven, and under the dock at the 150–175 % pins.
 */
export interface CockpitHeaderPower {
  /** 0..1 for drive, 0..100 for RF power; null means the station has not reported it. */
  value: number | null
  unit: '%' | 'drive'
  onChange: (v: number) => void
  label?: string
  title?: string
  onPointerDown?: () => void
  onPointerUp?: () => void
  /** How far one mouse-wheel notch moves the slider (#384); a wheel burst is a drag, between the
   *  two ends above. Omitted: the wheel does nothing here, as in every cockpit but Phone. */
  wheelStep?: number
  /** − and + after the readout, each moving the percentage ON SCREEN by exactly one, clamped to 0–100 (#626): the
   *  square law makes one slider step a different number of percent at each end of the travel. FT's Drive, and the
   *  RTTY, PSK and JS8 screens' sliders; never Phone's or SSTV's. */
  steps?: boolean
  /** Whether the station has reported the level the steps would move. Omitted: `value != null`. A screen that keeps a
   *  value of its own before the rig answers (RTTY's and PSK's RF power start at 100) passes the read-back's presence
   *  here, so its − / + wait, disabled, for the rig's number rather than step from a guess. */
  reported?: boolean
}

export interface CockpitHeaderProps {
  snap: AppSnapshot
  onSnap?: (s: AppSnapshot) => void
  /** Mode/tier indicator, fixed left region (FT8/FT4 tier · Phone AUTO/USB/LSB/FM · CW badge). */
  modeIndicator: ReactNode
  /** Band control, fixed band region (BandPicker for Phone/CW, band-plan select for FT8). */
  bandControl: ReactNode
  /** Commit a typed dial (MHz). Omit ⇒ the readout is display-only. */
  onCommitDial?: (mhz: number) => void
  /** Enable mouse-wheel tuning over the readout (Phone/CW). */
  wheelTune?: boolean
  /** PER-DIGIT wheel tuning on the readout (operator request): hover the 100 Hz digit and one
   * notch moves 100 Hz, hover the 1 MHz digit and one notch moves 1 MHz, carrying like a real
   * VFO. Opt-in per cockpit so it reaches the five MAIN dials and nothing else — the readouts
   * that live inside scrollable lists (TopBar, Settings, the memory rows) reach FrequencyReadout
   * through FrequencyControl instead and must keep their page scroll. */
  digitTune?: boolean
  /** Wheel step (Hz), shared with the scope wheel-tune selector. */
  wheelStepHz?: number
  /** Wheel sensitivity (Settings). */
  wheelSensitivity?: number
  /** Extra tuning affordances right of the readout (Phone/CW pass <TuningStrip showReadout={false}/>). */
  frequencyExtras?: ReactNode
  /** Mode-specific control cluster (consistent middle / second-row location). */
  children?: ReactNode
  /** Extra controls pinned into the actions cluster, BEFORE the power slider — the cluster is
   *  `margin-left:auto`, so adding at the front never moves the base controls out from under
   *  the operator. */
  actions?: ReactNode
  /** RF/drive power — OMIT for CW (no RF power); the region collapses. */
  power?: CockpitHeaderPower
  /** Override the derived CAT ✓/✗ pill. */
  catStatus?: ReactNode
  /** PINNED: the header parks at the top of its shell when the shell scrolls, so the mode, the
   *  dial, the band, ⊞ Panels, power and CAT never leave the window (`.cockpit-header-pinned`,
   *  cockpit-panes.css). The cockpit's TX strip then parks under it, not over it (CockpitTxStrip
   *  measures it). SSTV, RTTY and PSK pin theirs. Where the header, the strip and the dock would not
   *  all fit the window the strip unpins it again (`data-pin="off"`), so it never covers a stop control. */
  pinned?: boolean
}

/** What to say when a wheel burst PARKS on a band edge, naming the edge it stopped at — the
 *  direction of travel picks which end of the CURRENT band to quote. Empty when the dial is
 *  already off-plan (there is no "current band" to name an edge of, and nothing was stopped).
 *
 *  ⚠️ NOT A REFUSAL ANY MORE, and the wording carries the difference. It used to be one: the
 *  wheel would not write a target off the band plan, so "outside the band plan" at `error`
 *  severity described what had just happened. Since the 2026-08-13 ruling — listening off the
 *  ham bands is first-class — the wheel tunes anywhere; what remains is the runaway guard,
 *  which stops a fast burst ON the edge so a single flick cannot carry the dial off the band
 *  by accident. One more deliberate gesture goes straight past. Calling that an error told the
 *  operator they had been refused when they had not, and `error` speaks it into the assertive
 *  live region on top. */
export function edgeMessage(dialMhz: number, targetMhz: number): string {
  const label = bandLabelForMhz(dialMhz)
  const range = label ? bandRangeForLabel(label) : null
  if (!range) return ''
  const up = targetMhz > dialMhz
  const edge = up ? range.hi : range.lo
  // Two WHOLE sentences, one per direction — never a stem with `up`/`down` glued on the end,
  // which no language with a different word order could take. The band name and the edge
  // frequency are invariant tokens and are formatted here, not by the catalog. Each key is
  // written out so the catalog guard can see both of them.
  const vals = { band: label, edge: edge.toFixed(4) }
  return up ? t('cockpit.header.bandEdge.up', vals) : t('cockpit.header.bandEdge.down', vals)
}

/** The header's own popovers that render INSIDE it (not portaled): ⊞ Panels' menu. */
const IN_HEADER_POPOVER = '.panels-menu-pop'

/** A PINNED header is a stacking context at the TX strip's and the dock's level (z 4) and comes before
 *  them, so they paint over it — which is right for the header and wrong for a menu it opens: ⊞ Panels'
 *  menu (z 70 inside the header) hung down over the strip and the dock and half its items were under
 *  them (RTTY at 1366×768 / 150 %, measured). While such a popover is open the header carries
 *  `data-menu="open"` and stands one step higher (cockpit-panes.css); closed, it is back at 4, so
 *  nothing of the header itself ever covers a stop control. An unpinned header is not lifted (the
 *  `[data-pin='off']` rule after the lift resets it), and an unpinned header is never watched. */
function usePopoverLift(ref: RefObject<HTMLDivElement | null>, pinned: boolean) {
  useEffect(() => {
    const head = ref.current
    if (!pinned || !head || typeof MutationObserver === 'undefined') return
    const sync = () => {
      const open = head.querySelector(IN_HEADER_POPOVER) != null
      if (open) head.setAttribute('data-menu', 'open')
      else head.removeAttribute('data-menu')
    }
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(head, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      head.removeAttribute('data-menu')
    }
  }, [ref, pinned])
}

/** The words for a licence lock that is the data MODE alone (the engine's `dataModeRefusal`): the
 *  frequency would key for another mode, so name the rule that refuses this one, and the mode. */
function dataModeLockTitle(why: NonNullable<AppSnapshot['radio']['dataModeRefusal']>): string {
  const mode = why.mode
  switch (why.rule) {
    case 'tooWide':
      return t('cockpit.header.readout.txLock.tooWide', { mode })
    case 'tooFast':
      return t('cockpit.header.readout.txLock.tooFast', { mode })
    case 'fixedCentre':
      return t('cockpit.header.readout.txLock.fixedCentre', { mode })
  }
}

export function CockpitHeader({
  snap,
  onSnap,
  modeIndicator,
  bandControl,
  onCommitDial,
  wheelTune = false,
  digitTune = false,
  wheelStepHz = 100,
  wheelSensitivity,
  frequencyExtras,
  children,
  actions,
  power,
  catStatus,
  pinned = false,
}: CockpitHeaderProps) {
  const radio = snap.radio
  const catOk = radio.catOk === true
  const headRef = useRef<HTMLDivElement>(null)
  usePopoverLift(headRef, pinned)

  // ON AIR is the ARBITER's answer, not the FT slot flag: `transmitting` is written only
  // by the slot/beacon TX path, so a voice over, CW sending, the tune carrier, a held mic
  // key and SSTV all read as "RX" through it — the #57 report (FTdx10, Phone/CW showed no
  // TX). `txBusyReason` ships whenever ANY of the seven owners holds the transmitter; the
  // same rule the wheel-tune gate above already follows.
  const onAir = isOnAir(radio)

  const actionsBox = (
        <div className="ch-actions">
          {actions}

          {/* The amplifier's own controls. Rendered from `snap` with no prop of its own, so every
              cockpit using this header gets it and none can forget to pass it — and it renders
              NOTHING when no amplifier is configured, which is almost every station.
              ⛔ Not a stop control: an amplifier in standby does not end a transmission.
              Its buttons lock on the ON AIR sign's answer, so every over Nexus keys locks them —
              `transmitting || rigKeyed` left them live through a voice over, CW, RTTY, PSK, SSTV,
              a tune and Nexus's PTT whenever the amplifier's own flag did not say keyed (an
              Elecraft has none). Operator, 2026-09-27: it only ever refuses more. */}
          <AmpStrip
            amp={snap?.radio?.amp ?? null}
            radioTransmitting={onAir}
          />

          {power && <CockpitPower power={power} />}

          {catStatus ?? (
            <span
              className={`cockpit-cat ${catOk ? 'ok' : 'bad'}`}
              // `catDetail` is the backend's own report and passes through verbatim, but for a
              // launch Nexus refused itself (`catDetailText`).
              title={
                (radio.catDetail && catDetailText(localizeRefusal(radio.catDetail))) ||
                (catOk ? t('cockpit.header.cat.ok.title') : t('cockpit.header.cat.bad.title'))
              }
            >
              {catOk ? CAT_OK : CAT_BAD}
            </span>
          )}
        </div>
  )

  return (
    // `data-pin`: the TX strip turns it "off" where the header, the strip and the dock do not all fit
    // the window (CockpitTxStrip decidePin); it starts "on".
    <div ref={headRef} className={pinned ? 'cockpit-header cockpit-header-pinned' : 'cockpit-header'} data-pin={pinned ? 'on' : undefined}>
      <div className="ch-identity">{modeIndicator}</div>

      <div className="ch-freq">
        {/* The VFO display is a well (styles.css DISPLAY WELLS): dark in both themes. Only the
            readout — the band control, Tune and ATU beside it are controls and stay on the frame. */}
        <CockpitDial radio={radio} onSnap={onSnap} onCommitDial={onCommitDial} wheelTune={wheelTune} digitTune={digitTune} wheelStepHz={wheelStepHz} wheelSensitivity={wheelSensitivity} />
        {frequencyExtras && <div className="ch-freq-extras">{frequencyExtras}</div>}
        <div className="ch-band">{bandControl}</div>
      </div>

      {/* The actions ride at the END of the mode controls' own wrapping row, not as a header item
          after it. As a header item they were placed by their own width after a cluster that had
          already taken a whole line, so whenever the cluster wrapped they took a further line of
          their own (⊞ Panels and CAT alone at the right, a band of empty header above the scope)
          even when the cluster's last line had room for them. Inside it, `margin-left: auto`
          keeps them flush right on whichever line they land. With no mode controls passed they
          stay the header item they always were. */}
      {children != null ? <div className="ch-mode-extras">{children}{actionsBox}</div> : actionsBox}
    </div>
  )
}

/**
 * THE MAIN DIAL — the hero readout every cockpit header draws, with its wheel and per-digit tuning, as one
 * component so FT's radio line (features/widgets/ft/RadioLine) draws the same dial with the same gates.
 * Moved out of the header unchanged: the same element, the same title, the same one listener.
 */
export function CockpitDial({
  radio,
  onSnap,
  onCommitDial,
  wheelTune = false,
  digitTune = false,
  wheelStepHz = 100,
  wheelSensitivity,
  caption,
  well = true,
}: {
  radio: AppSnapshot['radio']
  onSnap?: (s: AppSnapshot) => void
  onCommitDial?: (mhz: number) => void
  wheelTune?: boolean
  digitTune?: boolean
  wheelStepHz?: number
  wheelSensitivity?: number
  /** A line drawn inside the well, under the number (FT's radio line at md and lg: the clarifiers that are on), in the
   *  well's own light-on-dark ink, as a rig's display shows its RIT. */
  caption?: ReactNode
  /** False where the host paints no display face behind the digits (Phone's and CW's VFO panel): the dial then stands
   *  on the panel in the page's own inks. A well's inks are made for the well's dark face and vanish without it. */
  well?: boolean
}) {
  const catOk = radio.catOk === true
  const dial = radio.dialMhz
  const readoutRef = useRef<HTMLDivElement>(null)
  // Wheel tuning over the readout (Phone/CW hunting) AND per-digit tuning, on ONE listener.
  //
  // WHY ONE. The digit hit regions render inside `.ch-readout`, the element this listener is on,
  // so a handler of their own would see every event twice — and with two optimistic targets and
  // two coalescers the two writes race, latest wins, and the digit's move is the one silently
  // discarded (measured). Here the digit under the pointer only chooses the STEP for that event,
  // so there is still one accumulator, one target and one flush: double-handling is
  // unrepresentable rather than guarded, and the selected step keeps driving everything it drives
  // today (the nudge buttons, the scope wheel, and the non-digit parts of the readout).
  //
  // Disabled while CAT is down or the transmitter is up — never move the VFO under a live over.
  //
  // ⚠️ `radio.txBusyReason` IS THE GATE, and `transmitting`/`tuning` are kept only as a
  // belt-and-braces for a snapshot too old to carry it. Those two flags alone were the bug
  // (2026-08-05): they reimplement `Engine::tx_owner()` and know 2 of its 7 owners, because
  // `transmitting` is written ONLY by the FT slot-TX path. A held mic key, the voice keyer, CW,
  // RTTY and SSTV all read as "transmitter free" through them. The soundcard modes happen to be
  // caught downstream by `tx_until_ms`; manual PTT is DELIBERATELY not (`tempo_audio::service`:
  // "a section/mode change must always reach the rig"), so this gate was the only thing there
  // and it was open. One notch on the 1 MHz digit then moves the VFO under a keyed
  // transmitter — and if it carries across a band edge, halts the over and re-commands mode too.
  //
  // Do NOT re-derive this from flags. Ask the arbiter; it ships the reason with the answer.
  const tuneBy = useWheelTune(readoutRef, {
    dialMhz: dial,
    dialOf: wheelDialOf(radio),
    sideband: radio.sideband || 'USB',
    // The one gate every wheel-tune surface shares (`wheelTuneOpen`): CAT up, the arbiter free,
    // and the radio-side key (mic/straight key, #57) and the tune carrier down.
    enabled: (wheelTune || digitTune) && wheelTuneOpen(radio),
    stepHz: wheelStepHz,
    sensitivity: wheelSensitivity,
    resolveStepHz: digitTune
      ? (t) => {
          const dec = (t as Element | null)?.closest?.('[data-decade]')?.getAttribute('data-decade')
          // A digit: exactly its decade, so `target += 10**n` gives VFO carry for free.
          if (dec != null) return 10 ** Number(dec)
          // Not a digit (the '.', the MHz unit, the band chip, the wrapper's own padding): the
          // selected step where the operator already has it, and DECLINE otherwise so the
          // cockpits without uniform wheel-tune keep their page scroll everywhere but the digits.
          return wheelTune ? wheelStepHz : null
        }
      : undefined,
    zeroLower: zeroLowerDigits,
    // The operator accepted VFO carry past a band edge ON THE CONDITION that the edge is visible.
    // Stopping in silence was right for a 100 Hz creep and wrong for a 1 MHz digit notch, which
    // reaches the edge on the first click — so say where the dial parked, and NAME THE EDGE:
    // "stopped at 7.3000" alone leaves the operator guessing which wall they met. `info`, not
    // `error`: nothing was refused, and an error toast is routed to the assertive live region
    // (i.e. spoken), which would announce a supported destination as a failure.
    onEdge: (mhz) => {
      const said = edgeMessage(dial, mhz)
      if (said) pushToast(said, 'info', 3000)
    },
    onSnap,
  })
  return (
    <div
      className={well ? 'ch-readout well' : 'ch-readout'}
      ref={readoutRef}
      title={
        // The red readout's reason when another dial than this one, or the data MODE, is the whole
        // licence lock; every other lock keeps the red readout alone, as before.
        txOtherDialWords(radio) ??
        (radio.dataModeRefusal
          ? dataModeLockTitle(radio.dataModeRefusal)
          : digitTune
            ? t('cockpit.header.readout.digitTune.title')
            : wheelTune
              ? t('cockpit.header.readout.wheelTune.title')
              : undefined)
      }
    >
      <FrequencyReadout
        // Steered by the Moon the radio is beside the dial tuned: this shows where it is, and what is typed or turned
        // here is the Sked frequency (`dial`).
        dialMhz={steeredDialMhz(radio) ?? dial}
        typeMhz={dial}
        size="hero"
        editable={onCommitDial != null}
        disabled={!catOk}
        // TX-red means "you must not key here", so it is the LICENCE's answer, not the UI
        // band table's. Derived from `!bandLabelForMhz(dial)` it alarm-coloured the readout
        // for a whole off-band session — and receiving off the ham bands (WWV, shortwave,
        // CB, marine, the gaps between band edges) is a supported use case, operator ruling
        // 2026-08-13. `radio.txAllowed` is the backend's privileges answer for this dial AND
        // mode: it knows the non-US `Open` class, and the no-privilege gaps INSIDE a band
        // that a frequency table cannot see (a General on 14.010 read as fine before).
        txBlocked={!radio.txAllowed}
        onCommit={onCommitDial}
        digitTune={digitTune}
        onTuneHz={tuneBy}
        receiver={radio.receiver}
        // THE optimistic dial, and the only readout in the app that gets one: the main dial of
        // a remote cockpit. Passed explicitly rather than read from the context inside the
        // readout, because every other readout in the tree (the top bar, Settings, the memory
        // rows) must keep showing the station's own number and nothing else.
      />
      {caption}
    </div>
  )
}

/** THE POWER SLIDER: RF power or, in the digital cockpits, Drive (the transmit audio level). A configuration
 *  control on the transmit path, not a transmit control: it keys nothing. The header's own, and FT's radio
 *  line's (the FT screen has no header). */
export function CockpitPower({ power }: { power: CockpitHeaderPower }) {
  const powerValue = power.value
  const label = power.label ?? t('cockpit.header.power.label')
  // The percentage the readout shows, and what a step moves: never the level under it, so one press is one percent on
  // screen whatever the level's own fraction was.
  const shown = powerValue == null ? null : power.unit === '%' ? Math.round(powerValue) : Math.round(powerValue * 100)
  const ready = shown != null && power.reported !== false
  const step = (by: 1 | -1) => {
    if (!ready) return
    const next = Math.min(100, Math.max(0, shown + by))
    if (next !== shown) power.onChange(power.unit === 'drive' ? next / 100 : next)
  }
  const slider = (
    <label
      className={`cockpit-pwr${power.unit === '%' ? ' ph-power' : ''}`}
      title={
        power.title ??
        t('cockpit.header.power.title', {
          label: power.label ?? t('cockpit.header.power.label'),
        })
      }
    >
      <span>{power.label ?? t('cockpit.header.power.label')}</span>
      <WheelRange wheelStep={power.wheelStep} disabled={powerValue == null}
        type="range"
        min={0}
        max={power.unit === '%' ? 100 : 1}
        step={power.unit === '%' ? 1 : 0.01}
        // Drive-unit sliders (tx_level, 0-1) use a square-law curve between slider
        // POSITION and the underlying level: position^2 -> level, sqrt(level) ->
        // position. The real hardware-usable drive range (0 up to just past where ALC
        // engages) sits in only the bottom ~15-20% of a linear slider, so this spreads
        // that critical region across most of the travel. The '%' RF-power sliders
        // (Phone/SSTV) are a different backend value entirely and stay linear. What
        // tx_level itself means is completely unchanged - only how far the slider
        // travels to reach a given level. Rounded to the 0.01 step grid: an unrounded
        // sqrt() rarely lands on a step boundary, and a step-mismatched range input
        // value fails HTML5 constraint validation.
        value={
          power.unit === 'drive'
            ? Math.round(Math.sqrt(powerValue ?? 0) * 100) / 100
            : powerValue ?? 0
        }
        style={{ visibility: powerValue == null ? 'hidden' : undefined }}
        onChange={(e) => {
          const raw = Number(e.target.value)
          power.onChange(power.unit === 'drive' ? raw ** 2 : raw)
        }}
        onPointerDown={() => { power.onPointerDown?.() }}
        onPointerUp={() => { power.onPointerUp?.() }}
        aria-label={power.label ?? t('cockpit.header.power.label')}
      />
      <span className="cockpit-pwr-val">
        {shown == null ? '—' : `${shown}%`}
      </span>
    </label>
  )
  if (!power.steps) return slider
  const lower = t('cockpit.header.power.stepDown', { label })
  const raise = t('cockpit.header.power.stepUp', { label })
  // Outside the <label>: inside it, the first button would be the control the label names, and a click on the word
  // would press it. Same handler as the slider; a configuration step that keys nothing.
  return (
    <>
      {slider}
      <span className="cockpit-pwr-steps">
        <button type="button" disabled={!ready} aria-label={lower} title={lower} onClick={() => step(-1)}>
          {'\u2212'}
        </button>
        <button type="button" disabled={!ready} aria-label={raise} title={raise} onClick={() => step(1)}>
          +
        </button>
      </span>
    </>
  )
}
