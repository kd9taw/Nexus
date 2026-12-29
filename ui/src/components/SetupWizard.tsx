// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts), and its steps ARE the
// Settings ▸ Radio sections — the two were migrated in one batch and must be reworded in one
// change, or the wizard and the panel drift apart again. What stays in this file is the same
// vocabulary Settings ▸ Radio keeps: device and port names, Hamlib model names and numbers,
// baud rates, IPs and host:port addresses, the grid EXAMPLES (WIZARD_EXAMPLES), the
// ADIF extensions and every `value` this dialog writes — the license `id`, the connection
// kind, the pack id. The LABEL beside each of those moved; the token did not.
import { useEffect, useRef, useState } from 'react'
import { AboutButton } from './AboutNexus'
import { Dialog } from './ui/Dialog'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'
import { catDetailText } from '../features/catDetail'
import { T } from '../i18n/T'
import type { MessageKey } from '../i18n'
import type { ProfileId } from '../features/profiles'
import type { FeatureId, View } from '../features/registry'
import { asksForModel, CopyUsbDetails, detectedName, detectedPair, detectedRows, detectedSide, fromAnotherRadio, isLikeness, keyedElsewhere, NEW_RADIO_BAUD, offersCat, useDetectedPick } from './detectedRigs'
import type { AudioDevices, CatTestResult, DetectedRig, ExperienceLevel, ImportStats, Settings } from '../types'
import { EXPERIENCE_LEVELS, featurePreset, finishDefaults } from '../settings/experience'
import {
  addRadio,
  detectRigs,
  discoverFlex,
  getAllRigModels,
  getAudioDevices,
  getRigModels,
  getSettings,
  probeCatPorts,
  tciProbe,
  updateRadioProfile,
  type TciServerFound,
} from '../api'
import { onUsbDevicesChanged } from '../features/usbDevices'
import { baudForRig, radioPatch } from './SettingsPanel'
import { FREQ_BANDS } from './settingsPanelShared'
import { RadioSetupWizard } from './RadioSetupWizard'
import { ImportPreview } from './ImportPreview'
import { LocaleBetaNote } from './LocaleBetaNote'
import { WizardServices } from './WizardServices'
import { AntennaFields, type AntennaPower } from './AntennaFields'
import { WizardLook, type WizardLookProps } from './WizardLook'
import { importTooLarge } from '../features/logImport'
import { handsOffToRadioSetup, RADIO_COUNTS, showsServices, type RadioCount } from '../settings/journeys'
import { KIT_FIELDS, type FinishPlan, type RadioKit } from '../settings/radioSetup'
import { NO_CAT_PTT_MODELS, NO_CAT_PTT_TRANSCEIVERS } from '../rigFormChecks'
import { ProveTxButton, SetupHealth } from './SetupHealth'
import { isValidGrid } from '../grid'
import { IS_WINDOWS } from '../platform'
import { findDaxDevices, isDaxPaired } from '../features/dax'
import { STARTER_PACKS, importPack } from '../features/packs'
import { memoriesStore } from '../features/memories'
import { TCI_DEFAULT_HOST, TCI_DEFAULT_PORT, TCI_RIG_MODEL, TCI_RIG_MODEL_NAME, tciProbeMessage, tciServerName } from '../tci'
import { upperTyped } from '../typedInput'
import { showHiddenSpaces } from '../features/audioDeviceTwin'
import type { Layout } from '../features/layout'
import { WizardLayoutStep } from './WizardLayoutStep'

/** What the wizard collects beyond the goal profiles: station identity + rig.
 * Only the fields the operator actually touched are set — App merges this into
 * settings with ONE apply_settings write (it's a heavyweight call). */
export interface WizardDraft extends Partial<AntennaPower> {
  mycall?: string
  mygrid?: string
  rigConn?: string
  rigAddr?: string
  rigModel?: number
  rigModelName?: string
  /** A discovered FlexRadio's LAN IP (SmartSDR API :4992) — the address the native panadapter
   * and native DAX audio connect to. Was DISCARDED here while the Settings twin kept it, so a
   * wizard-onboarded Flex reached Settings with both native toggles offered and no address for
   * them to use: turning either on was a silent no-op (2026-08-17 Flex audit, wave-1 #29/#52). */
  flexRadioIp?: string
  serialPort?: string
  baud?: number
  /** The TCI connection's server address and port (Settings ▸ Radio ▸ Rig & CAT ▸ TCI), when the
   * radio is set up on TCI here. */
  tciHost?: string
  tciPort?: number
  pttMethod?: string
  /** The port an RTS/DTR keying line is on, as Settings' PTT Serial Port: blank = the CAT port.
   * Asked only beside the keying choice (a radio Hamlib cannot key over CAT). */
  pttSerialPort?: string
  audioIn?: string
  audioOut?: string
}

interface Props {
  /** Current settings — prefills so the Settings ▸ re-open path edits in place. */
  settings: Settings | null
  /** LIVE radio state for the Setup-health strip (the verify stage) — the same
   * snapshot slice Settings hands its copy of the strip. Optional: tests and any
   * host without a snapshot render the strip in its untested state. */
  radio?: {
    catOk?: boolean | null
    catDetail?: string
    rxLevel: number
    audioError?: string | null
    txEnabled: boolean
    tuning?: boolean
    txPower?: number | null
  }
  /** Apply goal profile(s) + modes + license + the station/rig draft, then navigate.
   * `license` is the class picked here, or null when it is the class the station already holds:
   * like the draft, an untouched wizard writes nothing. `experience` is the About-you answer given
   * in THIS run, or null when none was given (the step was not asked, or was passed without a
   * pick): App writes it only when it is set. */
  onApply: (
    ids: ProfileId[],
    landing: View,
    modes: FeatureId[],
    license: string | null,
    draft: WizardDraft,
    experience: ExperienceLevel | null,
  ) => void
  /** Ask "How much have you done?" first (the About-you step). App passes it on a fresh install's
   * first run only; the wizard re-opened from Settings does not ask again (Settings ▸ Station
   * changes the answer). */
  askExperience?: boolean
  /** Re-opened from Settings: Finish keeps the screens the operator has on (App applies no
   * feature preset), so its button promises no change of screens. */
  rerun?: boolean
  /** The Look and feel step (WizardLook.tsx): the app's own theme, built-in theme and text-size
   * picks and their setters, so a pick here repaints the window at once and is stored as a pick in
   * Settings is. Omitted ⇒ the step is not shown. */
  look?: WizardLookProps
  /**
   * The layout step, Full or Simple (features/layout; components/WizardLayoutStep): asked where the host hands
   * this over (the main window's wizard), between the log and the finish. `suggested` is what a NEW install's
   * screen is offered (Simple on a small one) and is what the step opens on at the first run; a re-run opens on
   * `current`. `onPick` is called on Finish, and only where the pick differs from `current`. Omitted ⇒ no step,
   * and the four steps are exactly as they were.
   */
  layoutChoice?: { current: Layout; suggested: Layout; onPick: (layout: Layout) => void }
  /** Save the draft so far and probe CAT against it (Settings' test, wizard-reachable). */
  onTestCat: (draft: WizardDraft) => Promise<CatTestResult>
  /** Key a bounded tune carrier to prove CAT→PTT→RF (the strip's Prove TX; confirm-gated). */
  onProveTx?: () => void
  /** Close without changing the current feature set (also ESC / backdrop). */
  onSkip: () => void
  /** Open the Getting started guide once the wizard finishes, if the operator
   * asked for the walkthrough on the last step. Omitted ⇒ no offer is shown. */
  onOpenGuide?: () => void
  /** Open the first-contact walk-through once the wizard finishes, if the operator asked for it
   * on the last step. Omitted ⇒ no offer is shown. */
  onOpenWalk?: () => void
  /** Open Settings ▸ Confirmations once the wizard finishes, if the operator asked for it beside
   * the logbook services (the switching-apps journey). Omitted ⇒ no offer is shown. */
  onOpenServices?: () => void
  /** "Set it up" on the plug-in message: open on the rig step, with the device on this port filled in
   *  once the scan finds it (null: several, so the step alone). */
  plugIn?: { port: string | null } | null
}

// License class → sets the transmit-privilege lockout + the licensed-segment band dropdown.
// "Outside the US" = Open (never blocks a band; the band picker warns outside the usual band
// plan). Single-select; defaults to Open so the
// lockout is opt-in (a US op declares their class to turn it on).
// The `id` is the stored token; the class NAME and its blurb are prose, exactly as they are in
// Settings ▸ Station, so they resolve from the catalog at the call site.
const LICENSE: { id: string; labelKey: MessageKey; blurbKey: MessageKey }[] = [
  {
    id: 'novice',
    labelKey: 'setup.finish.license.novice',
    blurbKey: 'setup.finish.license.novice.blurb',
  },
  {
    id: 'technician',
    labelKey: 'setup.finish.license.technician',
    blurbKey: 'setup.finish.license.technician.blurb',
  },
  {
    id: 'general',
    labelKey: 'setup.finish.license.general',
    blurbKey: 'setup.finish.license.general.blurb',
  },
  {
    id: 'advanced',
    labelKey: 'setup.finish.license.advanced',
    blurbKey: 'setup.finish.license.advanced.blurb',
  },
  {
    id: 'extra',
    labelKey: 'setup.finish.license.extra',
    blurbKey: 'setup.finish.license.extra.blurb',
  },
  {
    id: 'open',
    labelKey: 'setup.finish.license.open',
    blurbKey: 'setup.finish.license.open.blurb',
  },
]

/**
 * How the interface keys a radio Hamlib cannot key over CAT (`NO_CAT_PTT_TRANSCEIVERS`). The
 * `value` is PTT Method's stored token and the label is PTT Method's own, so the wizard and
 * Settings name each choice alike; the blurb says in one line what it means. CAT is not offered:
 * on these radios it keys nothing. Each key is a literal `t()` call, so the catalog scanners can
 * read it.
 */
const KEYING: { value: string; label: () => string; blurb: () => string }[] = [
  {
    value: 'vox',
    label: () => t('settings.rigControl.ptt.vox'),
    blurb: () => t('setup.rig.keying.vox.blurb'),
  },
  {
    value: 'rts',
    label: () => t('settings.rigControl.ptt.rts'),
    blurb: () => t('setup.rig.keying.rts.blurb'),
  },
  {
    value: 'dtr',
    label: () => t('settings.rigControl.ptt.dtr'),
    blurb: () => t('setup.rig.keying.dtr.blurb'),
  },
]

