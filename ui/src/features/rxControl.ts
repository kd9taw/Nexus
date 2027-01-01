// The control that sets a radio's receive audio, by the name its maker's own manual gives it, for the
// line under the receive level (components/RxAdvice). A radio is in the list only where that name was
// read in the maker's document; for every other one the line says "the receive level on your radio or
// interface", never a guess. Names are the radio's own screen text and are not translated.
//
// READ IN:
//   Icom    IC-7300 Full Manual (12b); IC-7300MK2, IC-7610, IC-9700, IC-705 and IC-905 CI-V reference guides
//   Yaesu   CAT operation reference manuals: FTDX10 (2308-F), FTDX101MP/D (2308-L), FT-710 (2306-C), FTX-1
//           (2508-C), FT-991 and FT-991A
//   Kenwood PC command references: TS-590S, TS-590SG (rev. 3), TS-890S, TS-990S

/** The sound card inside the radio, as the computer lists it (some list it with two spaces). */
const CODEC = /USB Audio +CODEC|CARD=CODEC/i
const DEVICE = /USB Audio Device/i

interface RxControl {
  radio: string
  card: RegExp
  /** The control, and where it stands, by what the radio's mode reads over CAT (null: not read). */
  control: (mode: string | null) => string
}

/** A mode as Yaesu's menus group them. Hamlib's names: PKTUSB, PKTFM and the like are the data modes. */
function yaesuMode(mode: string | null): string | null {
  const m = (mode ?? '').toUpperCase()
  if (/^(PKT|DATA|PSK)|-D$/.test(m)) return 'DATA'
  if (/^(USB|LSB|SSB)$/.test(m)) return 'SSB'
  return /^(CW|RTTY|AM|FM)/.exec(m)?.[0] ?? null
}
const yaesuMenu = (mode: string | null) => (yaesuMode(mode) === 'CW' ? 'CW SETTING' : 'RADIO SETTING')
/** One level for each group of modes, named after it. With the mode unknown, the part all of them share. */
const outLevel = (mode: string | null) => [yaesuMode(mode), 'OUT LEVEL'].filter(Boolean).join(' ')
const withMenu = (mode: string | null) => `${outLevel(mode)} (${yaesuMenu(mode)})`
const usbOut = (mode: string | null) => `USB OUT LEVEL (${yaesuMenu(mode)})`
const icom = () => 'AF Output Level (SET > Connectors > USB AF/IF Output)'

/** By Hamlib model number. */
const RX_CONTROLS: Record<number, RxControl> = {
  3073: { radio: 'IC-7300', card: CODEC, control: () => 'ACC/USB AF Output Level (SET > Connectors)' },
  3094: { radio: 'IC-7300MK2', card: CODEC, control: icom },
  3078: { radio: 'IC-7610', card: CODEC, control: icom },
  3081: { radio: 'IC-9700', card: CODEC, control: icom },
  3085: { radio: 'IC-705', card: /IC-705/i, control: icom },
  3090: { radio: 'IC-905', card: /IC-905/i, control: () => 'AF Output Level (SET > Connectors > USB/AV-OUT AF/IF Output)' },
  1042: { radio: 'FTDX10', card: CODEC, control: withMenu },
  1040: { radio: 'FTDX101D', card: CODEC, control: withMenu },
  1044: { radio: 'FTDX101MP', card: CODEC, control: withMenu },
  1035: { radio: 'FT-991', card: CODEC, control: outLevel },
  1049: { radio: 'FT-710', card: DEVICE, control: usbOut },
  1051: { radio: 'FTX-1', card: DEVICE, control: usbOut },
  2031: { radio: 'TS-590S', card: CODEC, control: () => 'USB audio output level (menu 065)' },
  2037: { radio: 'TS-590SG', card: CODEC, control: () => 'USB audio output level (menu 072)' },
  2041: { radio: 'TS-890S', card: CODEC, control: () => 'USB: Audio Output Level (menu 7-08)' },
  2039: { radio: 'TS-990S', card: CODEC, control: () => 'USB: Audio Output Level (menu 7-08)' },
}

/** The radio and its control, where both are known: the model is in the list, and the card Nexus
 *  hears (`card`: its name as the computer lists it) is the radio's own. A radio heard through an
 *  interface has two levels to turn, so there the general words are the right ones. */
export function rxControl(model: number, card: string, mode: string | null): { radio: string; control: string } | null {
  const known = RX_CONTROLS[model]
  return known?.card.test(card) ? { radio: known.radio, control: known.control(mode) } : null
}

/** FM of any kind, its data mode (PKTFM) too: a closed squelch is silent in all of them. */
export const isFm = (mode: string | null) => /FM/i.test(mode ?? '')
