// FT'S RADIO LINE — the widget at the top of FT's head: BAND · TIER · DIAL · step ◀ ▶ · SPLIT · [spring] ·
// DECODE TOOLS (depth, Rx Hz, Tx Hz, Decode) · STATION TOOLS (● Rec, Hound, the receive source, Spot). The
// FT cockpit header's own controls, the same components with the same handlers, laid out as one line from
// md and two below (cockpit-panes.css has no rule for it: it is a content widget, its own height). At md and lg More ▾
// stands FIRST on the one row (it holds RIT and XIT there, toolHomes, and a row cut short must never take it), lit
// with a dot while a clarifier it holds is on, and the dial's well carries a caption line that reads them.
//
// WHAT IT GUARANTEES
//   · ITS HEIGHT DEPENDS ON THE FRAME'S WIDTH CLASS ALONE. Stop TX stands right under the head, so nothing
//     here comes and goes with the radio or a contact: every group is always drawn (Split and the dial
//     disabled without CAT, as in the header), the MSK144 period has a reserved place in the tier group,
//     and the rows are a function of the frame's width class (`data-rows`).
//   · ONE HOME PER TOOL (toolHomes): the decode and station tools stand in the line, the waterfall's title
//     bar, the shell's second row or the line's More ▾, never two of those at once.
//   · NOTHING HERE STOPS A TRANSMISSION, AND ONE THING KEYS ONE. The tier, the dial, the step, Split, the decode
//     tools, Rec, Hound, the source and Spot move the rig or the screen at most; their handlers are App's,
//     handed over by the FT frame (ftFrame), or the cockpit's own api calls, moved here unchanged. The one that
//     keys: on FT's Guided board only, ⋯ Radio's drawer holds ATU (the operator's pick, 2026-12-16), the strip's
//     own button (components/OperateQsoStrip `FtAtuButton`) with the strip's handlers, which runs the rig's own
//     tuner and its carrier exactly as it does in the strip. It stops nothing; Stop TX and Tune stay in the strip.
//   · THE LINE SHOWS ONE BAND PICKER: the band menu without the band chip beside it (FrequencyControl
//     `showBandTag`), which says the band the menu's button already says. Its room is the dial's.
//   · Outside an FT frame (a test host) it draws with no handlers: every control is there and moves nothing.
//   · WHAT A ROW CLIPS, THE KEYBOARD CANNOT REACH (useClippedInert): a row that cannot hold its groups cuts
//     them at its right end (radioLine.css, contract 1), and a control whose CENTRE is past the cut (more
//     than half of it hidden) is `inert` while it is — out of the Tab order, so no stop lands on a control
//     the operator cannot see or only sees a sliver of. One with its centre on screen stays as it is: most of
//     it shows, the clip already keeps the pointer off its hidden part, and the rest is the operator's to use.
//     More ▾ follows the same rule: one left live past the edge would be the very stop no one can see, and
//     that it is never cut is its place first on the row's to guarantee. A focused control about to go
//     inert hands the keyboard to the row's last control in view first, so focus never drops to the page.
//     Measured from the row's own box on every resize (window, zoom, text size, a group's words) and every
//     change of what the row holds; nothing measurable (a hidden frame, jsdom) leaves every control as it
//     is. The controls are the same ones with the same handlers.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import * as RM from '@radix-ui/react-dropdown-menu'
import { ChevronDown } from 'lucide-react'
import { t } from '../../../i18n'
import { isRxOnly, type AppSnapshot, type RadioStatus, type Settings, type SourceKind, type Tier } from '../../../types'
import { bandLabelForMhz } from '../../../band'
import { redecode, setDecodeDepth, setEmeFtol, setEmeSubmode, setJt65Sync, setMsk144Period, setRit, setXit, startQsoRecording, stopQsoRecording } from '../../../api'
import { pushToast, withErrorToast } from '../../../toast'
import { CockpitDial } from '../../../components/CockpitHeader'
import { formatDialMhz } from '../../../components/FrequencyReadout'
import { FtAtuButton } from '../../../components/FtAtuButton'
import { FrequencyControl } from '../../../components/FrequencyControl'
import { RIT, TuningStrip, XIT, fmtOffset } from '../../../components/TuningStrip'
import { showWhenDriving } from '../../drivingRefusal'
import { SplitControl } from '../../../components/SplitControl'
import { DfField, DF_RX, DF_TX, FTOL_LABEL, FtolField, msk144RxProps } from '../../../components/DfField'
import { Menu } from '../../../components/ui/Menu'
import { MenuContent, MenuRoot } from '../../../components/ui/MenuParts'
import { IS_MAC, FN_KEY_HINT } from '../../../platform'
import { TIER_PILLS, pillSmall, tierTitle } from '../../tierPills'
import { surfaceGet, surfaceSet } from '../../windowScope'
import { useFtDecodes, useFtLine, useFtRadio, useFtWaterfall } from '../../selfFed/ft'
import { useFrameInfo } from '../../boards/BoardFrame'
import type { BoardTier } from '../../boards/boardGrid'
import { useShellSlot } from '../../../shell/shellSlots'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { useFtFrame } from './ftFrame'
import { EME_FTOL_VALUES_HZ, EME_SUBMODES, JT65_SYNC_VALUES, SYNC_LABEL, isEmeTier, submodeLetter } from './emeDecode'
import { moonSteering } from './moonSteer'
import { SHELL_TIERS, toolHomes, waterfallHasBar, type ToolHomes } from './toolHomes'
import { formOf } from '../formOption'
import { useFrameSheets } from '../../boards/frameSheets'
import { CanvasDrawer, SheetButton, useSheetDomId, useSheetOwner } from '../../../components/FrameSheet'
// Its own sheet, loaded with it wherever it is drawn (the app, a pop-out, a probe page).
import './radioLine.css'

