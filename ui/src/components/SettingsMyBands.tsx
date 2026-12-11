// MY BANDS (#588) — Settings ▸ Station: which bands this station uses. A band unticked here leaves
// the band buttons, the band menus and the band filter rows, and its stations the Needed, Spots and
// POTA/SOTA boards (features/myBands.ts holds the rule);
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
  const shownHere = BAND_LABELS.filter((b) => my.shows(b))
  return (
    <div className="settings-field settings-my-bands">
      {/* Show all bands rides on the label's line, not one of its own: the Station tab is already
          close to a screen and a half at 1366×768. */}
      <div className="settings-my-bands-head">
        <span className="settings-label" id="settings-my-bands-label">
          {t('settings.station.myBands.label')}
        </span>
        <button
          type="button"
          className="settings-linkbtn"
          disabled={readOnly || my.hidden.length === 0}
          onClick={() => void showAllBands().catch(failed)}
        >
          {t('myBands.menu.showAll')}
        </button>
      </div>
      <div className="theme-switcher" role="group" aria-labelledby="settings-my-bands-label">
        {BAND_LABELS.map((band) => {
          const listed = my.hidden.includes(band)
          const onIt = band === my.rigBand
          // The last band still ticked stays: a station with no band left has nothing to offer.
          const last = !listed && shownHere.every((b) => b === band)
          return (
            <button
              key={band}
              type="button"
              className={`theme-chip${listed ? '' : ' active'}`}
              aria-pressed={!listed}
              data-band={band}
              data-on-it={onIt && !listed ? '' : undefined}
              // The radio's band cannot be unticked; one already on the list can be ticked back.
              disabled={readOnly || (onIt && !listed) || last}
              title={onIt ? t('myBands.menu.onIt', { band }) : last ? t('myBands.menu.last', { band }) : undefined}
              onClick={() => void (listed ? showBand(band) : hideBand(band, shownHere)).catch(failed)}
            >
              {band}
            </button>
          )
        })}
      </div>
      <span className="settings-hint">{t('settings.station.myBands.hint')}</span>
      {readOnly && <span className="settings-hint">{t('settings.stationProfiles.atStation')}</span>}
    </div>
  )
}
