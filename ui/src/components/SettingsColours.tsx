// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word comes from
// the catalog; the role and preset ids are the stored tokens.
//
// Settings ▸ Appearance ▸ Colours — one row per colour role (features/paletteRoles.ts): the role's
// name, a chip per pre-checked preset, a Reset that is greyed while the role is on its default,
// and the plain-language line saying what the colour paints. No hex field: "presets first, hex
// later" (operator, 2026-09-26). The locked colours (transmit, the critical orange, the need set)
// are not roles, so nothing here can reach them.
//
// The picks and the setter arrive as props from App's usePaletteRoles, the one writer of the
// attributes; this component never touches <html> or storage itself.
//
// ON A BUILT-IN THEME (features/skins.ts) the default of a role the theme retunes — the Accent and
// the Readout — is the theme's own colour, not the standard one, so that chip says "Theme's own"
// and shows the theme's colour. Otherwise the row would claim the standard cyan is what the
// operator sees. So does the standard LIGHT since it took Silver's look (2026-10-13): its accent and
// digits are its own steel blue and navy, no cyan. A pick still wins over the theme, as it does over
// the standard colour.
import type { CSSProperties } from 'react'
import { t } from '../i18n'
import { PALETTE_ROLES, defaultPresetId, type PaletteRoleId, type PaletteSelection } from '../features/paletteRoles'
import { SKIN_TOKENS, skinOf, type SkinId } from '../features/skins'
import type { Theme } from '../useTheme'
import { Help, SettingsField } from './SettingsHelp'

interface Props {
  palette: PaletteSelection
  /** The built-in theme on screen, or null for a standard one. */
  skin?: SkinId | null
  /** The theme the page paints (useTheme's first value): on the standard Light the default Accent
   *  and Readout are Light's own colours. Optional, as hosts without theme wiring render the dark
   *  names. */
  paintedTheme?: Theme
  onChange: (role: PaletteRoleId, presetId: string) => void
}

export function SettingsColours({ palette, skin = null, paintedTheme, onChange }: Props) {
  const theme = skinOf(skin)
  return (
    <div className="settings-grid">
      {PALETTE_ROLES.map((role) => {
        const name = t(role.labelKey)
        const current = palette[role.id]
        const standard = defaultPresetId(role)
        return (
          <SettingsField as="div" key={role.id}>
            {/* The Reset sits on the name's line, so the chips always get the whole width. */}
            <span className="palette-head">
              <span className="settings-label">{name}</span>
              <button
                type="button"
                className="palette-reset"
                disabled={current === standard}
                aria-label={t('settings.colours.reset.aria', { role: name })}
                title={t('settings.colours.reset.title')}
                onClick={() => onChange(role.id, standard)}
              >
                {t('settings.colours.reset')}
              </button>
            </span>
            <span className="theme-switcher" role="group" aria-label={name}>
              {role.presets.map((p) => {
                const on = p.id === current
                // The theme's own colour, when this is the default of a role the theme retunes: a
                // built-in theme's, or the standard Light's (a theme token, at its light value).
                const lightOwn = !theme && paintedTheme === 'light' && SKIN_TOKENS.includes(role.swatch) ? p.light[role.swatch] : undefined
                const own = p.id === standard ? (theme?.day[role.swatch] ?? lightOwn) : undefined
                // Both themes' colours ride on the swatch and the sheet shows the one for the
                // theme in use, so the chip never needs to know which theme that is.
                const swatch = (
                  own ? { '--swatch-dark': own, '--swatch-light': own } : { '--swatch-dark': p.dark[role.swatch], '--swatch-light': p.light[role.swatch] }
                ) as CSSProperties
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`theme-chip${on ? ' active' : ''}`}
                    aria-pressed={on}
                    onClick={() => onChange(role.id, p.id)}
                  >
                    <span className="palette-swatch" style={swatch} aria-hidden="true" />
                    {own ? t('palette.preset.themeOwn') : t(p.labelKey)}
                  </button>
                )
              })}
            </span>
            <Help k={role.hintKey} />
          </SettingsField>
        )
      })}
    </div>
  )
}