/** The three FT tiers that are always pills, in their order, and the slot length FT8's pill carries. */
export const FT_PILL_TIERS: readonly Tier[] = ['FT8', 'FT4', 'FT2']
/** The pills a compact line always draws; the tier in use joins them where it is another. */
const COMPACT_PILL_TIERS: readonly Tier[] = ['FT8', 'FT4']
/** ⋯ Radio's face before its word: an ellipsis. */
const RADIO_MORE = '⋯'
/** The other modes the line offers under More modes ▾, in the top bar's order. */
export const OTHER_TIERS: readonly Tier[] = ['WSPR', 'Q65', 'MSK144', 'JT65', 'FST4', 'FST4W']
/** Tempo's two tiers, at the menu's foot: picking one goes to Tempo, as the second row's tier menu did on this screen.
 *  Never pinned as a pill (they are another screen's modes). */
export const TEMPO_TIERS: readonly Tier[] = ['TempoFast', 'TempoDeep']
/** The last other mode the operator used, per window: pinned as a fourth pill once there is one. */
const LAST_OTHER_KEY = 'nexus.ft.lastOtherTier'
/** The slot length on FT8's pill: a token, like the tier names. */
const FT8_SLOT = '15s'

/** The unit after F Tol. */
const HZ_UNIT = 'Hz'

/** Rows of the line by the frame's width class: two below md, one from md. */
export function radioLineRows(tier: BoardTier | null): 1 | 2 {
  return tier === 'md' || tier === 'lg' || tier === 'xl' || tier === 'xxl' || tier === 'xxxl' ? 1 : 2
}

/** The pinned fourth pill: the stored last other mode, while it is still one of the others. */
export function lastOtherTier(): Tier | null {
  const v = surfaceGet(LAST_OTHER_KEY)
  return v != null && (OTHER_TIERS as readonly string[]).includes(v) ? (v as Tier) : null
}

const pill = (tier: Tier) => TIER_PILLS.find((p) => p.tier === tier)!

/** THE TIER GROUP: FT8 · FT4 · FT2, the last other mode used, More modes ▾, and MSK144's period in its
 *  reserved place. Selection is the calm look (`.tier-btn.active`). */
/** `part`: a compact line draws the group in two parts, each element once. `line` is FT8 and FT4 and, where the
 *  tier in use is another, its pill; `rest` (the ⋯ Radio drawer) is what the line left out: FT2, the pinned other
 *  mode, More modes ▾ and MSK144's period. Absent: the whole group, as ever. */
export function FtTierGroup({ tier, periodSecs, onTierChange, onSnap, part }: { tier: Tier; periodSecs: number; onTierChange?: (t: Tier) => void; onSnap?: (s: AppSnapshot) => void; part?: 'line' | 'rest' }) {
  const [pinned, setPinned] = useState<Tier | null>(lastOtherTier)
  const choose = (next: Tier) => {
    if ((OTHER_TIERS as readonly string[]).includes(next)) {
      surfaceSet(LAST_OTHER_KEY, next)
      setPinned(next)
    }
    onTierChange?.(next)
  }
  const whole = [...FT_PILL_TIERS, ...(pinned ? [pinned] : [])]
  const onLine: Tier[] = [...COMPACT_PILL_TIERS, ...(COMPACT_PILL_TIERS.includes(tier) ? [] : [tier])]
  const pills = part === 'line' ? onLine.filter((tr) => TIER_PILLS.some((p) => p.tier === tr)) : part === 'rest' ? whole.filter((tr) => !onLine.includes(tr)) : whole
  return (
    <div className="shell-group tier-toggle rl-tiers" role="group" aria-label={t('topbar.tier.aria')} data-part={part}>
      {pills.map((tr) => {
        const p = pill(tr)
        const small = tr === 'FT8' ? FT8_SLOT : pillSmall(p)
        return (
          <button
            key={tr}
            type="button"
            className={`tier-btn${tier === tr ? ' active' : ''}${isRxOnly(tr) ? ' rx-only' : ''}`}
            aria-pressed={tier === tr}
            onClick={() => choose(tr)}
            title={tierTitle(p)}
          >
            {p.name}
            {small ? <small>{small}</small> : null}
          </button>
        )
      })}
      {/* FT's mode menu drops straight below its button and is drawn over Stop TX while it is open: the operator's
          ruling (2026-12-05). It and the band menus alone do not keep clear of the stop controls (ui/MenuParts.tsx). */}
      {part !== 'line' && (
      <Menu
        overStops
        trigger={
          <button type="button" className="tier-btn rl-more-modes" title={t('radioLine.moreModes.title')}>
            {t('radioLine.moreModes.label')}
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        }
        items={[...OTHER_TIERS, ...TEMPO_TIERS].map((tr) => {
          const p = pill(tr)
          return { label: p.name, icon: pillSmall(p) ? <small>{pillSmall(p)}</small> : undefined, title: tierTitle(p), onSelect: () => choose(tr) }
        })}
      />
      )}
      {/* MSK144's T/R period: its place is always kept, so the dial never moves when the tier changes. */}
      {part !== 'line' && (
      <span className="rl-period-slot">
        {tier === 'MSK144' && (
          <select
            className="cockpit-mode cm-trperiod"
            aria-label={t('operate.header.msk144Period.aria')}
            title={t('operate.header.msk144Period.title')}
            value={String(periodSecs || 15)}
            onChange={(e) => {
              void setMsk144Period(Number(e.target.value)).then((s) => onSnap?.(s))
            }}
          >
            {[5, 10, 15, 30].map((p) => (
              <option key={p} value={p}>{`${p}s`}</option>
            ))}
          </select>
        )}
      </span>
      )}
    </div>
  )
}

