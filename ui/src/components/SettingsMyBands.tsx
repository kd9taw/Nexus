// MY BANDS (#588) — Settings ▸ Station: which bands this station uses. A band unticked here leaves
// the band buttons, the band menus and the band filter rows (features/myBands.ts holds the rule);
// every band is ticked as it ships. The same list is edited by "Hide this band" / "Show all bands"
// on a right-click of any band button or chip, so this row reads the live list and SAVES ON CHANGE,
// through the same writer, rather than waiting for the form's Save: two copies of one list would
// write each other away.
//
// The band the radio is on always shows, so its chip cannot be unticked while the radio is there.
// Hidden is not "not licensed": nothing here touches the licence class above it.
//
// ⚠️ Born migrated (i18n/hardcoded-strings.test.ts): band names are invariant tokens.
import { BAND_LABELS } from '../band'
import { hideBand, showAllBands, showBand, useMyBands } from '../features/myBands'
import { pushToast } from '../toast'
import { t } from '../i18n'

const failed = () => pushToast(t('settings.save.failed'), 'error')

export function SettingsMyBands({ readOnly = false }: { readOnly?: boolean }) {
  const my = useMyBands()
  return (
    <div className="settings-field settings-my-bands">
      <span className="settings-label" id="settings-my-bands-label">
        {t('settings.station.myBands.label')}
      </span>
      <div className="theme-switcher" role="group" aria-labelledby="settings-my-bands-label">
        {BAND_LABELS.map((band) => {
          const listed = my.hidden.includes(band)
          const onIt = band === my.rigBand
          return (
            <button
              key={band}
              type="button"
              className={`theme-chip${listed ? '' : ' active'}`}
              aria-pressed={!listed}
              data-band={band}
              data-on-it={onIt && !listed ? '' : undefined}
              // The radio's band cannot be unticked; one already on the list can be ticked back.
              disabled={readOnly || (onIt && !listed)}
              title={onIt ? t('myBands.menu.onIt', { band }) : undefined}
              onClick={() => void (listed ? showBand(band) : hideBand(band)).catch(failed)}
            >
              {band}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        className="settings-linkbtn"
        disabled={readOnly || my.hidden.length === 0}
        onClick={() => void showAllBands().catch(failed)}
      >
        {t('myBands.menu.showAll')}
      </button>
      <span className="settings-hint">{t('settings.station.myBands.hint')}</span>
    </div>
  )
}
