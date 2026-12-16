// ⛔ MAIL IS HIDDEN UNTIL IT WORKS. Winlink's production server refuses client software it has not
// registered, so the Mail screen could not work for anyone. The features hook (useFeatures) reads
// Mail as off for every station, whatever its saved features say, and Settings ▸ App ▸ Features
// offers no switch for it (nor its System group, which held only that switch), unless this launch
// was started with NEXUS_MAIL_DEV=1.
//
// The backend reads the variable once (`mail_dev`); main.tsx asks once, BEFORE the first render, so
// a deep link or a restored view can open Mail on such a launch. The answer lives in this module
// variable alone and is written to no store. Nothing here touches the mailbox or the keychain.
//
// This module imports nothing, and must not: the settings registry reads `mailShown`, and the
// browser probes evaluate that registry in Node, where the api module cannot load (it is swapped for
// a stub that reads `location`). So main.tsx hands the api's ask in (settings/registry.noApi.test.ts).

let on = false

/** This launch was started with NEXUS_MAIL_DEV=1: the only way Mail is shown. */
export function mailShown(): boolean {
  return on
}

/** Ask the backend whether this launch shows Mail: `ask` is the api's `mailDev`. main.tsx's boot
 *  step; no answer (no bridge, a browser) is no. Never rejects. */
export async function loadMailDev(ask: () => Promise<unknown>): Promise<void> {
  on = (await ask().catch(() => false)) === true
}
