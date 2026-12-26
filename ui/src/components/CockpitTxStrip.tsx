import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { t } from '../i18n'
import { catSaysTxOff } from '../features/catDetail'
import { txOtherDialWords } from '../features/txOtherDial'
import type { RadioStatus } from '../types'
import { isOnAir } from '../types'
import { RadioTuneNote } from './RadioTuneNote'
import { AtuSwitchOutMenu, useAtuSwitchOutMenu } from './AtuSwitchOutMenu'
import { useTxMeterStyle } from '../txMeterStyle'
import { useRootFontPx } from '../useTextSize'
import { useLocale } from '../i18n/useLocale'
import { cutWidth, useBarFit } from '../shell/useBarFit'
import { TxMetersPaneToggle, type TxMetersPaneToggleProps } from './TxMeters'
// ⚠️ THIS FILE IS **PARTIAL** ON THE i18n LIST (i18n/hardcoded-strings.test.ts), for the same
// deferral `CockpitHeader` carried until these controls moved here: THE TX-ENABLE LATCH (and its
// read-only rendering), TUNE, ATU AND STOP TX stay written here, labels and tooltips. One strip
// draws them for EIGHT screens, so a typo in one of the four labels is an eight-screen safety
// regression, and three of them are what `components/stop-line.test.tsx` matches by accessible
// name (/^stop tx$/i, /^tune$/i, /^tx on$|^tx off$/i). Transmit-path controls and their accessible
// names move in their own batch, with the stop-line sweeps re-run. Everything else here — the
// group's name, the TX state, Hold Tx — is catalogued.

export interface CockpitTxStripProps {
  radio: RadioStatus
  /** Arm/disarm TX (WSJT-X "Enable Tx"). Omit ⇒ the first slot shows the latch READ-ONLY (Phone
   *  and CW arm it themselves: the mode change arms it, Phone's PTT offers to). Phone and CW pass it
   *  on a computer driving a station, where entering the section arms nothing: from afar the button
   *  arms it. */
  onSetTxEnabled?: (on: boolean) => void
  /** Tune (key a steady carrier). */
  onTune?: (on: boolean) => void
  /** Run the RADIO's own built-in ATU. Rendered only when the rig reports a tuner (`radio.atu`). */
  onAtuTune?: () => void
  /** Switch the radio's tuner OUT of line — "Switch tuner out" in the ATU button's menu (#344;
   *  right-click, or a long press on touch). A click always runs a tune-up. Without it, or where the
   *  radio's path has no switch-out (`radio.atuSwitchOut`), no menu is offered. */
  onAtuBypass?: () => void
  /** Stop TX — the screen's own stop (CW passes stopCw()+haltTx(), RTTY rttyStop()+haltTx()). */
  onStopTx?: () => void
  /** Hold Tx, the slot modes' fifth control (Tempo; FT draws its own strip). */
  hold?: { on: boolean; onChange: (on: boolean) => void }
  /** The READ-ONLY transmit meters, in the strip's empty right side (Phone and CW on a window of
   *  `md` and up, the compact dock: Operate's QSO strip already carries its meters this way). A
   *  readout and never a control that keys or stops anything: the screen's send area stays in its
   *  dock. Omitted: the strip is exactly what it was. */
  meters?: ReactNode
  /** The meters can draw the needle faces (Phone and CW). A digital screen's meters are bars whatever Settings ▸ TX
   *  meters says, so its cell stays the bars' cell, at their content's width, with Needle stored too (#613). */
  needleMeters?: boolean
  /** The way to the large TX meters pane, beside the meters: a screen with a panel record passes it. */
  metersPane?: TxMetersPaneToggleProps
  /** A screen's own line beside Tune (Phone's newcat Yaesu note, #441): text only, drawn last and
   *  only where Tune is, after RadioTuneNote, so it never moves a control or the TX state. */
  tuneNote?: ReactNode
  /** A screen's own small marker right after the cluster (Phone's ⓘ for the Tune note, #441): after
   *  Stop TX, never between the controls, so Tune, ATU and Stop TX keep their places on every screen. */
  tuneHint?: ReactNode
  /** THE TRANSMITTER ALARM CELL (`TxAlarmBanner`), one line in the strip's row beside the TX state
   *  (2026-11-07). As the cockpit header's last row, every alarm moved Stop TX 26 to 38 px; the cell is
   *  always drawn at one minimum width, so nothing on the strip moves when an alarm or a critical lane
   *  item comes or goes. The screen passes it (`snap.txAlarms` is not in `radio`); every operating
   *  screen does, which stop-line.test.tsx renders and checks. */
  alarm?: ReactNode
  /** Whether `alarm` has words to show (`useTxAlarmUp`). Read only beside bars and a readout (Phone): while it is true the
   *  words have their third of the line's free room, and the readout and the meters the rest. A screen that does not say keeps the alarm its room. */
  alarmUp?: boolean
  /** A SCREEN'S OWN TRANSMIT-PATH SETTINGS, in a board frame (Phone's VOX and Split, CW's Split): the controls that
   *  change what keys the rig or where it transmits, which a board may never place, so they stand in the strip
   *  instead of a pane. Neither keys nor stops anything. Drawn after the TX state and its alarm cell and before the
   *  meters, so TX On, Tune, ATU and Stop TX keep their places; always drawn (each control says why it is dead),
   *  so the strip's lines never depend on the radio's state. Omitted: the strip is exactly what it was. */
  extras?: ReactNode
  /** A SCREEN'S READOUT OF WHAT GOES OUT (Phone's and CW's transmit contract in a board frame): text only, after the
   *  settings. It takes only the room the line has left and is cut at its end (`.cockpit-txstrip-readout`, a zero
   *  basis), so no state of the radio can wrap the strip or move a control. */
  readout?: ReactNode
  /** THE READOUT HOLDS THE ALARM CELL (the digital frames' strip, components/DigitalStrip): the readout then keeps the
   *  alarm cell's floor (`.cockpit-txstrip-readout-alarm`), so the strip's line breaker sees it at that width and
   *  puts it on a line where it fits, never squeezes it under the alarm's words. */
  readoutHoldsAlarm?: boolean
  /** A SCREEN'S LAST GROUP, at the line's end (Phone's and CW's rotator readout and its Point in a board frame): after
   *  the meters, its own width. It neither keys nor stops a transmission. */
  tail?: ReactNode
  /** A SCREEN'S ARMING SWITCHES, in a board frame (RTTY's Auto, Run CQ and Answer; Tempo's Call CQ, Heartbeat and Roam):
   *  the group right after the cluster and before the TX state, as FT's Call CQ and S&P stand after its cluster. Always
   *  drawn by the screen that passes it, each control greyed with its reason when it cannot act, so the strip's lines
   *  never depend on state and the cluster keeps its place. Omitted: the strip is exactly what it was. */
  lead?: ReactNode
  /** ATU IN ITS SLOT ALWAYS (the board frames' strip, FT's rule): drawn where the radio reports no tuner too, disabled
   *  with the reason, and as wide as its widest face, so Stop TX's left edge never depends on the radio. Omitted: ATU
   *  is drawn only where the radio reports a tuner, as it always was. */
  atuAlways?: boolean
  /** Draw Tune disabled where `onTune` is absent, as `atuAlways` draws ATU (the digital frames: Stop TX in one place). */
  tuneAlways?: boolean
}

/** WHAT LEAVES PHONE'S LINE WHEN IT IS TOO SHORT, first to last (the operator's order, 2026-12-22): the power and last-over
 *  reading, XIT, the split offset, the mode, the little bars' length, the temperatures, PO with COMP and its buttons, the
 *  transmit frequency, the VOX ON word. SWR AND ALC ARE NOT ON THE LIST, and nor are the state sign, the controls and an
 *  alarm's words, so no level can take one: that is unrepresentable, not guarded. Each name is one rule in radioScreen.css
 *  (`.txfit-no-<name>`). The words for who holds the transmitter are not on it either: the station says them on every key,
 *  so they only ever take room that is left over, and a key moves nothing. */
export const STRIP_GIVES = ['power', 'xit', 'split', 'mode', 'bars', 'temp', 'po', 'freq', 'vox'] as const

/** Everything on the line whose words decide what fits: all but the meters' readings and bars, the last over's watts and the
 *  words for who holds the transmitter, whose room is constant or left over. */
const LINE_WORDS = '.ph-txc-warn, .ph-txc-cell:not(.ph-txc-busy) > :not(.ph-txc-sub), .ph-txmeter > :not(.ph-txmeter-value, .ph-txmeter-track)'

/** PHONE'S READOUT AND BARS, ONE LINE THAT GIVES WAY WHOLE (`.cockpit-txstrip-share`): at every width, whatever the Text size
 *  and the language, what does not fit leaves by STRIP_GIVES, one item at a time, by the shell bars' rule (useBarFit): the
 *  lowest level that fits, drawn from 0 up and measured before the browser paints. It is taken again when the line's width or
 *  its words change, never for a reading or a key. IT NEVER SCROLLS: a meters cell that did stayed where it was left, and SWR
 *  was off the screen through the next over. */
