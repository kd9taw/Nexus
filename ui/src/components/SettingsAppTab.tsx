// Settings ▸ App, but for the Open Spotting Network, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { SettingsSection } from './SettingsSection'
import { confirmDialog } from '../confirm'
import type { Settings, DataFolderInfo, DataFolderLogThere } from '../types'
import { pushToast, withErrorToast } from '../toast'
import { t } from '../i18n'
import { T } from '../i18n/T'
import {
  clearDataFolder,
  exportSettingsBundle,
  getDataFolder,
  setDataFolder,
  pickDataFolder,
  isTauri,
  saveTextToDownloads,
  saveTextAs,
  setBetaUpdates,
  setLaunchAtLogin,
} from '../api'
import { SharedLogSettings } from './SharedLogSettings'
import { ThisComputerAudio } from './ThisComputerAudio'
import type { Motion } from '../useMotion'
import { withAppearance } from '../features/appearanceBackup'
import type { Appearance } from '../features/appearanceBackup'
import type { FeaturesApi } from '../useFeatures'
import { FEATURES, featureById, featureCategoryLabel } from '../features/registry'
import type { FeatureCategory, FeatureDef, FeatureId } from '../features/registry'
import { PROFILE_LIST } from '../features/profiles'
import { IS_LINUX } from '../platform'
import { AboutButton } from './AboutNexus'
import { SettingsGraphicsCard } from './SettingsGraphicsCard'
import { Help, SettingsField } from './SettingsHelp'
import { SettingsOwnLogbook, UnlessOwnLogbook } from './SettingsOwnLogbook'

/** Display order for the Features section's category groups. */
const FEATURE_CATEGORY_ORDER: FeatureCategory[] = [
  'Operate',
  'DX & Awards',
  'Propagation',
  'Contesting',
  'POTA/SOTA',
  'Logging',
  'System',
]

interface SettingsFeaturesProps {
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  savedRef: React.MutableRefObject<Settings | null>
  onSaved: (() => void) | undefined
  features: FeaturesApi
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  onRerunWizard: (() => void) | undefined
  form: Settings
}

