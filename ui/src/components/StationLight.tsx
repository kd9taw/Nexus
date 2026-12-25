// A check's light, on Settings' front page and in its list of pages: a colour, a shape, and a word for a screen reader.
import { t } from '../i18n'
import type { Light } from '../settings/stationHealth'

export function lightWord(light: Light): string {
  switch (light) {
    case 'good':
      return t('settings.home.light.good')
    case 'look':
      return t('settings.home.light.look')
    case 'bad':
      return t('settings.home.light.bad')
    case 'unknown':
      return t('settings.home.light.unknown')
  }
}

/** The light: its shape and colour for the eye, its word for a screen reader. */
export function LightMark({ light }: { light: Light }) {
  return (
    <>
      <span className="station-light" data-light={light} aria-hidden="true" />
      <span className="sr-only">{lightWord(light)}: </span>
    </>
  )
}
