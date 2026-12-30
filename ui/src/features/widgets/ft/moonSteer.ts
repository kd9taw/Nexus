// THE RECEIVER FOLLOWING THE MOON, as the station says it (`radio.moonSteer`; engine/moon_steer.rs). While a method is
// picked `radio.dialMhz` stays the Sked frequency, which is what the log, spots and every tuning control go by; only the
// big dial shows where the radio is (`steeredDialMhz`).
import { useEffect } from 'react'
import { setMoonDoppler } from '../../../api'
import type { MoonMethod, MoonSteer, RadioStatus } from '../../../types'
import { t } from '../../../i18n'

type Steering = MoonSteer & { method: MoonMethod }

/** The steering while a method is picked, else null. */
export const moonSteering = (radio: Pick<RadioStatus, 'moonSteer'>): Steering | null => (radio.moonSteer && radio.moonSteer.method !== 'none' ? (radio.moonSteer as Steering) : null)

/** Where the radio is while it is steered, else undefined. */
export const steeredDialMhz = (radio: Pick<RadioStatus, 'moonSteer'>): number | undefined => moonSteering(radio)?.dialMhz

/** Why a pick was refused or the steering ended, from the station's code; a code of no reason known here has its own. */
export function whyNotSteering(code: string): string {
  switch (code) {
    case 'mode': return t('moon.why.mode')
    case 'below50': return t('moon.why.below50')
    case 'satellite': return t('moon.why.satellite')
    case 'split': return t('moon.why.split')
    case 'rit': return t('moon.why.rit')
    case 'xit': return t('moon.why.xit')
    case 'noGrid': return t('moon.why.noGrid')
    case 'noDxGrid': return t('moon.why.noDxGrid')
    case 'license': return t('moon.why.license')
    case 'noCat': return t('moon.why.noCat')
    case 'keyed': return t('moon.why.keyed')
    case 'radio': return t('moon.why.radio')
    default: return t('moon.why.failed')
  }
}

/** The state line. */
export function steerWords(steer: MoonSteer | undefined): string {
  if (!steer) return t('moon.state.off')
  if (steer.method === 'none') return whyNotSteering(steer.state)
  if (steer.state === 'catDown') return t('moon.state.catDown')
  return steer.state === 'waiting' ? t('moon.state.waiting') : t('moon.state.follows')
}

/** Full Doppler goes by the DX grid on screen, as in WSJT-X: another one there is the station's too, also while the Moon
 *  panel is hidden. A grid cleared or half typed leaves the last one standing. */
export function useMoonDxGrid(radio: Pick<RadioStatus, 'moonSteer'>, dxGrid: string) {
  const full = radio.moonSteer?.method === 'full'
  const grid = dxGrid.trim().toUpperCase()
  useEffect(() => {
    if (full && /^[A-R]{2}\d\d([A-X]{2})?$/.test(grid)) void setMoonDoppler('full', grid).catch(() => {})
  }, [full, grid])
}