function ReadingsLine({ alarmUp, children }: { alarmUp: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  // A digit is as wide as any other here, so tuning is not a change of words. Set only when they differ: this runs on every
  // render, and while an update of a lower priority waits a set to the same value renders again, with no end (useBarFit's rule).
  const [words, setWords] = useState('')
  const read = useRef('')
  useLayoutEffect(() => {
    const now = Array.from(ref.current?.querySelectorAll(LINE_WORDS) ?? [], (e) => e.textContent!.replace(/\d/g, '0')).join('|')
    if (now === read.current) return
    read.current = now
    setWords(now)
  })
  const fit = useBarFit(ref, `${useLocale()}|${useRootFontPx()}|${words}`, STRIP_GIVES.length, undefined, cutWidth)
  return (
    <div ref={ref} data-fit={fit} className={`cockpit-txstrip-share${alarmUp ? ' cockpit-txstrip-share-alarm' : ''}${STRIP_GIVES.slice(0, fit).map((g) => ` txfit-no-${g}`).join('')}`}>
      {children}
    </div>
  )
}

/** With no alarm up on that line (`sharedLine`), the alarm cell gives its share and its floor to the readout and the meters,
 *  whose box holds that floor meanwhile (cockpit-panes.css `.cockpit-txstrip-share`). */
const ALARM_IDLE = { '--txstrip-alarm-grow': 0, '--txstrip-alarm-floor': '0px' } as CSSProperties

/**
 * THE TRANSMIT STRIP — FT's transmit cluster, in FT's order and FT's look, on every operating
 * screen (2026-10-01: "FT's strip under the scope in every mode, FT's order,
 * staying in view; Stop TX at the same spot on all 8 screens"). TX On/Off · Tune · ATU · Stop TX
 * (· Hold Tx), then the TX state. Each screen keeps its own send area in its dock.
 *
 * A SHELL CHILD, NEVER A PANE: it renders as a direct child of the cockpit shell, right under the
 * scope, with no id in any ⊞ vocabulary — so hiding or moving it is unrepresentable, as for the
 * dock (THE STOP LINE, `cockpit-panes.css`). It is STICKY on both edges (`.cockpit-txstrip`), so
 * when the shell's deficit valve scrolls, the strip parks at the top of the window, or just above
 * the sticky dock, and never leaves the window: at the 150–175 % pins the header Stop TX it
 * replaces sat under the dock or below the window.
 *
 * THE FIRST SLOT IS THE LATCH, AND KEEPS ONE WIDTH: a button where the screen arms TX here (RTTY,
 * PSK, JS8, SSTV, Tempo, APRS), its read-only twin where the screen arms it itself (Phone, CW, at the station), so
 * Tune, ATU and Stop TX sit at the same x on every screen. The button keys on the SLOT flag, as
 * the header's did: in RTTY and SSTV the latch is a STOP (set_tx_enabled(false) arms the mode's
 * abort) and must stay a button through their overs, which `radio.transmitting` never marks.
 */
export function CockpitTxStrip({ radio, onSetTxEnabled, onTune, onAtuTune, onAtuBypass, onStopTx, hold, meters, needleMeters = false, metersPane, tuneNote, tuneHint, alarm, alarmUp = true, extras, readout, readoutHoldsAlarm = false, tail, lead, atuAlways = false, tuneAlways = false }: CockpitTxStripProps) {
  const onAir = isOnAir(radio)
  const needle = useTxMeterStyle() === 'needle' && needleMeters
  // Bars beside a readout of what goes out (Phone's frame strip): the two are one line that gives way whole (`ReadingsLine`),
  // and the alarm cell, which grows when an alarm comes, stands after `extras`, so VOX and Split have one place at every width
  // and no alarm moves them.
  const sharedLine = meters != null && readout != null && !readoutHoldsAlarm && !needle
  // THE SIGN WAITS WITH AN ARMED OVER (the operator's pick "Header ON AIR waits too",
  // 2026-09-28; the sign moved here from the header with the rest of the strip). A streamed
  // operator's PTT, whichever they hold, arms an over that owns the transmitter from the arm, but
  // nothing is on the air until the voice keys it, so while the station reports it armed
  // (`streamMic`, which says so only while that over owns the transmitter) the sign reads as it
  // does before a key. A key read back from the radio is not one of the arbiter's owners, and the
  // FT slot flag and the tune carrier are checked here too, for a station that reports `armed`
  // whatever else holds the transmitter: any of them lights it. DISPLAY ONLY: `onAir` stays the
  // arbiter's answer, and the header's amplifier strip reads it; Stop TX is not touched.
  const lit =
    onAir &&
    !(radio.streamMic === 'armed' && !radio.transmitting && !radio.tuning && radio.rigKeyed !== true)
  // A CAT outage turned transmit off: said in the TX state, after every control, so that it can
  // be read without hovering and moves none of them.
  const catOff = radio.txEnabled ? null : catSaysTxOff(radio.catDetail)
  // …and the words that say it, unless the on-air sign or a connection that transmits nothing is
  // said first. Where they stand: below, beside the state (an inline cell of the strip's line) or
  // as the meters cell's one block (a block, so its ellipsis applies there too).
  const catNoteWords =
    catOff && !lit && !radio.txRefusal
      ? {
          className: 'cockpit-txstrip-catnote cat-txoff-note',
          title: catOff === 'lost' ? t('settings.rigControl.catSilentTxOff') : t('settings.rigControl.catBackTxOff'),
          children: catOff === 'lost' ? t('operate.strip.state.txOffCatLost') : t('operate.strip.state.txOffCatBack'),
        }
      : null
  const ref = useRef<HTMLDivElement>(null)
  useDockClearance(ref)
  // ⭐ ATU ON (#344, operator ruling): the label says when the radio reports its tuner in line; a
  // click ALWAYS runs a tune-up, as it always did. Switching the tuner out is the button's menu
  // (right-click / long press), offered only where Nexus can send it and only while the tuner is
  // in. It keys nothing, so the tune-up's lockouts do not grey the button while the menu is offered
  // (`aria-disabled` keeps the click a no-op and the right-click alive); the backend refuses the
  // switch-out on the air and says so.
  const atuMenu = useAtuSwitchOutMenu(radio.atu === true && radio.atuSwitchOut === true && !!onAtuBypass)
  const lockWords = txOtherDialWords(radio)
  const atuTuneBlocked = !radio.txAllowed || !!radio.atuStartTuneUnsupported
  const readoutCell = readout != null && (
    <div className={`cockpit-txstrip-readout${readoutHoldsAlarm ? ' cockpit-txstrip-readout-alarm' : ''}${sharedLine ? ' cockpit-txstrip-readout-words' : ''}`}>{readout}</div>
  )
  const metersCell = meters != null && (
    <div className={`cockpit-txstrip-meters${sharedLine ? (catNoteWords ? ' cockpit-txstrip-meters-note' : ' cockpit-txstrip-meters-words') : ''}${needle ? ' cockpit-txstrip-meters-needle' : ''}`}>
      {catNoteWords ? <div {...catNoteWords} /> : meters}
    </div>
  )

  return (
    <div className="cockpit-txstrip" ref={ref} style={sharedLine && !alarmUp ? ALARM_IDLE : undefined}>
      <div className="op-controls cq-txctl" role="group" aria-label={t('operate.strip.txControls.aria')}>
        {/* ⚠️ DEFERRED (i18n), the four controls below — see this file's header. */}
        {onSetTxEnabled && !radio.transmitting ? (
          <button
            type="button"
            className={`op-btn monitor${radio.txEnabled ? ' on' : ''}`}
            aria-pressed={radio.txEnabled}
            onClick={() => onSetTxEnabled(!radio.txEnabled)}
            title={
              radio.txEnabled
                ? 'Transmit ARMED (WSJT-X "Enable Tx") — sends will key the rig. Click to disable.'
                : 'Transmit is OFF — click to ARM so this screen’s sends can key the rig (WSJT-X "Enable Tx").'
            }
          >
            {radio.txEnabled ? 'TX On' : 'TX Off'}
          </button>
        ) : (
          <span className={`op-btn monitor readonly${radio.txEnabled ? ' on' : ''}`}
            title={
              !radio.transmitting && radio.txBusyReason
                ? radio.txBusyReason
                : radio.txEnabled
                  ? 'Transmit is enabled (WSJT-X "Enable Tx"). Stop TX is the immediate halt.'
                  : 'Transmit is off (WSJT-X "Enable Tx"). This screen arms it from its own transmit control.'
            }
          >
            {radio.txEnabled ? 'TX On' : 'TX Off'}
          </span>
        )}
        {/* DRAWN, DISABLED, where the screen offers no Tune (`tuneAlways`, APRS without a tuner): Stop TX stands in the
            same place on every screen. It keys nothing. */}
        {!onTune && tuneAlways && (
          <button type="button" className="op-btn tune" disabled title={t('strip.tune.noTuner.title')}>
            Tune
          </button>
        )}
        {onTune && (
          <button
            type="button"
            className={`op-btn tune${radio.tuning ? ' keyed' : ''}`}
            aria-pressed={radio.tuning}
            onClick={() => onTune(!radio.tuning)}
            disabled={!radio.txAllowed}
            title={radio.txRefusal ?? lockWords ?? "Key a steady carrier to tune an ATU/amp (auto-stops on the tune watchdog). Click again to stop."}
          >
            Tune
          </button>
        )}
        {/* ⭐ DISABLED, NOT HIDDEN, when this CAT path cannot START a tune (Hamlib's Icom and
            Kenwood backends clamp `set_func TUNER 2` to "tuner in line"; `icom.c:7085`): hiding it
            answers "where did my ATU go?" with nothing. It is the ACTION that is unavailable.
            Disabled on the licence lockout exactly like Tune; every other refusal (TX off, busy)
            comes back from the backend with its reason. */}
        {onAtuTune && radio.atu == null && atuAlways && (
          <button type="button" className="op-btn atu" disabled title="No tuner reported by this radio.">
            <StripFaces faces={['ATU', 'ATU ON']} shown={0} />
          </button>
        )}
        {onAtuTune && radio.atu != null && (
          <button
            type="button"
            ref={atuMenu.buttonRef}
            className={`op-btn atu${radio.atu ? ' on' : ''}`}
            aria-pressed={radio.atu}
            aria-haspopup={atuMenu.offered ? 'menu' : undefined}
            onClick={atuMenu.click(atuTuneBlocked ? undefined : onAtuTune)}
            disabled={!atuMenu.offered && atuTuneBlocked}
            aria-disabled={atuMenu.offered && atuTuneBlocked ? true : undefined}
            {...atuMenu.handlers}
            title={`${
              radio.atuStartTuneUnsupported
                ? "This CAT connection can't start the radio's tuner — press TUNER on the radio itself."
                : lockWords ?? "Run the radio's built-in antenna tuner (it transmits its own carrier for a second or two)."
            } ${radio.atu ? 'The tuner is switched in.' : 'The tuner is currently bypassed.'}${
              atuMenu.offered ? ' Right-click or long-press to switch it out.' : ''
            }`}
          >
            {atuAlways ? <StripFaces faces={['ATU', 'ATU ON']} shown={radio.atu ? 1 : 0} /> : radio.atu ? 'ATU ON' : 'ATU'}
            {atuMenu.offered && onAtuBypass && (
              <AtuSwitchOutMenu
                open={atuMenu.open}
                onOpenChange={atuMenu.setOpen}
                onSwitchOut={onAtuBypass}
                buttonRef={atuMenu.buttonRef}
              />
            )}
          </button>
        )}
        {/* THE stop control of every screen that draws this strip; its label is the accessible
            name every stop-line sweep looks for (/^stop tx$/i). */}
        {onStopTx && (
          <button type="button" className="op-btn stop" data-stop-control="stop-tx"
            onClick={onStopTx}
            title="Stop TX (Esc)">
            Stop TX
          </button>
        )}
        {hold && (
          <button
            type="button"
            className={`op-btn hold${hold.on ? ' on' : ''}`}
            aria-pressed={hold.on}
            // Named by the plain label in both states: the pressed state says the rest.
            aria-label={t('topbar.holdTx.label')}
            onClick={() => hold.onChange(!hold.on)}
            title={t('topbar.holdTx.title')}
          >
            <StripFaces faces={[t('topbar.holdTx.label'), t('topbar.holdTx.on.label')]} shown={hold.on ? 1 : 0} />
          </button>
        )}
      </div>
      {onTune && tuneHint}
      {/* The screen's arming switches (`lead`): after the cluster, before the TX state. */}
      {lead != null && <div className="cockpit-txstrip-extras cockpit-txstrip-lead">{lead}</div>}
      {/* The ON AIR sign reads the arbiter (`isOnAir`), never the FT slot flag alone, so a voice
          over, CW, RTTY, a tune or a key held at the radio all light it; an over armed through the
          stream lights it once the voice keys it (`lit`, above). Paint only. */}
      {/* A connection that transmits nothing says so here, with its reason on hover, rather
          than "receiving" over a TX that cannot key. A key the radio itself holds still lights
          the sign: what is on the air is shown first. */}
      <span className={`cq-statecap cockpit-txstrip-state ${lit ? 'tx' : radio.txRefusal ? 'off' : radio.txEnabled ? 'rx' : 'off'}`}
        title={!lit && radio.txRefusal ? radio.txRefusal : !lit && catOff === 'lost' ? t('settings.rigControl.catSilentTxOff') : !lit && catOff === 'back' ? t('settings.rigControl.catBackTxOff') : undefined}>
        {lit
          ? t('operate.strip.state.transmitting')
          : radio.txRefusal
            ? t('operate.strip.state.connectionNoTx')
            : radio.txEnabled
              ? t('operate.strip.state.receiving')
              : t('operate.strip.state.txOff')}
      </span>
      {/* THE TRANSMITTER ALARM CELL, beside the TX state (`TxAlarmBanner`): always drawn at one minimum
          width, so an alarm coming or going never changes where the strip breaks its lines. */}
      {!sharedLine && alarm}
      {/* The screen's own transmit-path settings, in a board frame (`extras`): after the state, before the meters. */}
      {extras != null && <div className="cockpit-txstrip-extras">{extras}</div>}
      {sharedLine && alarm}
      {/* The screen's readout of what goes out (`readout`): a zero-basis cell, cut at its end. */}
      {sharedLine ? <ReadingsLine alarmUp={alarmUp}>{readoutCell}{metersCell}</ReadingsLine> : readoutCell}
      {/* Why transmit is off after a CAT outage: a zero-basis cell after the state, so it can never
          wrap the strip or move a control (`.cockpit-txstrip-catnote`). On a strip with a meters
          cell the words stand IN that cell, in place of the meters (#489): transmit is off, so
          the meters have nothing live to show, and the cell's box is already where it stands. */}
      {catNoteWords && meters == null && <span {...catNoteWords} />}
      {/* THE METERS' CELL, at the strip's right end (`.cockpit-txstrip-meters`): after the cluster and
          the TX state, so nothing it shows can move a control. Two rows at most, the strip's own
          height, and the same readings before and after a key-down (TxMeters `strip`). */}
      {!sharedLine && metersCell}
      {meters != null && metersPane && <TxMetersPaneToggle {...metersPane} />}
      {/* The screen's last group (`tail`): at the line's end, after the meters. */}
      {tail != null && <div className="cockpit-txstrip-extras cockpit-txstrip-tail">{tail}</div>}
      {/* What the radio reports beside Tune while Tune is the Flex radio's own carrier: the last
          child, on a line of its own, so it never moves the controls or the TX state. */}
      {onTune && <RadioTuneNote radio={radio} />}
      {onTune && tuneNote}
    </div>
  )
}

/** Every face a control can show, stacked in one grid cell with only `shown` seen, so the control is its widest
 *  face's width in every state (FT's strip does the same, OperateQsoStrip `Faces`). The faces not shown are hidden
 *  from a screen reader, which hears the one shown. */
function StripFaces({ faces, shown }: { faces: readonly string[]; shown: number }) {
  return (
    <span className="txstrip-faces">
      {faces.map((f, i) => (
        <span key={i} className="txstrip-face" data-shown={i === shown ? '' : undefined} aria-hidden={i === shown ? undefined : true}>
          {f}
        </span>
      ))}
    </span>
  )
}

/** THE STICKY EDGES' PLACEMENT INPUTS, measured because CSS cannot read a sibling's box.
 *  · `--cockpit-txstrip-bottom` on the strip: the dock's height. The dock is sticky at `bottom: 0`,
 *    so a strip parked at 0 would park UNDER it — Stop TX covered by the PTT row, the exact defect
 *    at the 150–175 % pins. A dock that is not sticky clears nothing. A FOLDED dock (decideFold below)
 *    parks only its keep row, so the strip clears the keep row's height.
 *  · `--cockpit-txstrip-top` on the strip: the height of a PINNED header (`.cockpit-header-pinned`,
 *    sticky at `top: 0` — SSTV, RTTY, PSK). A strip parked at 0 would park OVER it and cover the
 *    dial and the band; it parks right under it instead. A header that is not sticky clears nothing.
 *  · `--cockpit-txstrip-h` on the SHELL: what is parked at the top while the strip is sticky — the
 *    strip's rendered height, plus a pinned header's and the shell's top padding (parkedEdges) — which the shell's `scroll-padding-top` reads
 *    so whatever is scrolled to the start lands below it. RENDERED, not offsetHeight: under the UI
 *    zoom Chrome applies `scroll-padding` unzoomed (measured: at 175 % a 42 px offsetHeight padded
 *    42 screen px under a 74 px strip), and more padding than the strip only scrolls a target a
 *    little lower.
 *  · `--cockpit-txdock-keep-h` on the SHELL, while a dock parks at the foot: the keep row's height folded, the whole dock's
 *    (or SSTV's bar's) unfolded, and the shell's bottom padding (parkedEdges), which the shell's `scroll-padding-bottom` reads so a focus or a `scrollIntoView` never lands behind the parked row. RENDERED, for the
 *    strip's reason: with offsetHeight (89 px for RTTY's 156 px row at 175 %) it cleared CW and PSK by luck and not RTTY.
 *  Re-read on every render as well as on a resize. */
const isDock = (c: Element): c is HTMLElement =>
  c instanceof HTMLElement && (c.classList.contains('cockpit-txdock') || c.classList.contains('sstv-tx-bar'))
/** What is parked at the top ABOVE the strip: a sticky shell child before it — the pinned header
 *  (CockpitHeader `pinned`). Read off the computed style rather than a class, so the strip clears
 *  whatever actually sticks there and nothing that does not. */
function pinnedAbove(shell: HTMLElement, strip: HTMLElement): HTMLElement | undefined {
  const kids = Array.from(shell.children)
  const at = kids.findIndex((c) => c === strip || c.contains(strip))
  return kids
    .slice(0, Math.max(0, at))
    .filter((c): c is HTMLElement => c instanceof HTMLElement && getComputedStyle(c).position === 'sticky')
    .pop()
}

/** A header that ASKS to be pinned (CockpitHeader `pinned` renders `data-pin`), before the strip. */
function pinCandidate(shell: HTMLElement, strip: HTMLElement): HTMLElement | undefined {
  const kids = Array.from(shell.children)
  const at = kids.findIndex((c) => c === strip || c.contains(strip))
  return kids.slice(0, Math.max(0, at)).find((c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute('data-pin'))
}

/** How much of the shell's scrollport must stay free for what scrolls (the scope and the panes) before
 *  a header may pin itself, in the shell's em. A PANE'S FLOOR, 10em (`--cockpit-fill-min`,
 *  cockpit-panes.css): the room between the parked surfaces is all the operator can scroll a pane
 *  through, so with less than one pane's height a pane at its floor is never on screen whole. It was
 *  6em, and at 1366×768 / 175 % SSTV's pinned header, strip and TX bar left 117 px around a 140 px
 *  TX meters pane: its readouts stayed under the header at every scroll position (measured in Chrome). */
export const PIN_ROOM_EM = 10

/** PIN THE HEADER ONLY WHERE THE THREE PARKED SURFACES FIT. Pinned, the header parks at the top, the
 *  strip under it and the dock at the bottom; on a small window at a large zoom (900×600 or 700×800 at
 *  175 %) the three are taller than the scrollport, and the header — first and topmost — sat over Stop
 *  TX, Send and Esc/Stop at every scroll position (measured). So the header is pinned (`data-pin="on"`)
 *  only while its padding, its height, the strip's and the dock's leave PIN_ROOM_EM of the scrollport
 *  free, and otherwise unpinned (`"off"`: it scrolls, as every other cockpit's header does). The
 *  decision reads the header's height, which pinning does not change, so it cannot flap. */
function decidePin(shell: HTMLElement, head: HTMLElement, strip: HTMLElement, dockH: number): void {
  const cs = getComputedStyle(shell)
  const em = parseFloat(cs.fontSize) || 16
  const need = (parseFloat(cs.paddingTop) || 0) + head.offsetHeight + strip.offsetHeight + dockH + PIN_ROOM_EM * em
  const pin = need <= shell.clientHeight ? 'on' : 'off'
  if (head.getAttribute('data-pin') !== pin) head.setAttribute('data-pin', pin)
}

/** How much of the shell's scrollport must stay free between the strip and a dock parked WHOLE, in the
 *  shell's em, before the dock folds. Two: the height of the header's ⊞ Panels button with room to
 *  spare, so scrolling brings it out between the parked surfaces where a pointer can reach it. */
export const FOLD_ROOM_EM = 2

/** THE DOCK'S KEEP ROW: the dock child that parks at the bottom while the dock is folded (Send, PTT,
 *  Esc/Stop and the latch). A dock without one never folds. */
const keepRow = (dock: HTMLElement): HTMLElement | undefined =>
  Array.from(dock.children).find(
    (c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains('cockpit-txdock-keep'),
  )

/** FOLD THE DOCK ONLY WHERE IT DOES NOT FIT WHOLE (`.cockpit-txdock[data-fold='on']`, cockpit-panes.css):
 *  where the strip, the whole dock and FOLD_ROOM_EM are taller than the shell's scrollport (inside its
 *  padding, where sticky boxes park). Returns the dock's UNFOLDED height, which is also what the pin
 *  decision reads. Folded, the dock has no box at all (`display: contents`), so it is unfolded for this
 *  one measurement and folded again before the frame is painted. A shell with no height (a keep-alive
 *  host under `[hidden]`, or jsdom) leaves the state as it is. The keep row carries the same attribute:
 *  that is what parks it.
 *  A HYSTERESIS BAND, ON PURPOSE. Only the dock is unfolded for the measurement; the keep row keeps its
 *  folded padding and border, so a folded dock measures that much taller (7–8 layout px, measured) than
 *  it does unfolded. The window must therefore grow that much more to unfold it than it shrank to fold it
 *  (CW at 900 px wide: folds at 776 px tall, unfolds at 792). That is the anti-flap: at no height can
 *  unfolding make it fit and folding make it not.
 *  RE-MEASURED ONLY WHEN SOMETHING IT READS HAS CHANGED. The strip renders on every snapshot (several a
 *  second), and a folded dock's measurement is two attribute writes and two forced layouts. So a folded
 *  dock keeps the decision until the shell's size or zoom, its padding or font, the strip's height or the
 *  dock's rows (their number, classes and sizes) change; then it is measured again. */
const foldMemo = new WeakMap<HTMLElement, { key: string; natural: number }>()
function foldKey(shell: HTMLElement, strip: HTMLElement, dock: HTMLElement, cs: CSSStyleDeclaration): string {
  const rows = Array.from(dock.children, (c) =>
    c instanceof HTMLElement ? `${c.className}:${c.offsetWidth}x${c.offsetHeight}` : c.tagName,
  )
  return [shell.clientWidth, shell.clientHeight, shell.getBoundingClientRect().height, cs.paddingTop, cs.paddingBottom,
    cs.fontSize, strip.offsetHeight, ...rows].join('|')
}
function decideFold(shell: HTMLElement, strip: HTMLElement, dock: HTMLElement): number {
  const keep = keepRow(dock)
  const was = dock.getAttribute('data-fold') === 'on'
  if (shell.clientHeight === 0) return was ? (foldMemo.get(dock)?.natural ?? 0) : dock.offsetHeight
  const cs = getComputedStyle(shell)
  let natural: number
  const memo = was ? foldMemo.get(dock) : undefined
  const key = was ? foldKey(shell, strip, dock, cs) : ''
  if (memo && memo.key === key) {
    natural = memo.natural
  } else {
    // A squeezed keep row (decideSqueeze) is measured at its own height, not at its cap.
    const squeezed = keep?.getAttribute('data-squeeze')
    if (squeezed) keep!.removeAttribute('data-squeeze')
    if (was) dock.removeAttribute('data-fold')
    natural = dock.offsetHeight
    if (squeezed) keep!.setAttribute('data-squeeze', squeezed)
  }
  const em = parseFloat(cs.fontSize) || 16
  const room = shell.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0)
  const fold =
    keep != null &&
    getComputedStyle(dock).position === 'sticky' &&
    strip.offsetHeight + natural + FOLD_ROOM_EM * em > room
  if (fold) {
    if (dock.getAttribute('data-fold') !== 'on') dock.setAttribute('data-fold', 'on')
    if (keep.getAttribute('data-fold') !== 'on') keep.setAttribute('data-fold', 'on')
    // Keyed on the FOLDED layout, the one the next render reads.
    foldMemo.set(dock, { key: foldKey(shell, strip, dock, cs), natural })
  } else {
    dock.removeAttribute('data-fold')
    keep?.removeAttribute('data-fold')
    // Unfolded, the keep row parks nothing, so nothing squeezes it.
    if (keep) unsqueeze(keep)
    foldMemo.delete(dock)
  }
  return natural
}

/** THE STRIP'S ROOM COMES FIRST: what is parked at the bottom never covers Stop TX. The strip parks at the top of the
 *  shell's scrollport (under a pinned header) and the dock, or a folded dock's keep row, or SSTV's bar, at the bottom.
 *  Where the two do not both fit, the bottom one painted over the strip's lower edge, and so over Stop TX: on a small
 *  window at 175 % the top bar and the cockpit header leave the shell 120–250 px, and an alarm, a status message or
 *  SSTV's dropped-picture sentence takes more (RTTY, JS8 and SSTV at 900×600, measured). So there the bottom surface is
 *  SQUEEZED (`data-squeeze`, cockpit-panes.css): capped at the room the strip leaves (`--cockpit-txdock-room`) and
 *  scrolled inside. Read as it would be unsqueezed (`scrollHeight`, which a cap does not change), so squeezing and
 *  releasing cannot flap; a pixel is kept spare against the rounding of the zoomed sizes.
 *  WHAT THE CAP COSTS, plainly: on the smallest windows (900×600 at 175 % in Russian or Japanese, under an alarm) it is
 *  50–54 px, one line of the surface, and the rest of the surface — Send, the TX latch, SSTV's or the keyboard docks'
 *  own Stop, a notice — is in the surface's own scroll, reached by scrolling it or by Tab (a focus scrolls it into
 *  view). Stop TX, which stops everything they stop, is the one in view. To keep the surface's own stop in view too
 *  where the cap can hold it, the surface is scrolled to that stop (`surfaceStop`) when the squeeze begins, when the cap
 *  changes (a layout change: an alarm, a resize), and when the stop goes live (SSTV's Stop and Esc/Stop are disabled
 *  until an over is on the air); never on other renders, so the operator's own scroll of the surface stands. Where the room is shorter than one control, the cap is one control
 *  where that leaves Stop TX's line clear (`capFor`), and the room otherwise. */
function decideSqueeze(shell: HTMLElement, strip: HTMLElement, head: HTMLElement | undefined, parked: HTMLElement): void {
  const cs = getComputedStyle(shell)
  const room = Math.floor(
    shell.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) -
      parkedStripH(strip) - (head?.offsetHeight ?? 0),
  ) - 1
  const ps = getComputedStyle(parked)
  const natural = parked.scrollHeight + (parseFloat(ps.borderTopWidth) || 0) + (parseFloat(ps.borderBottomWidth) || 0)
  if (shell.clientHeight > 0 && natural > room) {
    const began = parked.getAttribute('data-squeeze') !== 'on'
    const cap = `${Math.max(0, capFor(shell, strip, head, parked, room))}px`
    const resized = parked.style.getPropertyValue('--cockpit-txdock-room') !== cap
    if (resized) parked.style.setProperty('--cockpit-txdock-room', cap)
    if (began) parked.setAttribute('data-squeeze', 'on')
    const stop = parked.querySelector<HTMLButtonElement>(SURFACE_STOP)
    const live = stop != null && !stop.disabled
    if (stop && (began || resized || (live && stopLive.get(parked) === false))) surfaceStop(parked, stop)
    stopLive.set(parked, live)
  } else {
    unsqueeze(parked)
  }
}
/** THE CAP, where the room the strip leaves is shorter than ONE CONTROL of the surface (JS8 in Japanese at 900×600 at
 *  175 %: 27 px of room, shorter than one of its buttons, measured), so a cap of the room would show a sliver of no control at all.
 *  There the surface takes one control's height, its padding with it, and stands that much over the strip's lower part
 *  (the TX state, the meters): never over the line Stop TX is on. Where even that leaves less than one control, it keeps
 *  the room, and the surface is reached by its own scroll and by Tab; Stop TX is the stop in view. In layout px. */
function capFor(shell: HTMLElement, strip: HTMLElement, head: HTMLElement | undefined, parked: HTMLElement, room: number): number {
  const ctl = Array.from(parked.querySelectorAll<HTMLElement>('button, input, select, textarea')).find((e) => e.offsetHeight > 0)
  const stop = strip.querySelector<HTMLElement>('.op-btn.stop')
  const sq = strip.getBoundingClientRect()
  if (!ctl || !stop || strip.offsetHeight === 0 || sq.height === 0) return room
  const ps = getComputedStyle(parked)
  const px = (v: string) => parseFloat(v) || 0
  const one = ctl.offsetHeight + px(ps.paddingTop) + px(ps.paddingBottom) + px(ps.borderTopWidth) + px(ps.borderBottomWidth)
  if (room >= one) return room
  const z = sq.height / strip.offsetHeight
  const line = stop.closest<HTMLElement>('.cq-txctl') ?? stop
  const cs = getComputedStyle(shell)
  const belowStop = Math.floor(
    shell.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom) - (head?.offsetHeight ?? 0) - (line.getBoundingClientRect().bottom - sq.top) / z,
  ) - 1
  return Math.max(room, Math.min(Math.ceil(one), belowStop))
}
function unsqueeze(el: HTMLElement): void {
  if (el.hasAttribute('data-squeeze')) el.removeAttribute('data-squeeze')
  if (el.style.getPropertyValue('--cockpit-txdock-room')) el.style.removeProperty('--cockpit-txdock-room')
  stopLive.delete(el)
}
/** A parked surface's OWN stop: SSTV's Stop, the keyboard docks' Esc/Stop, Phone's PTT (its release unkeys). */
const SURFACE_STOP = '.sstv-tx-stop, .rtty-stop, .ph-ptt'
/** Whether each squeezed surface's stop was live at the last decision: a stop going live is scrolled to once. */
const stopLive = new WeakMap<HTMLElement, boolean>()
/** Scroll a squeezed surface (only it: never the shell) the least that shows its stop whole, where the cap can hold it. */
function surfaceStop(parked: HTMLElement, stop: HTMLElement): void {
  const p = parked.getBoundingClientRect()
  const q = stop.getBoundingClientRect()
  if (parked.offsetHeight === 0 || p.height === 0) return
  const z = p.height / parked.offsetHeight
  const top = p.top + parked.clientTop * z
  const bottom = top + parked.clientHeight * z
  if (q.height > bottom - top) return
  if (q.top < top) parked.scrollTop -= (top - q.top) / z
  else if (q.bottom > bottom) parked.scrollTop += (q.bottom - bottom) / z
}

