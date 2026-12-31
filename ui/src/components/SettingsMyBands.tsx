// MY BANDS (#588) — Settings ▸ Station: which bands this station uses. A band ticked here is a band
// button in the Phone and CW grids and a chip in the boards' band filter rows; a band unticked here
// leaves those, the band menus too, and its stations the Needed, Spots and POTA/SOTA boards
// (features/myBands.ts holds the rule). 160 m to 6 m and 2 m are ticked as it ships; any other band
// (70 cm, 23 cm…) is ticked by the operator, and until then it is in the band menus only. The same list is edited by "Hide this band" / "Show all bands"
// on a right-click of any band button or chip, so this row reads the live list and SAVES ON CHANGE,
// through the same writer, rather than waiting for the form's Save: two copies of one list would
// write each other away.
//
// The band the radio is on always shows, so its chip cannot be unticked while the radio is there.
// Hidden is not "not licensed": nothing here touches the licence class above it.
//
// ⚠️ Born migrated (i18n/hardcoded-strings.test.ts): band names are invariant tokens.
import { BAND_LABELS } from '../band'
import { CHIP_BANDS, hideBand, showAllBands, showBand, useMyBands } from '../features/myBands'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { Help, SettingsField } from './SettingsHelp'

const failed = () => pushToast(t('settings.save.failed'), 'error')

export function SettingsMyBands({ readOnly = false }: { readOnly?: boolean }) {
  const my = useMyBands()
  const shownHere = BAND_LABELS.filter((b) => my.offers(b))
  return (
    <SettingsField as="div" className="settings-field settings-my-bands">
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
          // Ticked: one of the station's bands (160 m to 6 m and 2 m as it ships, or one it added), not hidden.
          const ticked = !my.hidden.includes(band) && (CHIP_BANDS.includes(band) || my.added.includes(band))
          const onIt = band === my.rigBand
          // The last band still ticked stays: a station with no band left has nothing to offer.
          const last = ticked && shownHere.every((b) => b === band)
          return (
            <button
              key={band}
              type="button"
              className={`theme-chip${ticked ? ' active' : ''}`}
              aria-pressed={ticked}
              data-band={band}
              data-on-it={onIt && ticked ? '' : undefined}
              // The radio's band cannot be unticked; an unticked one can always be ticked.
              disabled={readOnly || (onIt && ticked) || last}
              title={onIt ? t('myBands.menu.onIt', { band }) : last ? t('myBands.menu.last', { band }) : undefined}
              onClick={() => void (ticked ? hideBand(band, shownHere) : showBand(band)).catch(failed)}
            >
              {band}
            </button>
          )
        })}
      </div>
      <Help k="settings.station.myBands.hint" />
      {readOnly && <span className="settings-hint">{t('settings.stationProfiles.atStation')}</span>}
    </SettingsField>
  )
}
