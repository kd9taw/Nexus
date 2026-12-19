// Settings ▸ Appearance, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { isTauri } from '../api'
import type { ConnectWebStatus } from '../api'
import type { Settings } from '../types'
import { setLocale, t } from '../i18n'
import { LOCALE_NATIVE_NAME, localeChoices } from '../i18n/useLocale'
import { LocaleBetaNote } from './LocaleBetaNote'
import type { FieldKey } from './settingsPanelShared'
import { SettingsStreetMaps } from './SettingsStreetMaps'
import { ThemeSwitcher } from './ThemeSwitcher'
import { SettingsLooks } from './SettingsLooks'
import { PalettePicker } from './PalettePicker'
import { SettingsColours } from './SettingsColours'
import { SettingsHighlights } from './SettingsHighlights'
import type { PaletteRoleId, PaletteSelection } from '../features/paletteRoles'
import { MAIN_HOLD_WIDTH, SCALE_STEPS, autoFloor } from '../useScale'
import type { FitRule, Scale, ScaleMode } from '../useScale'
import type { Density } from '../useDensity'
import type { TextSize } from '../useTextSize'
import type { Theme, ThemeChoice } from '../useTheme'
import type { SkinId } from '../features/skins'
import type { NightChoice } from '../useNight'
import { FT_PALETTE_SCOPE } from '../waterfallPalette'
import { SettingsLayoutRow } from './SettingsLayoutRow'
import { setTxMeterStyle } from '../txMeterStyle'
import type { TxMeterStyle } from '../txMeterStyle'
import { SCALE_DIGITS_STEPS, asScaleDigitsPct } from '../features/scaleDigits'
import { SettingsDateFormat } from './SettingsDateFormat'
import type { Layout } from '../features/layout'

interface SettingsAppearanceTabProps {
  winW: number
  windowFit: Scale
  scaleShrink: boolean
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  onFieldModeChange: ((on: boolean) => void) | undefined
  onNightChange: ((c: NightChoice) => void) | undefined
  onHighContrastChange: ((on: boolean) => void) | undefined
  onTextSizeChange: ((s: TextSize) => void) | undefined
  textSize: TextSize | undefined
  fieldMode: boolean
  night: NightChoice
  highContrast: boolean
  density: Density
  onDensityChange: (d: Density) => void
  locale: string
  form: Settings
  update: (key: FieldKey, raw: string) => void
  scaleMode: ScaleMode
  onScaleModeChange: (m: ScaleMode) => void
  scale: Scale
  floorCeil: Scale
  scaleCap: Scale
  onScaleCapChange: (c: Scale) => void
  MAX_STEP: Scale
  onScaleShrinkChange: ((on: boolean) => void) | undefined
  scaleFitRule: FitRule | undefined
  onScaleFitRuleChange: ((r: FitRule) => void) | undefined
  layout: Layout
  updateNum: (key: FieldKey, value: number) => void
  onLocalClockChange: ((on: boolean) => void) | undefined
  localClock: boolean
  txMeterStyle: TxMeterStyle
  onResetLayout: () => void
  theme: ThemeChoice | undefined
  onThemeChange: ((t: ThemeChoice) => void) | undefined
  skin: SkinId | null
  onSkinChange: ((id: SkinId | null) => void) | undefined
  nightGridKnown: boolean
  palette: PaletteSelection | undefined
  onPaletteChange: ((role: PaletteRoleId, presetId: string) => void) | undefined
  paintedTheme: Theme | undefined
  logbookGlobe: boolean
  setLogbookGlobe: (shown: boolean) => void
  reopenWindows: boolean
  setReopenWindows: (on: boolean) => void
  updateBool: (key: FieldKey, value: boolean) => void
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  connectWeb: ConnectWebStatus | null
}

