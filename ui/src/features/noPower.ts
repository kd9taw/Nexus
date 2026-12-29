// KEYED, AND NO POWER GOES OUT. The station judges it (`radio.noPowerOut`: an over of Nexus's own in a DATA or RTTY mode,
// two seconds of zero watts on a radio that reports watts) and takes it back with the first power or the over. Nothing
// is measured, timed or remembered here: these are the words the transmit strips' note cells show while it is true.
//
// On an Icom the station also names the radio's menu item (`radio.noPowerMenu`): the IC-7300, IC-9700 and IC-7610 leave
// the factory taking data audio from the ACC socket, so FT8 over the USB cable keys them with no power. Nexus never
// changes a radio's menus.
import { t } from '../i18n'
import type { RadioStatus } from '../types'

/** The line; its short words, for a cell that cannot draw the line whole (`AlarmWords`); and all of it for the hover.
 *  null while there is nothing to say. */
export function noPowerWords(radio: Pick<RadioStatus, 'noPowerOut' | 'noPowerMenu'>): { text: string; short: string; title: string } | null {
  if (!radio.noPowerOut) return null
  const menu = radio.noPowerMenu
  return menu
    ? { text: t('strip.noPower.icom.words', { menu }), short: t('strip.noPower.icom.short', { menu }), title: t('strip.noPower.icom.title', { menu }) }
    : { text: t('strip.noPower.words'), short: t('strip.noPower.short'), title: t('strip.noPower.title') }
}