/**
 * The grid EXAMPLES the invalid-locator sentence quotes — invariant tokens, not prose: a
 * translated grid names a square in the wrong ocean. The sentence interpolates them.
 */
const WIZARD_EXAMPLES = {
  grid: 'FN31',
  gridFull: 'FN31pr',
} as const

/** Strict Maidenhead check — a persisted locator must be a real one, not just
 * something the lenient distance parser happens to swallow. */
const gridOk = isValidGrid

/** The steps that lead the four: About you, then Look and feel. */
type Lead = 'about' | 'look'

/**
 * First-run setup wizard — four short, individually skippable steps, after two that lead them:
 * the About-you question on a fresh install's first run (`askExperience`: "How much have you
 * done?", whose answer picks the starting features, packs, guide and walk;
 * `settings/experience.ts`), then LOOK AND FEEL (`look`; WizardLook.tsx), early on purpose so a new
 * operator chooses how Nexus looks before anything else is asked. Re-opened from Settings the wizard
 * still opens on the station, its four steps numbered as they were, with Look and feel one step back.
 * 1. STATION (callsign + grid — the locator every feature computes from — then antenna and power),
 * 2. RIG & AUDIO (auto-detect / Serial-vs-Network with Find-my-Flex + DAX / audio),
 * 3. LOG (optional ADIF import — seeds worked-before / needs / awards from your history),
 * 4. FINISH (license class + optional starter packs + the walkthrough offer —
 *    every feature starts ON; the goal picker is gone, operator 2026-08-09).
 * Everything stays changeable later in Settings; ESC/backdrop = skip-all
 * (marks seen, keeps the current feature set). Prefilled from settings so the
 * Settings ▸ re-open path acts as an editor. Built on the Radix [`Dialog`].
 * See feature-modularity.md §4.6.
 */
