// Settings ▸ Contesting, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { SettingsSection } from './SettingsSection'
import { Fragment } from 'react'
import type { ReactNode } from 'react'
import type {
  FdEventBeacon,
  Settings,
  CallHistoryStatus,
  ScpStatus,
  AssistanceEvent,
  ClubFirewall,
  ClubLink,
  FieldDayStatus,
} from '../types'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { T } from '../i18n/T'
import {
  clubSyncRefusalText,
  contestSendsPower,
  contestClubRefusal,
  contestName,
  contestRoleWords,
  isFieldDay,
} from '../fdEvent'
import { ADDR_SEP, clubLinkLines, FIND_CLUB_EVENTS_SECS } from '../features/clubLink'
import {
  CLUB_SEARCH_PORT,
  clubFirewallLines,
  clubFirewallPressLine,
  clubFirewallRefusalLine,
} from '../features/clubFirewall'
import { AssistanceNote } from './AssistanceNote'
import { ClubTakeExchange } from './ClubTakeExchange'
import { CONTEST_LISTS_CHANGED } from '../features/contestLists'
import { fmtUtc } from '../features/logQuery'
import { EsmRolePicker } from './EsmRolePicker'
import {
  CW_BUILT_IN_ROLES,
  RTTY_SET_ROLES,
  VOICE_KEYS,
  VOICE_SLOT_ROLES,
  cwBuiltInRoles,
  esmVoiceSlots,
} from '../features/esmRoles'
import type { EsmRoleMap } from '../features/esmRoles'
import { MACRO_KEYS, macroSetId } from '../features/macroSets'
import type { MacroSetId } from '../features/macroSets'
import { resolveRttySet } from '../features/rttyMacros'
import {
  fdDiscoverEvents,
  clubFirewallPress,
  getSettings,
  getAssistanceJournal,
  setUnassistedMode,
  clearCallHistory,
  importCallHistory,
  scpEnsure,
  fetchFdRules,
  setFdRulesAutoCheck,
} from '../api'
import type { FdScoreboardStatus, FdRulesStatus, ContestWindow, FdRulesetDto } from '../api'
import { locationWarningText } from '../features/contestLocation'
import { positionNameMissing } from './settingsPanelShared'
import type { FieldKey } from './settingsPanelShared'
import { contestOverOffer, hasOffer } from './ContestOverDialog'
import type { ContestOverOffer } from './ContestOverDialog'
import { ContestPicker } from './ContestPicker'
import { contestWhen } from './ContestPickList'
import { CustomContestActions } from './CustomContestBuilder'
import { customContest, enteredSlotLabel, enteredTyped } from '../features/customContests'
import { targetOpens } from '../settings/experience'
import { patchSettings } from '../settings/patch'
import { ARRL_SECTIONS_BY_DIVISION, RETIRED_SECTIONS } from '../features/arrlSections'
import { classKnown, classLetters, ownSectionKnown } from '../features/fieldDayExchange'
import { IS_WINDOWS } from '../platform'
import { normaliseTyped, upperTyped } from '../typedInput'
import { displayLocalDateTime } from '../features/dateFormat'
import { Help, SettingsField } from './SettingsHelp'

/** The Cabrillo `CATEGORY-OPERATOR` tokens, in the order a sponsor's template lists
 *  them. INVARIANT: each goes into the file verbatim, so none is ever translated and
 *  none is ever locale-formatted. Mirrors `contest::OperatorCategory`; a token this
 *  list gains that Rust does not know is refused there rather than defaulted, because
 *  the header is a CLAIM about the entry. */
const CABRILLO_OPERATOR_CATEGORIES = ['SINGLE-OP', 'MULTI-OP', 'CHECKLOG'] as const
/**
 * ⭐ The other three `CATEGORY-*` axes, as Cabrillo's own tokens.
 *
 * ⚠️ **Sweepstakes sends these ON THE AIR.** Its PRECEDENCE letter is the entry's
 * category restated (SS-Rules v2.1 §4.2 — Q/A/B by power, U when assisted, M multi-op,
 * S school club), so an undeclared axis is not a blank header, it is a session Nexus
 * refuses to start rather than transmit a category nobody claimed.
 *
 * `''` leads each list and means UNDECLARED. It is not a default: for the two Field Day
 * events nothing reads these, and for Sweepstakes the refusal names what to pick.
 *
 * ⚠️ INVARIANT — the tokens are never translated. They go into the Cabrillo file
 * verbatim, exactly like the operator categories above.
 */
const CABRILLO_POWER_CATEGORIES = ['', 'HIGH', 'LOW', 'QRP'] as const
const CABRILLO_ASSISTED_CATEGORIES = ['', 'NON-ASSISTED', 'ASSISTED'] as const
const CABRILLO_STATION_CATEGORIES = ['', 'SCHOOL'] as const

// Flat ARRL/RAC section list + validity set for the Field Day section picker
// (spec §6). Derived once from the grouped universe; the datalist shows every
// section (code + name + division) and any typed value is validated against
// this set so an operator can only ship a real section in the Cabrillo log.
const FD_SECTION_OPTIONS = ARRL_SECTIONS_BY_DIVISION.flatMap((d) => d.sections)
const FD_SECTION_CODES = new Set(FD_SECTION_OPTIONS.map((s) => s.code))

/** Clamp a typed zone to `0..=max`, as the STRING `update` takes (0 = not set).
 *
 *  A zone is a small closed range — CQ 1–40, ITU 1–90 — and a number outside it is not a
 *  zone the operator meant, it is a typo that would go on the air inside an exchange.
 *  `<input type="number" max>` is advisory in every browser (typing past it is allowed;
 *  only the spinner respects it), so the clamp has to be here to exist at all. */
const clampZone = (raw: string, max: number): string => {
  if (raw.trim() === '') return '0'
  const n = Math.trunc(Number(raw))
  if (!Number.isFinite(n)) return '0'
  return String(Math.min(Math.max(n, 0), max))
}

/** The last rules check's result as a line of Contest list and rules updates, or null for none:
 *  before any check, and for a file kept for the next start, which the "Update downloaded" line
 *  says while it is true (a result line would outlive the restart that applies it). A check that
 *  could not reach the server leaves no result (so an offline station sees no red line), and nor
 *  does the first of a file and signature that do not match (a check can land between a publish's
 *  two uploads); `failed` is a newer file that could not be kept on disk, and `failedInUse` one
 *  put in use that could not be kept, so it is in use only until Nexus restarts. */
function fdRulesResult(st: FdRulesStatus): string | null {
  const detail = st.lastDetail ?? ''
  switch (st.lastResult) {
    case 'current': return t('settings.fdRules.result.current')
    case 'installed': return t('settings.fdRules.result.installed')
    case 'waiting': return t('settings.fdRules.result.waiting', { detail })
    case 'refusedSignature': return t('settings.fdRules.result.refusedSignature', { detail })
    case 'refusedInvalid': return t('settings.fdRules.result.refusedInvalid', { detail })
    case 'failed': return t('settings.fdRules.result.notSaved', { detail })
    case 'failedInUse': return t('settings.fdRules.result.failedInUse', { detail })
    default: return null
  }
}

/** The years of the rules in use: "2026", or "2026–2027" when the file holds sets of two. */
function fdRulesYears(st: FdRulesStatus): string {
  const oldest = st.oldestRulesYear ?? st.rulesYear
  return oldest < st.rulesYear ? `${oldest}–${st.rulesYear}` : String(st.rulesYear)
}

/** The year the "check for updates" reminder names, or null when there is nothing to ask for: the
 *  next contest's rules are of this year, or a check (Nexus's own daily one, or the button)
 *  reached the server in the last seven days, and what it found is a line of its own. */
function fdRulesStaleYear(st: FdRulesStatus): number | null {
  const year = st.nextRulesYear ?? st.rulesYear
  const checked = Date.now() / 1000 - st.fetchedAt <= 7 * 86_400
  return year < new Date().getUTCFullYear() && !checked ? year : null
}

interface SettingsContestingTabProps {
  setClubFwBusy: React.Dispatch<React.SetStateAction<boolean>>
  setClubFwNote: React.Dispatch<React.SetStateAction<string | null>>
  setClubFw: React.Dispatch<React.SetStateAction<ClubFirewall | null | undefined>>
  updateBool: (key: FieldKey, value: boolean) => void
  setAssistLog: React.Dispatch<React.SetStateAction<AssistanceEvent[]>>
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  setFdJoinNote: React.Dispatch<React.SetStateAction<string | null>>
  setPosNameInvalid: React.Dispatch<React.SetStateAction<boolean>>
  savedRef: React.MutableRefObject<Settings | null>
  revealJoinLine: React.MutableRefObject<boolean>
  setFdJoinsSaved: React.Dispatch<React.SetStateAction<number>>
  onSaved: (() => void) | undefined
  setError: (text: string | null) => void
  fieldDay: FieldDayStatus | null | undefined
  rulesetPreview: FdRulesetDto | null
  setOverVia: React.Dispatch<React.SetStateAction<"stop" | "save">>
  setOverOffer: React.Dispatch<React.SetStateAction<ContestOverOffer | null>>
  stopTurnOff: (putBack: Partial<Settings>) => Promise<void>
  form: Settings
  fdJoinsSaved: number
  contestView: boolean
  runningEvent: string | null
  pickedEvent: string
  setContestView: React.Dispatch<React.SetStateAction<boolean>>
  openTarget: string | null
  update: (key: FieldKey, raw: string) => void
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  setPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  eventWindows: ContestWindow[] | null
  pickedContest: string
  adoptSaved: (written: Partial<Settings>) => void
  pickerOpen: boolean
  setSetupOpen: React.Dispatch<React.SetStateAction<boolean>>
  setOwnNote: React.Dispatch<React.SetStateAction<{ text: string; bad?: boolean; } | null>>
  setSetupEdit: React.Dispatch<React.SetStateAction<string | undefined>>
  ownNote: { text: string; bad?: boolean; } | null
  pickReadsSection: boolean
  locked: (key: FieldKey) => boolean
  pickSent: string[] | null
  assistLog: AssistanceEvent[]
  scpStatus: ScpStatus | null
  scpBusy: boolean
  setScpBusy: React.Dispatch<React.SetStateAction<boolean>>
  setScpStatus: React.Dispatch<React.SetStateAction<ScpStatus | null>>
  historyStatus: CallHistoryStatus | null
  historyBusy: boolean
  historyFileRef: React.RefObject<HTMLInputElement>
  setHistoryStatus: React.Dispatch<React.SetStateAction<CallHistoryStatus | null>>
  setHistoryBusy: React.Dispatch<React.SetStateAction<boolean>>
  cwProfiles: { name: string; macros: { key: string; label: string; text: string; }[]; esmRoles?: EsmRoleMap; }[]
  activeCwIdx: number
  activeCwMacros: { key: string; label: string; text: string; }[]
  esmRttySet: MacroSetId
  setEsmRttySet: React.Dispatch<React.SetStateAction<MacroSetId>>
  posNameInvalid: boolean
  clubFw: ClubFirewall | null | undefined
  clubFwBusy: boolean
  clubFwNote: string | null
  setAtStation: (key: FieldKey) => JSX.Element | null
  fdScanBusy: boolean
  setFdScanBusy: React.Dispatch<React.SetStateAction<boolean>>
  setFdScan: React.Dispatch<React.SetStateAction<FdEventBeacon[] | null>>
  fdScan: FdEventBeacon[] | null
  fdJoinNote: string | null
  joinRefusalRef: React.MutableRefObject<HTMLParagraphElement | null>
  clubLink: ClubLink | null | undefined
  joinLineRef: React.MutableRefObject<HTMLParagraphElement | null>
  fdBoard: FdScoreboardStatus | null
  fdRules: FdRulesStatus | null
  fdRulesFailed: string | null
  driving: boolean
  setFdRules: React.Dispatch<React.SetStateAction<FdRulesStatus | null>>
  fdRulesFetching: boolean
  setFdRulesFetching: React.Dispatch<React.SetStateAction<boolean>>
  setFdRulesFailed: React.Dispatch<React.SetStateAction<string | null>>
}