/** The focus a Tab moves follows its keydown at once; this only allows for a loaded machine. */
const TAB_FOCUS_MS = 100
/** What a press holds the shell for. */
const PRESS_HOLDS = 'input, select, textarea, button, label, [tabindex]'
const PRESS_HOLD_MAX_MS = 1000
const LABEL_HOLD_MS = 100

/** Below this many layout px of column, a notice on the parked row gets a third line. */
const REASON_NARROW_PX = 160

/** What is parked at the bottom, from its top edge down: the keep row, and a notice standing on it (JTTY's, out of flow on
 *  its top edge, in the row's `[role=status]`), which hides what is under it just as the row does. */
function parkedTop(keep: HTMLElement): { top: number; height: number } {
  const k = keep.getBoundingClientRect()
  const reason = keep.querySelector<HTMLElement>(':scope > [role="status"]')?.getBoundingClientRect()
  return reason && reason.height > 0 && reason.top < k.top ? { top: reason.top, height: k.bottom - reason.top } : { top: k.top, height: k.height }
}

/** THE STRIP PARKS ITS STOP TX LINE ALONE where it and a folded dock's keep row, both parked, leave the frame less than
 *  FOLD_ROOM_EM between them: there nothing that scrolls could ever come out between the two. RTTY at 900×600 at 175 %
 *  (514×342): its strip of three lines parked 112 px at the top and the keep row 85 px at the foot of a 206 px scrollport,
 *  9 px between them, so its F-keys, their ✎, the log box and its Log could not be clicked at any scroll position and a
 *  Tab left focus behind one or the other on 26 of 30 controls (measured).
 *  THERE IT PARKS AS FT'S QSO STRIP DOES, BY FT'S OWN MECHANISM (cockpit-panes.css `.cockpit-ftstrip` and
 *  `.cockpit-ftstrip[data-fold='on']`, OperateQsoStrip `useParkLine`): the strip takes that class and `data-fold="on"`, so it
 *  is the frame's last flow item before the keep row (whose `order` it shares, earlier in the frame) and parks at the foot
 *  with its first line (TX On, Tune, ATU, Stop TX) right above the parked dock (`--board-dock-h`: a folded dock parks its
 *  keep row, so the row's height, written on the strip) and the rest of it under the row (`--cockpit-ftstrip-rest`,
 *  layout px, measured as FT measures it), which paints over it at the same level. Its place is always at or below the
 *  foot, so the line parks at every scroll position and the end of the scroll shows the strip whole. Stop TX and the keep
 *  row's Send and Esc/Stop are parked at every scroll position as before; the strip's other lines (the sequencer, its
 *  Abort, the readout) are reached at the end of the scroll. Nothing a control sends changes: only where it stands.
 *  A board frame only, and only where the room is that short: everywhere else the strip carries exactly the class,
 *  attributes and style it had. Decided on the strip's whole height, which parking does not change, so it cannot flap. */