/** The tuning step, per cockpit, as the FT header kept it. */
function useTuneStep(): [number, (n: number) => void] {
  const [step, setStep] = useState(() => {
    try {
      const v = Number(localStorage.getItem('nexus.operate.tuneStep'))
      return Number.isFinite(v) && v > 0 ? v : 100
    } catch {
      return 100
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('nexus.operate.tuneStep', String(step))
    } catch {
      /* ignore */
    }
  }, [step])
  return [step, setStep]
}

/** Hound: the one-click DXpedition role, the setting Settings edits, as the FT header drew it. */
const HOUND_LABEL = 'Hound'
const isHound = (op: Settings['specialOp'] | undefined) => op === 'hound' || op === 'superhound'
/** The receive sources, named as the backend names them. */
const SOURCE_NATIVE = 'Native'
const SOURCE_COMPANION = 'Companion'
const DEFAULT_COMPANION_ADDR = '127.0.0.1:2237'

/** THE DECODE TOOLS: depth, the Rx and Tx offsets, Decode. Exported for the waterfall's title bar. */
export function DecodeTools() {
  const radio = useFtRadio()
  const frame = useFtFrame()
  const msk = useFtWaterfall()?.tier === 'MSK144'
  if (!radio) return null
  const tune = frame.onTune
  return (
    <div className="rl-decode" role="group" aria-label={t('radioLine.decodeTools.aria')}>
      <div className="cockpit-decode-depth" role="group" aria-label={t('operate.header.decodeDepth.aria')} title={t('operate.header.decodeDepth.title')}>
        {([
          [1, t('operate.header.decodeDepth.fast')],
          [2, t('operate.header.decodeDepth.norm')],
          [3, t('operate.header.decodeDepth.deep')],
        ] as [number, string][]).map(([d, label]) => (
          <button
            key={d}
            type="button"
            className={`cockpit-depth-chip${radio.decodeDepth === d ? ' active' : ''}`}
            aria-pressed={radio.decodeDepth === d}
            onClick={() => {
              void setDecodeDepth(d)
                .then((s) => frame.onSnap?.(s))
                .catch(() => {})
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <OffsetFields radio={radio} msk={msk} onTune={tune} onSnap={frame.onSnap} />
      <button
        type="button"
        className="cockpit-decode-btn"
        onClick={() => {
          redecode()
            .then((s) => frame.onSnap?.(s))
            .catch(() => {})
        }}
        title={IS_MAC ? t('operate.header.decode.title.mac', { hint: FN_KEY_HINT }) : t('operate.header.decode.title')}
      >
        {t('operate.header.decode.label')}
      </button>
    </div>
  )
}

/** The Rx and Tx boxes (Rx and F Tol on MSK144), drawn from what they are handed rather than from FT's frame: the
 *  popped-out waterfall's window has no frame, and draws them in its own title bar (the rest of the decode tools
 *  would cost its picture a row at its opening size). */
export function OffsetFields({
  radio,
  msk,
  onTune: tune,
  onSnap,
}: {
  radio: RadioStatus
  msk: boolean
  onTune?: (hz: number, target: 'rx' | 'tx') => void
  onSnap?: (s: AppSnapshot) => void
}) {
  return (
    <div className="cockpit-offsets" role="group" aria-label={t('operate.header.offsets.aria')}>
      <DfField key="rx" label={DF_RX} hz={radio.rxOffsetHz} onCommit={(hz) => tune?.(hz, 'rx')} {...(msk ? msk144RxProps() : {})} />
      {/* MSK144 keys 1500 Hz whatever the Tx offset says, and WSJT-X hides its Tx box there: F Tol has its place. */}
      {msk ? <FtolField key="ftol" hz={radio.msk144FtolHz} onSnap={onSnap} /> : <DfField key="tx" label={DF_TX} hz={radio.txOffsetHz} onCommit={(hz) => tune?.(hz, 'tx')} />}
    </div>
  )
}

/** What the station tools act on, and how, for the line's buttons and the menu's rows alike: one set of handlers. */
function useStationTools() {
  const radio = useFtRadio()
  const line = useFtLine()
  const frame = useFtFrame()
  const [recBusy, setRecBusy] = useState(false)
  // Hound is the cockpit's one state and its one handler (FtFrameActions): the strip's HOUND badge reads the same.
  const houndOn = isHound(frame.specialOp ?? 'none')
  if (!radio) return null
  const recording = radio.qsoRecording
  const toggleRecord = () => {
    if (recBusy) return
    setRecBusy(true)
    ;(recording ? stopQsoRecording : startQsoRecording)()
      .then((s) => frame.onSnap?.(s))
      .catch(() => pushToast(recording ? t('operate.header.record.stopFailed') : t('operate.header.record.startFailed'), 'error'))
      .finally(() => setRecBusy(false))
  }
  const addr = line?.companionAddr || DEFAULT_COMPANION_ADDR
  return {
    radio,
    recording,
    recBusy,
    toggleRecord,
    houndOn,
    toggleHound: () => frame.onSpecialOp?.(houndOn ? 'none' : 'hound'),
    source: radio.source,
    setSource: (k: SourceKind) => frame.onSourceChange?.(k),
    sourceTitle:
      radio.source === 'companion'
        ? t('operate.header.source.title.listening', { active: radio.sourceLabel || SOURCE_NATIVE, addr })
        : t('operate.header.source.title', { active: radio.sourceLabel || SOURCE_NATIVE, addr }),
    addr,
    spot: () => frame.onSpot?.(frame.dxCall || ''),
  }
}

/** THE STATION TOOLS: ● Rec, Hound, the receive source, Spot. */
function StationTools() {
  const st = useStationTools()
  if (!st) return null
  const { recording, source, addr } = st
  return (
    <div className="rl-station" role="group" aria-label={t('radioLine.stationTools.aria')}>
      <button
        type="button"
        className={`ph-rec${recording ? ' on' : ''}`}
        onClick={st.toggleRecord}
        disabled={st.recBusy}
        aria-label={recording ? t('operate.header.record.stop.aria') : t('operate.header.record.start.aria')}
        title={recording ? t('operate.header.record.stop.title') : t('operate.header.record.start.title')}
      >
        {recording ? '■' : '●'}
      </button>
      <button
        type="button"
        className={`cockpit-specialop-btn${st.houndOn ? ' active' : ''}`}
        aria-pressed={st.houndOn}
        onClick={st.toggleHound}
        title={t('operate.dxped.hound.title')}
      >
        {HOUND_LABEL}
      </button>
      <div className="cockpit-source" role="group" aria-label={t('operate.header.source.aria')} title={st.sourceTitle}>
        <button type="button" className={`cs-opt${source === 'native' ? ' active' : ''}`} aria-pressed={source === 'native'} onClick={() => st.setSource('native')} title={t('operate.header.source.native.title')}>
          ◉ {SOURCE_NATIVE}
        </button>
        <button type="button" className={`cs-opt${source === 'companion' ? ' active' : ''}`} aria-pressed={source === 'companion'} onClick={() => st.setSource('companion')} title={t('operate.header.source.companion.title', { addr })}>
          ⇄ {SOURCE_COMPANION}
        </button>
      </div>
      <button type="button" className="cockpit-popout icon" onClick={st.spot} aria-label={t('operate.header.spot.aria')} title={t('operate.header.spot.title')}>
        📢
      </button>
    </div>
  )
}

/** A menu row's tick: drawn while its row is on. */
const Tick = () => (
  <span className="rl-menu-tick" aria-hidden="true">
    <RM.ItemIndicator>✓</RM.ItemIndicator>
  </span>
)

/** THE STATION TOOLS AS ROWS OF THE MENU THEY FOLD INTO (Radio ▾ in the second row, More ▾ in the line): the same
 *  handlers as the line's buttons, as menu items, so the keyboard reaches each one (arrows, Enter) where a Radix menu
 *  cancels Tab. Rec and Hound are ticked rows that leave the menu open; the source is a choice of two; Spot opens its
 *  dialog. */
function StationMenuItems() {
  const st = useStationTools()
  if (!st) return null
  return (
    <div className="rl-menu-group" role="group" aria-label={t('radioLine.stationTools.aria')}>
      <RM.CheckboxItem
        className="ui-menu-item rl-menu-item"
        checked={st.recording}
        disabled={st.recBusy}
        onSelect={(e) => e.preventDefault()}
        onCheckedChange={st.toggleRecord}
        title={st.recording ? t('operate.header.record.stop.title') : t('operate.header.record.start.title')}
      >
        <Tick />
        {t('operate.header.record.start.aria')}
      </RM.CheckboxItem>
      <RM.CheckboxItem
        className="ui-menu-item rl-menu-item"
        checked={st.houndOn}
        onSelect={(e) => e.preventDefault()}
        onCheckedChange={st.toggleHound}
        title={t('operate.dxped.hound.title')}
      >
        <Tick />
        {HOUND_LABEL}
      </RM.CheckboxItem>
      <RM.RadioGroup value={st.source} onValueChange={(v) => st.setSource(v as SourceKind)} aria-label={t('operate.header.source.aria')} title={st.sourceTitle}>
        <RM.RadioItem className="ui-menu-item rl-menu-item" value="native" onSelect={(e) => e.preventDefault()} title={t('operate.header.source.native.title')}>
          <Tick />◉ {SOURCE_NATIVE}
        </RM.RadioItem>
        <RM.RadioItem className="ui-menu-item rl-menu-item" value="companion" onSelect={(e) => e.preventDefault()} title={t('operate.header.source.companion.title', { addr: st.addr })}>
          <Tick />⇄ {SOURCE_COMPANION}
        </RM.RadioItem>
      </RM.RadioGroup>
      <RM.Item className="ui-menu-item rl-menu-item" onSelect={st.spot} title={t('operate.header.spot.title')}>
        <span className="rl-menu-tick" aria-hidden="true">📢</span>
        {t('operate.header.spot.aria')}
      </RM.Item>
    </div>
  )
}

/** An offset field as a menu row: the arrows stop on the row, Enter puts the caret in its field, and while the field
 *  has the keyboard the menu leaves its keys alone (Esc still closes the menu). The pointer moving over the row does
 *  not take the caret out of the field. The field is a number box or, for MSK144's F Tol, a list (`name`: the row's
 *  accessible name where "… offset in Hz" would not say what it sets). */
function MenuField({ label, name, children }: { label: string; name?: string; children: ReactNode }) {
  const isField = (el: Element | null) => el?.tagName === 'INPUT' || el?.tagName === 'SELECT'
  return (
    <RM.Item
      className="ui-menu-item rl-menu-item rl-menu-field"
      // Named for what it sets ("Rx offset in Hz"): its words alone read "RxHz".
      aria-label={name ?? t('operate.header.df.aria', { label })}
      onSelect={(e) => {
        e.preventDefault()
        ;(e.currentTarget as HTMLElement).querySelector<HTMLElement>('input, select')?.focus()
      }}
      onPointerMove={(e) => {
        if ((e.currentTarget as HTMLElement).contains(document.activeElement) && isField(document.activeElement)) e.preventDefault()
      }}
      onPointerLeave={(e) => {
        if ((e.currentTarget as HTMLElement).contains(document.activeElement) && isField(document.activeElement)) e.preventDefault()
      }}
      onKeyDown={(e) => {
        if (isField(e.target as HTMLElement) && e.key !== 'Escape') e.stopPropagation()
      }}
    >
      {children}
    </RM.Item>
  )
}

/** THE DECODE TOOLS AS ROWS OF THE LINE'S MENU (where a narrow frame with no waterfall folds them into More ▾): the
 *  depth a choice of three, each offset a row with its field, Decode a row. The same calls as the line's own. */
function DecodeMenuItems() {
  const radio = useFtRadio()
  const frame = useFtFrame()
  const msk = useFtWaterfall()?.tier === 'MSK144'
  if (!radio) return null
  const tune = frame.onTune
  return (
    <div className="rl-menu-group" role="group" aria-label={t('radioLine.decodeTools.aria')}>
      <RM.RadioGroup
        value={String(radio.decodeDepth)}
        onValueChange={(v) => {
          void setDecodeDepth(Number(v))
            .then((s) => frame.onSnap?.(s))
            .catch(() => {})
        }}
        aria-label={t('operate.header.decodeDepth.aria')}
        title={t('operate.header.decodeDepth.title')}
      >
        {([
          [1, t('operate.header.decodeDepth.fast')],
          [2, t('operate.header.decodeDepth.norm')],
          [3, t('operate.header.decodeDepth.deep')],
        ] as [number, string][]).map(([d, label]) => (
          <RM.RadioItem key={d} className="ui-menu-item rl-menu-item" value={String(d)} onSelect={(e) => e.preventDefault()}>
            <Tick />
            {label}
          </RM.RadioItem>
        ))}
      </RM.RadioGroup>
      <MenuField label={DF_RX}>
        <DfField label={DF_RX} hz={radio.rxOffsetHz} onCommit={(hz) => tune?.(hz, 'rx')} {...(msk ? msk144RxProps() : {})} />
      </MenuField>
      {msk ? (
        <MenuField label={FTOL_LABEL} name={t('operate.header.msk144Ftol.aria')}>
          <FtolField hz={radio.msk144FtolHz} onSnap={frame.onSnap} />
        </MenuField>
      ) : (
        <MenuField label={DF_TX}>
          <DfField label={DF_TX} hz={radio.txOffsetHz} onCommit={(hz) => tune?.(hz, 'tx')} />
        </MenuField>
      )}
      <RM.Item
        className="ui-menu-item rl-menu-item"
        onSelect={(e) => {
          e.preventDefault()
          redecode()
            .then((s) => frame.onSnap?.(s))
            .catch(() => {})
        }}
        title={IS_MAC ? t('operate.header.decode.title.mac', { hint: FN_KEY_HINT }) : t('operate.header.decode.title')}
      >
        {t('operate.header.decode.label')}
      </RM.Item>
    </div>
  )
}

/** JT65'S AND Q65'S OWN CONTROLS: the submode, F Tol, and JT65's Sync, by WSJT-X's names and in its values. They stand
 *  in More ▾ (a compact line: in ⋯ Radio's drawer), on those two modes alone, at every width: the line's height does
 *  not change with the mode, a menu may. F Tol and Sync are receive settings. The submode is the one Settings edits: the
 *  tone spacing the station decodes, and sends its next over in; a pick keys nothing and ends no contact. */
function EmeTools({ inMenu }: { inMenu: boolean }) {
  const radio = useFtRadio()
  const tier = useFtWaterfall()?.tier
  const frame = useFtFrame()
  const eme = radio?.emeDecode
  if (!eme || !isEmeTier(tier)) return null
  const pick = (p: () => Promise<AppSnapshot>) => void withErrorToast(p, t('radioLine.eme.failed')).then((s) => s && frame.onSnap?.(s))
  const field = (label: string, name: string, title: string, value: number, values: readonly number[], text: (n: number) => string, set: (n: number) => Promise<AppSnapshot>, unit?: string) => {
    const box = (
      <label key={label} className="df-field" title={title}>
        <span className="df-label">{label}</span>
        <select value={String(value)} aria-label={name} onChange={(e) => pick(() => set(Number(e.target.value)))}>
          {(values.includes(value) ? values : [...values, value]).map((v) => (
            <option key={v} value={v}>
              {text(v)}
            </option>
          ))}
        </select>
        {unit && <span className="df-unit">{unit}</span>}
      </label>
    )
    return inMenu ? (
      <MenuField key={label} label={label} name={name}>
        {box}
      </MenuField>
    ) : (
      box
    )
  }
  const letters = Array.from({ length: EME_SUBMODES[tier] }, (_, i) => i)
  return (
    <div className={inMenu ? 'rl-menu-group' : 'rl-decode'} role="group" aria-label={t('radioLine.eme.aria')}>
      {field(t('radioLine.eme.submode'), t('radioLine.eme.submode.aria', { mode: tier }), t('radioLine.eme.submode.title'), eme.submode, letters, submodeLetter, (n) => setEmeSubmode(tier, n))}
      {field(FTOL_LABEL, t('radioLine.eme.ftol.aria', { mode: tier }), t('radioLine.eme.ftol.title'), eme.ftolHz, EME_FTOL_VALUES_HZ, String, (n) => setEmeFtol(tier, n), HZ_UNIT)}
      {eme.sync != null && field(SYNC_LABEL, t('radioLine.eme.sync.aria'), t('radioLine.eme.sync.title'), eme.sync, JT65_SYNC_VALUES, String, setJt65Sync)}
    </div>
  )
}

/** THE CLARIFIERS AS ROWS OF THE LINE'S MENU (at md and lg, toolHomes): per clarifier its value, which clears it, then − and +,
 *  10 Hz each. The same calls, the same CAT gate and the same no-XIT rule as the tuning strip's own buttons; every row
 *  leaves the menu open, so a clarifier walks in steps as it does in the strip. */
function ClarifierMenuItems() {
  const radio = useFtRadio()
  const frame = useFtFrame()
  if (!radio) return null
  const catOk = radio.catOk === true
  const apply = (p: Promise<AppSnapshot>) => void p.then((s) => s && frame.onSnap?.(s)).catch(showWhenDriving)
  const clarifier = (name: string, hz: number, set: (hz: number) => Promise<AppSnapshot>, words: { title: string; down: string; up: string }) => [
    <RM.Item key={`${name}-clear`} className="ui-menu-item rl-menu-item" disabled={!catOk} onSelect={(e) => { e.preventDefault(); apply(set(0)) }} title={words.title}>
      <span className="rl-menu-tick" aria-hidden="true" />
      {name} <span className="mono">{fmtOffset(hz)}</span>
    </RM.Item>,
    <RM.Item key={`${name}-down`} className="ui-menu-item rl-menu-item" disabled={!catOk} onSelect={(e) => { e.preventDefault(); apply(set(hz - 10)) }}>
      <span className="rl-menu-tick" aria-hidden="true">−</span>
      {words.down}
    </RM.Item>,
    <RM.Item key={`${name}-up`} className="ui-menu-item rl-menu-item" disabled={!catOk} onSelect={(e) => { e.preventDefault(); apply(set(hz + 10)) }}>
      <span className="rl-menu-tick" aria-hidden="true">+</span>
      {words.up}
    </RM.Item>,
  ]
  return (
    <div className="rl-menu-group" role="group" aria-label={t('cockpit.tuning.aria')}>
      {clarifier(RIT, radio.ritHz ?? 0, setRit, { title: t('cockpit.tuning.rit.title'), down: t('cockpit.tuning.rit.down.aria'), up: t('cockpit.tuning.rit.up.aria') })}
      {!radio.xitUnsupported && clarifier(XIT, radio.xitHz ?? 0, setXit, { title: t('cockpit.tuning.xit.title'), down: t('cockpit.tuning.xit.down.aria'), up: t('cockpit.tuning.xit.up.aria') })}
    </div>
  )
}

/** More ▾: the tool groups whose home is the line's menu at this width (the app's non-modal menu). */
function MoreMenu({ children, label = t('radioLine.more.label'), title = t('radioLine.more.title'), badge }: { children: ReactNode; label?: string; title?: string; badge?: ReactNode }) {
  return (
    <MenuRoot>
      <RM.Trigger asChild>
        <button type="button" className="theme-chip rl-more" title={title}>
          {label}
          {badge}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      </RM.Trigger>
      <RM.Portal>
        <MenuContent className="ui-menu rl-more-menu" sideOffset={4} align="end" collisionPadding={8}>
          {children}
        </MenuContent>
      </RM.Portal>
    </MenuRoot>
  )
}

/** What the keyboard can stop on in a row. */
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]'

/** Makes each control a row of the line clips past its centre `inert` while it is (see the header). Only the
 *  controls this hook marked are ever unmarked. The digital screens' line (components/digitalScreen) is the
 *  same row with the same clip and takes it too. */
export function useClippedInert(ref: RefObject<HTMLElement | null>, drawn: boolean) {
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const marked = new Set<HTMLElement>()
    const measure = () => {
      for (const el of marked) if (!el.isConnected) marked.delete(el)
      for (const row of root.querySelectorAll<HTMLElement>(':scope > .rl-row')) {
        const box = row.getBoundingClientRect()
        // A row with no box (a hidden frame's first observation, jsdom) tells nothing: leave it as it is.
        if (box.width <= 0) continue
        const els = [...row.querySelectorAll<HTMLElement>(FOCUSABLE)]
        // Its centre past either end of the row: more than half of it hidden. A centre is one point, so a control is
        // never both kept and dropped, and a sliver at the edge (the 3 px of a step button) counts as hidden.
        const cuts = els.map((el) => {
          const r = el.getBoundingClientRect()
          const mid = (r.left + r.right) / 2
          return r.width > 0 && (mid >= box.right || mid <= box.left)
        })
        // The keyboard is on a control about to go inert (the browser would drop it to the page): hand it to the
        // row's last control in view first, without scrolling anything.
        const active = document.activeElement
        if (active && els.some((el, i) => cuts[i] && !el.hasAttribute('inert') && el.contains(active))) {
          const to = els.filter((el, i) => !cuts[i] && !(el as HTMLButtonElement).disabled && el.closest('[inert]') == null).pop()
          to?.focus({ preventScroll: true })
        }
        for (const [i, el] of els.entries()) {
          const cut = cuts[i]
          if (cut && !el.hasAttribute('inert')) {
            el.setAttribute('inert', '')
            marked.add(el)
          } else if (!cut && marked.has(el)) {
            el.removeAttribute('inert')
            marked.delete(el)
          }
        }
      }
    }
    // A host with no ResizeObserver (a test page) still has the row's first reading and its content changes.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    // The rows and each group in them: a row's width, or a group's (its words, the text size), moves the cut.
    const observe = () => {
      ro?.disconnect()
      for (const row of root.querySelectorAll<HTMLElement>(':scope > .rl-row')) {
        ro?.observe(row)
        for (const child of row.children) ro?.observe(child)
      }
    }
    // What the row holds changing (a tool group arriving with a width class, a control redrawn): look again, and
    // observe the groups afresh only when a row or a row's own groups changed.
    const mo = new MutationObserver((records) => {
      if (records.some((m) => m.target === root || (m.target instanceof Element && m.target.parentElement === root))) observe()
      measure()
    })
    mo.observe(root, { childList: true, subtree: true })
    observe()
    measure()
    return () => {
      mo.disconnect()
      ro?.disconnect()
      for (const el of marked) el.removeAttribute('inert')
    }
  }, [ref, drawn])
}

/** The radio line widget (see the header). */
export function RadioLineWidget({ settings }: CockpitWidgetProps) {
  const radio = useFtRadio()
  const wf = useFtWaterfall()
  const line = useFtLine()
  const frame = useFtFrame()
  const info = useFrameInfo()
  const decodes = useFtDecodes()
  const [tuneStep, setTuneStep] = useTuneStep()
  const lineRef = useRef<HTMLDivElement>(null)
  // Taken again when the line is drawn: it is not, until the FT slices have arrived.
  useClippedInert(lineRef, radio != null && wf != null && line != null)
  // The shell's slot is held only at md and lg, the width classes whose station tools stand there, and only while
  // the frame is the screen on screen: a hidden FT never draws into another screen's row.
  // COMPACT (the placement's form, features/widgets/formOption): one row of the band, FT8 and FT4 (and the tier in
  // use), the dial and ⋯ Radio; everything else of the line is the drawer ⋯ Radio opens at the top of the canvas.
  // Every control there is the line's own element with its own handler: none is added, and none keys anything.
  const compact = formOf('radioLine', settings) === 'compact'
  const slot = useShellSlot('modeTools', !compact && info.tier != null && SHELL_TIERS.has(info.tier) && frame.active !== false)
  const homes: ToolHomes = toolHomes(info.tier, info.widgets, slot.available, compact, waterfallHasBar(wf?.tier, frame.waterfall?.state))
  const sheets = useFrameSheets()
  const drawerId = useSheetDomId()
  useSheetOwner('radio')
  if (!radio || !wf || !line) return null
  const commitDial = (mhz: number) => frame.onSetFrequency?.(mhz, bandLabelForMhz(mhz), radio.sideband || 'USB')
  const rows = radioLineRows(info.tier)
  const eme = radio.emeDecode != null && isEmeTier(wf.tier)
  // Where More ▾ holds none of the line's own tools (from xl) it is drawn for JT65 and Q65 alone, and stands after the
  // spring: a mode pick then moves nothing on the line's left, where the band, the modes and the dial are.
  const moreLeads = homes.clarifiers === 'more' || homes.decode === 'more' || homes.station === 'more'
  const more = [
    eme ? <EmeTools key="e" inMenu /> : null,
    homes.clarifiers === 'more' ? <ClarifierMenuItems key="c" /> : null,
    homes.decode === 'more' ? <DecodeMenuItems key="d" /> : null,
    homes.station === 'more' ? <StationMenuItems key="s" /> : null,
  ].filter(Boolean)
  const band = (
    <div className="rl-band">
      <FrequencyControl
        channels={line.bandPlan}
        dialMhz={radio.dialMhz}
        band={radio.band}
        mode={radio.sideband}
        variant="compact"
        showReadout={false}
        showModeToggle={false}
        showBandTag={false}
        onSet={(mhz, b, mode) => frame.onSetFrequency?.(mhz, b, mode)}
      />
    </div>
  )
  const tiers = <FtTierGroup tier={wf.tier} periodSecs={decodes?.periodSecs ?? 15} onTierChange={frame.onTierChange} onSnap={frame.onSnap} />
  const step = <TuningStrip snap={{ radio }} onSnap={frame.onSnap} step={tuneStep} onStep={setTuneStep} showReadout={false} clarifiers={homes.clarifiers === 'line'} />
  const split = <SplitControl snap={{ radio }} onSnap={frame.onSnap} onError={(m) => pushToast(m, 'error')} unavailable={radio.catOk === true ? undefined : { title: t('cockpit.header.cat.bad.title') }} />
  // A clarifier that is on, where its home is More ▾ (md and lg), lights a dot on the trigger, and the trigger's name and
  // title carry its name and offset: the rig's real state is never hidden behind a click. The dot's place is kept on
  // the trigger whether it is lit or not, so nothing on the row moves sideways when CAT turns a clarifier on; a dot,
  // not the words, so the line still holds every control at 1280 and 1366 (the words took 123 px there and cut SPLIT's
  // − and +, measured). More ▾ stands first on the one row, so it is never what is cut.
  const clarOn = homes.clarifiers === 'more'
    ? ([[RIT, radio.ritHz ?? 0], [XIT, radio.xitUnsupported ? 0 : (radio.xitHz ?? 0)]] as const).filter(([, hz]) => hz !== 0)
    : []
  const clarWords = clarOn.map(([name, hz]) => `${name} ${fmtOffset(hz)}`)
  const clarBadge = homes.clarifiers === 'more' ? (
    <span className="rl-more-clar" data-on={clarOn.length > 0 ? 'true' : 'false'}>
      <span className="rl-more-clar-dot" aria-hidden="true" />
      {clarWords.map((w) => <span key={w} className="sr-only">{w}</span>)}
    </span>
  ) : undefined
  // …and the dial reads them on a caption line INSIDE its display well, under the number ("RIT +120 · XIT -50"), in
  // the well's light-on-dark ink in both themes, as a rig's display shows its RIT. The line is drawn always, empty when
  // both are off, so the number never moves when one comes on; the number and the line stay inside the row's height
  // (measured). Hidden from assistive tech: More ▾'s name already carries the offsets.
  // …and while the Moon steers the receiver, the Sked frequency and the figure in the dial: no clarifier is on then.
  const steer = moonSteering(radio)
  const dialCaption = steer ? (
    <span className="rl-dial-clar mono" data-moon="">
      <span className="rl-dial-clar-item">{`${t('moon.sked')} ${formatDialMhz(radio.dialMhz)}`}</span>
      <span className="rl-dial-clar-item">{`${t('moon.title')} ${DF_RX} ${fmtOffset(steer.rxHz)}`}</span>
    </span>
  ) : homes.clarifiers === 'more' ? (
    <span className="rl-dial-clar mono" aria-hidden="true">
      {clarWords.map((w) => <span key={w} className="rl-dial-clar-item">{w}</span>)}
    </span>
  ) : undefined
  const dial = (
    <div className="rl-dial">
      <CockpitDial radio={radio} onSnap={frame.onSnap} onCommitDial={commitDial} digitTune wheelSensitivity={line.wheelSensitivity} caption={dialCaption} />
    </div>
  )
  const moreMenu = more.length > 0 ? <MoreMenu badge={clarBadge} title={clarOn.length > 0 ? `${t('radioLine.more.title')} (${clarWords.join(', ')})` : undefined}>{more}</MoreMenu> : null
  if (compact)
    return (
      <div className="radio-line" data-rows={1} data-form="compact" data-frame-tier={info.tier ?? undefined}>
        <div className="rl-row">
          {band}
          <FtTierGroup part="line" tier={wf.tier} periodSecs={decodes?.periodSecs ?? 15} onTierChange={frame.onTierChange} onSnap={frame.onSnap} />
          {dial}
          <span className="rl-spring" />
          <SheetButton sheet="radio" controls={drawerId} className="rl-radio-btn" title={t('simple.radio.title')}>
            <span aria-hidden="true">{RADIO_MORE}</span>
            {t('simple.radio.label')}
          </SheetButton>
        </div>
        {sheets.open === 'radio' && (
          <CanvasDrawer id={drawerId} label={t('simple.radio.aria')} className="rl-drawer">
            <FtTierGroup part="rest" tier={wf.tier} periodSecs={decodes?.periodSecs ?? 15} onTierChange={frame.onTierChange} onSnap={frame.onSnap} />
            {frame.guided && (
              <div className="rl-atu op-controls cq-txctl">
                <FtAtuButton radio={radio} noTx={isRxOnly(wf.tier)} onAtuTune={frame.onAtuTune} onAtuBypass={frame.onAtuBypass} />
              </div>
            )}
            {step}
            {split}
            <EmeTools inMenu={false} />
            {homes.decode === 'drawer' && <DecodeTools />}
            <StationTools />
          </CanvasDrawer>
        )}
      </div>
    )
  return (
    <div ref={lineRef} className="radio-line" data-rows={rows} data-frame-tier={info.tier ?? undefined}>
      {rows === 1 ? (
        // More ▾ comes FIRST, as on two rows: at md and lg it holds the clarifiers (toolHomes), and a window narrower
        // than its class's comfortable width cuts the row's end, where More ▾ stood wholly cut and inert (measured at
        // 1100 and 1180 on md; lg's line needed 1782 px in Russian, and the class starts at 1600). From xl it
        // holds nothing and is not drawn, but for JT65's and Q65's own controls, after the spring.
        <div className="rl-row">
          {moreLeads && moreMenu}
          {band}
          {tiers}
          {dial}
          {step}
          {split}
          <span className="rl-spring" />
          {!moreLeads && moreMenu}
          {homes.decode === 'line' && <DecodeTools />}
          {homes.station === 'line' && <StationTools />}
        </div>
      ) : (
        // Two rows (below md): the band, the dial and the step pair; then More ▾ FIRST, so the tools it holds
        // are reachable however narrow the row, then the tier group and Split.
        <>
          <div className="rl-row">
            {band}
            {dial}
            {step}
          </div>
          <div className="rl-row">
            {moreMenu}
            {tiers}
            {split}
            {homes.decode === 'line' && <DecodeTools />}
          </div>
        </>
      )}
      {/* In the shell's row the station tools stand folded behind one Radio ▾ (the row also holds the board tools: at
          1366 px they did not fit on its one line beside them, measured), in the order they have in the line. */}
      {homes.station === 'shell' && slot.el
        ? createPortal(
            <MoreMenu label={t('radioLine.radio.label')} title={t('radioLine.radio.title')}>
              <StationMenuItems />
            </MoreMenu>,
            slot.el,
          )
        : null}
    </div>
  )
}