export function SettingsContestingTab({
  setClubFwBusy,
  setClubFwNote,
  setClubFw,
  updateBool,
  setAssistLog,
  markDirty,
  setForm,
  setFdJoinNote,
  setPosNameInvalid,
  savedRef,
  revealJoinLine,
  setFdJoinsSaved,
  onSaved,
  setError,
  fieldDay,
  rulesetPreview,
  setOverVia,
  setOverOffer,
  stopTurnOff,
  form,
  fdJoinsSaved,
  contestView,
  runningEvent,
  pickedEvent,
  setContestView,
  openTarget,
  update,
  fold,
  setPickerOpen,
  eventWindows,
  pickedContest,
  adoptSaved,
  pickerOpen,
  setSetupOpen,
  setOwnNote,
  setSetupEdit,
  ownNote,
  pickReadsSection,
  locked,
  pickSent,
  assistLog,
  scpStatus,
  scpBusy,
  setScpBusy,
  setScpStatus,
  historyStatus,
  historyBusy,
  historyFileRef,
  setHistoryStatus,
  setHistoryBusy,
  cwProfiles,
  activeCwIdx,
  activeCwMacros,
  esmRttySet,
  setEsmRttySet,
  posNameInvalid,
  clubFw,
  clubFwBusy,
  clubFwNote,
  setAtStation,
  fdScanBusy,
  setFdScanBusy,
  setFdScan,
  fdScan,
  fdJoinNote,
  joinRefusalRef,
  clubLink,
  joinLineRef,
  fdBoard,
  fdRules,
  fdRulesFailed,
  driving,
  setFdRules,
  fdRulesFetching,
  setFdRulesFetching,
  setFdRulesFailed,
}: SettingsContestingTabProps) {
  const pressClubFirewall = (action: 'allow' | 'remove') => {
    setClubFwBusy(true)
    setClubFwNote(null)
    clubFirewallPress(action)
      .then((outcome) => {
        setClubFw(outcome.status)
        setClubFwNote(clubFirewallPressLine(action, outcome))
      })
      .catch((e) => setClubFwNote(clubFirewallRefusalLine(String(e))))
      .finally(() => setClubFwBusy(false))
  }

  // Declare or end an unassisted entry: at once, by its own command rather than Save, with the form
  // field synced so a later Save cannot write the stale value back. The Unassisted entry switch and
  // the offer beside a NON-ASSISTED declaration both come here, and only on the operator's click.
  const declareUnassisted = (on: boolean) => {
    updateBool('unassistedMode', on)
    setUnassistedMode(on)
      .then(() => getAssistanceJournal().then(setAssistLog))
      .catch(() => {})
  }

  const setCwEsmRoles = (esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => {
        if (i !== idx) return p
        const { esmRoles: _was, ...rest } = p
        return esmRoles ? { ...rest, esmRoles } : rest
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  const setRttyEsmRoles = (set: MacroSetId, esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const { rttyEsmRoles, ...macros } = prev.macros
      const { [set]: _was, ...others } = rttyEsmRoles ?? {}
      const sets = esmRoles ? { ...others, [set]: esmRoles } : others
      return { ...prev, macros: Object.keys(sets).length ? { ...macros, rttyEsmRoles: sets } : macros }
    })
  }
  const setVoiceEsmRoles = (esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const { voiceEsmRoles: _was, ...rest } = prev
      return esmRoles ? { ...rest, voiceEsmRoles: esmRoles } : (rest as Settings)
    })
  }

  const joinFoundEvent = async (host: string) => {
    setFdJoinNote(null)
    try {
      const live = await getSettings()
      if (positionNameMissing(live, { ...live, fdJoinAddr: host })) {
        setFdJoinNote(t('settings.save.fdPositionName'))
        setPosNameInvalid(true)
        return
      }
      await patchSettings(() => ({ fdJoinAddr: host }))
      // Saved, so it is not an edit of this form's: a later Save leaves it to whoever holds it then.
      setForm((prev) => (prev ? { ...prev, fdJoinAddr: host } : prev))
      if (savedRef.current) savedRef.current = { ...savedRef.current, fdJoinAddr: host }
      revealJoinLine.current = true
      setFdJoinsSaved((n) => n + 1)
      onSaved?.()
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setFdJoinNote(msg || t('settings.save.failed'))
    }
  }

  // ⭐ STOP CONTEST… — the end-of-contest checklist first (ContestOverDialog.tsx), against the settings
  // the station holds now; with nothing to offer or say, the mode simply goes off. Its own save of
  // the mode and the ticked put-backs alone, through the patch seam: the form's other edits stay
  // where they are, unsaved.
  const stopContest = async () => {
    setError(null)
    const live = await getSettings().catch((e) => {
      setError(String(e))
      return null
    })
    if (!live) return
    const offer = contestOverOffer(live, fieldDay?.log?.length ?? 0, fieldDay?.event, fieldDay?.club?.queued ?? 0, {
      missing: fieldDay?.cabrilloMissing,
      choices: rulesetPreview,
    })
    if (hasOffer(offer)) {
      setOverVia('stop')
      setOverOffer(offer)
      return
    }
    await stopTurnOff({}).catch((e) => setError(String(e)))
  }

  const fdSectionInvalid =
    form.fdSection.trim() !== '' &&
    !(isFieldDay(form.fdEvent) ? ownSectionKnown(form.fdEvent, form.fdSection) : FD_SECTION_CODES.has(form.fdSection.trim().toUpperCase()))
  const fdClassUnknown = isFieldDay(form.fdEvent) && !classKnown(form.fdEvent, form.fdClass)
  // …and WHY it isn't known, when the reason is that ARRL retired it. A saved `MAR`
  // was a valid section the last time its operator ran Field Day, so "isn't a known
  // section" reads as the app being wrong rather than as something to fix. This says
  // what the section was and which codes replaced it. Renames (GTA→GH, NT→TER) are
  // migrated at settings load, so in practice this is the Maritime split.
  const fdSectionRetired = fdSectionInvalid
    ? RETIRED_SECTIONS[form.fdSection.trim().toUpperCase()]
    : undefined
  // Why club sync cannot run the picked contest at all, or null when it can — shown beside
  // the switches before anybody turns one on. The station's preview answers for the SAVED
  // pick, so it is asked only while the form's pick is the saved one.
  // The station's preview answers for the SAVED pick, so it is asked only while the form's pick
  // is the saved one.
  const previewHere = (savedRef.current?.fdEvent ?? '') === (form.fdEvent ?? '') ? rulesetPreview : null
  const clubRefusalHere = contestClubRefusal(form.fdEvent, previewHere)
  // …and why the join a found event's click saved does not run, under the list after the click.
  // The click saves the address alone, so the join runs under the SAVED contest, whatever the
  // picker holds unsaved: asked of what is saved, as the click's name rule is.
  const joinRefusalHere = fdJoinsSaved > 0 ? contestClubRefusal(savedRef.current?.fdEvent, rulesetPreview) : null
  // Whether this laptop hosts a club event, so cannot join a found one: hosting is on in this form
  // (Join event at's own rule) or in what is saved (what the backend reads: a join address saved
  // while hosting is ignored until a Save turns hosting off).
  const hostingHere = !!form.fdHostEnable || savedRef.current?.fdHostEnable === true

  // ⭐ THE EVENT VIEW: Contest, or one of the two Field Days. It is the pick itself, except while
  // "Contest" was chosen with a Field Day still picked (`contestView`): then the card asks for a
  // contest and everything below still belongs to the Field Day, the pick until a row is chosen.
  // While a contest runs the view is the pick's alone (the switch is locked).
  const onContest = !isFieldDay(form.fdEvent) || (contestView && !runningEvent)
  const noContestYet = onContest && isFieldDay(form.fdEvent)
  // A pick this form holds unsaved against the running contest (see the effect above `adoptSaved`).
  const pickAgainstRunning = runningEvent !== null && pickedEvent !== runningEvent
  const runningContest = runningEvent ? contestName(runningEvent) : ''
  const pickEvent = (id: string) => {
    setContestView(false)
    if (pickedEvent === id) return
    markDirty()
    setForm((prev) => (prev ? { ...prev, fdEvent: id } : prev))
  }
  // ⭐ THE TWO CARDS THE EVENT SWAPS: Field Day's (class, section, power) for the two Field Days,
  // Your station data for a contest. A search pick or a link to the one the Event hides draws it
  // anyway while it is the open target, with a line saying which event uses it: a place the operator
  // was sent to is always there. No setting changes either way; the hidden card's values stay.
  const fieldDayCard = isFieldDay(form.fdEvent) || targetOpens('field-day', openTarget)
  const stationCard = !isFieldDay(form.fdEvent) || targetOpens('contest-station', openTarget)

  /** The ARRL section's box: one setting (`fdSection`) and one check, in Field Day's group for the
   *  two Field Days and under Your station data for another contest that reads it. Never both. */
  const fdSectionField = (hint: string) => (
    <label className="settings-field">
      <span className="settings-label">{t('settings.fieldDay.section.label')}</span>
      <input
        className={`settings-input mono${fdSectionInvalid ? ' invalid' : ''}`}
        type="text"
        value={form.fdSection}
        list="fd-section-list"
        aria-invalid={fdSectionInvalid}
        onChange={(e) => update('fdSection', upperTyped(e.target))}
        autoComplete="off"
        spellCheck={false}
      />
      <datalist id="fd-section-list">
        {FD_SECTION_OPTIONS.map((s) => (
          <option key={s.code} value={s.code}>{`${s.name} · ${s.division}`}</option>
        ))}
      </datalist>
      {fdSectionInvalid && (
        <span className="fd-section-warn" role="alert">
          {fdSectionRetired
            ? t('settings.fieldDay.section.retired', {
                section: form.fdSection.trim().toUpperCase(),
                name: fdSectionRetired.name,
                successors: fdSectionRetired.successors.join(', '),
              })
            : t('settings.fieldDay.section.invalid', { section: form.fdSection })}
        </span>
      )}
      <span className="settings-hint">{hint}</span>
    </label>
  )

  return (
    <>
          {/* ---- Field Day ---- */}
          {(
            /* Migrated to the catalog (i18n phase 2) with the Field Day section below, and
               paired with the POTA/SOTA + Field Day surfaces so the wording matches on both
               sides. Invariant and staying here: the class/category and section placeholders
               (1D, 2O, WI), the section list itself, and the event names, which are the
               events' own (FD_EVENT_NAMES). The rest of this file is NOT migrated — see the
               guard's scope note. */
            <SettingsSection id="contest-pick" {...fold('contest-pick')}>
              <legend>{t('settings.contestPick.legend')}</legend>
              {/* ⭐ THE EVENT CARD, first on the tab and across every column of it. The event decides
                  the exchange, the dupe rule, the multiplier universe and the Cabrillo headers, and
                  which of the two cards below is drawn (Field Day's, or Your station data).

                  THE EVENT SWITCH: Contest, or one of the two Field Days, which have a setup of
                  their own. A Field Day chip is the pick (`fdEvent`). "Contest" opens the list and
                  changes nothing until a row is picked. Every other contest is chosen from that list
                  (ContestPicker.tsx: the contest setup's own pick list, so the two cannot differ).

                  ⛔ WHILE A CONTEST RUNS THE SWITCH AND THE PICKER ARE LOCKED. A pick plus a Save
                  used to end the running contest at once. Now Stop contest… ends it, and Switch
                  contest… opens the contest setup, which asks before it ends one to start another.

                  The contest NAMES are the events' own — invariant tokens, shared with the header,
                  never translated. */}
              <div className="settings-event">
              <div>
              <SettingsField as="div">
                <span className="settings-label">{t('settings.contestPick.event.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.event.aria')}>
                  <button
                    type="button"
                    className={`theme-chip${onContest ? ' active' : ''}`}
                    aria-pressed={onContest}
                    disabled={!!runningEvent}
                    onClick={() => {
                      // From a Field Day: the list opens, and the Field Day stays the pick until a row is chosen.
                      if (isFieldDay(form.fdEvent)) setContestView(true)
                      setPickerOpen(true)
                    }}
                  >
                    {t('settings.contestPick.event.contest')}
                  </button>
                  {(['arrlfd', 'wfd'] as const).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`theme-chip${!onContest && pickedEvent === id ? ' active' : ''}`}
                      aria-pressed={!onContest && pickedEvent === id}
                      disabled={!!runningEvent}
                      onClick={() => {
                        setPickerOpen(false)
                        pickEvent(id)
                      }}
                    >
                      {contestName(id)}
                    </button>
                  ))}
                </div>
                {!onContest &&
                  (() => {
                    const w = eventWindows?.find((x) => x.id === pickedEvent)
                    return w ? (
                      <span className="settings-hint mono" data-event-when>
                        {contestWhen(w, Date.now() / 1000)}
                      </span>
                    ) : null
                  })()}
                <Help k="settings.contestPick.event.hint" />
                {/* The lock, said where the switch is. */}
                {runningEvent && !pickAgainstRunning && (
                  <span className="settings-hint" data-event-locked>
                    {t('settings.contestPick.locked', { contest: runningContest })}
                  </span>
                )}
                {/* A pick made here before the contest started, never saved: Save will not switch
                    contests, and one press puts the running contest back as the pick. */}
                {pickAgainstRunning && (
                  <span className="fd-section-warn" role="status" data-event-against>
                    {t('settings.contestPick.contest.running', { pick: pickedContest, contest: runningContest })}{' '}
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => adoptSaved({ fdEvent: runningEvent ?? '' })}
                    >
                      {t('settings.contestPick.keepRunning.action', { contest: runningContest })}
                    </button>
                  </span>
                )}
              </SettingsField>

              {onContest && (
              <SettingsField as="div" data-contest-picker>
                <span className="settings-label">{t('settings.contestPick.contest.label')}</span>
                <ContestPicker
                  value={noContestYet ? '' : pickedEvent}
                  onPick={pickEvent}
                  windows={eventWindows}
                  exclude={['arrlfd', 'wfd']}
                  disabled={!!runningEvent}
                  open={pickerOpen}
                  onOpenChange={setPickerOpen}
                  onBuild={() => setSetupOpen(true)}
                />
                {noContestYet && (
                  <span className="settings-hint" role="status">
                    {t('settings.contestPick.contest.none', { event: pickedContest })}
                  </span>
                )}
                {/* Edit…, Export… and Delete for the picked one of the operator's own contests. Building
                    a new one, and importing one, are in the contest setup (Start contest…). */}
                {(() => {
                  const own = customContest(form.fdEvent)
                  return own ? (
                    <CustomContestActions
                      contest={own}
                      onEdit={() => {
                        setOwnNote(null)
                        setSetupEdit(own.def.id)
                        setSetupOpen(true)
                      }}
                      onNote={setOwnNote}
                      onDeleted={(id) => {
                        // An unsaved pick of the contest just deleted goes back to the saved pick.
                        setForm((prev) =>
                          prev && prev.fdEvent === id ? { ...prev, fdEvent: savedRef.current?.fdEvent ?? '' } : prev,
                        )
                      }}
                    />
                  ) : null
                })()}
                {ownNote && (
                  <span className={ownNote.bad ? 'fd-section-warn' : 'settings-hint'} role={ownNote.bad ? 'alert' : 'status'}>
                    {ownNote.text}
                  </span>
                )}
                <Help k="settings.contestPick.contest.hint" />
              </SettingsField>
              )}

              {/* ⭐ THE ROLE. It is READ-ONLY and comes from the live session, because a role
                  is DERIVED from where the operator is, never typed: crossing a state line
                  changes it, and a role the operator could set independently of their
                  location would let the two disagree. Both Field Day events are
                  symmetric — one unconditional role, an empty id — so there is nothing
                  to show yet, and the block says so rather than showing a blank chip. */}
              {/* With "Contest" chosen and no contest picked yet there is no contest to have a role in: the
                  block would describe the Field Day that is still the event. */}
              {!noContestYet && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestPick.role.label')}</span>
                {/* THE LIVE SESSION'S role wins when there is one — it is the role
                    contacts are actually going out under. Otherwise the preview, which
                    is what starting the contest right now would produce. The role is
                    shown in words, never its id; the exchange it sends is invariant. */}
                <span className="settings-hint">
                  {(fieldDay?.role ?? rulesetPreview?.role)
                    ? t('settings.contestPick.role.value', {
                        role: contestRoleWords(fieldDay?.role || rulesetPreview?.role || ''),
                      })
                    : t('settings.contestPick.role.symmetric')}
                </span>
                {/* ⭐ WHAT THAT ROLE SENDS. A role id names a rule; this is the thing
                    that goes on the air, and a wrong county is obvious here while it is
                    still free to fix. */}
                {!fieldDay && rulesetPreview?.exchange?.length ? (
                  <span className="settings-hint mono">
                    {rulesetPreview.exchange.join(' ')}
                  </span>
                ) : null}
                {/* …and why no session could be built, if none could — the same
                    sentence mode entry would refuse with, one tab earlier. */}
                {!fieldDay && rulesetPreview?.problem ? (
                  <span className="fd-section-warn" role="alert">
                    {rulesetPreview.problem}
                  </span>
                ) : null}
                {/* ⭐ A US or Canadian call about to send the DX exchange: a WARNING, never a
                    refusal (a US call abroad really is DX). The live session's once the
                    contest runs, else what these settings would start it with. */}
                {(() => {
                  const w = fieldDay ? fieldDay.locationWarning : rulesetPreview?.locationWarning
                  return w ? (
                    <span className="fd-section-warn" role="status">
                      {locationWarningText(w)}
                    </span>
                  ) : null
                })()}
              </div>
              )}

              </div>
              {/* ⭐ CONTEST MODE: Start contest… / Stop contest…, under the picker it starts. Not a switch
                  the form saves any more: Start opens the contest setup (ContestSetupWizard.tsx),
                  which saves the contest with the mode on and checks the engine entered it; Stop opens
                  the end-of-contest checklist. So Settings can no longer save the mode on with a
                  blank exchange and silently not start. Both take effect at once. */}
              <SettingsField as="div" data-contest-mode>
                <span className="settings-label">{t('settings.fieldDay.mode.label')}</span>
                <span className="settings-mode-row">
                  {/* The live station's state (the snapshot), not this form's copy: a contest started or
                      stopped elsewhere since Settings opened shows as it is. */}
                  <span role="status">
                    {/* Saved on with a blank Field Day class or section: not entered, and the prompt
                        below says why, so this does not say Off beside it. */}
                    {fieldDay
                      ? t('settings.fieldDay.mode.on', { contest: contestName(fieldDay.event || 'arrlfd') })
                      : form.fdActive && isFieldDay(form.fdEvent) && (!form.fdClass.trim() || !form.fdSection.trim())
                        ? t('settings.fieldDay.mode.waiting')
                        : t('settings.fieldDay.mode.off')}
                  </span>{' '}
                  {fieldDay ? (
                    <>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => void stopContest()}
                      >
                        {t('settings.fieldDay.mode.stop')}
                      </button>{' '}
                      {/* The one way to another contest while this one runs: the contest setup, which
                          names the running contest and asks for a tick before it ends it. */}
                      <button type="button" className="settings-refresh" onClick={() => setSetupOpen(true)}>
                        {t('settings.contestPick.switch.action')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="settings-refresh"
                      // "Contest" chosen and no contest picked yet: there is nothing to start.
                      disabled={noContestYet}
                      onClick={() => setSetupOpen(true)}
                    >
                      {t('settings.fieldDay.mode.start')}
                    </button>
                  )}
                </span>
                <Help k="settings.fieldDay.mode.hint" vals={{ contest: pickedContest }} />
              </SettingsField>
              </div>
            </SettingsSection>
          )}
          {/* ⭐ FIELD DAY'S OWN FIELDS, for the two Field Day events and for nothing else: class
              and section are their exchange, and the power multiplier (below) is ARRL Field Day's
              alone. A QSO party sends a county or a state, from Your station data above;
              prompting for a Field Day class there would be asking for a value nothing
              transmits. The switch serves every contest and sits in Event; the rules data has its
              own section, last on the tab. */}
          {fieldDayCard && (
          <SettingsSection id="field-day" {...fold('field-day')}>
            <legend>{t('settings.fieldDay.legend')}</legend>
            {/* Drawn for a contest only because a search or a link opened it: say whose it is. */}
            {!isFieldDay(form.fdEvent) && (
              <p className="settings-note" data-off-event>
                {t('settings.fieldDay.offEvent', { contest: pickedContest })}
              </p>
            )}
            {isFieldDay(form.fdEvent) && form.fdActive &&
              (!form.fdClass.trim() || !form.fdSection.trim()) && (
                <p className="settings-note">
                  <T k="settings.fieldDay.needExchange" tags={{ b: <strong /> }} vals={{ contest: pickedContest }} />
                </p>
              )}
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">
                  {(form.fdEvent ?? 'arrlfd') === 'wfd'
                    ? t('settings.fieldDay.category.label')
                    : t('settings.fieldDay.class.label')}
                </span>
                <input
                  className={`settings-input mono${fdClassUnknown ? ' invalid' : ''}`}
                  type="text"
                  value={form.fdClass}
                  aria-invalid={fdClassUnknown}
                  onChange={(e) => update('fdClass', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                {fdClassUnknown && (
                  <span className="fd-section-warn fd-class-warn" role="alert">
                    {t('fieldDay.class.unknown', {
                      contest: pickedContest,
                      value: form.fdClass.trim(),
                      letters: classLetters(form.fdEvent || 'arrlfd'),
                    })}
                  </span>
                )}
                <Help k={['settings.fieldDay.category.hint', 'settings.fieldDay.class.hint']}>
                  {(form.fdEvent ?? 'arrlfd') === 'wfd'
                    ? t('settings.fieldDay.category.hint')
                    : t('settings.fieldDay.class.hint')}
                </Help>
              </SettingsField>

              {!pickReadsSection && fdSectionField(t('settings.fieldDay.section.hint', { count: FD_SECTION_OPTIONS.length }))}

              {/* ARRL Field Day's power multiplier, shown for it alone: no other contest's score
                  reads it (Winter Field Day scores by its objectives), as the Contest screen's
                  scoring panel already holds. The setting itself is kept as it is. */}
              {(form.fdEvent ?? '').trim() !== 'wfd' && (
              <SettingsField as="div">
                <span className="settings-label">{t('settings.fieldDay.power.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.fieldDay.power.aria')}>
                  {([
                    { value: 5, labelKey: 'settings.fieldDay.power.qrp.label',     hintKey: 'settings.fieldDay.power.qrp.hint' },
                    { value: 2, labelKey: 'settings.fieldDay.power.hundred.label', hintKey: 'settings.fieldDay.power.hundred.hint' },
                    { value: 1, labelKey: 'settings.fieldDay.power.high.label',    hintKey: 'settings.fieldDay.power.high.hint' },
                  ] as const).map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`theme-chip${(form.fdPowerMult ?? 1) === p.value ? ' active' : ''}`}
                      aria-pressed={(form.fdPowerMult ?? 1) === p.value}
                      title={t(p.hintKey)}
                      onClick={() => {
                        markDirty()
                        setForm((prev) => prev ? { ...prev, fdPowerMult: p.value } : prev)
                      }}
                    >
                      {t(p.labelKey)}
                    </button>
                  ))}
                </div>
                <Help k="settings.fieldDay.power.hint" />
              </SettingsField>
              )}
            </div>
          </SettingsSection>
          )}
          {stationCard && (
            <SettingsSection id="contest-station" {...fold('contest-station')}>
              <legend>{t('settings.contestStation.legend')}</legend>
              {/* ⭐ THE STATION DATA A SENT EXCHANGE NEEDS (§3.4).

                  Until this block existed, `mycall`/`mygrid` plus `fdClass`/`fdSection`
                  were the whole of "where I am" — so a QSO party's in-state role, which
                  sends the operator's COUNTY, had nothing to send. The rules loader now
                  refuses any ruleset naming a sent slot whose source is not one of these
                  fields, which is what makes a contest that ships without its setting a
                  red gate rather than an operator who cannot fill their own exchange at
                  1400 on contest Saturday.

                  Every field is optional and empty by default: none of them can be
                  guessed, and a guessed exchange goes on the air. The hints say which
                  contest each one is for, because most operators will fill in one. */}
              <Help k="settings.contestStation.note" note />
              {/* Drawn for a Field Day only because a search or a link opened it: say whose it is. */}
              {isFieldDay(form.fdEvent) && (
                <p className="settings-note" data-off-event>
                  {t('settings.contestStation.offEvent', { contest: pickedContest })}
                </p>
              )}
              {/* ⭐ THE BOXES THE PICKED CONTEST SENDS COME FIRST, under its name; the rest follow, none
                  hidden (a value typed for another contest stays in reach). Which is which is the
                  engine's answer for this pick (`sentSettings`); until it is known the boxes stand
                  in their one order with no line over them. */}
              {(() => {
                const boxes: [string, ReactNode][] = [
                  ['contest_qth_county', (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestStation.county.label')}</span>
                  <input
                    disabled={locked('contestQthCounty')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestQthCounty ?? ''}
                    onChange={(e) => update('contestQthCounty', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.contestStation.county.hint" />
                </SettingsField>
                  )],
                  ['contest_qth_state', (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestStation.state.label')}</span>
                  <input
                    disabled={locked('contestQthState')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestQthState ?? ''}
                    onChange={(e) => update('contestQthState', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {/* ⚠️ The one confusion worth spending a line on: a section is not a
                      state. An operator in WNY who types WNY here sends a section into a
                      QSO party's state slot, and no validator downstream can tell. */}
                  <Help k="settings.contestStation.state.hint" />
                </SettingsField>
                  )],
                  ['contest_check', (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestStation.check.label')}</span>
                  <input
                    disabled={locked('contestCheck')}
                    className="settings-input mono"
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={form.contestCheck ?? ''}
                    onChange={(e) => update('contestCheck', normaliseTyped(e.target, (s) => s.replace(/\D/g, '')))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.contestStation.check.hint" />
                </SettingsField>
                  )],
                  ['contest_cq_zone', (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestStation.cqZone.label')}</span>
                  <input
                    disabled={locked('contestCqZone')}
                    className="settings-input mono"
                    type="number"
                    min={0}
                    max={40}
                    value={form.contestCqZone || ''}
                    onChange={(e) => update('contestCqZone', clampZone(e.target.value, 40))}
                    autoComplete="off"
                  />
                  <Help k="settings.contestStation.cqZone.hint" />
                </SettingsField>
                  )],
                  ['contest_itu_zone', (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestStation.ituZone.label')}</span>
                  <input
                    disabled={locked('contestItuZone')}
                    className="settings-input mono"
                    type="number"
                    min={0}
                    max={90}
                    value={form.contestItuZone || ''}
                    onChange={(e) => update('contestItuZone', clampZone(e.target.value, 90))}
                    autoComplete="off"
                  />
                  <Help k="settings.contestStation.ituZone.hint" />
                </SettingsField>
                  )],
                ]
                const sent = boxes.filter(([name]) => pickSent?.includes(name))
                const notSent = boxes.filter(([name]) => !pickSent?.includes(name))
                // What only a contest that uses it shows: the section, the power, an own contest's typed values.
                const sendsPower = contestSendsPower(form.fdEvent)
                const enteredSlots = customContest((form.fdEvent ?? '').trim())?.enteredSlots ?? []
                const ownShows = pickReadsSection || sendsPower || enteredSlots.length > 0
                const own = (
                  <>
                {pickReadsSection &&
                  fdSectionField(t('settings.contestStation.section.hint', { contest: pickedContest }))}

                {/* Only for a contest whose exchange sends the station's power: nothing else reads
                    it, and none of the shipped contests does (`contestSendsPower`, the station's
                    reading of the rules). A value already stored stays in the form, so a Save keeps it. */}
                {contestSendsPower(form.fdEvent) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.power.label')}</span>
                  <input
                    disabled={locked('contestPower')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestPower ?? ''}
                    onChange={(e) => update('contestPower', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">{t('settings.contestStation.power.hint')}</span>
                </label>
                )}

                {/* ⭐ WHAT AN OWN CONTEST HAS THE OPERATOR TYPE (an age, a name, text), for the picked
                    one: kept per contest in `contestEntered`, on this computer only — an exported
                    contest file never carries it. */}
                {(() => {
                  const event = (form.fdEvent ?? '').trim()
                  return enteredSlots.map((slot) => (
                    <SettingsField key={slot}>
                      <span className="settings-label">{enteredSlotLabel(event, slot)}</span>
                      <input
                        className="settings-input mono"
                        type="text"
                        data-entered={slot}
                        inputMode={slot === 'AGE' ? 'numeric' : undefined}
                        maxLength={slot === 'AGE' ? 2 : 12}
                        value={form.contestEntered?.[event]?.[slot] ?? ''}
                        onChange={(e) => {
                          const value = enteredTyped(slot, e.target)
                          markDirty()
                          setForm((prev) => {
                            if (!prev) return prev
                            const all = prev.contestEntered ?? {}
                            return { ...prev, contestEntered: { ...all, [event]: { ...(all[event] ?? {}), [slot]: value } } }
                          })
                        }}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {slot !== 'AGE' && <Help k="customContest.entered.oneWord" />}
                      <span className="settings-hint">{t('customContest.entered.settingsHint', { contest: contestName(event) })}</span>
                    </SettingsField>
                  ))
                })()}
                  </>
                )
                const row = (list: [string, ReactNode][]) => list.map(([name, box]) => <Fragment key={name}>{box}</Fragment>)
                if (!pickSent) {
                  return (
                    <div className="settings-grid">
                      {row(boxes)}
                      {own}
                    </div>
                  )
                }
                // "Used in" heads something or is not drawn: CQ WPX and WAE send RST + serial, none of these.
                return (
                  <>
                    {(sent.length > 0 || ownShows) && (
                      <>
                        <p className="settings-label settings-sent-tag" data-sent="yes">{t('settings.contestStation.used', { contest: pickedContest })}</p>
                        <div className="settings-grid" data-sent-boxes="yes">
                          {row(sent)}
                          {own}
                        </div>
                      </>
                    )}
                    {notSent.length > 0 && (
                      <>
                        <p className="settings-label settings-sent-tag" data-sent="no">{t('settings.contestStation.notUsed', { contest: pickedContest })}</p>
                        <div className="settings-grid" data-sent-boxes="no">{row(notSent)}</div>
                      </>
                    )}
                  </>
                )
              })()}
              {/* The entry's optional "RST sent" box (N1MM's Snt): off, the entry is what it always
                  was. It saves with the form, and shows only in a contest that sends a report. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestPick.rstSent.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestRstSentBox}
                    className={`toggle${form.contestRstSentBox ? ' on' : ''}`}
                    onClick={() => updateBool('contestRstSentBox', !form.contestRstSentBox)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.contestPick.rstSent.hint" />
              </SettingsField>
            </SettingsSection>
          )}
            <SettingsSection id="contest-category" {...fold('contest-category')}>
              <legend>{t('settings.contestCategory.legend')}</legend>
              {/* ⭐ CATEGORY-OPERATOR is a DECLARATION, so the operator makes it. It is
                  the header that shipped as the string literal `MULTI-OP`: every solo
                  Field Day entry Nexus exported claimed more than one operator was at
                  the station. A new session reads this; the exporter reads the session,
                  because one run of one contest under one callsign IS the entry. */}
              <SettingsField as="div">
                <span className="settings-label">{t('settings.contestPick.category.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.category.aria')}>
                  {/* The Cabrillo TOKENS are invariant — they go in the file verbatim. */}
                  {CABRILLO_OPERATOR_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`theme-chip${(form.contestCategoryOperator || 'SINGLE-OP') === c ? ' active' : ''}`}
                      aria-pressed={(form.contestCategoryOperator || 'SINGLE-OP') === c}
                      disabled={locked('contestCategoryOperator')}
                      onClick={() => update('contestCategoryOperator', c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <Help k="settings.contestPick.category.hint" />
              </SettingsField>

              {/* ⭐ The three axes Sweepstakes turns into its precedence letter. They are
                  here rather than under "Your station data" because they describe the
                  ENTRY, which is what the other Cabrillo CATEGORY-* headers describe —
                  and because leaving one blank is what refuses an SS session. */}
              {/* ⚠️ The message keys are LITERALS, not built from the field name: the
                  orphan-entry guard scans the source for `t('…')` calls, and a template
                  literal is invisible to it — six catalog entries would read as
                  translated-for-nobody. */}
              {([
                [
                  'contestCategoryPower',
                  CABRILLO_POWER_CATEGORIES,
                  t('settings.contestPick.power.label'),
                  t('settings.contestPick.power.aria'),
                ],
                [
                  'contestCategoryAssisted',
                  CABRILLO_ASSISTED_CATEGORIES,
                  t('settings.contestPick.assisted.label'),
                  t('settings.contestPick.assisted.aria'),
                ],
                [
                  'contestCategoryStation',
                  CABRILLO_STATION_CATEGORIES,
                  t('settings.contestPick.station.label'),
                  t('settings.contestPick.station.aria'),
                ],
              ] as const).map(([field, tokens, label, aria]) => (
                <div className="settings-field" key={field}>
                  <span className="settings-label">{label}</span>
                  <div className="theme-switcher" role="group" aria-label={aria}>
                    {tokens.map((c) => (
                      <button
                        key={c || 'unset'}
                        type="button"
                        className={`theme-chip${(form[field] || '') === c ? ' active' : ''}`}
                        aria-pressed={(form[field] || '') === c}
                        disabled={locked(field)}
                        onClick={() => update(field, c)}
                      >
                        {c || t('settings.contestPick.entryAxes.unset')}
                      </button>
                    ))}
                  </div>
                  {/* NON-ASSISTED is what the log declares; the Unassisted entry switch below is
                      what turns the aids off. While they disagree, one line says so and offers
                      the switch. The declaration never turns it on by itself: it is asked, not
                      inferred (`contest_category_assisted`). */}
                  {field === 'contestCategoryAssisted' && form.contestCategoryAssisted === 'NON-ASSISTED' && !form.unassistedMode && (
                    <span className="settings-hint" data-unassisted-offer>
                      {t('settings.contestPick.assisted.offer')}{' '}
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => declareUnassisted(true)}
                      >
                        {t('settings.contestPick.assisted.offer.action')}
                      </button>
                    </span>
                  )}
                </div>
              ))}
              <Help k="settings.contestPick.entryAxes.hint" />
              {/* Winter Field Day has no high-power entry: its Cabrillo takes QRP or LOW, and a
                  power left at HIGH writes no CATEGORY-POWER line rather than one it does not
                  have. Said here, beside the picker that decides it. */}
              {(form.fdEvent ?? '').trim() === 'wfd' && (
                <span className="settings-hint">{t('settings.contestPick.power.wfd')}</span>
              )}
              {/* ONE switch for every QSO-finding assistance source, with the entry's declarations
                  because it and Spotting assistance are one story: that row is what the Cabrillo
                  log says, and this switch turns off the aids that would make it untrue. It takes
                  effect IMMEDIATELY (its own command, not Save) because an operator flips it as an event starts, and
                  a switch that needed a restart mid-contest would be useless. The form field is
                  synced so a later Save cannot write the stale value back. */}
              <SettingsField>
                <span className="settings-label">{t('settings.contestCategory.unassisted.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!form.unassistedMode}
                  className={`toggle${form.unassistedMode ? ' on' : ''}`}
                  onClick={() => declareUnassisted(!form.unassistedMode)}
                  aria-label={
                    form.unassistedMode
                      ? t('settings.contestCategory.unassisted.aria.end')
                      : t('settings.contestCategory.unassisted.aria.declare')
                  }
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.contestCategory.unassisted.hint" />
              </SettingsField>
              <AssistanceNote
                unassisted={!!form.unassistedMode}
                sinceUnix={assistLog[0]?.tsUnix ?? null}
              />
              {assistLog.length > 0 && (
                <div className="assist-journal">
                  <span className="settings-label">{t('settings.contestCategory.journal.label')}</span>
                  <ul className="assist-journal-list mono">
                    {assistLog.slice(0, 8).map((e) => (
                      <li key={`${e.tsUnix}-${e.note}`}>
                        <span className="assist-journal-ts">
                          {new Date(e.tsUnix * 1000).toISOString().slice(0, 16).replace('T', ' ')}Z
                        </span>
                        <span className={`assist-journal-state${e.unassisted ? ' unassisted' : ''}`}>
                          {e.unassisted
                            ? t('settings.contestCategory.journal.unassisted')
                            : t('settings.contestCategory.journal.assisted')}
                        </span>
                        {/* The note and the source names are the engine's own words. */}
                        <span className="assist-journal-note">
                          {e.note}
                          {': '}
                          {e.sources.filter((x) => x.active).map((x) => x.name).join(', ') ||
                            t('settings.contestCategory.journal.noSources')}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Help k="settings.contestCategory.journal.hint" tags={{ code: <code /> }} />
                </div>
              )}
              {/* The address a contest log's Cabrillo EMAIL line carries. Optional, and read
                  when the log is exported rather than when a contest starts: nothing sent on
                  the air depends on it. NAME is the Station tab's operator name. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestPick.email.label')}</span>
                <input
                  disabled={locked('contestEmail')}
                  className="settings-input"
                  type="email"
                  value={form.contestEmail ?? ''}
                  onChange={(e) => update('contestEmail', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.contestPick.email.hint')}</span>
              </label>
              {/* ⭐ THE SPONSOR'S OWN ENTRY LINES. A contest whose rules declare entry classes
                  (the Illinois QSO Party, whose processing software reads the header) is
                  offered exactly those, from the rules data and never from a list kept here;
                  the names are the sponsor's own and are never translated. A saved class that
                  is not one of this contest's shows as unset, which is also what the export
                  does with it. CLUB and the extra OPERATORS are typed, and all three are read
                  when the log is exported. */}
              {rulesetPreview?.entryClasses?.length ? (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestPick.entryClass.label')}</span>
                  <select
                    disabled={locked('contestEntryClass')}
                    className="settings-input"
                    value={
                      rulesetPreview.entryClasses.includes(form.contestEntryClass ?? '')
                        ? form.contestEntryClass
                        : ''
                    }
                    onChange={(e) => update('contestEntryClass', e.target.value)}
                  >
                    <option value="">{t('settings.contestPick.entryAxes.unset')}</option>
                    {rulesetPreview.entryClasses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <Help k="settings.contestPick.entryClass.hint" />
                </SettingsField>
              ) : null}
              <SettingsField>
                <span className="settings-label">{t('settings.contestPick.club.label')}</span>
                <input
                  disabled={locked('contestClub')}
                  className="settings-input"
                  type="text"
                  value={form.contestClub ?? ''}
                  onChange={(e) => update('contestClub', e.target.value)}
                  autoComplete="off"
                />
                <Help k="settings.contestPick.club.hint" />
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.contestPick.operators.label')}</span>
                <input
                  disabled={locked('contestOperators')}
                  className="settings-input mono"
                  type="text"
                  value={form.contestOperators ?? ''}
                  onChange={(e) => update('contestOperators', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Help k="settings.contestPick.operators.hint" />
              </SettingsField>
              {/* ⭐ THE BAND CATEGORY, for a contest whose sponsor lists the bands an entry is entered
                  on: ALL, or one band for a single-band entry. A declaration, never read off the
                  log, because a single-band entrant logs every contact, other bands included. The
                  tokens are the sponsor's, from the rules data; a saved band this contest does not
                  list shows as unset, which is also what the export does with it. */}
              {rulesetPreview?.bandCategories?.length ? (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.contestPick.band.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.band.aria')}>
                    {['', ...rulesetPreview.bandCategories].map((c) => {
                      const picked = (form.contestCategoryBand ?? '').trim().toUpperCase()
                      const on = rulesetPreview.bandCategories?.find((b) => b.toUpperCase() === picked) ?? ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryBand')}
                          onClick={() => update('contestCategoryBand', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <Help k="settings.contestPick.band.hint" />
                </SettingsField>
              ) : null}
              {/* ⭐ THE REST OF WHAT A SPONSOR'S TEMPLATE DECLARES: a multi-operator entry's class,
                  an overlay, the mailing address and the soapbox. Each is offered only for a
                  contest whose sponsor writes it, from the rules data and never from a list kept
                  here, and the class only for a MULTI-OP entry, the only one it is written for.
                  The tokens are the sponsor's and are never translated; a saved one this contest
                  does not have shows as unset, which is also what the export does with it. All
                  are read when the log is exported. */}
              {(form.contestCategoryOperator ?? '') === 'MULTI-OP' &&
              rulesetPreview?.transmitterCategories?.length ? (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.contestPick.transmitter.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.transmitter.aria')}>
                    {['', ...rulesetPreview.transmitterCategories].map((c) => {
                      const picked = (form.contestCategoryTransmitter ?? '').toUpperCase()
                      const on = (rulesetPreview.transmitterCategories ?? []).includes(picked) ? picked : ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryTransmitter')}
                          onClick={() => update('contestCategoryTransmitter', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <Help k="settings.contestPick.transmitter.hint" />
                </SettingsField>
              ) : null}
              {rulesetPreview?.overlayCategories?.length ? (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.contestPick.overlay.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.overlay.aria')}>
                    {['', ...rulesetPreview.overlayCategories].map((c) => {
                      const picked = (form.contestCategoryOverlay ?? '').toUpperCase()
                      const on = (rulesetPreview.overlayCategories ?? []).includes(picked) ? picked : ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryOverlay')}
                          onClick={() => update('contestCategoryOverlay', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <Help k="settings.contestPick.overlay.hint" />
                </SettingsField>
              ) : null}
              {rulesetPreview?.addressHeaders?.length ? (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.contestPick.address.label')}</span>
                    <textarea
                      disabled={locked('contestAddress')}
                      className="settings-input le-notes"
                      rows={2}
                      value={form.contestAddress ?? ''}
                      onChange={(e) => update('contestAddress', e.target.value)}
                      autoComplete="off"
                    />
                    <span className="settings-hint">{t('settings.contestPick.address.hint')}</span>
                  </label>
                  <div className="settings-grid">
                    {([
                      ['contestAddressCity', t('settings.contestPick.address.city')],
                      ['contestAddressState', t('settings.contestPick.address.state')],
                      ['contestAddressPostalcode', t('settings.contestPick.address.postalCode')],
                      ['contestAddressCountry', t('settings.contestPick.address.country')],
                    ] as const).map(([field, label]) => (
                      <label className="settings-field" key={field}>
                        <span className="settings-label">{label}</span>
                        <input
                          disabled={locked(field)}
                          className="settings-input"
                          type="text"
                          value={form[field] ?? ''}
                          onChange={(e) => update(field, e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              {rulesetPreview?.soapbox ? (
                <SettingsField>
                  <span className="settings-label">{t('settings.contestPick.soapbox.label')}</span>
                  <textarea
                    disabled={locked('contestSoapbox')}
                    className="settings-input le-notes"
                    rows={3}
                    value={form.contestSoapbox ?? ''}
                    onChange={(e) => update('contestSoapbox', e.target.value)}
                  />
                  <Help k="settings.contestPick.soapbox.hint" />
                </SettingsField>
              ) : null}
            </SettingsSection>
            <SettingsSection id="scp-call-history" {...fold('scp-call-history')}>
              <legend>{t('settings.contestAids.legend')}</legend>
              {/* Both are help finding and copying stations, so Unassisted mode turns them off,
                  overriding these switches rather than rewriting them (`Settings::scp_active`).
                  Said here so a switch that reads ON does not look broken during that entry. */}
              {form.unassistedMode && (
                <p className="settings-note">{t('settings.contestAids.unassisted')}</p>
              )}
              <SettingsField>
                <span className="settings-label">{t('settings.contestAids.scp.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.scpEnabled !== false}
                  className={`toggle${form.scpEnabled !== false ? ' on' : ''}`}
                  onClick={() => updateBool('scpEnabled', form.scpEnabled === false)}
                  aria-label={t('settings.contestAids.scp.label')}
                >
                  <span className="toggle-knob" />
                </button>
                {/* What is downloaded, from where and when, in plain words (operator, 2026-10-08). */}
                <Help k="settings.contestAids.scp.hint" />
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.contestAids.auto.label')}</span>
                <button disabled={form.scpEnabled === false}
                  type="button"
                  role="switch"
                  aria-checked={form.scpAutoUpdate !== false}
                  className={`toggle${form.scpAutoUpdate !== false ? ' on' : ''}`}
                  onClick={() => updateBool('scpAutoUpdate', form.scpAutoUpdate === false)}
                  aria-label={t('settings.contestAids.auto.label')}
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.contestAids.auto.hint" />
              </SettingsField>
              <div className="settings-field">
                <span className="settings-hint">
                  {scpStatus && scpStatus.count > 0
                    ? t('settings.contestAids.status.held', {
                        count: scpStatus.count,
                        date: fmtUtc(scpStatus.fetchedAt),
                      })
                    : t('settings.contestAids.status.none')}
                  {scpStatus?.lastError
                    ? ` ${t('settings.contestAids.status.failed', { error: scpStatus.lastError })}`
                    : ''}
                </span>
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={scpBusy || form.scpEnabled === false || !!form.unassistedMode}
                  onClick={() => {
                    setScpBusy(true)
                    scpEnsure(true)
                      .then((s) => {
                        setScpStatus(s)
                        window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                      })
                      .catch(() => {})
                      .finally(() => setScpBusy(false))
                  }}
                >
                  {scpBusy
                    ? t('settings.contestAids.update.busy')
                    : t('settings.contestAids.update.action')}
                </button>
              </div>

              <SettingsField>
                <span className="settings-label">{t('settings.contestAids.history.fill.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.callHistoryEnabled !== false}
                  className={`toggle${form.callHistoryEnabled !== false ? ' on' : ''}`}
                  onClick={() => updateBool('callHistoryEnabled', form.callHistoryEnabled === false)}
                  aria-label={t('settings.contestAids.history.fill.label')}
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.contestAids.history.hint" />
              </SettingsField>
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestAids.history.label')}</span>
                <span className="settings-hint">
                  {historyStatus
                    ? t('settings.contestAids.history.held', {
                        file: historyStatus.fileName,
                        count: historyStatus.count,
                        contest: contestName(historyStatus.contest),
                      })
                    : t('settings.contestAids.history.none')}
                  {historyStatus && historyStatus.contest !== ((form.fdEvent ?? '').trim() || 'arrlfd')
                    ? ` ${t('settings.contestAids.history.otherContest', {
                        contest: contestName(historyStatus.contest),
                      })}`
                    : ''}
                </span>
                <span>
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={historyBusy}
                    onClick={() => historyFileRef.current?.click()}
                    title={t('settings.contestAids.history.import.title', {
                      contest: contestName(form.fdEvent?.trim()),
                    })}
                  >
                    {historyBusy
                      ? t('settings.contestAids.history.import.busy')
                      : t('settings.contestAids.history.import.action')}
                  </button>
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={historyBusy || !historyStatus}
                    onClick={() => {
                      clearCallHistory()
                        .then(() => {
                          setHistoryStatus(null)
                          window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                        })
                        .catch(() => {})
                    }}
                  >
                    {t('settings.contestAids.history.clear.action')}
                  </button>
                </span>
                {/* The TLE import's pattern: the file is read here and handed over as text, and
                    it is bound to the contest picked above at this moment. */}
                <input
                  ref={historyFileRef}
                  type="file"
                  accept=".txt,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    // The id the strip compares against: a blank picker is ARRL Field Day, as
                    // `canonical_contest` reads it (the station canonicalises it again).
                    const contest = (form.fdEvent ?? '').trim() || 'arrlfd'
                    setHistoryBusy(true)
                    f.text()
                      .then((text) => importCallHistory(text, f.name, contest))
                      .then((st) => {
                        setHistoryStatus(st)
                        window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                        pushToast(
                          t('settings.contestAids.history.import.ok', {
                            count: st.count,
                            contest: contestName(st.contest),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((err) =>
                        pushToast(
                          t('settings.contestAids.history.import.failed', {
                            error: `${err instanceof Error ? err.message : err}`,
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setHistoryBusy(false))
                  }}
                />
              </div>
            </SettingsSection>
            <SettingsSection id="contest-keys" {...fold('contest-keys')}>
              <legend>{t('settings.contestKeys.legend')}</legend>
              {/* ENTER SENDS MESSAGE — off in every cockpit until the operator turns it on here, one
                  switch per cockpit, then the steps each cockpit's set sends (the role picker). It
                  all saves with the form. */}
              <span className="settings-hint">{t('settings.contestKeys.hint')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.cw.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmCw}
                    className={`toggle${form.contestEsmCw ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmCw', !form.contestEsmCw)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.rtty.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmRtty}
                    className={`toggle${form.contestEsmRtty ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmRtty', !form.contestEsmRtty)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
              </div>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.phone.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmPhone}
                    className={`toggle${form.contestEsmPhone ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmPhone', !form.contestEsmPhone)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.contestKeys.phone.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.callOnce.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmCallOnce}
                    className={`toggle${form.contestEsmCallOnce ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmCallOnce', !form.contestEsmCallOnce)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.contestKeys.callOnce.hint" />
              </SettingsField>
              {/* CW: the ACTIVE profile's steps. A profile on the built-in sets is not the
                  operator's to map — its texts change with the contest — so it shows the
                  built-in steps and no control; Customize in Settings ▸ CW makes it theirs. */}
              <SettingsField as="div" className="settings-field cw-macro-editor">
                <span className="settings-label">
                  {t('settings.contestKeys.cw.steps.label', {
                    profile:
                      cwProfiles[activeCwIdx]?.name ||
                      t('settings.cw.macros.profiles.unnamed', { n: activeCwIdx + 1 }),
                  })}
                </span>
                {activeCwMacros.length ? (
                  <EsmRolePicker
                    cockpit="cw"
                    builtIn={cwBuiltInRoles(activeCwMacros)}
                    own={cwProfiles[activeCwIdx]?.esmRoles}
                    slots={activeCwMacros}
                    keys={MACRO_KEYS}
                    onChange={setCwEsmRoles}
                  />
                ) : (
                  <EsmRolePicker cockpit="cw" builtIn={CW_BUILT_IN_ROLES} keys={MACRO_KEYS} />
                )}
                <Help k={['settings.contestKeys.cw.steps.own', 'settings.contestKeys.cw.steps.builtIn']} stays={!activeCwMacros.length}>
                  {activeCwMacros.length
                    ? t('settings.contestKeys.cw.steps.own')
                    : t('settings.contestKeys.cw.steps.builtIn')}
                </Help>
              </SettingsField>
              <SettingsField as="div" className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.contestKeys.rtty.steps.label')}</span>
                <div className="cw-macro-row">
                  <select
                    className="settings-input"
                    aria-label={t('rtty.macroSet.aria')}
                    value={esmRttySet}
                    onChange={(e) => setEsmRttySet(macroSetId(e.target.value))}
                  >
                    <option value="everyday">{t('rtty.macroSet.everyday')}</option>
                    <option value="contest">{t('rtty.macroSet.contest')}</option>
                  </select>
                </div>
                <EsmRolePicker
                  cockpit="rtty"
                  builtIn={RTTY_SET_ROLES[esmRttySet]}
                  own={form.macros.rttyEsmRoles?.[esmRttySet]}
                  slots={resolveRttySet(form.macros.rttyProfiles, esmRttySet, t)}
                  keys={MACRO_KEYS}
                  onChange={(roles) => setRttyEsmRoles(esmRttySet, roles)}
                />
                <Help k="settings.contestKeys.rtty.steps.hint" />
              </SettingsField>
              <SettingsField as="div" className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.contestKeys.phone.steps.label')}</span>
                <EsmRolePicker
                  cockpit="phone"
                  builtIn={VOICE_SLOT_ROLES}
                  own={form.voiceEsmRoles}
                  slots={esmVoiceSlots(form.voiceMessages ?? [])}
                  keys={VOICE_KEYS}
                  onChange={setVoiceEsmRoles}
                />
                <Help k="settings.contestKeys.phone.steps.hint" />
              </SettingsField>
            </SettingsSection>
          {/* WHO'S WHO — the three identities a club event uses, side by side.
              A club site answers "who are you?" three ways and they are NOT the same
              answer: the club call goes on the air, the position is which tent you are
              sitting in, the operator is who is at the key right now and it changes when
              people swap. All three already existed as settings; nothing showed them as a
              set, which is why the position name read as a mystery box (club report,
              2026-08-30). THIS IS A VIEW, NOT NEW STATE — every row edits the same `form`
              field its other home does, so a change here saves and shows there. The
              position name MOVED here from the club-sync section below: a second control
              for the same field on the same tab would have deepened the confusion. */}
          <SettingsSection id="field-day-identity" {...fold('field-day-identity')}>
            <legend>{t('settings.fdWho.legend')}</legend>
            <Help k="settings.fdWho.note" note />
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.fdWho.call.label')}</span>
                <input
                  className="settings-input"
                  value={form.mycall}
                  onChange={(e) => update('mycall', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.fdWho.call.hint')}</span>
              </label>
              <SettingsField>
                <span className="settings-label">{t('settings.fdWho.position.label')}</span>
                <input
                  className={`settings-input${posNameInvalid ? ' invalid' : ''}`}
                  aria-invalid={posNameInvalid}
                  value={form.fdPositionName ?? ''}
                  onChange={(e) => {
                    setPosNameInvalid(false)
                    setFdJoinNote(null)
                    update('fdPositionName', e.target.value)
                  }}
                />
                <Help k="settings.fdWho.position.hint" />
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.fdWho.operator.label')}</span>
                <input
                  className="settings-input"
                  value={form.fdOperator ?? ''}
                  onChange={(e) => update('fdOperator', e.target.value)}
                  placeholder={t('settings.fdWho.operator.placeholder')}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Help k="settings.fdWho.operator.hint" />
              </SettingsField>
            </div>
          </SettingsSection>
          {/* Club sync (Nexus↔Nexus): host one event per club, every position
              streams its contacts to it over the LAN. While hosting is on, the
              port answers anyone who can reach this computer on any network it
              is on, with no join password — the toggle's copy says so — and the
              inbound surface is data-plane only (rows into the club log;
              nothing can key TX, touch CAT, or change settings). */}
          <SettingsSection id="field-day-club" {...fold('field-day-club')}>
            <legend>{t('settings.fdClub.legend')}</legend>
            {/* Club sync runs the picked contest's own rules, and the engine refuses it for a
                contest whose merged log would be wrong whoever built it
                (`Engine::club_sync_refusal`). Said here, where it is turned on. */}
            {clubRefusalHere && (
              <p className="settings-note" role="note">
                {clubSyncRefusalText(clubRefusalHere, contestName(form.fdEvent?.trim()))}
              </p>
            )}
            <SettingsField>
              <span className="settings-label">{t('settings.fdClub.host.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.fdHostEnable}
                className={`toggle${form.fdHostEnable ? ' on' : ''}`}
                onClick={() => updateBool('fdHostEnable', !form.fdHostEnable)}
                aria-label={
                  form.fdHostEnable
                    ? t('settings.fdClub.host.aria.disable')
                    : t('settings.fdClub.host.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.fdClub.host.hint')}</span>
              {/* The ports a club event needs through a firewall, said where the event is
                  switched on, on every platform. */}
              <Help k="settings.fdClub.firewall.hint" vals={{
                  host: form.fdHostPort ?? 42073,
                  search: CLUB_SEARCH_PORT,
                  board: form.fdScoreboardPort ?? 7373,
                }} />
            </SettingsField>
            {/* Windows only, and never from afar: Nexus's own three rules, through Windows'
                administrator prompt (the one Repair clock asks through), and where they stand.
                With the firewall off there is nothing to allow, and the button says so. */}
            {IS_WINDOWS && (
              <div className="settings-field" data-club-firewall="">
                {clubFw !== undefined &&
                  clubFirewallLines(clubFw).map((l) => (
                    <p
                      key={l.key}
                      className={l.alert ? 'settings-note settings-warn' : 'settings-note'}
                      role={l.alert ? 'alert' : 'status'}
                      data-club-firewall={l.key}
                    >
                      {l.text}
                    </p>
                  ))}
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={clubFwBusy || clubFw?.state === 'off'}
                  onClick={() => pressClubFirewall('allow')}
                >
                  {clubFwBusy
                    ? t('settings.fdClub.firewall.busy')
                    : clubFw?.state === 'off'
                      ? t('settings.fdClub.firewall.nothing')
                      : t('settings.fdClub.firewall.allow')}
                </button>
                {clubFw?.ours && (
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={clubFwBusy}
                    onClick={() => pressClubFirewall('remove')}
                  >
                    {t('settings.fdClub.firewall.remove')}
                  </button>
                )}
                {clubFwNote && (
                  <p className="settings-note settings-warn" role="alert" data-club-firewall="press">
                    {clubFwNote}
                  </p>
                )}
              </div>
            )}
            {form.fdHostEnable && (
              <p className="settings-note">{t('settings.fdClub.host.note')}</p>
            )}
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label" id="settings-label-fdEventName">{t('settings.fdClub.eventName.label')}</span>
                <input
                  aria-labelledby="settings-label-fdEventName"
                  className="settings-input"
                  value={form.fdEventName ?? ''}
                  onChange={(e) => update('fdEventName', e.target.value)}
                />
                <Help k="settings.fdClub.eventName.hint" />
              </SettingsField>
              <SettingsField>
                <span className="settings-label" id="settings-label-fdHostPort">{t('settings.fdClub.hostPort.label')}</span>
                <input
                  aria-labelledby="settings-label-fdHostPort"
                  className="settings-input mono"
                  type="number"
                  min={1024}
                  max={65535}
                  value={form.fdHostPort ?? 42073}
                  onChange={(e) => {
                    markDirty()
                    setForm((prev) =>
                      prev ? { ...prev, fdHostPort: Number(e.target.value) || 42073 } : prev,
                    )
                  }}
                />
                <Help k="settings.fdClub.hostPort.hint" />
              </SettingsField>
            </div>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label" id="settings-label-fdJoinAddr">{t('settings.fdClub.join.label')}</span>
                <input data-setting="fdJoinAddr"
                  aria-labelledby="settings-label-fdJoinAddr"
                  className="settings-input mono"
                  value={form.fdJoinAddr ?? ''}
                  onChange={(e) => update('fdJoinAddr', e.target.value)}
                  disabled={locked('fdJoinAddr') || (!!form.fdHostEnable)}
                />
                {setAtStation('fdJoinAddr')}
                <Help k={['settings.fdClub.join.hostingHint', 'settings.fdClub.join.hint']} stays={!!form.fdHostEnable}>
                  {form.fdHostEnable
                    ? t('settings.fdClub.join.hostingHint')
                    : t('settings.fdClub.join.hint')}
                </Help>
              </SettingsField>
            </div>
            <div className="settings-field">
              <button
                type="button"
                className="settings-test-btn"
                disabled={fdScanBusy}
                onClick={() => {
                  setFdScanBusy(true)
                  setFdJoinNote(null)
                  fdDiscoverEvents()
                    .then(setFdScan)
                    .catch(() => setFdScan([]))
                    .finally(() => setFdScanBusy(false))
                }}
              >
                {fdScanBusy
                  ? t('settings.fdClub.discover.busy')
                  : t('settings.fdClub.discover.action')}
              </button>
              {fdScan !== null && fdScan.length === 0 && !fdScanBusy && (
                <span className="settings-hint">
                  {t('settings.fdClub.discover.empty', { secs: FIND_CLUB_EVENTS_SECS })}
                </span>
              )}
              {(fdScan ?? []).map((b) => (
                <button disabled={hostingHere}
                  key={b.host}
                  type="button"
                  className="settings-test-btn"
                  onClick={() => void joinFoundEvent(b.host)}
                  title={
                    hostingHere
                      ? t('settings.fdClub.join.hostingHint')
                      : t('settings.fdClub.discover.pick.title', { host: b.host })
                  }
                >
                  {t('settings.fdClub.discover.pick.label', {
                    event: b.event || b.call,
                    host: b.host,
                  })}
                </button>
              ))}
              {/* A hosting laptop joins only its own event: why the buttons above are off. */}
              {hostingHere && (fdScan ?? []).length > 0 && (
                <span className="settings-hint">{t('settings.fdClub.join.hostingHint')}</span>
              )}
              {fdJoinNote && (
                <p className="settings-note settings-warn" role="alert" data-club-join="">
                  {fdJoinNote}
                </p>
              )}
            </div>
            {/* The section's refusal sentence again, where a click's join line would be: the
                station runs no club link for a contest it refuses (`joinRefusalHere`). */}
            {joinRefusalHere && (
              <p ref={joinRefusalRef} className="settings-note settings-warn" role="alert">
                {clubSyncRefusalText(joinRefusalHere, contestName(savedRef.current?.fdEvent?.trim()))}
              </p>
            )}
            {/* Where this laptop's club link stands, as saved (`features/clubLink.ts`): the host's
                line with the addresses to type, or this laptop's join. Said under Join event at,
                where an address is typed, and right under the list, where a found event is
                joined, so the line a click starts shows beside it; whatever the Field Day mode
                switch says. */}
            {clubLink &&
              clubLinkLines(clubLink).map((l) => (
                <p
                  key={l.key}
                  ref={l.key === 'link' ? joinLineRef : undefined}
                  className={l.alert ? 'settings-note settings-warn' : 'settings-note'}
                  role={l.alert ? 'alert' : 'status'}
                  data-club-link={l.key}
                >
                  {l.text}
                  {l.addrs?.map((a, i) => (
                    <Fragment key={a}>
                      {i > 0 ? ADDR_SEP : ' '}
                      <span className="mono">{a}</span>
                    </Fragment>
                  ))}
                  {l.code && (
                    <>
                      {' '}
                      <span className="mono">{t('fieldDay.club.code', { code: l.code })}</span>
                    </>
                  )}
                  {l.take && (
                    <>
                      {' '}
                      <ClubTakeExchange
                        take={l.take}
                        onTaken={(fdClass, fdSection) => {
                          adoptSaved({ fdClass, fdSection })
                          onSaved?.()
                        }}
                      />
                    </>
                  )}
                </p>
              ))}
            {/* The spectator scoreboard: a read-only page of the club score for
                a TV/projector on the site LAN, served by the HOST position
                (tempo_app::fd_scoreboard — GET/HEAD only; the toggle is the
                LAN opt-in, and the data is what the event already broadcasts
                on the air). */}
            <label className="settings-field">
              <span className="settings-label">{t('settings.fdBoard.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.fdScoreboard}
                className={`toggle${form.fdScoreboard ? ' on' : ''}`}
                onClick={() => updateBool('fdScoreboard', !form.fdScoreboard)}
                aria-label={
                  form.fdScoreboard
                    ? t('settings.fdBoard.aria.disable')
                    : t('settings.fdBoard.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.fdBoard.hint')}</span>
            </label>
            {form.fdScoreboard && (
              <div className="settings-grid">
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.fdBoard.port.label')}</span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.fdScoreboardPort ?? 7373}
                    onChange={(e) => {
                      markDirty()
                      setForm((prev) =>
                        prev
                          ? { ...prev, fdScoreboardPort: Number(e.target.value) || 7373 }
                          : prev,
                      )
                    }}
                  />
                  <Help k="settings.fdBoard.port.hint" />
                </SettingsField>
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.fdBoard.url.label')}</span>
                  {fdBoard?.running && fdBoard.url ? (
                    <>
                      <code className="rig-share-addr mono">{fdBoard.url}</code>
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(fdBoard.url ?? '').catch(() => {})
                        }}
                      >
                        {t('settings.fdBoard.url.copy')}
                      </button>
                    </>
                  ) : (
                    <span className="settings-hint">
                      {fdBoard?.error ?? t('settings.fdBoard.url.pending')}
                    </span>
                  )}
                  {!form.fdHostEnable && (
                    <Help k="settings.fdBoard.notHosting" stays />
                  )}
                </SettingsField>
              </div>
            )}
          </SettingsSection>
          {/* ---- Contest list and rules updates ----
              Rules data currency (fd-rules.json): the parameters behind every contest's scoring,
              windows, bonuses and sections. It was the last row of the first card, where a check of
              a data file read as part of picking a contest; it is its own section, last on the tab,
              in every contest. The status lines are one live region, and when the data was last
              checked sits beside the button.
              TWO BUILDS, AND EVERY WORD TRUE IN EACH (`fdRules.keyed`). With the rules-signing key
              the station checks a minute or two after it starts and daily, unless the switch here is
              off, and a newer signed file is put in use at once; the last check's result, from either
              path, is a line of the status region. Without the key there is no automatic check, so
              no switch: the button is the only check, and a download applies at the next start. The
              switch is the station's own (set_fd_rules_auto_check is refused from a computer driving
              it), so there it is drawn read-only and says so. */}
          <SettingsSection id="contest-rules-updates" {...fold('contest-rules-updates')}>
            <legend>{t('settings.contestRules.legend')}</legend>
            <div className="settings-field" role="status">
              <span className="settings-hint">
                {fdRules === null
                  ? t('settings.fdRules.empty')
                  : t('settings.fdRules.status', {
                      year: fdRulesYears(fdRules),
                      date: fdRules.activeGenerated.slice(0, 10),
                    })}
              </span>
              {fdRules !== null &&
                fdRules.installedGenerated !== '' &&
                fdRules.installedGenerated > fdRules.activeGenerated && (
                  <span className="settings-hint">
                    {t('settings.fdRules.pending', {
                      date: fdRules.installedGenerated.slice(0, 10),
                    })}
                  </span>
                )}
              {fdRules !== null && fdRulesStaleYear(fdRules) !== null && (
                <span className="settings-hint">
                  {t('settings.fdRules.stale', { year: fdRulesStaleYear(fdRules)! })}
                </span>
              )}
              {/* The last check's result, from the automatic check or the button. Not while a press
                  from this page has just failed (its own line says that, and this would be the
                  earlier result), and not a file kept for the next start, which the line above
                  already says while it is true. */}
              {fdRulesFailed === null && fdRules !== null && fdRulesResult(fdRules) !== null && (
                <span className={/^(refused|failed)/.test(fdRules.lastResult ?? '') ? 'settings-warn' : 'settings-hint'}
                  data-rules-result={fdRules.lastResult}>
                  {fdRulesResult(fdRules)}
                </span>
              )}
              {fdRulesFailed !== null && (
                <span className="settings-warn">{t('settings.fdRules.lastFailed', { detail: fdRulesFailed })}</span>
              )}
            </div>
            {fdRules?.keyed === true && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.fdRules.auto.label')}</span>
                  <button disabled={driving} data-setting="fdRulesAutoCheck"
                    type="button"
                    role="switch"
                    aria-checked={fdRules.autoCheck !== false}
                    className={`toggle${fdRules.autoCheck !== false ? ' on' : ''}`}
                    onClick={() => {
                      setFdRulesAutoCheck(fdRules.autoCheck === false)
                        .then(setFdRules)
                        .catch((e) => pushToast(e instanceof Error ? e.message : String(e), 'error'))
                    }}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {driving && (
                  <span className="settings-hint" data-set-at-station="fdRulesAutoCheck">{t('settings.stationOnly.hint')}</span>
                )}
                <span className="settings-hint">{t('settings.fdRules.auto.hint')}</span>
              </div>
            )}
            <SettingsField as="div">
              <div className="lotw-users-row">
                {fdRules !== null && (
                  <span className="settings-hint" data-rules-checked>
                    {/* The last time the server was reached. An attempt that could not reach it
                        records only `attemptedAt` and is said here quietly, never as a failure:
                        offline, the automatic check shows nothing. */}
                    {fdRules.fetchedAt > 0
                      ? t('settings.fdRules.checked', {
                          when: displayLocalDateTime(new Date(fdRules.fetchedAt * 1000)),
                        })
                      : (fdRules.attemptedAt ?? 0) > 0
                        ? t('settings.fdRules.neverReached')
                        : t('settings.fdRules.neverChecked')}
                  </span>
                )}
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={fdRulesFetching}
                  onClick={() => {
                    setFdRulesFetching(true)
                    fetchFdRules()
                      .then((st) => {
                        setFdRules(st)
                        setFdRulesFailed(null)
                        const pending =
                          st.installedGenerated !== '' &&
                          st.installedGenerated > st.activeGenerated
                        pushToast(
                          pending
                            ? t('settings.fdRules.update.done', {
                                date: st.installedGenerated.slice(0, 10),
                              })
                            : st.lastResult === 'installed'
                              ? t('settings.fdRules.update.installed', {
                                  date: st.activeGenerated.slice(0, 10),
                                })
                              : t('settings.fdRules.update.current', {
                                  date: st.activeGenerated.slice(0, 10),
                                }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) => {
                        const detail = e instanceof Error ? e.message : String(e)
                        setFdRulesFailed(detail)
                        pushToast(t('settings.fdRules.update.failed', { detail }), 'error')
                      })
                      .finally(() => setFdRulesFetching(false))
                  }}
                >
                  {fdRulesFetching
                    ? t('settings.fdRules.update.busy')
                    : t('settings.fdRules.update.action')}
                </button>
              </div>
              <Help k={['settings.fdRules.hintKeyed', 'settings.fdRules.hint']}>
                {fdRules?.keyed === true ? t('settings.fdRules.hintKeyed') : t('settings.fdRules.hint')}
              </Help>
            </SettingsField>
          </SettingsSection>
    </>
  )
}