const PARK_LINE = 'cockpit-ftstrip'
/** A keep row's height unsqueezed, in layout px. */
function keepNatural(keep: HTMLElement): number {
  const ks = getComputedStyle(keep)
  return keep.scrollHeight + (parseFloat(ks.borderTopWidth) || 0) + (parseFloat(ks.borderBottomWidth) || 0)
}
function decideParkLine(shell: HTMLElement, strip: HTMLElement, keep: HTMLElement | undefined): void {
  const stop = strip.querySelector<HTMLElement>('.op-btn.stop')
  const line = stop?.closest<HTMLElement>('.cq-txctl') ?? stop
  let on = false
  if (keep && line && shell.classList.contains('board-frame') && shell.clientHeight > 0 && strip.offsetHeight > 0 && keep.offsetWidth > 0) {
    const cs = getComputedStyle(shell)
    const em = parseFloat(cs.fontSize) || 16
    // The room the frame has for the strip once the keep row parks, less the scroll room the dock folds to keep (layout
    // px). The keep row's NATURAL height, as decideSqueeze reads it (its scroll height, which a squeeze's cap does not
    // change), without a notice standing on it (out of its flow): read off its current box, the squeeze this decision ends
    // or begins fed back into it, and an alarm arriving tipped RTTY at 514×342 from one state to the other (measured).
    const free = shell.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - keepNatural(keep) - FOLD_ROOM_EM * em
    // Only while the end of the scroll, where the strip stands at the frame's top over the keep row, shows its transmitter
    // alarm cell (TxAlarmBanner, `.ch-txalarm`, drawn at one size with or without an alarm) clear of the row. Where it
    // would not (the first-run nudge shortening RTTY's frame at 514×342 to 173 px, measured), the strip parks whole as
    // before, the keep row squeezed under it (decideSqueeze), and the cell stays in view: parked by its line there, the
    // cell stood under the keep row at every scroll position.
    // Measured by the strip's own child that holds it, which keeps one height alarm or none: the readout where it holds the
    // alarm (`readoutHoldsAlarm`, RTTY's: its words show there only while an alarm is up), else the cell.
    const sq = strip.getBoundingClientRect()
    const holder =
      strip.querySelector<HTMLElement>(':scope > .cockpit-txstrip-readout-alarm') ??
      Array.from(strip.children).find((c): c is HTMLElement => c instanceof HTMLElement && (c.matches('.ch-txalarm') || c.querySelector('.ch-txalarm') != null))
    const cell = holder?.getBoundingClientRect()
    const cellFoot = cell && cell.height > 0 && sq.height > 0 ? ((cell.bottom - sq.top) * strip.offsetHeight) / sq.height : strip.offsetHeight
    on = strip.offsetHeight > free && cellFoot <= free + FOLD_ROOM_EM * em
  }
  if (on && keep && line) {
    // As OperateQsoStrip measures it: to the foot of the line, and the strip's own bottom padding and border under it.
    const q = strip.getBoundingClientRect()
    const scs = getComputedStyle(strip)
    const cz = (strip as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
    const z = typeof cz === 'number' && cz > 0 ? cz : q.height / strip.offsetHeight
    const reach = (line.getBoundingClientRect().bottom - q.top) / z + (parseFloat(scs.paddingBottom) || 0) + (parseFloat(scs.borderBottomWidth) || 0)
    const write = (name: string, v: string) => {
      if (strip.style.getPropertyValue(name) !== v) strip.style.setProperty(name, v)
    }
    if (!strip.classList.contains(PARK_LINE)) strip.classList.add(PARK_LINE)
    if (strip.getAttribute('data-fold') !== 'on') strip.setAttribute('data-fold', 'on')
    write('--cockpit-ftstrip-rest', `${Math.max(0, Math.round((q.height / z - reach) * 100) / 100)}px`)
    write('--board-dock-h', `${keepNatural(keep)}px`)
  } else {
    if (strip.classList.contains(PARK_LINE)) strip.classList.remove(PARK_LINE)
    if (strip.hasAttribute('data-fold')) strip.removeAttribute('data-fold')
    for (const v of ['--cockpit-ftstrip-rest', '--board-dock-h']) if (strip.style.getPropertyValue(v)) strip.style.removeProperty(v)
  }
}
/** Whether the strip parks its Stop TX line alone (decideParkLine). */
const parksLine = (strip: HTMLElement) => strip.classList.contains(PARK_LINE)
/** What of the strip stands parked, in layout px: all of it, or its Stop TX line alone. */
function parkedStripH(strip: HTMLElement): number {
  return parksLine(strip) ? strip.offsetHeight - (parseFloat(strip.style.getPropertyValue('--cockpit-ftstrip-rest')) || 0) : strip.offsetHeight
}


/** When a pointer last pressed in a shell, for what a click opens. */
let lastPressAt = -Infinity
/** The longest gap a double click's second press can follow its first (Windows' default). */
const DOUBLE_CLICK_MS = 500
/** Run `reveal`, which scrolls the shell to show something a click or a key just opened or returned to. After a pointer's
 *  click it waits out the second press of a double click, which would otherwise land on whatever the scroll put under the
 *  pointer, a macro key among them. By keyboard there is no second press, so it runs at once. If the operator has scrolled
 *  the shell in that gap, or `el` has gone, it does not run: the operator's scroll is theirs. */
export function revealAfterPress(el: HTMLElement, reveal: () => void): void {
  const since = performance.now() - lastPressAt
  if (since >= DOUBLE_CLICK_MS) {
    reveal()
    return
  }
  const shell = el.closest('main')
  const from = shell?.scrollTop
  setTimeout(() => {
    if (el.isConnected && shell?.scrollTop === from) reveal()
  }, DOUBLE_CLICK_MS - since)
}

/** WHAT IS PARKED AT THE SHELL'S EDGES, in rendered px from the shell's own top and bottom edges: the one measurement the
 *  shell's scroll padding (`--cockpit-txstrip-h`, `--cockpit-txdock-keep-h`) and the Tab fallback below both read.
 *  · `top`: what parks at the top while the strip is sticky — the shell's top padding (a sticky box parks inside its
 *    scroller's padding), a pinned header, the strip.
 *  · `bottom`: what parks at the foot — the shell's bottom padding, and a folded dock's keep row (with a notice standing on
 *    it), or a sticky dock whole, or SSTV's bar. Nothing where no dock parks.
 *  · `strip`: the strip's own height while it is sticky.
 *  · `rest`: from the shell's bottom edge to the strip's top where, held at its bottom offset, it rests on what parks at
 *    the foot: a control BEFORE it in the shell (the header, the scope) meets the two together there.
 *  Geometry from the parked surfaces' own heights and offsets, not from where they stand now: the strip stands at the top
 *  or at the foot depending on the scroll, and what it clears does not. */
function parkedEdges(shell: HTMLElement, strip: HTMLElement, dock: HTMLElement | undefined): { top: number; bottom: number; strip: number; rest: number; z: number } {
  const z = shell.offsetHeight > 0 ? shell.getBoundingClientRect().height / shell.offsetHeight : 1
  const cs = getComputedStyle(shell)
  const sticky = getComputedStyle(strip).position === 'sticky'
  const head = pinnedAbove(shell, strip)
  const stripH = sticky ? strip.getBoundingClientRect().height : 0
  // A strip parked by its line (decideParkLine) stands at the foot only: nothing of it parks at the top.
  const atTop = parksLine(strip) ? 0 : stripH
  const top = sticky ? (parseFloat(cs.paddingTop) || 0) * z + (head ? head.getBoundingClientRect().height : 0) + atTop : 0
  const keep = dock?.getAttribute('data-fold') === 'on' ? keepRow(dock) : undefined
  const parkedH = keep ? parkedTop(keep).height : dock && getComputedStyle(dock).position === 'sticky' ? dock.getBoundingClientRect().height : 0
  const padB = (parseFloat(cs.paddingBottom) || 0) * z
  const bottom = parkedH > 0 ? padB + parkedH : 0
  // Where the strip rests, from the shell's bottom edge to its top: its own bottom offset (what it clears of the dock,
  // `--cockpit-txstrip-bottom`, layout px) over the padding. Read as the strip resolves it; what parks where it does not.
  const offset = parseFloat(getComputedStyle(strip).bottom)
  const rest = sticky ? padB + (Number.isFinite(offset) ? offset * z : parkedH) + stripH : 0
  return { top, bottom, strip: stripH, rest, z }
}

/** A FOCUSED CONTROL THE PADDING COULD NOT CLEAR. Chrome reveals a focus inside the scroll padding, which is right for a
 *  control after the strip (the panes, a dock's scrolling rows): its room is between the top's parked surfaces and the
 *  foot's. It is not enough where:
 *  · the room is shorter than the control (JS8 at 900×600 at 175 %: 22 px for its 38 px buttons), so no padding fits it
 *    and Chrome top-aligns it, its centre behind the keep row;
 *  · the control is BEFORE the strip (the header, the scope): scrolled down to the foot it meets the strip resting on the
 *    dock or the keep row, so its room is above the strip's height there (CW's ⊞ Panels at 900×600 / 150 %, and CW's
 *    scope controls at 1366×768 at 100 % behind the strip resting on the whole dock, measured).
 *  Either way Enter would act on a control the operator cannot see, so its centre is brought to the middle of its room,
 *  after the browser's own reveal. The parked surfaces hold their own focus. */
function centreIfBehind(shell: HTMLElement, strip: HTMLElement, dock: HTMLElement | undefined, el: HTMLElement): void {
  if (shell.classList.contains('board-frame')) {
    centreInFrame(shell, strip, dock, el)
    return
  }
  if (strip.contains(el) || el.closest('.panels-menu-pop') || shell.offsetHeight === 0) return
  const head = pinnedAbove(shell, strip)
  const keep = dock?.getAttribute('data-fold') === 'on' ? keepRow(dock) : undefined
  const parked = keep ?? (dock && getComputedStyle(dock).position === 'sticky' ? dock : undefined)
  if (head?.contains(el) || parked?.contains(el)) return
  const edge = parkedEdges(shell, strip, dock)
  const sh = shell.getBoundingClientRect()
  const q = el.getBoundingClientRect()
  const cy = q.top + q.height / 2
  const before = (strip.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
  const lo = sh.top + (before ? (head ? edge.top - edge.strip : 0) : edge.top)
  // Before the strip, the strip's own top bounds the room where it stands below the room's top: resting on the foot's
  // surfaces, or lower in its own place (Chrome rests it a little above its offset's arithmetic: 17 px on JTTY at
  // 700×800 / 175 %, measured), and a scroll that brings the control up leaves it there. Stuck at the top, it will rest.
  const s = strip.getBoundingClientRect()
  const hi = before ? (s.top > lo ? Math.min(s.top, sh.bottom - edge.rest) : sh.bottom - edge.rest) : sh.bottom - edge.bottom
  // In sight is the whole control where its room holds it, its centre where it does not. One that fits is centred in its
  // room. One taller than its room has its top put at the room's top, so its label and its centre are what show, while
  // its centre still lands a pixel or more inside the room; nearer twice the room than that, its centre would sit on the
  // parked surface's edge or behind it (JS8's fields at 900×600 / 175 %: a 23 px room; its band preset, 45 px in a 23 px
  // room at 1366×768 at the OS's 175 % with the app at 150 %, centred 0.5 px above the strip; measured), so it is centred.
  const room = hi - lo
  const fits = q.height <= room
  if (hi <= lo || (fits ? q.top >= lo && q.bottom <= hi : cy >= lo && cy <= hi)) return
  // THE SHELL FIRST, then a scroller inside it that holds the control (a pane's or JS8's column): at the end of the
  // shell's own scroll, a control far down an inner column stayed behind the keep row (JS8 at 1366×768 at the OS's 175 %
  // with the app at 150 %, measured), and only its column can bring it up. Each takes what its range allows.
  scrollToMove(shell, el, fits || q.height / 2 > room - 1 ? cy - (lo + hi) / 2 : q.top - lo, edge.z)
}

/** IN A BOARD FRAME (Phone, CW, FT…) the strip does not park at the frame's top as it does in a cockpit shell: it parks at
 *  the FOOT, right above the dock (`--cockpit-txstrip-foot-h`), so the edge model above (`parkedEdges`, a strip at the
 *  top) puts the room in the wrong place. Two rooms, read off the live boxes:
 *  · a control BEFORE the strip (the head: the radio line, the waterfall's toolbar) meets the strip resting on the dock or
 *    the keep row: its room is from the frame's content top to the strip's top where it rests (`parkedEdges` `rest`,
 *    the one measure that does not care where the strip parks), as in a shell. Tempo at 780×438: seven of the
 *    waterfall toolbar's controls took a Tab behind the strip resting on the whole dock (measured);
 *  · a control after it, behind a folded dock's keep row: from the strip's bottom to the keep row.
 *  Each is centred in its room, after the browser's own reveal. The parked surfaces hold their own focus. */
function centreInFrame(frame: HTMLElement, strip: HTMLElement, dock: HTMLElement | undefined, el: HTMLElement): void {
  if (el.closest('.panels-menu-pop') || frame.offsetHeight === 0) return
  const keep = dock?.getAttribute('data-fold') === 'on' ? keepRow(dock) : undefined
  // A strip parked by its line (decideParkLine) holds its other lines under the keep row until the end of the frame's
  // scroll, where it stands whole: a Tab onto one of them (RTTY's Auto at 514×342, measured) goes to that end. The parked
  // line, like the rest of a parked strip, holds its own focus.
  if (strip.contains(el)) {
    if (keep && parksLine(strip) && el.getBoundingClientRect().bottom > parkedTop(keep).top + 0.5) frame.scrollTop = frame.scrollHeight
    return
  }
  const parked = keep ?? (dock && getComputedStyle(dock).position === 'sticky' ? dock : undefined)
  if (parked?.contains(el)) return
  const q = el.getBoundingClientRect()
  const s = strip.getBoundingClientRect()
  const cy = q.top + q.height / 2
  if ((strip.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0) {
    const edge = parkedEdges(frame, strip, dock)
    const f = frame.getBoundingClientRect()
    // The content top, where a strip stuck at the top stands; stuck there it will rest, as in a shell.
    const lo = f.top + (parseFloat(getComputedStyle(frame).paddingTop) || 0) * edge.z
    const hi = s.top > lo + 0.5 ? Math.min(s.top, f.bottom - edge.rest) : f.bottom - edge.rest
    const room = hi - lo
    const fits = q.height <= room
    if (hi <= lo || (fits ? q.top >= lo && q.bottom <= hi : cy >= lo && cy <= hi)) return
    scrollToMove(frame, el, fits || q.height / 2 > room - 1 ? cy - (lo + hi) / 2 : q.top - lo, edge.z)
    return
  }
  if (!keep) return
  // A strip parked by its line stands at the foot over the keep row, after these controls on screen though before them in
  // the frame: their room is from the frame's content top to the strip's top.
  if (parksLine(strip)) {
    const f = frame.getBoundingClientRect()
    const fz = f.height / frame.offsetHeight
    const lo = f.top + (parseFloat(getComputedStyle(frame).paddingTop) || 0) * fz
    const hi = Math.min(s.top, parkedTop(keep).top)
    if (hi <= lo || (cy >= lo && cy <= hi)) return
    scrollToMove(frame, el, cy - (lo + hi) / 2, fz)
    return
  }
  const parkedAt = parkedTop(keep).top
  if (cy < parkedAt && (cy < s.top || cy > s.bottom)) return
  if (parkedAt <= s.bottom) return
  frame.scrollTop += (cy - (s.bottom + parkedAt) / 2) / (frame.getBoundingClientRect().height / frame.offsetHeight)
}

/** Move `el` by `move` rendered px: THE SHELL FIRST, then a scroller inside it that holds the control (a pane's or JS8's
 *  column), each taking what its range allows (see `centreIfBehind`). */
function scrollToMove(shell: HTMLElement, el: HTMLElement, move: number, z0: number): void {
  const scrollers = [shell]
  for (let p = el.parentElement; p && p !== shell; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(p).overflowY)) scrollers.push(p)
  }
  for (const sc of scrollers) {
    if (Math.abs(move) < 0.5) break
    const z = sc.offsetHeight > 0 ? sc.getBoundingClientRect().height / sc.offsetHeight : z0
    const was = sc.scrollTop
    // The browser clamps a scroll to its range: what it took is what moved.
    sc.scrollTop = was + move / z
    move -= (sc.scrollTop - was) * z
  }
}

/** A FOCUS INSIDE WHAT PARKS AT A BOARD FRAME'S FOOT (the whole dock, or a folded dock's keep row), clipped by a scroller
 *  of that surface's own. Chrome's reveal of a plain `focus()` scrolls the frame for it, which moves nothing under a
 *  sticky surface, and stops short in the surface's own scroller: Phone's log entry notes field at 780×438 and 910×512 was
 *  left under its column's foot (23 px, measured), where `scrollIntoView({ block: 'nearest' })` brought it in. This is that
 *  reveal, limited to the scrollers between the control and the parked surface, innermost first, so nothing else moves:
 *  not the frame, not the strip and Stop TX, not a box round the frame. A control taller than its scroller is left as is. */
function revealInParked(parked: HTMLElement, el: HTMLElement): void {
  for (let p = el.parentElement; p; p = p === parked ? null : p.parentElement) {
    if (p.offsetHeight === 0 || p.scrollHeight <= p.clientHeight + 1 || !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) continue
    const r = p.getBoundingClientRect()
    const z = r.height / p.offsetHeight
    const top = r.top + p.clientTop * z
    const bottom = top + p.clientHeight * z
    const q = el.getBoundingClientRect()
    if (q.height > bottom - top) continue
    if (q.top < top) p.scrollTop -= (top - q.top) / z
    else if (q.bottom > bottom) p.scrollTop += (q.bottom - bottom) / z
  }
}

/** Where everything that scrolls round `el` stands, up to and with the shell: a reveal deferred past a press runs only
 *  where this is unchanged, so an operator's scroll in the gap stands. */
function scrollsRound(el: HTMLElement, shell: HTMLElement): string {
  const at: number[] = []
  for (let p = el.parentElement; p; p = p === shell ? null : p.parentElement) at.push(p.scrollTop)
  return at.join(',')
}

/** The same, for something opened rather than focused (JS8's heartbeat menu): where it scrolls with a folded dock's
 *  rows, its centre is not left behind the keep row or the strip. */
export function keepInSight(el: HTMLElement): void {
  const shell = el.closest('main')
  const strip = shell?.querySelector<HTMLElement>(':scope > .cockpit-txstrip')
  const dock = shell && Array.from(shell.children).find(isDock)
  if (shell && strip && dock) centreIfBehind(shell, strip, dock, el)
}

/** The cockpit shell the strip stands in: its parent — or, where layout wrappers stand between them
 *  (Phone's stage and the left side's row, 2026-10-03), the nearest ancestor holding the dock, up to
 *  the cockpit's own `<main>`. With no dock that far up, the parent, as before. */
function shellOf(strip: HTMLElement): HTMLElement | null {
  for (let p = strip.parentElement; p; p = p.parentElement) {
    if (Array.from(p.children).some(isDock)) return p
    if (p.tagName === 'MAIN') break
  }
  return strip.parentElement
}

function useDockClearance(ref: RefObject<HTMLDivElement | null>) {
  const apply = () => {
    const strip = ref.current
    const shell = strip && shellOf(strip)
    if (!strip || !shell) return
    const dock = Array.from(shell.children).find(isDock)
    const dockH = dock ? decideFold(shell, strip, dock) : 0
    const candidate = pinCandidate(shell, strip)
    if (candidate) decidePin(shell, candidate, strip, dockH)
    const head = pinnedAbove(shell, strip)
    // What is parked at the bottom: the whole dock, or — folded — its keep row alone.
    const keep = dock?.getAttribute('data-fold') === 'on' ? keepRow(dock) : undefined
    // Never over Stop TX: squeezed into the room the strip leaves, where both do not fit. A keyboard dock that does not
    // fit whole folds first (decideFold), so it is a keep row or SSTV's bar that is squeezed.
    const parked = keep ?? (dock && !keepRow(dock) && getComputedStyle(dock).position === 'sticky' ? dock : undefined)
    decideParkLine(shell, strip, keep)
    if (parked) {
      if (getComputedStyle(strip).position === 'sticky') decideSqueeze(shell, strip, head, parked)
      else unsqueeze(parked)
    }
    strip.style.setProperty('--cockpit-txstrip-bottom',
      dock && getComputedStyle(dock).position === 'sticky' ? `${keep ? keep.offsetHeight : dock.offsetHeight}px` : '0px')
    // What parks at the two edges, the scroll padding's one source (parkedEdges): folded or whole, a dock that parks at
    // the foot is cleared, and so is the shell's own padding a sticky box parks inside. A whole dock wrote nothing, and Tab
    // stopped behind it (38 controls on CW at 1366×768 at the OS's 175 %, measured), as it did 21 px short of a keep row.
    const edge = parkedEdges(shell, strip, dock)
    if (edge.bottom > 0) shell.style.setProperty('--cockpit-txdock-keep-h', `${Math.ceil(edge.bottom)}px`)
    else shell.style.removeProperty('--cockpit-txdock-keep-h')
    // A notice standing on the parked row's top edge (JTTY's) keeps clear of Stop TX: the column to its right.
    const stop = strip.querySelector<HTMLElement>('.op-btn.stop')
    if (keep && stop && keep.offsetWidth > 0) {
      const k = keep.getBoundingClientRect()
      const z = k.width / keep.offsetWidth
      const s = stop.getBoundingClientRect()
      keep.style.setProperty('--cockpit-txdock-reason-left', `${Math.max(0, s.right - k.left) / z + 4}px`)
      // About two lines, so the room left for what scrolls stays usable; three in a narrow column, or even "TX is off"
      // is cut. The whole text is in the notice's tooltip and the toast its click raises.
      keep.style.setProperty('--cockpit-txdock-reason-lines', (k.right - s.right) / z < REASON_NARROW_PX ? '3' : '2')
      // Its height, once it is clamped to those lines (the sheet applies them before this reads).
      const reason = keep.querySelector<HTMLElement>(':scope > [role="status"]')
      if (reason) keep.style.setProperty('--cockpit-txdock-reason-room', `${reason.offsetHeight}px`)
      else keep.style.removeProperty('--cockpit-txdock-reason-room')
    } else if (dock) {
      keepRow(dock)?.style.removeProperty('--cockpit-txdock-reason-left')
      keepRow(dock)?.style.removeProperty('--cockpit-txdock-reason-lines')
      keepRow(dock)?.style.removeProperty('--cockpit-txdock-reason-room')
    }
    // Only where something is pinned above: every other cockpit's strip keeps exactly the inline style
    // it always had (the sheet's fallback is 0), so their documents are unchanged.
    if (head) strip.style.setProperty('--cockpit-txstrip-top', `${head.offsetHeight}px`)
    else strip.style.removeProperty('--cockpit-txstrip-top')
    shell.style.setProperty('--cockpit-txstrip-h', `${Math.ceil(edge.top)}px`)
    // IN A BOARD FRAME (Phone, CW): what can stand parked at the frame's foot, for its scroll padding — the folded dock's
    // keep row or the whole sticky dock, and the strip itself, which parks right above it where its place is below the
    // window. A focus scrolled into view lands clear of all of it (`.board-frame`, cockpit-panes.css). Only a frame reads
    // it, so every cockpit shell's document is unchanged.
    if (shell.classList.contains('board-frame')) {
      const foot = keep ? parkedTop(keep).height : dock && getComputedStyle(dock).position === 'sticky' ? dock.getBoundingClientRect().height : 0
      // A strip parked by its line (decideParkLine) clears that line alone: its rendered height less the rest it parks under
      // the keep row. Every other strip, exactly its rendered height, as before.
      const rest = parksLine(strip) ? (parseFloat(strip.style.getPropertyValue('--cockpit-ftstrip-rest')) || 0) * edge.z : 0
      const own = getComputedStyle(strip).position === 'sticky' ? strip.getBoundingClientRect().height - rest : 0
      // …and the frame's own bottom padding, which they park inside, as the shells' `edge.bottom` counts it: without it a
      // focus the browser revealed could stand that much (6 px at the frame's zoom) under the strip parked at the foot.
      const padB = foot + own > 0 ? (parseFloat(getComputedStyle(shell).paddingBottom) || 0) * edge.z : 0
      shell.style.setProperty('--cockpit-txstrip-foot-h', `${Math.ceil(padB + foot + own)}px`)
    }
  }
  useLayoutEffect(apply)
  useLayoutEffect(() => {
    const strip = ref.current
    const shell = strip && shellOf(strip)
    if (!strip || !shell) return
    const dock = Array.from(shell.children).find(isDock)
    const head = pinCandidate(shell, strip) ?? pinnedAbove(shell, strip)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    observer?.observe(strip)
    if (dock) observer?.observe(dock)
    // Folded, the dock has no box to observe; its keep row is what the strip clears.
    const keep = dock && keepRow(dock)
    if (keep) observer?.observe(keep)
    if (head) observer?.observe(head)
    // The pin and fold decisions are against the shell's own height: a shorter window may unpin the
    // header or fold the dock without any of the parked surfaces changing size.
    if (head || keep) observer?.observe(shell)
    // ONLY A REAL TAB CENTRES. `:focus-visible` was not enough: it matches a text field on a mouse press, so a press re-centred
    // the field under the held pointer and a double click's second press reached a sender (21 send calls, measured), and
    // focusin fires again on a window regain, so the screen jumped under the next click. The focus Tab moves follows its
    // keydown within this task; nothing else counts. (In a board frame a head control is centred on a focus given in code or
    // by the keyboard, never on a window regain or on the focus a mouse press gives: see onFocus.)
    let tabAt = -Infinity
    // What scrolls: the shell, or where the strip stands in a wrapper with no dock (Tempo's header) the `<main>` round it.
    // The nearest `<main>`: in a board frame that is the frame itself, never a `<main>` outside it.
    const scroller = shell.tagName === 'MAIN' ? shell : (shell.closest<HTMLElement>('main') ?? shell)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabAt = e.timeStamp
    }
    // When a pointer last pressed ANYWHERE in the window (the frame, the top bar, a portaled dialog): a focus that follows
    // a press waits out a double click's second press before it is revealed (below).
    let pressedAt = -Infinity
    let revealLater = 0
    const onAnyPress = () => {
      pressedAt = performance.now()
    }
    // A window regain fires focusin again on the control focus was left on; the operator may have scrolled it away since.
    // Set on the window's own blur, spent by the next focusin (or a moment after the window's focus, if none follows).
    let away = false
    // (The window's own events: an element's focus and blur do not bubble to it. Not `=== window`: jsdom's target is not.)
    const onWindowBlur = (e: Event) => {
      if (!(e.target instanceof Node)) away = true
    }
    const onWindowFocus = (e: Event) => {
      if (!(e.target instanceof Node)) window.setTimeout(() => { away = false })
    }
    const onFocus = (e: FocusEvent) => {
      const el = e.target
      if (!(el instanceof HTMLElement)) return
      const regain = away
      away = false
      if (e.timeStamp - tabAt < TAB_FOCUS_MS) {
        requestAnimationFrame(() => {
          if (document.activeElement === el) centreIfBehind(scroller, strip, dock, el)
        })
      } else if (scroller.classList.contains('board-frame')) {
        // A focus given in code (or by the keyboard other than Tab): inside what parks at a frame's foot, its own scrollers
        // (revealInParked); in the HEAD (before the strip: the radio line, the scope), the frame, as Tab's is (centreInFrame).
        // The frame's scroll padding cannot clear both of a short frame's edges, so a native focus() or the layout contract's
        // focus-then-scrollIntoView left 72 to 76 of Phone's head controls (CW's 62) with their centre under the strip
        // resting at the foot at 514×342, 400×457 and 1366×768 at the OS's 175 % (measured); each is a CAT write on Enter.
        // It runs a frame later, after the contract's scrollIntoView, and never on a window regain. Nor on the focus a mouse
        // press gives (Chromium/WebView2 focus a pressed button): centring it moved the frame 36 to 67 px half a second after
        // the click, so a second click at the same spot landed on Tune down 100 Hz or XIT down, CAT writes (measured). A focus
        // moved in code just after a press (Log clicked, the call field refocused) is in the dock, not the head.
        const since = performance.now() - pressedAt
        const byPointer = since < DOUBLE_CLICK_MS
        const reveal = () => {
          if (document.activeElement !== el) return
          const keep = dock?.getAttribute('data-fold') === 'on' ? keepRow(dock) : undefined
          const parked = keep ?? (dock && getComputedStyle(dock).position === 'sticky' ? dock : undefined)
          if (parked?.contains(el)) revealInParked(parked, el)
          else if (!regain && !byPointer && (strip.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0) centreInFrame(scroller, strip, dock, el)
        }
        if (!byPointer) {
          requestAnimationFrame(reveal)
          return
        }
        // Just after a press (Log clicked, and the screen focusing the call field again) it is DEFERRED, not dropped, as
        // `revealAfterPress` defers: a second press of a double click would otherwise land on whatever the reveal moved
        // under the pointer. If the operator scrolled anything round the control in that gap, their scroll stands.
        const at = scrollsRound(el, scroller)
        clearTimeout(revealLater)
        revealLater = window.setTimeout(() => {
          if (el.isConnected && scrollsRound(el, scroller) === at) reveal()
        }, DOUBLE_CLICK_MS - since)
      }
    }
    // A PRESS MOVES NOTHING WHILE THE DOCK IS FOLDED. Chrome reveals a field or a <select> on a mouse press, honouring the
    // shell's scroll padding, so the keys moved under the pointer: 87 px on a <select>, 102 px on a field even before the
    // padding (measured). The scroll is held where the press found it until the release. A press on the shell itself is on
    // its scrollbar, and only a control can take focus; a label's focus comes with its click, just after the release.
    let pinnedAt: number | null = null
    let letGo = 0
    const unpin = () => {
      pinnedAt = null
      clearTimeout(letGo)
    }
    const hold = () => {
      if (pinnedAt !== null && shell.scrollTop !== pinnedAt) shell.scrollTop = pinnedAt
    }
    const onPress = (e: PointerEvent) => {
      lastPressAt = performance.now()
      const t = e.target
      if (dock?.getAttribute('data-fold') !== 'on' || !(t instanceof Element) || t === shell || !t.closest(PRESS_HOLDS)) return
      pinnedAt = shell.scrollTop
      clearTimeout(letGo)
      // A <select>'s native list can swallow the release.
      letGo = window.setTimeout(unpin, PRESS_HOLD_MAX_MS)
      labelHeld = t.closest('label') != null
    }
    let labelHeld = false
    const onRelease = () => {
      if (pinnedAt === null) return
      hold()
      clearTimeout(letGo)
      if (labelHeld) letGo = window.setTimeout(unpin, LABEL_HOLD_MS)
      else unpin()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onAnyPress, true)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('focus', onWindowFocus)
    shell.addEventListener('focusin', onFocus)
    shell.addEventListener('pointerdown', onPress, true)
    shell.addEventListener('scroll', hold)
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    return () => {
      observer?.disconnect()
      unpin()
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onAnyPress, true)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('focus', onWindowFocus)
      clearTimeout(revealLater)
      shell.removeEventListener('focusin', onFocus)
      shell.removeEventListener('pointerdown', onPress, true)
      shell.removeEventListener('scroll', hold)
      window.removeEventListener('pointerup', onRelease, true)
      window.removeEventListener('pointercancel', onRelease, true)
      shell.style.removeProperty('--cockpit-txstrip-h')
      shell.style.removeProperty('--cockpit-txdock-keep-h')
      shell.style.removeProperty('--cockpit-txstrip-foot-h')
    }
    // `apply` reads only refs and the DOM; the observer is set up once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref])
}