export function SettingsAppearanceTab({
  winW,
  windowFit,
  scaleShrink,
  fold,
  onFieldModeChange,
  onNightChange,
  onHighContrastChange,
  onTextSizeChange,
  textSize,
  fieldMode,
  night,
  highContrast,
  density,
  onDensityChange,
  locale,
  form,
  update,
  scaleMode,
  onScaleModeChange,
  scale,
  floorCeil,
  scaleCap,
  onScaleCapChange,
  MAX_STEP,
  onScaleShrinkChange,
  scaleFitRule,
  onScaleFitRuleChange,
  layout,
  updateNum,
  onLocalClockChange,
  localClock,
  txMeterStyle,
  onResetLayout,
  theme,
  onThemeChange,
  skin,
  onSkinChange,
  nightGridKnown,
  palette,
  onPaletteChange,
  paintedTheme,
  logbookGlobe,
  setLogbookGlobe,
  reopenWindows,
  setReopenWindows,
  updateBool,
  markDirty,
  setForm,
  connectWeb,
}: SettingsAppearanceTabProps) {
  const narrow = winW < MAIN_HOLD_WIDTH
  const autoCeil = autoFloor(windowFit, true, scaleShrink, winW)

  // Read LIVE, not at module load: the catalogs are installed during startup, after this
  // module is imported (see localeChoices).
  const languages = localeChoices()

  return (
    <>
          {/* ---- Workspace (UI-only prefs, applied live like the theme) ---- */}
          <fieldset className="settings-section" id="settings-workspace" {...fold('workspace')}>
            <legend>{t('settings.workspace.legend')}</legend>
            {/* THE LAYOUT, Full or Simple, above the looks (components/SettingsLayoutRow): the main window's own
                choice, so it is offered where this panel is the main window's (the looks' own condition). */}
            {onFieldModeChange && <SettingsLayoutRow />}
            {/* THE ONE-TAP LOOKS, first on the tab and the full width of it: each look is a set of
                the rows below and in Theme (features/looks.ts), named by reading them back. Offered
                only when the host wires all five settings a look sets. Read-only on the Remote,
                because a look writes Text size and Density, which are read-only there. */}
            {onFieldModeChange && onNightChange && onHighContrastChange && onTextSizeChange && textSize && (
              <SettingsLooks
                now={{ fieldMode, night, highContrast, textSize, density }}
                set={{
                  setFieldMode: onFieldModeChange,
                  setNight: onNightChange,
                  setHighContrast: onHighContrastChange,
                  setTextSize: onTextSizeChange,
                  setDensity: onDensityChange,
                }}
              />
            )}
            <div className="settings-grid">
              {/* LANGUAGE. Rendered only when a second catalog is actually installed — a picker
                  offering one language is a control that cannot do anything, and this app's
                  premise is that a setting exists because it changes something. It appears the
                  day a translation ships and not before. The native name is what a picker shows
                  (an operator looking for German is looking for "Deutsch"), with the tag beside
                  it for the ones that share a word. */}
              {languages.length > 1 && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.language.label')}</span>
                  <select
                    className="settings-input"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    aria-label={t('settings.workspace.language.label')}
                  >
                    {languages.map((l) => (
                      <option key={l} value={l}>
                        {LOCALE_NATIVE_NAME[l] ?? l}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">{t('settings.workspace.language.hint')}</span>
                  <LocaleBetaNote className="settings-hint" />
                </div>
              )}
              <SettingsDateFormat value={form.dateFormat} onChange={(v) => update('dateFormat', v)} />
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.scale.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.scale.mode.aria')}
                >
                  <button
                    type="button"
                    className={`theme-chip${scaleMode === 'auto' ? ' active' : ''}`}
                    aria-pressed={scaleMode === 'auto'}
                    onClick={() => onScaleModeChange('auto')}
                  >
                    {t('settings.workspace.scale.auto')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${scaleMode !== 'auto' ? ' active' : ''}`}
                    aria-pressed={scaleMode !== 'auto'}
                    onClick={() => onScaleModeChange(scale)}
                  >
                    {t('settings.workspace.scale.manual')}
                  </button>
                </div>
                {scaleMode === 'auto' ? (
                  <>
                    <span className="settings-hint">
                      {t('settings.workspace.scale.cap.label')}
                    </span>
                    <div
                      className="theme-switcher"
                      role="group"
                      aria-label={t('settings.workspace.scale.cap.aria')}
                    >
                      {SCALE_STEPS.filter((s) => s >= 100).map((s) => {
                        // Disable chips this window can't reach: Auto never upscales
                        // past the fit, so every chip > autoCeil yields the SAME scale
                        // (the operator's "150 == 175" — a dead option). Re-enables
                        // when the window/monitor grows.
                        // Above the comfort-floor ceiling says that reason instead.
                        const overFloor = s > floorCeil
                        const unreachable = overFloor || s > autoCeil
                        return (
                          <button
                            key={s}
                            type="button"
                            className={`theme-chip${scaleCap === s ? ' active' : ''}`}
                            aria-pressed={scaleCap === s}
                            disabled={unreachable}
                            title={
                              overFloor
                                ? t('settings.workspace.scale.overFloor', { max: floorCeil })
                                : unreachable
                                  ? t('settings.workspace.scale.cap.unreachable', {
                                      fits: autoCeil,
                                      wanted: s,
                                    })
                                  : undefined
                            }
                            onClick={() => onScaleCapChange(s)}
                          >
                            {s}%
                          </button>
                        )
                      })}
                    </div>
                    {/* WHOLE messages, not one opening plus a tail: the second sentence
                        is a different answer in each case, and a sentence assembled from two
                        keys cannot be reordered by a translator who needs to. Shrink to fit off
                        has its own message, because Auto then never shrinks to fit. */}
                    <span className="settings-hint">
                      {!scaleShrink
                        ? t('settings.workspace.scale.auto.hint.noShrink', { scale, fits: autoCeil })
                        : autoCeil < 100
                          ? t('settings.workspace.scale.auto.hint.tooSmall', {
                              scale,
                              fits: autoCeil,
                            })
                          : autoCeil < MAX_STEP
                            ? t('settings.workspace.scale.auto.hint.limited', {
                                scale,
                                fits: autoCeil,
                              })
                            : t('settings.workspace.scale.auto.hint.full', { scale })}
                    </span>
                    {/* Shrink to fit: off (the default) holds Auto at 100 % or more from 1280 px
                        wide and lays the window out for its own size; on brings back the old fit,
                        which shrinks the whole UI to fit at any width. A hint label, like the cap's, so the row keeps
                        one settings-label. */}
                    {onScaleShrinkChange && (
                      <>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.shrink.label')}
                        </span>
                        <div
                          className="theme-switcher"
                          role="group"
                          aria-label={t('settings.workspace.scale.shrink.label')}
                        >
                          {(
                            [
                              [false, t('settings.workspace.scale.shrink.off')],
                              [true, t('settings.workspace.scale.shrink.on')],
                            ] as const
                          ).map(([on, label]) => (
                            <button
                              key={String(on)}
                              type="button"
                              className={`theme-chip${scaleShrink === on ? ' active' : ''}`}
                              aria-pressed={scaleShrink === on}
                              onClick={() => onScaleShrinkChange(on)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.shrink.hint')}
                        </span>
                      </>
                    )}
                    {/* The answer to the scaled-display prompt (useScaleFitNotice.ts), which asks
                        once: here it is seen and changed afterwards, applied live by useScale.
                        Under Auto, while the rule is live: with Shrink to fit on, or in a window
                        under 1280 wide, where Auto shrinks either way. A pinned scale is never
                        touched by it, and from 1280 wide with the shrink off both rules give 100 %. Its label
                        is a hint, like the cap's, so the row keeps one settings-label. */}
                    {(scaleShrink || narrow) && scaleFitRule && onScaleFitRuleChange && (
                      <>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.fit.label')}
                        </span>
                        <div
                          className="theme-switcher"
                          role="group"
                          aria-label={t('settings.workspace.scale.fit.aria')}
                        >
                          {(
                            [
                              ['scaled', t('settings.workspace.scale.fit.auto')],
                              ['classic', t('settings.workspace.scale.fit.off')],
                            ] as const
                          ).map(([rule, label]) => (
                            <button
                              key={rule}
                              type="button"
                              className={`theme-chip${scaleFitRule === rule ? ' active' : ''}`}
                              aria-pressed={scaleFitRule === rule}
                              onClick={() => onScaleFitRuleChange(rule)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.fit.hint')}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div
                      className="theme-switcher"
                      role="group"
                      aria-label={t('settings.workspace.scale.aria')}
                    >
                      {SCALE_STEPS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`theme-chip${scale === s ? ' active' : ''}`}
                          aria-pressed={scale === s}
                          // Simple never draws below 100 % (useScale.ts `SIMPLE_FLOOR`): a smaller step is not offered there.
                          disabled={s > floorCeil || (layout === 'simple' && s < 100)}
                          title={
                            s > floorCeil
                              ? t('settings.workspace.scale.overFloor', { max: floorCeil })
                              : layout === 'simple' && s < 100
                                ? t('settings.workspace.scale.simpleFloor')
                                : undefined
                          }
                          onClick={() => onScaleModeChange(s)}
                        >
                          {s}%
                        </button>
                      ))}
                    </div>
                    <span className="settings-hint">
                      {t('settings.workspace.scale.manual.hint')}
                    </span>
                  </>
                )}
              </div>

              {/* #215: TEXT SIZE, directly under UI scale because it is the other size control —
                  scale magnifies everything (and so fits less), this grows the words and leaves
                  the layout at its size. Normal / Large / Larger, +0 / +12 / +25 %. */}
              {onTextSizeChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.textSize.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.textSize.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'normal' ? ' active' : ''}`}
                      aria-pressed={textSize === 'normal'}
                      onClick={() => onTextSizeChange('normal')}
                    >
                      {t('settings.workspace.textSize.normal')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'large' ? ' active' : ''}`}
                      aria-pressed={textSize === 'large'}
                      onClick={() => onTextSizeChange('large')}
                    >
                      {t('settings.workspace.textSize.large')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'larger' ? ' active' : ''}`}
                      aria-pressed={textSize === 'larger'}
                      onClick={() => onTextSizeChange('larger')}
                    >
                      {t('settings.workspace.textSize.larger')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.textSize.hint')}</span>
                </div>
              )}

              {/* #586: SCALE DIGITS SIZE, beside the other two size controls: only the numbers on the
                  frequency scale under every waterfall and scope grow (features/scaleDigits.ts),
                  on top of what UI scale gives them. Stored with the station; 100 % as it ships. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.scaleDigits.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.scaleDigits.label')}
                >
                  {SCALE_DIGITS_STEPS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`theme-chip${asScaleDigitsPct(form.scaleDigitsPct) === pct ? ' active' : ''}`}
                      aria-pressed={asScaleDigitsPct(form.scaleDigitsPct) === pct}
                      onClick={() => updateNum('scaleDigitsPct', pct)}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <span className="settings-hint">{t('settings.workspace.scaleDigits.hint')}</span>
              </div>

              {/* Four densities, each chip pressed for its OWN id: `guided` is Comfortable (it had
                  no writer before this row), Touch is Comfortable plus finger-sized targets. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.density.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.density.aria')}
                >
                  <button
                    type="button"
                    className={`theme-chip${density === 'guided' ? ' active' : ''}`}
                    aria-pressed={density === 'guided'}
                    onClick={() => onDensityChange('guided')}
                  >
                    {t('settings.workspace.density.guided')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'standard' ? ' active' : ''}`}
                    aria-pressed={density === 'standard'}
                    onClick={() => onDensityChange('standard')}
                  >
                    {t('settings.workspace.density.standard')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'dense' ? ' active' : ''}`}
                    aria-pressed={density === 'dense'}
                    onClick={() => onDensityChange('dense')}
                  >
                    {t('settings.workspace.density.dense')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'touch' ? ' active' : ''}`}
                    aria-pressed={density === 'touch'}
                    onClick={() => onDensityChange('touch')}
                  >
                    {t('settings.workspace.density.touch')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.workspace.density.hint')}</span>
              </div>
              {/* #253: an optional second clock in the top bar showing this computer's local
                  time. Per machine and off by default; UTC stays the station clock. */}
              {onLocalClockChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.localClock.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.localClock.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!localClock ? ' active' : ''}`}
                      aria-pressed={!localClock}
                      onClick={() => onLocalClockChange(false)}
                    >
                      {t('settings.workspace.localClock.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${localClock ? ' active' : ''}`}
                      aria-pressed={localClock}
                      onClick={() => onLocalClockChange(true)}
                    >
                      {t('settings.workspace.localClock.on')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.localClock.hint')}</span>
                </div>
              )}
              {/* #343: how the TX meters are drawn — bars, or needles with a peak marker. Per
                  machine, Bars by default (txMeterStyle.ts); the meters read it themselves. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.txMeters.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.workspace.txMeters.label')}>
                  <button
                    type="button"
                    className={`theme-chip${txMeterStyle === 'bars' ? ' active' : ''}`}
                    aria-pressed={txMeterStyle === 'bars'}
                    onClick={() => setTxMeterStyle('bars')}
                  >
                    {t('settings.workspace.txMeters.bars')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${txMeterStyle === 'needle' ? ' active' : ''}`}
                    aria-pressed={txMeterStyle === 'needle'}
                    onClick={() => setTxMeterStyle('needle')}
                  >
                    {t('settings.workspace.txMeters.needle')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.workspace.txMeters.hint')}</span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.panes.label')}</span>
                <button type="button" className="settings-refresh" onClick={onResetLayout}>
                  {t('settings.workspace.panes.reset')}
                </button>
                <span className="settings-hint">{t('settings.workspace.panes.hint')}</span>
              </div>
            </div>
          </fieldset>
          {/* ---- Theme: the theme cards, and the rows that change how the theme paints ----
              High contrast, Night and Field mode moved here from Workspace with their rows
              unchanged (the look-and-feel redesign's Display sections), in the order they had. */}
          {((theme && onThemeChange) || onHighContrastChange || onNightChange || onFieldModeChange) && (
          <fieldset className="settings-section" id="settings-theme" {...fold('theme')}>
            <legend>{t('settings.theme.legend')}</legend>
            {/* Theme lives in Settings, not the top bar (operator, 2026-08-10): Light/Dark/System
                is a set-once preference, and the bar keeps only the Field quick toggle. Three
                cards, each with a one-line personality (ThemeSwitcher.tsx), across the section's
                width rather than squeezed into one grid column, then the ten built-in themes
                in two groups (operator, 2026-09-27: "All ten"). */}
            {theme && onThemeChange && (
              <div className="settings-field settings-theme-field">
                <span className="settings-label">{t('settings.workspace.theme.label')}</span>
                <ThemeSwitcher theme={theme} skin={skin} onChange={onThemeChange} onSkinChange={onSkinChange} />
                <span className="settings-hint">{t('settings.workspace.theme.hint')}</span>
              </div>
            )}
            <div className="settings-grid">
              {/* #215: HIGH CONTRAST ON ITS OWN, directly under Theme because it modifies the
                  palette the row above picks. The reporter asked for larger type and stronger
                  contrast; the size half has finer controls than a switch could be (UI scale
                  and Text size, in Workspace above), so no "large text" boolean is offered here
                  and this row is contrast only. What it did NOT have was any way to reach these
                  tokens without field mode, which in auto scale mode moves the zoom too.

                  ⭐ IT DOES NOT FIGHT FIELD MODE. `data-contrast` is derived from both
                  (useFieldMode.ts) — either lights it, neither clears the other's stored
                  value, so leaving the field restores exactly the contrast the operator had
                  chosen. While field mode is on it is ALSO asking for these tokens, and this
                  row keeps showing the operator's own standing choice rather than the
                  effective state: the note below says so, so a row reading "Off" on a
                  high-contrast screen is explained instead of looking broken. Deliberately
                  not disabled — the standing preference is still theirs to set, and it is
                  what the screen falls back to the moment field mode goes off. */}
              {onHighContrastChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.contrast.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.contrast.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!highContrast ? ' active' : ''}`}
                      aria-pressed={!highContrast}
                      onClick={() => onHighContrastChange(false)}
                    >
                      {t('settings.workspace.contrast.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${highContrast ? ' active' : ''}`}
                      aria-pressed={highContrast}
                      onClick={() => onHighContrastChange(true)}
                    >
                      {t('settings.workspace.contrast.on')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {fieldMode
                      ? t('settings.workspace.contrast.hint.field')
                      : t('settings.workspace.contrast.hint')}
                  </span>
                </div>
              )}
              {/* NIGHT, under High contrast: the other row that changes how the theme above it
                  paints (darker and warmer, whichever theme is on). A Settings row and NOT a
                  top-bar chip — the operator's pick; Field stays the only quick toggle. Auto goes
                  by the sun at the station's grid square, so with none it cannot work, and the
                  hint says so rather than leaving a switch that silently does nothing. */}
              {onNightChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.night.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.night.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${night === 'off' ? ' active' : ''}`}
                      aria-pressed={night === 'off'}
                      onClick={() => onNightChange('off')}
                    >
                      {t('settings.workspace.night.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${night === 'on' ? ' active' : ''}`}
                      aria-pressed={night === 'on'}
                      onClick={() => onNightChange('on')}
                    >
                      {t('settings.workspace.night.on')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${night === 'auto' ? ' active' : ''}`}
                      aria-pressed={night === 'auto'}
                      onClick={() => onNightChange('auto')}
                    >
                      {t('settings.workspace.night.auto')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {night !== 'auto'
                      ? t('settings.workspace.night.hint')
                      : nightGridKnown
                        ? t('settings.workspace.night.hint.auto')
                        : t('settings.workspace.night.hint.noGrid')}
                  </span>
                </div>
              )}
              {/* #215: Field mode, last in Theme: it is both — maximum contrast and larger type
                  in one switch — and its contrast half is this section's. It has been in the app
                  since 2026-08-09 and reachable only as a chip named "Field" in the top bar, so an
                  operator who came to Settings for a high-contrast or large-text setting found
                  the scale half and not the contrast half. The chip stays: this is the same
                  boolean (`useContrastPrefs().fieldMode`), not a second one. */}
              {onFieldModeChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.field.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.field.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!fieldMode ? ' active' : ''}`}
                      aria-pressed={!fieldMode}
                      onClick={() => onFieldModeChange(false)}
                    >
                      {t('settings.workspace.field.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${fieldMode ? ' active' : ''}`}
                      aria-pressed={fieldMode}
                      onClick={() => onFieldModeChange(true)}
                    >
                      {t('settings.workspace.field.on')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.field.hint')}</span>
                </div>
              )}
            </div>
          </fieldset>
          )}
          {/* ---- Colours: the colour roles (features/paletteRoles.ts) ----
              Right after Theme, whose cards pick the palette these presets retune. Only
              pre-checked presets, no hex field ("presets first, hex later", operator 2026-09-26);
              the transmit red, the alert orange and the Needed colours have no row at all. */}
          {palette && onPaletteChange && (
          <fieldset className="settings-section" id="settings-colours" {...fold('colours')}>
            <legend>{t('settings.colours.legend')}</legend>
            <span className="settings-hint">{t('settings.colours.hint')}</span>
            <SettingsColours palette={palette} skin={skin} paintedTheme={paintedTheme} onChange={onPaletteChange} />
          </fieldset>
          )}
          {/* ---- Decode highlighting: the signal standard's highlight list (tokens/signals.ts) ----
              Right after Colours: which meanings colour a decode row, in what colour and order, the
              WSJT-X way, from a preset. Its own section, as the colour roles' guard holds Colours to
              presets with no colour field; this list's colours are the decode meanings', never the
              transmit red, the critical orange or a role. */}
          <fieldset className="settings-section" id="settings-highlighting" {...fold('highlighting')}>
            <legend>{t('signals.list.label')}</legend>
            <SettingsHighlights />
          </fieldset>
          {/* ---- Waterfall & scopes: the palette pickers ----
              The same two settings as the pickers in the cockpit headers (waterfallPalette.ts): the
              palette Phone, CW, RTTY and SSTV share, and the FT waterfall's own. Here as well, so an
              operator who comes to Settings for the waterfall's colours finds them without opening a
              cockpit. Opening this writes nothing: a picker shows the stored value, or Turbo. On the
              Remote they are read-only like the rest of its Settings page (BrowserApplication.test's
              contract); the pickers in the cockpit headers still change the palette there. */}
          <fieldset className="settings-section" id="settings-waterfall-scopes" {...fold('waterfall-scopes')}>
            <legend>{t('settings.waterfallScopes.legend')}</legend>
            <div className="settings-grid">
              <p className="settings-note">{t('settings.waterfallScopes.note')}</p>
              <div className="settings-field">
                <span className="settings-label">{t('settings.waterfallScopes.shared.label')}</span>
                <PalettePicker
                  className="settings-input"
                  label={t('settings.waterfallScopes.shared.label')}
                />
                <span className="settings-hint">{t('settings.waterfallScopes.shared.hint')}</span>
              </div>
              <div className="settings-field">
                <span className="settings-label">{t('settings.waterfallScopes.ft.label')}</span>
                <PalettePicker
                  className="settings-input"
                  scope={FT_PALETTE_SCOPE}
                  label={t('settings.waterfallScopes.ft.label')}
                />
                <span className="settings-hint">{t('settings.waterfallScopes.ft.hint')}</span>
              </div>
            </div>
          </fieldset>
          {/* ---- Map & globe: the Logbook globe, and where the Connect map's own choices live ---- */}
          <fieldset className="settings-section" id="settings-map-globe" {...fold('map-globe')}>
            <legend>{t('settings.mapGlobe.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <p className="settings-note">{t('settings.mapGlobe.note')}</p>
              <label className="settings-field">
                <span className="settings-label">{t('settings.workspace.logbookGlobe.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={logbookGlobe}
                    onChange={(e) => setLogbookGlobe(e.target.checked)}
                    aria-label={t('settings.workspace.logbookGlobe.aria')}
                  />
                  <span className="settings-hint">{t('settings.workspace.logbookGlobe.hint')}</span>
                </span>
              </label>
              {/* STREET MAPS: shown only once the street map is offered (features/streetMaps.ts), and
                  never on the Remote page — a pack lives on the station's disk. */}
              <SettingsStreetMaps myGrid={form.mygrid} />
            </div>
          </fieldset>
          {/* ---- Windows: the pop-outs open at the last quit, opened again at start (features/windowReopen) ----
              Applies at once (no Save): it is read once, by the main window, at the next start. Desktop only: a
              browser has no windows of its own to reopen. */}
          {isTauri() && (
          <fieldset className="settings-section" id="settings-windows" {...fold('windows')}>
            <legend>{t('settings.windows.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <label className="settings-field">
                <span className="settings-label">{t('settings.windows.reopen.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={reopenWindows}
                    onChange={(e) => setReopenWindows(e.target.checked)}
                    aria-label={t('settings.windows.reopen.label')}
                  />
                  <span className="settings-hint">{t('settings.windows.reopen.hint')}</span>
                </span>
              </label>
            </div>
          </fieldset>
          )}
          {/* ---- Connect on the TV: the read-only LAN page ----
              The toggle IS the LAN opt-in, so the copy has to say plainly what it
              exposes and to whom. Its threat model is NOT the Field Day
              scoreboard's: that one is defensible partly because a contest log is
              already broadcast in clear on the air, and this is the station's own
              conditions picture. It carries the callsign, the grid and the
              propagation nowcast — never the dial, the log or the needs board. */}
          <fieldset className="settings-section" id="settings-connect-web" {...fold('connect-web')}>
            <legend>{t('settings.connectWeb.legend')}</legend>
            <label className="settings-field">
              <span className="settings-label">{t('settings.connectWeb.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.connectWeb}
                className={`toggle${form.connectWeb ? ' on' : ''}`}
                onClick={() => updateBool('connectWeb', !form.connectWeb)}
                aria-label={
                  form.connectWeb
                    ? t('settings.connectWeb.aria.disable')
                    : t('settings.connectWeb.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.connectWeb.hint')}</span>
            </label>
            <span className="settings-hint">{t('settings.connectWeb.exposes')}</span>
            {form.connectWeb && (
              <div className="settings-grid">
                <div className="settings-field">
                  <span className="settings-label">{t('settings.connectWeb.port.label')}</span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.connectWebPort ?? 7374}
                    onChange={(e) => {
                      markDirty()
                      setForm((prev) =>
                        prev ? { ...prev, connectWebPort: Number(e.target.value) || 7374 } : prev,
                      )
                    }}
                  />
                  <span className="settings-hint">{t('settings.connectWeb.port.hint')}</span>
                </div>
                <div className="settings-field">
                  <span className="settings-label">{t('settings.connectWeb.url.label')}</span>
                  {connectWeb?.running && connectWeb.url ? (
                    <>
                      <code className="rig-share-addr mono">{connectWeb.url}</code>
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(connectWeb.url ?? '').catch(() => {})
                        }}
                      >
                        {t('settings.connectWeb.url.copy')}
                      </button>
                    </>
                  ) : (
                    <span className="settings-hint">
                      {connectWeb?.error ?? t('settings.connectWeb.url.pending')}
                    </span>
                  )}
                </div>
              </div>
            )}
          </fieldset>
    </>
  )
}

interface SettingsAccessibilityProps {
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  update: (key: FieldKey, raw: string) => void
  updateBool: (key: FieldKey, value: boolean) => void
}

export function SettingsAccessibility({
  fold,
  form,
  update,
  updateBool,
}: SettingsAccessibilityProps) {
  return (
    <>
          {/* Accessibility rides with the other display + presentation prefs, not with the spot
              feeds. It sat on Spots & Alerts only because the earcons happen to fire on decode
              alerts; the settings themselves are about how the app SPEAKS and is read, which is
              what an operator opens Appearance for. Reunited with UI scale and density. */}
          <>
          {/* MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the rest of
              the Appearance tab. The <select> VALUES are persisted tokens and stay here. */}
          <fieldset className="settings-section" id="settings-accessibility" {...fold('accessibility')}>
            <legend>{t('settings.accessibility.legend')}</legend>
            <p className="settings-note">{t('settings.accessibility.note')}</p>
            <div className="settings-grid">
              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">
                    {t('settings.accessibility.announce.label')}
                  </span>
                  <select
                    className="settings-input"
                    value={form.announceVerbosity ?? 'needed'}
                    onChange={(e) => update('announceVerbosity', e.target.value)}
                  >
                    <option value="off">{t('settings.accessibility.announce.off')}</option>
                    <option value="needed">{t('settings.accessibility.announce.needed')}</option>
                    <option value="all">{t('settings.accessibility.announce.all')}</option>
                  </select>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.announce.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.txRxEarcon.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundTxState ?? false}
                    className={`toggle${form.soundTxState ? ' on' : ''}`}
                    onClick={() => updateBool('soundTxState', !form.soundTxState)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.txRxEarcon.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.decodeTick.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundDecodeTick ?? false}
                    className={`toggle${form.soundDecodeTick ? ' on' : ''}`}
                    onClick={() => updateBool('soundDecodeTick', !form.soundDecodeTick)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.decodeTick.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.cwTurnSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundCwTurn ?? false}
                    className={`toggle${form.soundCwTurn ? ' on' : ''}`}
                    onClick={() => updateBool('soundCwTurn', !form.soundCwTurn)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.cwTurnSound.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.logPromptSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundLogPrompt ?? false}
                    className={`toggle${form.soundLogPrompt ? ' on' : ''}`}
                    onClick={() => updateBool('soundLogPrompt', !form.soundLogPrompt)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.logPromptSound.hint')}
                </span>
              </div>
            </div>
          </fieldset>
          </>
    </>
  )
}
