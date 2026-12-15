// ⛔ MAIL IS HIDDEN UNTIL IT WORKS. Winlink's production server refuses client software it has not
// registered, so the Mail screen could not work for anyone. The features hook (useFeatures) reads
// Mail as off for every station, whatever its saved features say, and Settings ▸ App ▸ Features
// offers no switch for it (nor its System group, which held only that switch), unless this launch
// was started with NEXUS_MAIL_DEV=1.
//
// The backend reads the variable once (`mail_dev`); main.tsx asks once, BEFORE the first render, so
// a deep link or a restored view can open Mail on such a launch. The answer lives in this module
// variable alone and is written to no store. Nothing here touches the mailbox or the keychain.
import { mailDev as askMailDev } from '../api'

let on = false

/** This launch was started with NEXUS_MAIL_DEV=1: the only way Mail is shown. */
export function mailShown(): boolean {
  return on
}

/** Ask the backend whether this launch shows Mail. main.tsx's boot step; no answer (no bridge, a
 *  browser) is no. Never rejects. */
export async function loadMailDev(): Promise<void> {
  on = (await askMailDev().catch(() => false)) === true
}