export function SetupWizard({ settings, radio, onApply, onTestCat, onProveTx, onSkip, onOpenGuide, onOpenWalk, onOpenServices, askExperience = false, rerun = false, plugIn, look, layoutChoice }: Props) {
  const [step, setStep] = useState(plugIn ? 1 : 0) // 0 station · 1 rig · 2 log · (3 layout, where asked) · the last: finish
  // THE LAYOUT STEP stands before the finish where it is asked, so the finish is the last step either way.
  const LAYOUT_STEP = layoutChoice ? 3 : -1
  const FINISH_STEP = layoutChoice ? 4 : 3
  const [layoutPick, setLayoutPick] = useState<Layout>(() => (layoutChoice ? (rerun ? layoutChoice.current : layoutChoice.suggested) : 'full'))
  // The leading steps, About you and then Look and feel, sit BEFORE step 0 and only when asked for,
  // so the four steps keep their numbers (and every gate written against them) whether or not either
  // is shown. `lead` is the leading step on screen, or null once the four have begun. The first run
  // opens on About you; a re-run from Settings opens on the station, as it always did.
  const leads: Lead[] = [...(askExperience ? (['about'] as const) : []), ...(look ? (['look'] as const) : [])]
  const [lead, setLead] = useState<Lead | null>(askExperience ? 'about' : null)
  const onAbout = lead === 'about'
  const onLook = lead === 'look' && look != null
  /** The leading step after `lead` (null: the station), and the one before the place we are. */
  const leadAfter = (l: Lead): Lead | null => leads[leads.indexOf(l) + 1] ?? null
  const leadBefore = (): Lead | null => (lead ? (leads[leads.indexOf(lead) - 1] ?? null) : (leads[leads.length - 1] ?? null))
  // Each a literal `t()` call, so the catalog scanners can read it.
  const leadTitle = (l: Lead) => (l === 'about' ? t('setup.steps.about') : t('setup.steps.look'))
  // THE NUMBERS. A first run is one sequence from About you on, so its leading steps are numbered with
  // the rest (1 About you, 2 Look and feel, 3 Your station…). A re-run from Settings is the four steps
  // it always was, 1 to 4, opening on the first; Look and feel stands before them without a number, an
  // extra page a press or Back away, so "step 2: Your rig" still means what it meant.
  const counted = askExperience ? leads.length : 0
  // The answer given in this run. Unanswered keeps whatever the station already holds.
  const [experience, setExperience] = useState<ExperienceLevel | null>(null)
  const level = experience ?? settings?.experienceLevel ?? null
  // How many radios Nexus will run, asked beside it. Never stored: "two or more" only hands the rig
  // step on to the radio setup once the second radio is saved (`settings/journeys.ts`).
  const [radioCount, setRadioCount] = useState<RadioCount | null>(null)
  // Closed, the keyboard goes back to where the wizard was opened from (focusReturn.ts).
  const returnFocus = useFocusReturn(true)

  // --- Step 3: optional log import (seeds worked-before / needs / awards) ---
  // The file opens the Logbook's own import preview (`ImportPreview`) over this step: what the file
  // holds, its dates, new against already in the log, its problems, and nothing written until the
  // operator presses Import or Import new only there. Its counts come back here as the result line.
  const [importStats, setImportStats] = useState<ImportStats | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [importFile, setImportFile] = useState<{ text: string; name: string } | null>(null)
  const [reading, setReading] = useState(false)
  const logFileRef = useRef<HTMLInputElement>(null)
  const onPickLog = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // let the same file be re-picked
    if (!f) return
    setImportError(null)
    // Feedback is INLINE, not a toast: a toast paints dimmed behind this modal wizard.
    const tooLarge = importTooLarge(f.size)
    if (tooLarge) {
      setImportError(tooLarge)
      return
    }
    setReading(true)
    try {
      setImportFile({ text: await f.text(), name: f.name })
    } catch (err) {
      setImportError(
        t('setup.log.import.failed', {
          error: err instanceof Error ? err.message : String(err),
        }),
      )
    } finally {
      setReading(false)
    }
  }
  // Open Settings ▸ Confirmations after Finish (offered beside the services, never ticked first).
  const [wantServices, setWantServices] = useState(false)

  // --- Step 1: station identity ---
  const [mycall, setMycall] = useState(() => settings?.mycall ?? '')
  const [mygrid, setMygrid] = useState(() => settings?.mygrid ?? '')
  // The antenna and power answers given in this run, over what the station holds. Only these are written.
  const [antenna, setAntenna] = useState<Partial<AntennaPower>>({})

  // --- Step 2: rig & audio (loaded lazily when the step opens) ---
  const [rigConn, setRigConn] = useState(() => settings?.rigConn ?? 'serial')
  const [rigAddr, setRigAddr] = useState(() => settings?.rigAddr ?? '')
  const [flexRadioIp, setFlexRadioIp] = useState(() => settings?.flexRadioIp ?? '')
  const [rigModel, setRigModel] = useState<number | undefined>(undefined)
  const [rigModelName, setRigModelName] = useState<string | undefined>(undefined)
  const [serialPort, setSerialPort] = useState(() => settings?.serialPort ?? '')
  const [audioIn, setAudioIn] = useState(() => settings?.audioIn ?? '')
  const [audioOut, setAudioOut] = useState(() => settings?.audioOut ?? '')
  // Device NAMES (what gets stored) kept apart from their display labels — the Settings
  // panel does the same, so the dedupe/DAX code below keeps working on plain strings.
  const [audio, setAudio] = useState<{ input: string[]; output: string[] }>({ input: [], output: [] })
  // Per direction, not merged: one ALSA PCM can read differently in the two lists (its
  // label shortens only where its card is unambiguous within that list).
  const [audioLabels, setAudioLabels] = useState<{
    input: Record<string, string>
    output: Record<string, string>
  }>({ input: {}, output: {} })
  const applyAudio = (d: AudioDevices) => {
    setAudio({ input: d.input.map((x) => x.name), output: d.output.map((x) => x.name) })
    setAudioLabels({
      input: Object.fromEntries(d.input.map((x) => [x.name, x.label])),
      output: Object.fromEntries(d.output.map((x) => [x.name, x.label])),
    })
  }
  const [detected, setDetected] = useState<DetectedRig[] | null>(null)
  const [detectedFlex, setDetectedFlex] = useState<{ model: string; nickname: string; ip: string }[]>([])
  const [detecting, setDetecting] = useState(false)
  const [detectError, setDetectError] = useState<string | null>(null)
  // The TCI connection: an SDR program's TCI server, found on this computer by the detect pass or
  // by Find TCI server, which reads the server's handshake and writes nothing to it.
  const [detectedTci, setDetectedTci] = useState<TciServerFound | null>(null)
  const [tciHost, setTciHost] = useState(() => settings?.tciHost ?? TCI_DEFAULT_HOST)
  const [tciPort, setTciPort] = useState(() => settings?.tciPort ?? TCI_DEFAULT_PORT)
  const [tciFinding, setTciFinding] = useState(false)
  const [tciNote, setTciNote] = useState('')
  const [flexNote, setFlexNote] = useState<string | null>(null)
  const [catResult, setCatResult] = useState<CatTestResult | null>(null)
  const [catTesting, setCatTesting] = useState(false)
  // Baud + PTT enter the draft (setup re-envisioning, 2026-08-09): the old wizard had
  // neither field, so a probed baud was thrown away and every wizard-configured rig
  // shipped on the silent-VOX default — Test CAT then reported "✗ VOX — no CAT" for a
  // gap the wizard itself created.
  const [baud, setBaud] = useState<number>(() => settings?.baud ?? 38400)
  const [pttMethod, setPttMethod] = useState<string>(() => settings?.pttMethod ?? 'vox')
  // The keying choice's two facts (a radio Hamlib cannot key over CAT): the port an RTS/DTR line
  // keys on (Settings' PTT Serial Port, blank = the CAT port), and whether the owner picked the
  // keying in this wizard. A VOX nobody picked may be only the default, so it answers nothing; a
  // saved RTS or DTR was somebody's choice.
  const [pttSerialPort, setPttSerialPort] = useState(() => settings?.pttSerialPort ?? '')
  const [keyingPicked, setKeyingPicked] = useState(false)
  // A detected row brought in another radio than the one saved: the saved keying is not this one's.
  const [replaced, setReplaced] = useState(false)
  const pickKeying = (value: string) => {
    setPttMethod(value)
    setKeyingPicked(true)
  }
  // The Hamlib model catalog for the confirm dropdown ("found the port but not the
  // exact model" — an FT-991A answers the FTDX10 seed, so the GUESS must be confirmable).
  const [models, setModels] = useState<[number, string][]>([])
  // ...and the SAME escape hatch Settings has always had. Without it the wizard showed the
  // curated tier ONLY, so the ~46 extended-tier rigs were not merely hidden here the way they
  // are behind Settings' unticked box — they were UNREACHABLE, with no control to reveal them.
  // That is what filed "the IC-7600 is missing": it was in the catalog the whole time.
  // Fetched lazily on first tick, exactly as Settings does, so the common path stays fast.
  const [allModels, setAllModels] = useState<[number, string][]>([])
  const [allModelsLoading, setAllModelsLoading] = useState(false)
  const [showAllModels, setShowAllModels] = useState(false)
  const onToggleShowAllModels = (checked: boolean) => {
    setShowAllModels(checked)
    if (checked && allModels.length === 0 && !allModelsLoading) {
      setAllModelsLoading(true)
      getAllRigModels()
        .then(setAllModels)
        .catch(() => {})
        .finally(() => setAllModelsLoading(false))
    }
  }
  // Every model picker in this wizard reads THIS, never `models` — two pickers exist (the
  // primary confirm and the second-radio confirm) and a fix applied to one is not a fix.
  const modelList = showAllModels ? allModels : models
  // The seeded-probe flag: the port+baud are proven, the model is a guess — the dropdown
  // below becomes REQUIRED reading until the operator picks (Settings refuses to persist
  // seeded models; the wizard is finally the control that accepts a real one).
  const [modelSeeded, setModelSeeded] = useState(false)
  // Auto-test (the port_prober sweep, seeded with common rigs at their bauds). Honest
  // elapsed counter, no fake progress and no fake Cancel — the probe cannot be
  // cancelled, and a dead bar would lie (operator decision 2026-08-09: counter only).
  const [probing, setProbing] = useState(false)
  const [probeElapsed, setProbeElapsed] = useState(0)
  const [probeNote, setProbeNote] = useState<string | null>(null)
  useEffect(() => {
    if (!probing) return
    setProbeElapsed(0)
    const id = window.setInterval(() => setProbeElapsed((s) => s + 1), 1000)
    return () => window.clearInterval(id)
  }, [probing])
  const runProbe = () => {
    setProbing(true)
    setProbeNote(null)
    probeCatPorts()
      .then((r) => {
        if (!r.found) {
          setProbeNote(r.detail)
          return
        }
        setSerialPort(r.portName)
        setBaud(r.baud)
        setRigConn('serial')
        // A real answer means CAT works — kill the silent-VOX default. Except on a radio Hamlib
        // cannot key over CAT: its CAT answers, but CAT keying keys nothing, so PTT stays put.
        if (!NO_CAT_PTT_MODELS.includes(r.model)) setPttMethod('cat')
        if (r.modelSeeded) {
          // Port + baud proven; the model is a guess. Keep the guess as the dropdown's
          // preselection and say plainly that picking the exact model is the next step.
          setRigModel(r.model)
          setRigModelName(r.modelName)
          setModelSeeded(true)
        } else {
          setRigModel(r.model)
          setRigModelName(r.modelName)
          setModelSeeded(false)
        }
        setProbeNote(r.detail)
      })
      .catch((e) =>
        setProbeNote(
          t('setup.rig.autoTest.failed', {
            error: e instanceof Error ? e.message : String(e),
          }),
        ),
      )
      .finally(() => setProbing(false))
  }
  /** Confirm the exact model: fixed-baud rigs get their one true rate (the Settings
   * rule, same function), and a confirmed model clears the seeded flag. */
  const pickModel = (num: number, name: string) => {
    setRigModel(num)
    setRigModelName(name)
    setModelSeeded(false)
    const fixed = baudForRig(num, baud)
    if (fixed != null) setBaud(fixed)
    if (NO_CAT_PTT_MODELS.includes(num)) {
      // Hamlib cannot key this radio over CAT. Undo a CAT this wizard chose for an earlier pick or
      // an Auto-test hit, back to what is saved; a saved CAT is the operator's own and stays. What
      // is saved for the radio this one replaced would key that radio: this one is asked for.
      if (pttMethod === 'cat') setPttMethod(replaced ? 'vox' : (settings?.pttMethod ?? 'vox'))
    } else if (pttMethod === 'vox') setPttMethod('cat')
  }
  // --- The SECOND radio: a card in this step, not a fifth step (multi-radio had zero
  // wizard presence — ~11 steps across three Settings sections, with a recorded field
  // failure in the Edit-vs-Active trap; updateRadioProfile is the by-id verb that
  // dodges it). Flow: add → probe with radio 1's port excluded (server-side) → the
  // probed CAT + this port's 1:1-assigned codec written to the NEW profile.
  const [second, setSecond] = useState<null | {
    id: number
    probing: boolean
    note: string | null
    portName?: string
    model?: number
    modelName?: string
    seeded?: boolean
  }>(null)
  const [secondElapsed, setSecondElapsed] = useState(0)
  const [radioSetup, setRadioSetup] = useState<Settings | null>(null)
  const [swapOffer, setSwapOffer] = useState(false)
  useEffect(() => {
    if (!second?.probing) return
    setSecondElapsed(0)
    const id = window.setInterval(() => setSecondElapsed((t) => t + 1), 1000)
    return () => window.clearInterval(id)
  }, [second?.probing])
  const addSecondRadio = async () => {
    try {
      await addRadio()
      const s = await getSettings()
      const roster = s.radios ?? []
      if (roster.length === 0) throw new Error('no radio profiles after add')
      const newId = Math.max(...roster.map((p) => p.id))
      setSecond({ id: newId, probing: true, note: null })
      const r = await probeCatPorts(newId)
      if (!r.found) {
        setSecond({ id: newId, probing: false, note: r.detail })
        return
      }
      // This port's roster row carries its 1:1-assigned codec (never radio 1's — the
      // assignment pass hands generic codecs out one per rig).
      const row = detected?.find((d) => d.portName === r.portName)
      const p = roster.find((x) => x.id === newId)
      await updateRadioProfile(
        newId,
        radioPatch({
          ...p,
          serialPort: r.portName,
          baud: r.baud,
          rigModel: r.model,
          rigModelName: r.modelName,
          rigConn: 'serial',
          // Never CAT for a radio Hamlib cannot key over CAT: the new profile keeps its own VOX.
          ...(NO_CAT_PTT_MODELS.includes(r.model) ? {} : { pttMethod: 'cat' }),
          ...(row?.suggestedAudio ? { audioIn: row.suggestedAudio } : {}),
          ...(row?.suggestedAudioOut || row?.suggestedAudio
            ? { audioOut: row?.suggestedAudioOut ?? row?.suggestedAudio ?? '' }
            : {}),
        }),
      )
      setSecond({
        id: newId,
        probing: false,
        note: r.detail,
        portName: r.portName,
        model: r.model,
        modelName: r.modelName,
        seeded: r.modelSeeded,
      })
      // Two rigs whose codecs both came from the generic pool are told apart only by
      // position — the 1:1 pass makes the worst case a SWAP, and this is the one
      // binary question that fixes it. Product-named codecs are unambiguous: no offer.
      const generic = (name: string | null | undefined) =>
        !!name && !/\b(FT|IC|TS|TX)-?\d/i.test(name)
      setSwapOffer(generic(row?.suggestedAudio) && generic(audioIn))
      // "Two or more radios" on the first step: the second one is saved, so the radio setup opens
      // (which radio for which band and mode). Its Cancel writes nothing, as from the button.
      if (handsOffToRadioSetup(radioCount)) openRadioSetup()
    } catch (e) {
      setSecond({
        id: -1,
        probing: false,
        note: t('setup.rig.second.addFailed', {
          error: e instanceof Error ? e.message : String(e),
        }),
      })
    }
  }
  /** Confirm the second radio's exact model (a seeded probe guessed it). */
  const pickSecondModel = async (num: number, name: string) => {
    if (!second || second.id < 0) return
    const s = await getSettings()
    const p = (s.radios ?? []).find((x) => x.id === second.id)
    if (!p) return
    const fixed = baudForRig(num, p.baud)
    await updateRadioProfile(
      second.id,
      radioPatch({ ...p, rigModel: num, rigModelName: name, ...(fixed != null ? { baud: fixed } : {}) }),
    )
    setSecond({ ...second, model: num, modelName: name, seeded: false })
  }
  /** The swap answer: exchange the two radios' audio devices in their profiles. */
  const swapAudio = async () => {
    if (!second || second.id < 0) return
    const s = await getSettings()
    const roster = s.radios ?? []
    const b = roster.find((x) => x.id === second.id)
    // Radio 1 = the radio this wizard pass configured (the active/flat one).
    const a = roster.find((x) => x.id !== second.id && x.serialPort === serialPort) ?? roster[0]
    if (!a || !b) return
    await updateRadioProfile(a.id, radioPatch({ ...a, audioIn: b.audioIn, audioOut: b.audioOut }))
    await updateRadioProfile(b.id, radioPatch({ ...b, audioIn: a.audioIn, audioOut: a.audioOut }))
    // The wizard's own draft mirrors radio 1's new devices so the final apply agrees.
    setAudioIn(b.audioIn)
    setAudioOut(b.audioOut)
    setSwapOffer(false)
  }

  // "Set up radios" from here: radio 1, the radio this page sets up, is the radio in use, and this
  // page's Finish writes its own choices for it whole, AFTER anything the radio setup wrote. So the
  // setup opens showing this page's unsaved sound cards and keying for radio 1 (not what was stored
  // before them), and a change it makes to them comes back into this page, as the audio swap's does,
  // or this page's Finish would put its older choice back over it.
  const kitSetters: Record<keyof RadioKit, (value: string) => void> = {
    audioIn: setAudioIn,
    audioOut: setAudioOut,
    pttMethod: pickKeying,
    pttSerialPort: setPttSerialPort,
  }
  const radio1 = (s: Settings) => s.activeRadio ?? s.radios?.[0]?.id ?? 0
  // Every unsaved per-radio choice on this page (model, port, connection, baud as well as the sound
  // cards and keying), so the setup's checks and hints for radio 1 judge the radio this page will
  // save, not the one stored before it. Only the sound cards and keying are ever written from there
  // (`finishPlan` compares those alone, over a fresh read), so the rest only informs.
  const openRadioSetup = () => {
    const d = draft()
    const perRadio = Object.keys(radioPatch({}))
    const unsaved = Object.fromEntries(Object.entries(d).filter(([k, v]) => perRadio.includes(k) && v !== undefined))
    void getSettings()
      .then((s) => setRadioSetup({ ...s, radios: (s.radios ?? []).map((r) => (r.id === radio1(s) ? { ...r, ...unsaved } : r)) }))
      .catch(() => {})
  }
  // A Finish refused partway may have stopped before radio 1's write: then only what the station
  // holds now comes back, so this page does not take up a change that was never saved.
  const adoptRadioSetup = async (plan: FinishPlan, complete: boolean) => {
    if (!radioSetup) return
    const id = radio1(radioSetup)
    const changes = plan.radios.find((r) => r.id === id)?.changes ?? {}
    const stored = complete ? null : (await getSettings().catch(() => null))?.radios?.find((r) => r.id === id)
    if (!complete && !stored) return
    for (const f of KIT_FIELDS) {
      const value = changes[f]
      if (value !== undefined && (complete || stored?.[f] === value)) kitSetters[f](value)
    }
  }

  const scannedOnEntry = useRef(false)
  useEffect(() => {
    if (step !== 1) return
    getAudioDevices()
      .then(applyAudio)
      .catch(() => {})
    getRigModels()
      .then(setModels)
      .catch(() => {})
    // The pipeline runs ON ENTRY (scan first — cheap USB/LAN enumeration): the operator
    // watches the wizard find things instead of pressing buttons they must know exist
    // ("nothing is working" was the literal output of the empty screen). Once per open.
    if (!scannedOnEntry.current) {
      scannedOnEntry.current = true
      runDetect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  // --- Step 3: license (goals/modes questions removed — everything starts on) ---
  // Opens on the class the station holds, read once as the wizard opens. It used to open on
  // "Outside the US" whatever was saved, so a re-run finished untouched wrote Open over a
  // Technician's class and took the transmit lockout off. Finish writes the class only when the
  // operator picked a different one.
  const [heldLicense] = useState(() => settings?.licenseClass || 'open')
  const [license, setLicense] = useState(heldLicense)

  // --- Step 3: optional starter-channel packs. First run ONLY: snapshot whether the
  // bank was empty when the wizard opened, and show the offer only then — so a returning
  // operator who re-opens the wizard (it doubles as a Settings editor) never has packs
  // they deleted silently re-added. Pre-check the two most broadly useful. ---
  const [bankWasEmpty] = useState(() => memoriesStore.get().memories.length === 0)
  const [packs, setPacks] = useState<Set<string>>(
    () => new Set(bankWasEmpty ? ['na-calling', 'na-digital'] : []),
  )
  const togglePack = (id: string) =>
    setPacks((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  /** Seed the chosen starter packs into the shared Memories bank (idempotent — importPack
   * dedupes). Called on wizard COMPLETION only, never on "I'll set it up myself". */
  const seedPacks = () => {
    if (packs.size === 0) return
    memoriesStore.update((bank) => {
      let b = bank
      for (const p of STARTER_PACKS) if (packs.has(p.id)) b = importPack(b, p).bank
      return b
    })
  }

  /** Only fields the operator actually changed vs the prefill go in the draft —
   * an untouched wizard must not rewrite settings it never asked about. */
  const draft = (): WizardDraft => {
    const d: WizardDraft = {}
    const call = mycall.trim().toUpperCase()
    if (call !== (settings?.mycall ?? '')) d.mycall = call
    const grid = mygrid.trim()
    if (grid !== (settings?.mygrid ?? '') && (grid === '' || gridOk(grid))) d.mygrid = grid
    // Each antenna or power answer that is not what the station holds already.
    if (antenna.antennaKind !== undefined && antenna.antennaKind !== (settings?.antennaKind ?? ''))
      d.antennaKind = antenna.antennaKind
    if (antenna.antTxGainDbi !== undefined && antenna.antTxGainDbi !== (settings?.antTxGainDbi ?? 0))
      d.antTxGainDbi = antenna.antTxGainDbi
    if (antenna.antTypeGainDbi !== undefined && antenna.antTypeGainDbi !== (settings?.antTypeGainDbi ?? 0))
      d.antTypeGainDbi = antenna.antTypeGainDbi
    if (antenna.antGainAnswered && !settings?.antGainAnswered) d.antGainAnswered = true
    if (antenna.stationPowerW !== undefined && antenna.stationPowerW !== (settings?.stationPowerW ?? null))
      d.stationPowerW = antenna.stationPowerW
    if (rigConn !== (settings?.rigConn ?? 'serial')) d.rigConn = rigConn
    if (rigAddr.trim() !== (settings?.rigAddr ?? '')) d.rigAddr = rigAddr.trim()
    if (flexRadioIp.trim() !== (settings?.flexRadioIp ?? '')) d.flexRadioIp = flexRadioIp.trim()
    if (rigModel != null) {
      d.rigModel = rigModel
      d.rigModelName = rigModelName ?? ''
    }
    if (serialPort !== (settings?.serialPort ?? '')) d.serialPort = serialPort
    if (rigConn === 'tci') {
      if (tciHost.trim() !== (settings?.tciHost ?? TCI_DEFAULT_HOST)) d.tciHost = tciHost.trim()
      if (tciPort !== (settings?.tciPort ?? TCI_DEFAULT_PORT)) d.tciPort = tciPort
    }
    if (baud !== (settings?.baud ?? 38400)) d.baud = baud
    if (pttMethod !== (settings?.pttMethod ?? 'vox')) d.pttMethod = pttMethod
    if (pttSerialPort !== (settings?.pttSerialPort ?? '')) d.pttSerialPort = pttSerialPort.trim()
    if (audioIn !== (settings?.audioIn ?? '')) d.audioIn = audioIn
    if (audioOut !== (settings?.audioOut ?? '')) d.audioOut = audioOut
    return d
  }

  // --- Step 3: the optional walkthrough. Offered on the last step only, and
  // honoured on either completion path — "instead of dismissing", the wizard
  // hands the operator the Getting started guide for what they just set up.
  const [wantGuide, setWantGuide] = useState(false)
  const [wantWalk, setWantWalk] = useState(false)

  /** An answer sets what the last step starts with (packs, guide, walk); each stays the
   * operator's to change there. Packs only where the offer is shown at all (an empty bank). */
  const pickExperience = (l: ExperienceLevel) => {
    setExperience(l)
    const d = finishDefaults(l)
    if (bankWasEmpty) setPacks(new Set(d.packs ? ['na-calling', 'na-digital'] : []))
    setWantGuide(d.guide)
    setWantWalk(d.walk)
  }

  /** What the wizard WRITES: the layout pick (only where it is a change), then the settings. Finish and
   * the re-run's way on to Settings ▸ Appearance both go through here, so a pick made on any step is
   * kept by either press and the two can never drift apart. */
  const applyPicks = (profileIds: ProfileId[], view: View, modeIds: FeatureId[]) => {
    if (layoutChoice && layoutPick !== layoutChoice.current) layoutChoice.onPick(layoutPick)
    onApply(profileIds, view, modeIds, license === heldLicense ? null : license, draft(), experience)
  }

  /** The one exit that applies: seed packs, write the settings, then open the
   * guide if it was asked for. Both finish buttons go through here so they can
   * never drift apart. */
  const finish = (profileIds: ProfileId[], view: View, modeIds: FeatureId[]) => {
    seedPacks()
    applyPicks(profileIds, view, modeIds)
    if (wantGuide) onOpenGuide?.()
    if (wantWalk) onOpenWalk?.()
    if (wantServices && showsServices(level)) onOpenServices?.()
  }
  // The starting features follow the answer (this run's, else the one the station holds);
  // none = everything on, as every earlier build started.
  const preset = featurePreset(level)

  const gridState = mygrid.trim() === '' ? 'empty' : gridOk(mygrid) ? 'ok' : 'bad'
  const dax = findDaxDevices(audio.input, audio.output)
  // Same rule as Settings, including WHY the wording is careful: this compares against the
  // list we OFFER, which is not the set cpal will try to OPEN, so "not detected" would assert
  // something we cannot know. See the long note in SettingsPanel.
  const audioLabel = (name: string, kind: 'input' | 'output') =>
    audio[kind].includes(name)
      ? (audioLabels[kind][name] ?? name)
      : t('settings.audio.device.notInList', { device: showHiddenSpaces(name) })

  const runDetect = () => {
    setDetecting(true)
    setDetectError(null)
    // One scan, every radio kind: USB enumeration + Flex LAN discovery run together; either probe
    // may fail without killing the other's results. Failures are SURFACED (not swallowed to an
    // empty list that reads as "no radios found") so a newcomer isn't left staring at nothing.
    Promise.allSettled([detectRigs(), discoverFlex(), tciProbe(TCI_DEFAULT_HOST, TCI_DEFAULT_PORT)]).then(([rigsR, flexR, tciR]) => {
      const errs: string[] = []
      if (rigsR.status === 'fulfilled') setDetected(rigsR.value)
      else {
        setDetected([])
        errs.push(t('setup.rig.detect.usbFailed', { error: String(rigsR.reason) }))
      }
      if (flexR.status === 'fulfilled') setDetectedFlex(flexR.value)
      else {
        setDetectedFlex([])
        errs.push(t('setup.rig.detect.flexFailed', { error: String(flexR.reason) }))
      }
      if (tciR.status === 'fulfilled') setDetectedTci(tciR.value.found ?? null)
      else {
        setDetectedTci(null)
        errs.push(t('setup.rig.detect.tciFailed', { error: String(tciR.reason) }))
      }
      setDetectError(errs.length ? errs.join(' · ') : null)
      setDetecting(false)
    })
  }
  // Something was plugged in or out while the rig step is open: the list renews itself.
  useEffect(() => (step === 1 ? onUsbDevicesChanged(runDetect) : undefined), [step])
  const modelRef = useRef<HTMLSelectElement>(null)
  const detectedPick = useDetectedPick(modelRef)
  const modelWanted = detectedPick.wanted({ rigConn, serialPort, rigModel: rigModel ?? settings?.rigModel })
  const nowCat = detectedPick.nowCat({ rigConn, serialPort, pttMethod }, settings?.pttMethod)
  const pickThenTest = t('settings.rigControl.detect.pickThenTest', { button: t('setup.rig.testCat.action') })
  const applyDetected = (r: DetectedRig) => {
    const another = r.interfaceName == null && fromAnotherRadio(r.portName, { rigConn, serialPort })
    // Serial first, so a model it finds lands after TCI's number comes off (`pickConn`).
    pickConn('serial')
    if (r.suggestedModel != null) {
      setRigModel(r.suggestedModel)
      setRigModelName(r.suggestedModelName ?? '')
      setModelSeeded(false)
      // A named rig has one true rate where the table knows it (the Settings rule).
      const fixed = baudForRig(r.suggestedModel, baud)
      if (fixed != null) setBaud(fixed)
    }
    setSerialPort(r.portName)
    // PTT: a recognised interface cable names its keying line; a model-named rig
    // gets CAT keying (killing the silent-VOX default that made the wizard's own
    // Test CAT report "✗ VOX — no CAT"), unless Hamlib cannot key it over CAT. An
    // unidentified bridge chip is left alone — the model pick settles it (`pickModel`).
    // What keyed another radio goes, whatever it was (`fromAnotherRadio`).
    const catKeys = r.suggestedModel != null && !NO_CAT_PTT_MODELS.includes(r.suggestedModel)
    if (another) {
      setPttMethod('cat')
      setKeyingPicked(false)
      setReplaced(true)
    } else if (r.interfacePttMethod) setPttMethod(r.interfacePttMethod)
    else if (keyedElsewhere(r.portName, { serialPort, pttMethod, pttSerialPort })) setPttMethod('cat')
    else if (catKeys && pttMethod === 'vox') setPttMethod('cat')
    // RX from the capture list, TX from the OUTPUT list — the rig's CODEC enumerates under
    // different input/output names on Windows, so reusing the input name for audioOut sent TX
    // audio to the PC speakers. Fall back to the input name only if no output paired.
    if (r.suggestedAudio) setAudioIn(r.suggestedAudio)
    if (r.suggestedAudioOut || r.suggestedAudio) {
      setAudioOut(r.suggestedAudioOut ?? r.suggestedAudio ?? '')
    }
    // The port is known and the model is not: ask for it, then Test CAT, which searches no other
    // port. Never Auto-test from here: it opens every USB port, a radio's keying port too. A model
    // and speed from another radio go, on this page only: nothing is saved before the operator
    // tests or finishes, and closing the wizard keeps the radio as it was.
    detectedPick.picked(r.portName, asksForModel(r))
    if (asksForModel(r)) {
      if (another) {
        setRigModel(0)
        setRigModelName(undefined)
        setModelSeeded(false)
        setBaud(NEW_RADIO_BAUD)
      }
      setCatResult(null)
      setProbeNote(null)
    }
  }
  // The device "Set it up" was pressed for, once, when the scan has found it.
  const toSetUp = useRef(plugIn?.port)
  useEffect(() => {
    const r = detected?.find((d) => d.portName === toSetUp.current && offersCat(d))
    if (!r) return
    toSetUp.current = null
    applyDetected(r)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detected])
  const applyDetectedFlex = (f: { model: string; nickname: string; ip: string }) => {
    // The WSJT-X-proven path: CAT rides the SmartSDR CAT app on THIS PC
    // (model 2036 @ SmartSDR CAT's default slice-A TCP port 5002), never the
    // radio's own :4992 — Hamlib's direct native backend is alpha and failed
    // on a real 6400M. Discovery proves the radio is reachable.
    //
    // …but that address is a WINDOWS-only program, so it is applied only there — see the long
    // note on the Settings twin (`SettingsPanel.applyDetectedFlex`), which this mirrors.
    setRigConn('network')
    if (IS_WINDOWS) setRigAddr('127.0.0.1:5002')
    setRigModel(2036)
    setRigModelName('FlexRadio FLEX-6xxx / 8xxx (SmartSDR CAT)')
    // ⚠️ KEEP THE DISCOVERED ADDRESS. This is the one moment discovery holds it, and the wizard
    // used to drop it on the floor — the exact regression the Settings sibling records as fixed,
    // still live here (2026-08-17 Flex audit, wave-1 #29). Without it, both native toggles are
    // offered in Settings for a wizard-onboarded Flex and neither can ever start a worker.
    if (f.ip) setFlexRadioIp(f.ip)
    // The radio's own name + nickname is a TOKEN assembled here, quotes included, and handed
    // to the sentence whole. (The discovery row below quotes the nickname with typographic
    // quotes and this note with straight ones — an inconsistency this batch is not allowed to
    // change, because the contract is that no visible text moves.)
    const named = `${f.model}${f.nickname ? ` "${f.nickname}"` : ''}`
    setFlexNote(
      IS_WINDOWS
        ? t('setup.rig.flexNote.windows', { radio: named, ip: f.ip })
        : t('setup.rig.flexNote.other', { radio: named, ip: f.ip }),
    )
  }
  // The connection choice. TCI stores its own model number and asks no model; leaving it takes that
  // number off again, to "pick your rig", because the rigctld Nexus ships cannot load it (the
  // Settings twin, `SettingsPanel.selectConn`). The number may be the one already saved.
  const pickConn = (conn: string) => {
    setRigConn(conn)
    if (conn === 'tci') {
      setRigModel(TCI_RIG_MODEL)
      setRigModelName(TCI_RIG_MODEL_NAME)
      setModelSeeded(false)
    } else if ((rigModel ?? settings?.rigModel) === TCI_RIG_MODEL) {
      setRigModel(0)
      setRigModelName('')
    }
  }
  const applyDetectedTci = (found: TciServerFound) => {
    pickConn('tci')
    setTciHost(TCI_DEFAULT_HOST)
    setTciPort(found.port)
  }
  // Find TCI server at the address typed here: its port first, then the programs' own ports. A
  // server found on another port fills that port in, as Settings' button does.
  const runFindTci = () => {
    const host = tciHost.trim() || TCI_DEFAULT_HOST
    setTciFinding(true)
    setTciNote(t('settings.rigControl.tci.find.searching', { host }))
    tciProbe(host, tciPort)
      .then((r) => {
        const moved = r.found != null && r.found.port !== tciPort
        if (r.found && moved) setTciPort(r.found.port)
        setTciNote(tciProbeMessage(r, moved))
      })
      .catch((e) =>
        setTciNote(
          t('settings.rigControl.tci.find.failed', { error: e instanceof Error ? e.message : String(e) }),
        ),
      )
      .finally(() => setTciFinding(false))
  }
  const runCatTest = (andThen?: () => void) => {
    setCatTesting(true)
    setCatResult(null)
    onTestCat(draft())
      .then((r) => {
        setCatResult(r)
        andThen?.()
      })
      .catch((e) =>
        setCatResult({ ok: false, detail: e instanceof Error ? e.message : String(e) }),
      )
      .finally(() => setCatTesting(false))
  }
  // Prove TX keys what is SAVED: the tune carrier goes out through the radio loop, which reads the
  // saved settings, as Test CAT's probe does. So whatever the wizard holds unsaved (a keying line
  // just picked) is saved first, by Test CAT's own path, which comes back once the loop has probed
  // the rig on it. Keyed sooner, the carrier proves the old setting or nothing at all: the reopen
  // a PTT change makes ends any tune it finds. A save that fails keys nothing. Withheld while a
  // test runs, so one press keys once, and while a clicked port waits for its model.
  const proveTx =
    onProveTx && !catTesting && !modelWanted
      ? () => (Object.keys(draft()).length === 0 ? onProveTx() : runCatTest(onProveTx))
      : undefined

  // The live CAT status is the saved radio's. Beside a port or connection not saved yet it would say
  // that another radio answers.
  const unsavedLink = serialPort !== (settings?.serialPort ?? '') || rigConn !== (settings?.rigConn ?? 'serial')
  const health = radio && unsavedLink ? { ...radio, catOk: null, catDetail: undefined } : radio

  // The keying choice: a radio Hamlib cannot key over CAT, on the serial connection the model
  // picker belongs to. A pick answers it, as does a recognised interface's line or an RTS or DTR
  // already saved. Until it is answered, Next, the step dots and Finish keep the wizard at the
  // rig step.
  const asksKeying =
    rigConn === 'serial' && rigModel != null && NO_CAT_PTT_TRANSCEIVERS.includes(rigModel)
  const keyingChoice =
    pttMethod === 'rts' || pttMethod === 'dtr' || (pttMethod === 'vox' && keyingPicked)
      ? pttMethod
      : null
  const keyingMissing = asksKeying && keyingChoice == null

  // The four steps in order. One key per step, read by the dot, its tooltip AND the progress
  // label, so a reworded step cannot end up saying two different things in one dialog.
  const layoutStep: { titleKey: MessageKey } = { titleKey: 'setup.steps.layout' }
  const steps: { titleKey: MessageKey }[] = [
    { titleKey: 'setup.steps.station' },
    { titleKey: 'setup.steps.rig' },
    { titleKey: 'setup.steps.log' },
    ...(layoutChoice ? [layoutStep] : []),
    { titleKey: 'setup.steps.finish' },
  ]

  return (
    <Dialog
      open
      // ESC / backdrop / close → skip (keeps the current set, marks seen).
      onOpenChange={(o) => {
        if (!o) onSkip()
      }}
      title={t('setup.title')}
      hideTitle
      // The gallery wants more room than a form does: the box is wider on that step (styles.css).
      className={onLook ? 'setup-wizard setup-wizard-look' : 'setup-wizard'}
      onCloseAutoFocus={returnFocus}
    >
      <div
        className="wizard-dots"
        aria-label={
          lead && !counted
            ? leadTitle(lead)
            : t('setup.steps.aria', {
                n: lead ? leads.indexOf(lead) + 1 : step + 1 + counted,
                total: steps.length + counted,
                title: lead ? leadTitle(lead) : t(steps[step].titleKey),
              })
        }
      >
        {leads.map((l, i) => (
          <button
            key={l}
            type="button"
            className={`wizard-dot${lead === l ? ' cur' : ''}${lead === null || leads.indexOf(lead) > i ? ' done' : ''}`}
            onClick={() => setLead(l)}
            title={leadTitle(l)}
          >
            {counted > 0 && <span className="wizard-dot-n">{i + 1}</span>} {leadTitle(l)}
          </button>
        ))}
        {steps.map((s, i) => (
          <button
            key={s.titleKey}
            type="button"
            className={`wizard-dot${lead === null && i === step ? ' cur' : ''}${lead === null && i < step ? ' done' : ''}`}
            // Same gates as Next: a malformed grid can't be walked past via the dots, and nor can
            // an unanswered keying choice, from any step.
            disabled={(step === 0 && gridState === 'bad' && i !== 0) || (keyingMissing && i > 1)}
            onClick={() => {
              setLead(null)
              setStep(i)
            }}
            title={t(s.titleKey)}
          >
            <span className="wizard-dot-n">{i + 1 + counted}</span> {t(s.titleKey)}
          </button>
        ))}
      </div>

      {onAbout && (
        <>
          {/* A new install's welcome is this wizard: what it is about to ask, and that nothing here
              transmits (the TX-enable latch is off at every launch; Prove TX on the rig step is the one
              confirmed exception, and says so there). */}
          <p className="wizard-welcome">
            {t('setup.about.welcome')} <strong>{t('setup.about.txOff')}</strong>
          </p>
          <h2 className="wizard-title">{t('setup.about.title')}</h2>
          <p className="wizard-sub">{t('setup.about.sub')}</p>
          <LocaleBetaNote as="p" className="wizard-sub" />
          <div className="wizard-modes" role="group" aria-label={t('setup.about.title')}>
            {EXPERIENCE_LEVELS.map((l) => (
              <button
                key={l.value}
                type="button"
                className={`wizard-mode${experience === l.value ? ' sel' : ''}`}
                aria-pressed={experience === l.value}
                onClick={() => pickExperience(l.value)}
              >
                <span className="wizard-mode-label">{l.label}</span>
                <span className="wizard-mode-blurb">{l.blurb}</span>
              </button>
            ))}
          </div>
          <h3 id="wizard-radios-title" className="wizard-modes-title">
            {t('setup.about.radios.title')}
          </h3>
          <div className="wizard-modes" role="group" aria-labelledby="wizard-radios-title">
            {RADIO_COUNTS.map((r) => (
              <button
                key={r.value}
                type="button"
                className={`wizard-mode${radioCount === r.value ? ' sel' : ''}`}
                aria-pressed={radioCount === r.value}
                onClick={() => setRadioCount(radioCount === r.value ? null : r.value)}
              >
                <span className="wizard-mode-label">{r.label}</span>
                <span className="wizard-mode-blurb">{r.blurb}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {onLook && (
        <WizardLook
          {...look}
          // RE-RUN ONLY: the way on to Settings ▸ Appearance closes the wizard, so it KEEPS what was
          // edited on the station, rig, log and layout steps: the same write Finish makes (applyPicks: the
          // draft, the licence class and the layout pick), without the last step's offers (packs, the
          // guide, the walk), which this press never showed. Where Finish could not be pressed (a
          // malformed grid, a radio with no keying picked) nothing is written and nothing is lost: the
          // press goes to that step.
          onOpenAppearance={
            look.onOpenAppearance &&
            (() => {
              if (gridState === 'bad' || keyingMissing) {
                setLead(null)
                setStep(gridState === 'bad' ? 0 : 1)
                return
              }
              applyPicks(preset.profiles, 'operate', preset.extraOn)
              look.onOpenAppearance?.()
            })
          }
        />
      )}

      {lead === null && step === 0 && (
        <>
          <h2 className="wizard-title">{t('setup.station.title')}</h2>
          <p className="wizard-sub">{t('setup.station.sub')}</p>
          <div className="wizard-fields">
            <label className="wizard-field">
              <span>{t('setup.station.callsign.label')}</span>
              <input
                type="text"
                value={mycall}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setMycall(upperTyped(e.target))}
              />
            </label>
            <label className="wizard-field">
              <span>{t('setup.station.grid.label')}</span>
              <input
                type="text"
                value={mygrid}
                autoComplete="off"
                spellCheck={false}
                className={gridState === 'bad' ? 'bad' : ''}
                // Announce the error to a screen reader (the red border + a
                // silently-disabled Next are invisible otherwise): aria-invalid
                // + the hint as an alert region tied by describedby.
                aria-invalid={gridState === 'bad'}
                aria-describedby="wizard-grid-hint"
                onChange={(e) => setMygrid(e.target.value)}
              />
              <span
                id="wizard-grid-hint"
                className={`wizard-field-hint${gridState === 'bad' ? ' bad' : ''}`}
                role={gridState === 'bad' ? 'alert' : undefined}
              >
                {gridState === 'bad'
                  ? t('setup.station.grid.invalid', {
                      short: WIZARD_EXAMPLES.grid,
                      long: WIZARD_EXAMPLES.gridFull,
                    })
                  : t('setup.station.grid.hint')}
              </span>
            </label>
          </div>
          <h3 className="wizard-modes-title">{t('setup.antenna.title')}</h3>
          <AntennaFields
            value={{ ...settings, ...antenna }}
            onChange={(patch) => setAntenna((now) => ({ ...now, ...patch }))}
          />
          <p className="wizard-field-hint">{t('setup.antenna.note')}</p>
          {/* PSK Reporter spotting is on by default and public: the callsign and grid typed just
              above go up with every station heard. Said here, where they are typed. */}
          <p className="wizard-field-hint">{t('setup.station.pskReporter')}</p>
        </>
      )}

      {lead === null && step === 1 && (
        <>
          <h2 className="wizard-title">{t('setup.rig.title')}</h2>
          <p className="wizard-sub">{t('setup.rig.sub')}</p>
          {handsOffToRadioSetup(radioCount) && (
            <p className="wizard-license-sub wizard-several-hint">
              {t('setup.rig.several.hint', { button: t('setup.rig.second.action') })}
            </p>
          )}
          <div className="wizard-detect">
            <button type="button" className="wizard-btn" disabled={detecting} onClick={runDetect}>
              {detecting ? t('setup.rig.detect.busy') : t('setup.rig.detect.action')}
            </button>
            {detectError && (
              <span className="wizard-field-hint" role="alert" style={{ color: 'var(--state-weak)' }}>
                {t('setup.rig.detect.failed', { error: detectError })}
              </span>
            )}
            {!detectError && detected != null && detected.length === 0 && detectedFlex.length === 0 && !detectedTci && (
              <span className="wizard-field-hint">{t('setup.rig.detect.empty')}</span>
            )}
            {detectedFlex.map((f) => (
              <button
                key={f.ip}
                type="button"
                className={`wizard-detect-row${rigConn === 'network' && rigModel === 2036 ? ' sel' : ''}`}
                onClick={() => applyDetectedFlex(f)}
              >
                {/* The model + its nickname (in the radio's own quotes) is one token. */}
                <T
                  k="setup.rig.detect.flex.row"
                  tags={{ b: <b /> }}
                  vals={{
                    radio: `${f.model}${f.nickname ? ` “${f.nickname}”` : ''}`,
                    ip: f.ip,
                  }}
                />
                <span className="wizard-field-hint">{t('setup.rig.detect.flex.via')}</span>
              </button>
            ))}
            {detectedTci && (
              <button
                type="button"
                className={`wizard-detect-row${rigConn === 'tci' ? ' sel' : ''}`}
                onClick={() => applyDetectedTci(detectedTci)}
              >
                {/* What the server said about itself is one token: program, version, radio. */}
                <T
                  k="setup.rig.detect.tci.row"
                  tags={{ b: <b /> }}
                  vals={{ server: tciServerName(detectedTci), port: String(detectedTci.port) }}
                />
                <span className="wizard-field-hint">{t('setup.rig.detect.tci.via')}</span>
              </button>
            )}
            {detectedRows(detected ?? []).map((r) => {
              const pair = detectedPair(r)
              const words = (
                <>
                  {pair ? (
                    <b>{detectedName(r)}</b>
                  ) : (
                    <T
                      k="setup.rig.detect.rig.row"
                      tags={{ b: <b /> }}
                      vals={{ radio: detectedName(r), port: r.portName }}
                    />
                  )}
                  <span className="wizard-field-hint">
                    {' '}
                    · {pair ? `${pair} · ${r.chip}` : `${r.chip}${detectedSide(r)}`}
                  </span>
                  {isLikeness(r) ? (
                    <span className="wizard-field-hint wizard-detect-note">
                      {t('settings.rigControl.detect.looksLike.hint')}
                    </span>
                  ) : null}
                </>
              )
              // A radio's second port is shown, so nobody wonders where it went, and is no button.
              return offersCat(r) ? (
                <button
                  key={r.portName}
                  type="button"
                  className={`wizard-detect-row${serialPort === r.portName ? ' sel' : ''}`}
                  onClick={() => applyDetected(r)}
                >
                  {words}
                </button>
              ) : (
                <div key={r.portName} className="wizard-detect-row other">
                  {words}
                </div>
              )
            })}
            <CopyUsbDetails rigs={detected ?? []} buttonClass="wizard-btn" hintClass="wizard-field-hint" />
            {flexNote && <span className="wizard-field-hint">{flexNote}</span>}
            {rigConn === 'serial' && serialPort && (
              <span className="wizard-field-hint">
                {t('setup.rig.selected', {
                  radio: rigModelName ?? t('setup.rig.selected.unnamedRadio'),
                  port: serialPort,
                  baud: baud ? t('setup.rig.selected.baud', { baud }) : '',
                })}
              </span>
            )}
            {/* Auto-test: the port_prober sweep (seeded with the common rigs at their
                bauds) — Settings-only until now, and the one thing that could have
                answered "nothing is working" for a bridge-chip rig with no model. */}
            {rigConn === 'serial' && (
              <button
                type="button"
                className="wizard-btn"
                disabled={probing}
                onClick={runProbe}
                title={t('setup.rig.autoTest.title')}
              >
                {probing
                  ? t('setup.rig.autoTest.busy', { seconds: probeElapsed })
                  : t('setup.rig.autoTest.action')}
              </button>
            )}
            {probeNote && (
              <span className="wizard-field-hint" role="status">
                {probeNote}
              </span>
            )}
          </div>

          {/* The model CONFIRM — the wizard finally gets the dropdown Settings always had.
              A seeded probe hit means the PORT is proven and the model is a guess (an
              FT-991A answers the FTDX10 seed), so the question is asked instead of the
              guess being silently persisted. Picking a model applies its fixed baud. */}
          {rigConn === 'serial' && (rigModel != null || serialPort) && (
            <div className="wizard-fields">
              <label className="wizard-field">
                <span>{t('setup.rig.model.label')}</span>
                <select
                  ref={modelRef}
                  className={modelSeeded ? 'bad' : ''}
                  aria-invalid={modelSeeded || undefined}
                  value={rigModel ?? 0}
                  onChange={(e) => {
                    const num = Number(e.target.value)
                    const name = modelList.find(([m]) => m === num)?.[1] ?? ''
                    pickModel(num, name)
                  }}
                >
                  <option value={0} disabled>
                    {t('setup.rig.model.placeholder')}
                  </option>
                  {/* Keep an out-of-catalog preselection visible rather than blanking it. */}
                  {rigModel != null && !modelList.some(([m]) => m === rigModel) && (
                    <option value={rigModel}>
                      {rigModelName ?? t('setup.rig.model.unnamed', { model: rigModel })}
                    </option>
                  )}
                  {modelList.map(([num, name]) => (
                    <option key={num} value={num}>
                      {name}
                    </option>
                  ))}
                </select>
                {/* Reuses Settings' own tokens deliberately: one affordance in the product, not two
                    dialects for the same box, and no new string for six locales to drift on. */}
                <span className="wizard-field-hint">
                  <input
                    type="checkbox"
                    checked={showAllModels}
                    onChange={(e) => onToggleShowAllModels(e.target.checked)}
                    aria-label={t('settings.rigControl.rigModel.showAll.aria')}
                  />{' '}
                  {t('settings.rigControl.rigModel.showAll.hint', {
                    loading: allModelsLoading ? t('settings.rigControl.rigModel.showAll.loading') : '',
                  })}
                </span>
                <span
                  className={`wizard-field-hint${modelSeeded ? ' bad' : ''}`}
                  role={modelSeeded ? 'alert' : modelWanted ? 'status' : undefined}
                >
                  {modelWanted
                    ? pickThenTest
                    : modelSeeded
                    ? t('setup.rig.model.seeded', {
                        radio: rigModelName ?? t('setup.rig.model.unknownResponder'),
                      })
                    : t('setup.rig.model.confirm')}
                </span>
                {modelWanted && (
                  <span className="wizard-field-hint">
                    {t('setup.rig.model.finishWithout', { finish: t('setup.nav.finishPlain') })}
                  </span>
                )}
                {nowCat && (
                  <span className="wizard-field-hint" role="status">
                    {nowCat}
                  </span>
                )}
              </label>
            </div>
          )}
          {/* How the interface keys a radio Hamlib cannot key over CAT, with Prove TX beside the
              answer so the owner sees the radio transmit on it. The note is PTT Method's own, the
              sentence Settings shows under it. */}
          {asksKeying && (
            <div role="group" aria-labelledby="wizard-keying-title">
              <h3 id="wizard-keying-title" className="wizard-modes-title">
                {t('setup.rig.keying.title')}
              </h3>
              <div className="wizard-modes">
                {KEYING.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    className={`wizard-mode${keyingChoice === k.value ? ' sel' : ''}`}
                    aria-pressed={keyingChoice === k.value}
                    onClick={() => pickKeying(k.value)}
                  >
                    <span className="wizard-mode-label">{k.label()}</span>
                    <span className="wizard-mode-blurb">{k.blurb()}</span>
                  </button>
                ))}
              </div>
              {/* A row of its own, as the model picker has: in the column below the field
                  shrinks to its input, and the placeholder lost "use the CAT port". */}
              {(keyingChoice === 'rts' || keyingChoice === 'dtr') && (
                <div className="wizard-fields">
                  <label className="wizard-field">
                    <span>{t('settings.rigControl.pttPort.label')}</span>
                    <input
                      type="text"
                      list="wizard-ptt-port-list"
                      value={pttSerialPort}
                      placeholder={t('settings.rigControl.pttPort.placeholder')}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setPttSerialPort(e.target.value)}
                    />
                    <datalist id="wizard-ptt-port-list">
                      {(detected ?? [])
                        .filter((r) => r.portName !== serialPort)
                        .map((r) => (
                          <option key={r.portName} value={r.portName} />
                        ))}
                    </datalist>
                  </label>
                </div>
              )}
              <div className="wizard-detect">
                <span
                  className={`wizard-field-hint${keyingChoice ? '' : ' bad'}`}
                  role={keyingChoice ? undefined : 'alert'}
                >
                  {t('settings.rigControl.ptt.noCatPtt')}
                </span>
                {proveTx && !radio?.tuning && <ProveTxButton onProveTx={proveTx} />}
              </div>
            </div>
          )}
          <div className="wizard-rigconn">
            <button
              type="button"
              className={`wizard-mode${rigConn === 'serial' ? ' sel' : ''}`}
              aria-pressed={rigConn === 'serial'}
              onClick={() => pickConn('serial')}
            >
              <span className="wizard-mode-label">{t('setup.rig.conn.serial.label')}</span>
              <span className="wizard-mode-blurb">{t('setup.rig.conn.serial.blurb')}</span>
            </button>
            <button
              type="button"
              className={`wizard-mode${rigConn === 'network' ? ' sel' : ''}`}
              aria-pressed={rigConn === 'network'}
              onClick={() => pickConn('network')}
            >
              <span className="wizard-mode-label">{t('setup.rig.conn.network.label')}</span>
              <span className="wizard-mode-blurb">{t('setup.rig.conn.network.blurb')}</span>
            </button>
            <button
              type="button"
              className={`wizard-mode${rigConn === 'tci' ? ' sel' : ''}`}
              aria-pressed={rigConn === 'tci'}
              onClick={() => pickConn('tci')}
            >
              <span className="wizard-mode-label">{t('setup.rig.conn.tci.label')}</span>
              <span className="wizard-mode-blurb">{t('setup.rig.conn.tci.blurb')}</span>
            </button>
          </div>

          {/* The TCI connection's two facts and the search for them. The labels and the search's
              words are Settings' own, so the two surfaces say the same thing. */}
          {rigConn === 'tci' && (
            <div className="wizard-detect">
              <label className="wizard-field">
                <span>{t('settings.rigControl.tci.host.label')}</span>
                <input
                  type="text"
                  value={tciHost}
                  placeholder={TCI_DEFAULT_HOST}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setTciHost(e.target.value)}
                />
              </label>
              <label className="wizard-field">
                <span>{t('settings.rigControl.tci.port.label')}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="65535"
                  value={String(tciPort)}
                  placeholder={String(TCI_DEFAULT_PORT)}
                  autoComplete="off"
                  onChange={(e) => setTciPort(Number(e.target.value))}
                />
              </label>
              <span className="wizard-field-hint">{t('setup.rig.tci.hint')}</span>
              <button
                type="button"
                className="wizard-btn"
                disabled={tciFinding}
                onClick={runFindTci}
                title={t('settings.rigControl.tci.find.title')}
              >
                {tciFinding ? t('settings.rigControl.tci.find.busy') : t('settings.rigControl.tci.find.action')}
              </button>
              <span className="wizard-field-hint" role="status">
                {tciNote}
              </span>
            </div>
          )}

          {rigConn === 'network' && (
            <div className="wizard-detect">
              <label className="wizard-field">
                <span>{t('setup.rig.address.label')}</span>
                <input
                  type="text"
                  value={rigAddr}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setRigAddr(e.target.value)}
                />
              </label>
              <span className="wizard-field-hint">{t('setup.rig.network.hint')}</span>
              {dax && !isDaxPaired(audioIn, audioOut) && (
                <button
                  type="button"
                  className="wizard-btn"
                  onClick={() => {
                    setAudioIn(dax.input)
                    setAudioOut(dax.output)
                  }}
                  title={t('setup.rig.dax.title')}
                >
                  {/* The panel's own wording — the same button, said once. */}
                  {t('settings.rigControl.dax.action', { device: dax.input })}
                </button>
              )}
            </div>
          )}

          <div className="wizard-fields">
            <label className="wizard-field">
              <span>{t('setup.rig.audioIn.label')}</span>
              <select value={audioIn} onChange={(e) => setAudioIn(e.target.value)}>
                <option value="">{t('settings.audio.device.systemDefault')}</option>
                {/* Saved-but-unplugged device stays selectable (the Settings rule) —
                    a blank select that can only LOSE the saved routing is a trap. */}
                {[...new Set([...(audioIn ? [audioIn] : []), ...audio.input])].map((d) => (
                  <option key={d} value={d}>
                    {audioLabel(d, 'input')}
                  </option>
                ))}
              </select>
            </label>
            <label className="wizard-field">
              <span>{t('setup.rig.audioOut.label')}</span>
              <select value={audioOut} onChange={(e) => setAudioOut(e.target.value)}>
                <option value="">{t('settings.audio.device.systemDefault')}</option>
                {[...new Set([...(audioOut ? [audioOut] : []), ...audio.output])].map((d) => (
                  <option key={d} value={d}>
                    {audioLabel(d, 'output')}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="wizard-detect">
            <button
              type="button"
              className="wizard-btn"
              disabled={catTesting || modelWanted}
              onClick={() => runCatTest()}
              title={modelWanted ? pickThenTest : t('setup.rig.testCat.title')}
            >
              {catTesting ? t('setup.rig.testCat.busy') : t('setup.rig.testCat.action')}
            </button>
            {modelWanted && <span className="wizard-field-hint">{pickThenTest}</span>}
            {catResult && (
              <span className={`wizard-field-hint${catResult.ok ? '' : ' bad'}`}>
                {catResult.ok ? '✓ ' : '✗ '}
                {catResult.detail && catDetailText(catResult.detail)}
              </span>
            )}
          </div>

          {/* The VERIFY stage — the same Setup-health strip Settings renders (extracted
              shared component), so the wizard ends on evidence, not faith: Rig / RX dB /
              TX, with Prove TX keying a bounded carrier behind its confirm. */}
          <SetupHealth radio={health} catResult={catResult} onProveTx={proveTx} />

          {/* The SECOND radio — a card, not a fifth step. Offered once radio 1 has a
              port; the probe automatically skips radio 1's port (it's held). */}
          {rigConn === 'serial' && serialPort && (
            <div className="wizard-detect">
              {!second && (
                <button
                  type="button"
                  className="wizard-btn"
                  onClick={() => void addSecondRadio()}
                  title={t('setup.rig.second.title')}
                >
                  {t('setup.rig.second.action')}
                </button>
              )}
              {second?.probing && (
                <span className="wizard-field-hint" role="status">
                  {t('setup.rig.second.probing', { seconds: secondElapsed })}
                </span>
              )}
              {second && !second.probing && (
                <span className="wizard-field-hint" role="status">
                  {second.portName
                    ? t('setup.rig.second.saved', {
                        radio: second.modelName ?? t('setup.rig.selected.unnamedRadio'),
                        port: second.portName,
                      })
                    : second.note}
                </span>
              )}
              {second && !second.probing && second.seeded && (
                <label className="wizard-field">
                  <span>{t('setup.rig.second.model.label')}</span>
                  <select
                    className="bad"
                    aria-invalid
                    value={second.model ?? 0}
                    onChange={(e) => {
                      const num = Number(e.target.value)
                      const name = modelList.find(([m]) => m === num)?.[1] ?? ''
                      void pickSecondModel(num, name)
                    }}
                  >
                    <option value={0} disabled>
                      {t('setup.rig.second.model.placeholder')}
                    </option>
                    {second.model != null && !modelList.some(([m]) => m === second.model) && (
                      <option value={second.model}>
                        {second.modelName ?? t('setup.rig.model.unnamed', { model: second.model })}
                      </option>
                    )}
                    {modelList.map(([num, name]) => (
                      <option key={num} value={num}>
                        {name}
                      </option>
                    ))}
                  </select>
                  {/* Reuses Settings' own tokens deliberately: one affordance in the product, not two
                      dialects for the same box, and no new string for six locales to drift on. */}
                  <span className="wizard-field-hint">
                    <input
                      type="checkbox"
                      checked={showAllModels}
                      onChange={(e) => onToggleShowAllModels(e.target.checked)}
                      aria-label={t('settings.rigControl.rigModel.showAll.aria')}
                    />{' '}
                    {t('settings.rigControl.rigModel.showAll.hint', {
                      loading: allModelsLoading ? t('settings.rigControl.rigModel.showAll.loading') : '',
                    })}
                  </span>
                  <span className="wizard-field-hint bad" role="alert">
                    {t('setup.rig.second.model.seeded')}
                  </span>
                </label>
              )}
              {second && !second.probing && second.portName && swapOffer && (
                <span className="wizard-field-hint">
                  {/* The "swap them" control is supplied HERE — the catalog names the span it
                      wraps and can never introduce an element of its own. */}
                  <T
                    k="setup.rig.second.swap"
                    tags={{
                      em: <em />,
                      a: (
                        <button
                          type="button"
                          className="settings-linkbtn"
                          onClick={() => void swapAudio()}
                        />
                      ),
                    }}
                  />
                </span>
              )}
              {second && !second.probing && second.portName && (
                <span className="wizard-field-hint">{t('setup.rig.second.twoWindows')}</span>
              )}
              {/* Two radios now: offer the radio setup (which radio for which band and mode). It
                  opens on the settings as saved; its own Cancel writes nothing. */}
              {second && !second.probing && second.portName && (
                <button
                  type="button"
                  className="wizard-btn setup-radio-setup-open"
                  title={t('setup.rig.second.radioSetup.title')}
                  onClick={openRadioSetup}
                >
                  {t('setup.rig.second.radioSetup')}
                </button>
              )}
              {radioSetup && (
                <RadioSetupWizard
                  settings={radioSetup}
                  bands={FREQ_BANDS}
                  onFinished={(plan, complete) => void adoptRadioSetup(plan, complete)}
                  onClose={() => setRadioSetup(null)}
                />
              )}
            </div>
          )}
        </>
      )}

      {lead === null && step === 2 && (
        <>
          <h2 className="wizard-title">{t('setup.log.title')}</h2>
          <p className="wizard-sub">
            <T k="setup.log.sub" tags={{ b: <strong /> }} />
          </p>
          <div className="wizard-log-import">
            <input
              ref={logFileRef}
              type="file"
              accept=".adi,.adif,.adx,.cbr,.log,.txt"
              style={{ display: 'none' }}
              onChange={(e) => void onPickLog(e)}
            />
            <button
              type="button"
              className="wizard-go"
              disabled={reading || importFile != null}
              onClick={() => logFileRef.current?.click()}
            >
              {reading || importFile != null
                ? t('setup.log.import.busy')
                : importStats
                  ? t('setup.log.import.again')
                  : t('setup.log.import.action')}
            </button>
            {importError && (
              <p className="wizard-log-error" role="alert">
                ⚠ {importError}
              </p>
            )}
            {importStats &&
              (importStats.added > 0 ? (
                <p className="wizard-log-result" role="status">
                  {/* The dupe clause is interpolated WHOLE, with its own separator — a
                      language that orders the sentence differently moves it as one piece. */}
                  <T
                    k="setup.log.result.imported"
                    tags={{ b: <strong /> }}
                    vals={{
                      count: importStats.added,
                      dupes: importStats.skipped
                        ? ` · ${t('setup.log.result.dupes', { count: importStats.skipped })}`
                        : '',
                    }}
                  />
                </p>
              ) : importStats.skipped > 0 ? (
                <p className="wizard-log-result" role="status">
                  {t('setup.log.result.allDupes', { count: importStats.skipped })}
                </p>
              ) : (
                <p className="wizard-log-error" role="status">
                  {t('setup.log.result.none')}
                </p>
              ))}
            <p className="wizard-license-sub">{t('setup.log.sources')}</p>
            {importFile && (
              <ImportPreview
                text={importFile.text}
                fileName={importFile.name}
                onClose={() => setImportFile(null)}
                onImported={(stats) => setImportStats(stats)}
              />
            )}
          </div>
          {showsServices(level) && (
            <WizardServices openAfter={wantServices} onOpenAfter={onOpenServices ? setWantServices : undefined} />
          )}
        </>
      )}

      {lead === null && step === LAYOUT_STEP && layoutChoice && (
        <WizardLayoutStep pick={layoutPick} suggested={layoutChoice.suggested} onPick={setLayoutPick} />
      )}

      {lead === null && step === FINISH_STEP && (
        <>
          <h2 className="wizard-title">{t('setup.finish.title')}</h2>
          <p className="wizard-sub">{t('setup.finish.sub')}</p>
          {/* The goal-profile picker that used to live here is gone (operator, 2026-08-09:
              "I want it to start with it all") — asking a newcomer to scope the app down
              before they have seen it was the opposite of easy-and-powerful-defaults. The
              profiles remain in Settings ▸ Appearance for anyone who wants a lean set. */}

          <h3 className="wizard-modes-title">{t('setup.finish.license.title')}</h3>
          <p className="wizard-license-sub">{t('setup.finish.license.sub')}</p>
          <div className="wizard-modes">
            {LICENSE.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`wizard-mode${license === l.id ? ' sel' : ''}`}
                aria-pressed={license === l.id}
                onClick={() => setLicense(l.id)}
              >
                <span className="wizard-mode-label">{t(l.labelKey)}</span>
                <span className="wizard-mode-blurb">{t(l.blurbKey)}</span>
              </button>
            ))}
          </div>

          {bankWasEmpty && (
            <>
              <h3 className="wizard-modes-title">{t('setup.finish.packs.title')}</h3>
              <p className="wizard-license-sub">{t('setup.finish.packs.sub')}</p>
              <div className="wizard-modes">
                {STARTER_PACKS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`wizard-mode${packs.has(p.id) ? ' sel' : ''}`}
                    aria-pressed={packs.has(p.id)}
                    onClick={() => togglePack(p.id)}
                  >
                    <span className="wizard-mode-label">{p.name}</span>
                    <span className="wizard-mode-blurb">
                      {t('setup.finish.packs.meta', {
                        count: p.memories.length,
                        region: p.region,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {(onOpenGuide || onOpenWalk) && (
            <>
              <h3 className="wizard-modes-title">{t('setup.finish.guide.title')}</h3>
              <div className="wizard-modes">
                {onOpenGuide && (
                  <button
                    type="button"
                    className={`wizard-mode${wantGuide ? ' sel' : ''}`}
                    aria-pressed={wantGuide}
                    onClick={() => setWantGuide(!wantGuide)}
                  >
                    <span className="wizard-mode-label">{t('setup.finish.guide.label')}</span>
                    <span className="wizard-mode-blurb">{t('setup.finish.guide.blurb')}</span>
                  </button>
                )}
                {onOpenWalk && (
                  <button
                    type="button"
                    className={`wizard-mode${wantWalk ? ' sel' : ''}`}
                    aria-pressed={wantWalk}
                    onClick={() => setWantWalk(!wantWalk)}
                  >
                    <span className="wizard-mode-label">{t('setup.finish.walk.label')}</span>
                    <span className="wizard-mode-blurb">{t('setup.finish.walk.blurb')}</span>
                  </button>
                )}
              </div>
            </>
          )}
          {/* Three pointers into the layout, as plain words: nothing here can be pressed. */}
          <h3 className="wizard-modes-title">{t('setup.finish.know.title')}</h3>
          <ul className="wizard-know">
            <li>{t('setup.finish.know.stop')}</li>
            <li>{t('setup.finish.know.boards', { boards: t('boards.menu.button') })}</li>
            <li>{t('setup.finish.know.help', { help: t('topbar.help.label') })}</li>
          </ul>
        </>
      )}

      <div className="wizard-actions">
        {/* The legal notices, readable before setup is finished. */}
        <AboutButton className="wizard-skip" />
        <div className="wizard-actions-right">
          {((lead === null && step > 0) || leadBefore() !== null) && (
            <button
              type="button"
              className="wizard-skip"
              onClick={() => (lead === null && step > 0 ? setStep(step - 1) : setLead(leadBefore()))}
            >
              {t('setup.nav.back')}
            </button>
          )}
          <button type="button" className="wizard-skip" onClick={onSkip}>
            {t('setup.nav.skip')}
          </button>
          {lead !== null || step < FINISH_STEP ? (
            <button
              type="button"
              className="wizard-go"
              // A malformed grid must not ride into settings; empty is fine (skip). Nor does the
              // rig step let go of a radio whose keying nobody has picked. The About-you answer
              // is optional, like every step, and so is a look.
              disabled={lead === null && ((step === 0 && gridState === 'bad') || (step === 1 && keyingMissing))}
              onClick={() => (lead ? setLead(leadAfter(lead)) : setStep(step + 1))}
            >
              {t('setup.nav.next')}
            </button>
          ) : (
            <button
              type="button"
              className="wizard-go"
              disabled={keyingMissing}
              onClick={() => finish(preset.profiles, 'operate', preset.extraOn)}
            >
              {/* Re-run from Settings, Finish keeps the screens on now (App applies no preset). */}
              {!rerun && preset.profiles.includes('everything') ? t('setup.nav.finish') : t('setup.nav.finishPlain')}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