export function SettingsFeatures({
  setForm,
  savedRef,
  onSaved,
  features,
  fold,
  cards,
  onRerunWizard,
  form,
}: SettingsFeaturesProps) {
  const toggleBetaUpdates = (on: boolean) => {
    setForm((prev) => (prev ? { ...prev, betaUpdates: on } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, betaUpdates: on }
    void withErrorToast(() => setBetaUpdates(on), t('settings.betaUpdates.failed')).then((s) => {
      if (!s) {
        // The write failed and the toast said so — put the switch back where it was, rather
        // than leave it showing a channel the backend is not on.
        setForm((prev) => (prev ? { ...prev, betaUpdates: !on } : prev))
        if (savedRef.current) savedRef.current = { ...savedRef.current, betaUpdates: !on }
        return
      }
      // Re-pulls settings into App, which is what `useSelfUpdate` reads — so the channel
      // takes effect on the next check rather than at the next launch.
      onSaved?.()
    })
  }

  // One feature row. Core features are always on and can't be switched, so they
  // show a static "always on" badge instead of a toggle — a locked switch next to
  // the real, toggleable settings just reads as broken.
  //
  // ⚠️ `f.label` and `f.oneLine` are the REGISTRY's words (`features/registry.ts`), rendered
  // and interpolated as values. They move with that registry, not with this panel.
  const featureRow = (f: FeatureDef) => {
    if (f.core) {
      return (
        <div className="settings-field" key={f.id}>
          <div className="settings-toggle">
            <span className="settings-label">{f.label}</span>
            <span className="feature-always-on">{t('settings.features.alwaysOn')}</span>
          </div>
          <span className="settings-hint">{f.oneLine}</span>
        </div>
      )
    }
    const on = features.enabled[f.id] !== false
    const depOff = f.dependsOn.find((d) => features.enabled[d] === false)
    return (
      <div className="settings-field" key={f.id}>
        <label className="settings-toggle">
          <span className="settings-label">{f.label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            className={`toggle${on ? ' on' : ''}`}
            onClick={() => features.toggle(f.id)}
            aria-label={
              on
                ? t('settings.features.toggle.aria.disable', { feature: f.label })
                : t('settings.features.toggle.aria.enable', { feature: f.label })
            }
          >
            <span className="toggle-knob" />
          </button>
        </label>
        <span className="settings-hint">
          {f.oneLine}
          {depOff &&
            ` ${t('settings.features.dependsOn', {
              feature: featureById(depOff as FeatureId)?.label ?? depOff,
            })}`}
        </span>
      </div>
    )
  }

  return (
    <>
          {/* ---- Features (modular toggles + goal profiles) ---- */}
          <SettingsSection id="features" {...fold('features')} {...cards('features')}>
            <legend>{t('settings.features.legend')}</legend>
            <div className="settings-field">
              <span className="settings-label">{t('settings.features.profile.label')}</span>
              <div
                className="theme-switcher settings-profiles"
                role="group"
                aria-label={t('settings.features.profile.aria')}
              >
                {PROFILE_LIST.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`theme-chip${features.profile === p.id ? ' active' : ''}`}
                    aria-pressed={features.profile === p.id}
                    title={p.blurb}
                    onClick={() => {
                      // Switching from a hand-tuned set discards it — confirm first.
                      void (async () => {
                        if (
                          features.profile !== 'custom' ||
                          (await confirmDialog({
                            // `p.label` is the profiles registry's word, interpolated as a value.
                            title: t('settings.features.profile.confirm.title', {
                              profile: p.label,
                            }),
                            body: t('settings.features.profile.confirm.body'),
                            confirmLabel: t('settings.features.profile.confirm.action'),
                            danger: true,
                          }))
                        ) {
                          features.applyProfile(p.id)
                        }
                      })()
                    }}
                  >
                    {p.label}
                  </button>
                ))}
                {features.profile === 'custom' && (
                  <span
                    className="theme-chip active"
                    aria-disabled="true"
                    title={t('settings.features.profile.custom.title')}
                  >
                    {t('settings.features.profile.custom.label')}
                  </span>
                )}
              </div>
              <span className="settings-hint">
                {features.profile === 'custom'
                  ? t('settings.features.profile.hint.custom')
                  : t('settings.features.profile.hint.preset')}
                {onRerunWizard && (
                  <>
                    {' '}
                    <button type="button" className="settings-linkbtn" onClick={onRerunWizard}>
                      {t('settings.features.rerunWizard')}
                    </button>
                  </>
                )}
              </span>
            </div>

            {/* Core spine first, as a locked group (spec §4.4). */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.features.core.title')}</span>
              <div className="settings-grid">{FEATURES.filter((f) => f.core).map(featureRow)}</div>
            </div>

            {/* Optional features, grouped by category. Field Day is NOT a plain feature
                toggle: what the Contest screen reveals is driven by the Contest mode switch
                (settings.fdActive), and that switch lives on the Contest screen and on the
                Contesting tab only, so it has no row here — and a category with no row left
                (Contesting) shows no group. */}
            {FEATURE_CATEGORY_ORDER.map((cat) => {
              // A `hidden` feature (Mail, hidden until it works: useFeatures) has no switch either,
              // unless this launch was started with NEXUS_MAIL_DEV=1.
              const inCat = FEATURES.filter(
                (f) => f.category === cat && !f.core && f.id !== 'fieldDay' && (!f.hidden || features.mailDev),
              )
              if (inCat.length === 0) return null
              return (
                <div className="settings-featgroup" key={cat}>
                  {/* ⚠️ The category is the REGISTRY's own vocabulary (`FeatureCategory` in
                      `features/registry.ts`). The union value is the group KEY; the word on
                      screen resolves through the registry, beside every feature label. */}
                  <span className="settings-featgroup-title">{featureCategoryLabel(cat)}</span>
                  <div className="settings-grid">
                    {inCat.map(featureRow)}
                  </div>
                </div>
              )
            })}
          </SettingsSection>
          {/* ---- App updates: the beta (pre-release) channel opt-in ---- */}
          <SettingsSection id="app-updates" {...fold('app-updates')}>
            <legend>{t('settings.betaUpdates.legend')}</legend>
            <SettingsField>
              <span className="settings-label">{t('settings.betaUpdates.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.betaUpdates}
                className={`toggle${form.betaUpdates ? ' on' : ''}`}
                onClick={() => toggleBetaUpdates(!form.betaUpdates)}
                aria-label={
                  form.betaUpdates
                    ? t('settings.betaUpdates.aria.disable')
                    : t('settings.betaUpdates.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <Help k="settings.betaUpdates.hint" />
            </SettingsField>
          </SettingsSection>
          <SettingsSection id="about-nexus" {...fold('about-nexus')}>
            <legend>{t('about.title')}</legend>
            <div className="settings-field">
              <div><AboutButton className="settings-linkbtn" /></div>
              <span className="settings-hint">{t('about.settings.hint')}</span>
            </div>
          </SettingsSection>
    </>
  )
}

interface SettingsThisComputerProps {
  dataFolderPath: string
  setDataFolderNote: React.Dispatch<React.SetStateAction<string | null>>
  setDataFolderInfo: React.Dispatch<React.SetStateAction<DataFolderInfo | null>>
  setDataFolderPath: React.Dispatch<React.SetStateAction<string>>
  setLaunchAtLoginError: React.Dispatch<React.SetStateAction<string | null>>
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  savedRef: React.MutableRefObject<Settings | null>
  onSaved: (() => void) | undefined
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  launchAtLoginError: string | null
  driving: boolean
  onMotionChange: ((m: Motion) => void) | undefined
  motion: Motion
  dataFolder: DataFolderInfo | null
  dataFolderNote: string | null
  inTheWay: { folder: string; log: DataFolderLogThere } | null
  setInTheWay: React.Dispatch<React.SetStateAction<{ folder: string; log: DataFolderLogThere } | null>>
  appearanceNow: () => Partial<Appearance>
  backupFileRef: React.MutableRefObject<HTMLInputElement | null>
  onRestoreBackup: (e: React.ChangeEvent<HTMLInputElement>) => Promise<void>
  handleResetConfig: () => Promise<void>
}

export function SettingsThisComputer({
  dataFolderPath,
  setDataFolderNote,
  setDataFolderInfo,
  setDataFolderPath,
  setLaunchAtLoginError,
  setForm,
  savedRef,
  onSaved,
  fold,
  form,
  launchAtLoginError,
  driving,
  onMotionChange,
  motion,
  dataFolder,
  dataFolderNote,
  inTheWay,
  setInTheWay,
  appearanceNow,
  backupFileRef,
  onRestoreBackup,
  handleResetConfig,
}: SettingsThisComputerProps) {
  const chooseDataFolder = async (copy: boolean) => {
    const target = dataFolderPath.trim()
    if (!target) return
    await withErrorToast(async () => {
      const report = await setDataFolder(target, copy)
      setInTheWay(report.there ? { folder: target, log: report.there } : null)
      if (report.there) return setDataFolderNote(null)
      setDataFolderNote(
        copy
          ? t('settings.dataFolder.copied', { files: report.files, bytes: report.bytes })
          : t('settings.dataFolder.chosen'),
      )
      setDataFolderInfo(await getDataFolder())
    }, t('settings.dataFolder.failed'))
  }
  // Browse fills the field in; it does not adopt anything. Typing or pasting a path stays the
  // other way in and is not a fallback — a UNC or a network share an OS picker will not reach
  // is exactly the case the field is there for.
  const browseDataFolder = async () => {
    await withErrorToast(async () => {
      const picked = await pickDataFolder()
      // Cancel is a null, not an error: leave whatever was typed exactly as it was.
      if (picked) setDataFolderPath(picked)
    }, t('settings.dataFolder.browse.failed'))
  }

  const toggleLaunchAtLogin = (on: boolean) => {
    setLaunchAtLoginError(null)
    void setLaunchAtLogin(on).then(
      () => {
        setForm((prev) => (prev ? { ...prev, launchAtLogin: on } : prev))
        if (savedRef.current) savedRef.current = { ...savedRef.current, launchAtLogin: on }
        onSaved?.()
      },
      () => setLaunchAtLoginError(t('settings.launchAtLogin.unsupported')),
    )
  }

  return (
    <>
          {/* ---- Start at sign-in: launch Nexus when the operator signs in to this computer ---- */}
          <SettingsSection id="start-at-sign-in" {...fold('start-at-sign-in')}>
            <legend>{t('settings.launchAtLogin.legend')}</legend>
            <label className="settings-field">
              <span className="settings-label">{t('settings.launchAtLogin.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.launchAtLogin}
                className={`toggle${form.launchAtLogin ? ' on' : ''}`}
                onClick={() => toggleLaunchAtLogin(!form.launchAtLogin)}
                aria-label={
                  form.launchAtLogin
                    ? t('settings.launchAtLogin.aria.disable')
                    : t('settings.launchAtLogin.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.launchAtLogin.hint')}</span>
            </label>
            {launchAtLoginError && <p className="settings-note" role="alert">{launchAtLoginError}</p>}
          </SettingsSection>
          {/* ---- This computer: what belongs to the computer the operator sits at while it drives a
              station over this network (client mode), kept here and never sent to the station. Its
              Audio is the headset the station's audio plays on and the microphone. ---- */}
          {driving && (
          <SettingsSection id="this-computer" {...fold('this-computer')}>
            <legend>{t('settings.thisComputer.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.thisComputer.audio.title')}</span>
              <ThisComputerAudio />
            </div>
          </SettingsSection>
          )}
          {/* ---- Performance: Motion ----
              `useMotion` (App owns it) had no control in Settings before this: Reduce was reachable
              only through the computer's own reduce-motion setting. Per machine, like the theme. */}
          {onMotionChange && (
          <SettingsSection id="performance" {...fold('performance')}>
            <legend>{t('settings.performance.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <SettingsField as="div">
                <span className="settings-label">{t('settings.performance.motion.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.performance.motion.label')}
                >
                  <button
                    type="button"
                    className={`theme-chip${motion === 'system' ? ' active' : ''}`}
                    aria-pressed={motion === 'system'}
                    onClick={() => onMotionChange('system')}
                  >
                    {t('settings.performance.motion.system')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${motion === 'reduce' ? ' active' : ''}`}
                    aria-pressed={motion === 'reduce'}
                    onClick={() => onMotionChange('reduce')}
                  >
                    {t('settings.performance.motion.reduce')}
                  </button>
                </div>
                <Help k="settings.performance.motion.hint" />
              </SettingsField>
              {/* #670: how the window is drawn, from the next start. Linux's desktop app only:
                  Windows and macOS draw with the graphics card already, and a browser has no
                  start of its own to change. */}
              {IS_LINUX && isTauri() && <SettingsGraphicsCard />}
            </div>
          </SettingsSection>
          )}
            <SettingsSection id="data-folder" {...fold('data-folder')}>
              <legend>{t('settings.dataFolder.legend')}</legend>
              {/* The warning first: a synced folder is the reason most operators come here, and it
                  is also the one way to lose contacts — two machines writing one log.adi through
                  Dropbox/OneDrive resolve as a conflicted copy, not a merge. */}
              <p className="settings-note">{t('settings.dataFolder.note')}</p>
              <SettingsOwnLogbook />
              <div className="settings-field">
                <span className="settings-label">{t('settings.dataFolder.current.label')}</span>
                <span className="settings-input mono" role="status">{dataFolder?.current ?? '—'}</span>
                <span className="settings-hint">
                  {/* `source` is about the station's folder, which is not the one in use here. */}
                  <UnlessOwnLogbook instead={t('settings.dataFolder.source.own')}>
                    {dataFolder?.source === 'env'
                      ? t('settings.dataFolder.source.env')
                      : dataFolder?.source === 'chosen'
                        ? t('settings.dataFolder.source.chosen')
                        : t('settings.dataFolder.source.default')}
                  </UnlessOwnLogbook>
                </span>
                {/* One choice for every window of the station, so a window with a profile of its own
                    reads it and cannot change it. NEXUS_DATA_DIR says so on the line above. */}
                {dataFolder?.locked === 'profile' && (
                  <span className="settings-hint" role="status">
                    {t('settings.dataFolder.locked.profile')}
                  </span>
                )}
                {dataFolder?.chosen && dataFolder.chosen !== dataFolder.current && (
                  <span className="settings-hint" role="status">
                    {t('settings.dataFolder.pending', { path: dataFolder.chosen })}
                  </span>
                )}
                {/* C8 — the folder IN USE, which NEXUS_DATA_DIR and a hand-edited data-dir.json
                    both reach without passing the refusal below. Nexus will not relocate it by
                    itself: the log is in there, and opening the default folder instead would look
                    like the contacts had gone. So it says so, every time Settings is opened. */}
                {dataFolder?.network && (
                  <span className="settings-warn" role="status">
                    {t('settings.dataFolder.onNetwork')}
                  </span>
                )}
                {dataFolder?.syncSuspected && (
                  <span className="settings-warn" role="status">
                    {t('settings.dataFolder.onSync')}
                  </span>
                )}
              </div>
              {!dataFolder?.locked && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.dataFolder.path.label')}</span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      value={dataFolderPath}
                      onChange={(e) => setDataFolderPath(e.target.value)}
                      placeholder={dataFolder?.default ?? ''}
                      aria-label={t('settings.dataFolder.path.label')}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {/* Desktop only: the picker is an OS dialog, so there is nothing to open in a
                        browser. Hidden rather than disabled — a dead button reads as a fault, and
                        the field beside it still takes a typed path. */}
                    {isTauri() && (
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => void browseDataFolder()}
                        title={t('settings.dataFolder.browse.title')}
                      >
                        {t('settings.dataFolder.browse')}
                      </button>
                    )}
                  </div>
                  <div className="rig-share-row">
                    <button
                      type="button"
                      className="settings-linkbtn"
                      disabled={!dataFolderPath.trim()}
                      onClick={() => void chooseDataFolder(false)}
                      title={t('settings.dataFolder.use.title')}
                    >
                      {t('settings.dataFolder.use')}
                    </button>
                    <button
                      type="button"
                      className="settings-linkbtn"
                      disabled={!dataFolderPath.trim()}
                      onClick={() => void chooseDataFolder(true)}
                      title={t('settings.dataFolder.copy.title')}
                    >
                      {t('settings.dataFolder.copy')}
                    </button>
                    <button
                      type="button"
                      className="settings-linkbtn"
                      onClick={() =>
                        void withErrorToast(async () => {
                          await clearDataFolder()
                          setDataFolderNote(t('settings.dataFolder.chosen'))
                          setDataFolderInfo(await getDataFolder())
                        }, t('settings.dataFolder.failed'))
                      }
                      title={t('settings.dataFolder.reset.title')}
                    >
                      {t('settings.dataFolder.reset')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.dataFolder.restart')}</span>
                  {dataFolderNote && (
                    <span className="settings-hint" role="status">{dataFolderNote}</span>
                  )}
                  {inTheWay && inTheWay.folder === dataFolderPath.trim() && (
                    <div className="settings-warn" role="alert">
                      {inTheWay.log.what === 'contacts' ? (
                        <>
                          <p>{t('settings.dataFolder.there.contacts', { count: inTheWay.log.contacts })}</p>
                          <p>{t('settings.dataFolder.there.both', { file: dataFolder?.current ?? '' })}</p>
                          <button
                            type="button"
                            className="settings-linkbtn"
                            onClick={() => void chooseDataFolder(false)}
                          >
                            {t('settings.dataFolder.there.use')}
                          </button>
                        </>
                      ) : (
                        <p>
                          {inTheWay.log.what === 'unreadable'
                            ? t('settings.dataFolder.there.unreadable')
                            : inTheWay.log.what === 'inUse'
                              ? t('settings.dataFolder.there.inUse', { use: t('settings.dataFolder.use') })
                              : inTheWay.log.what === 'cutOff'
                                ? t('settings.dataFolder.there.cutOff')
                                : t('settings.dataFolder.there.remains')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </SettingsSection>
            <SettingsSection id="shared-log" {...fold('shared-log')}>
              <legend>{t('settings.sharedLog.legend')}</legend>
              <SharedLogSettings />
            </SettingsSection>
            <SettingsSection id="configurations" {...fold('configurations')}>
              <legend>{t('settings.configurations.legend')}</legend>
              <Help k="settings.configurations.note" tags={{ em: <em /> }} note />
              {/* Back up / restore the whole station (#28 item 4). MOVED here from Radio →
                  Transmit limits & sharing, unchanged: same handlers, same catalog keys, same
                  markup. Backing up a whole station has nothing to do with transmit limits, and
                  that mismatch is why operators did not find it — the registry's own comment on
                  that section already said so. */}
              <SettingsField as="div">
                <span className="settings-label">{t('settings.transmit.backup.label')}</span>
                <div className="rig-share-row">
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() =>
                      withErrorToast(async () => {
                        // The station's bundle, with the look on screen added beside it.
                        const text = withAppearance(await exportSettingsBundle(), appearanceNow())
                        const stamp = new Date().toISOString().slice(0, 10)
                        // The FILE NAME is invariant (batch 8): a translated word in it would
                        // reduce a non-Latin locale's backup to `nexus-settings-.json`.
                        const path = await saveTextToDownloads(`nexus-settings-${stamp}.json`, text)
                        pushToast(t('settings.transmit.backup.done', { path }), 'success')
                      }, t('settings.transmit.backup.failed'))
                    }
                    title={t('settings.transmit.backup.title')}
                  >
                    {t('settings.transmit.backup.action')}
                  </button>
                  {/* #306: the same file, in a folder the operator picks. The dialog opens in
                      Downloads with the dated name filled in; cancelling saves nothing. */}
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() =>
                      withErrorToast(async () => {
                        const text = withAppearance(await exportSettingsBundle(), appearanceNow())
                        const stamp = new Date().toISOString().slice(0, 10)
                        const path = await saveTextAs(`nexus-settings-${stamp}.json`, text)
                        if (path) pushToast(t('settings.transmit.backup.done', { path }), 'success')
                      }, t('settings.transmit.backup.failed'))
                    }
                    title={t('settings.transmit.backup.saveAs.title')}
                  >
                    {t('settings.transmit.backup.saveAs')}
                  </button>
                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={onRestoreBackup}
                  />
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() => backupFileRef.current?.click()}
                    title={t('settings.transmit.restore.title')}
                  >
                    {t('settings.transmit.restore.action')}
                  </button>
                </div>
                <span className="settings-hint">
                  <T k="settings.transmit.backup.hint" tags={{ b: <strong /> }} />
                </span>
                <Help k="settings.transmit.backup.appearance" />
              </SettingsField>

                {/* Start over. Deliberately the LAST thing in this tab: an operator who arrives
                    here wanting a clean slate reads the backup affordance on the way past. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.configurations.reset.label')}</span>
                <div className="rig-share-row">
                  <button
                    type="button"
                    className="settings-linkbtn danger"
                    onClick={handleResetConfig}
                    title={t('settings.configurations.reset.title')}
                  >
                    {t('settings.configurations.reset.action')}
                  </button>
                </div>
                <span className="settings-hint">
                  <T k="settings.configurations.reset.hint" tags={{ b: <strong /> }} />
                </span>
              </div>
            </SettingsSection>
    </>
  )
}
