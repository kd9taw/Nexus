// THE STATION'S ANSWERS FOR THE BAND FIGURES (features/osnFigures `OsnFiguresSource`): its five reads, and the one
// thing a box tells it, the watch list, saved as the setting it is (`settings.osn.watchFields`) over the settings
// as the station holds them now (settings/patch), the rest of the network's table untouched. The station's notice
// rule reads that list. Installed by the app's entry (main.tsx), so the boxes themselves never reach the settings
// seam.
import { getOsnBands, getOsnDxcc, getOsnFiguresState, getOsnNotices, getOsnReach } from '../api'
import { patchSettings } from '../settings/patch'
import type { OsnFiguresSource } from './osnFigures'

export const OSN_STATION: OsnFiguresSource = {
  state: () => getOsnFiguresState(),
  bands: () => getOsnBands(),
  dxcc: () => getOsnDxcc(),
  reach: (band) => getOsnReach(band),
  notices: (after) => getOsnNotices(after),
  setWatch: async (fields) => {
    await patchSettings((now) => ({ osn: { takePart: false, showScores: false, ...now.osn, watchFields: fields } }))
  },
}
