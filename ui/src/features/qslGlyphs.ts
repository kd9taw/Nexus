// THE LOGBOOK'S QSL GLYPHS: one letter per service a contact can be confirmed by or sent to, always in
// the same place, each drawn by its state. L LoTW · Q QRZ · E eQSL · C Club Log · P paper card.
//
// What this module guarantees:
//   · every contact gets the same five glyphs in the same order, so the column reads down a page as a
//     grid: a letter never moves because another service has nothing to say;
//   · a glyph's state is read only from what the record already carries (its confirmations, its upload
//     stamps, its paper-card marks): nothing here asks the station, writes, uploads or deletes;
//   · a confirmation outranks an upload stamp, and a refusal outranks "waiting", so the glyph shows the
//     one fact the operator acts on;
//   · each glyph has words (`words`), so the column is never colour alone: the cell's tooltip and its
//     accessible name list every service in full, and the legend names every letter and state.
// The letters are service initials, the same in every language (like the service names themselves).
import { t } from '../i18n'
import type { LoggedQso } from '../types'
import { eqslAg, uploadMark, uploadWord } from './logColumns'
import { cardQueued } from './qslLabels'

export type QslService = 'lotw' | 'qrz' | 'eqsl' | 'clublog' | 'card'
/** confirmed: the service confirmed it · done: sent and taken · waiting: sent, no answer yet (or a
 *  paper card queued) · failed: the service refused it · resend: corrected, not sent again yet ·
 *  none: nothing sent and nothing received. */
export type QslGlyphState = 'confirmed' | 'done' | 'waiting' | 'failed' | 'resend' | 'none'

export interface QslGlyph {
  service: QslService
  letter: string
  state: QslGlyphState
  /** The service and its state in words, for the tooltip, the accessible name and the card. A
   *  confirmation says what it is worth, in the sentence the log has always used for it (the ARRL
   *  refuses an eQSL, CQ takes an Authenticity Guaranteed one for WAZ and WPX, and so on). */
  words: string
  /** An eQSL that eQSL marks Authenticity Guaranteed. */
  ag?: boolean
}

export const QSL_SERVICES: readonly { service: QslService; letter: string; name: () => string }[] = [
  { service: 'lotw', letter: 'L', name: () => 'LoTW' },
  { service: 'qrz', letter: 'Q', name: () => 'QRZ' },
  { service: 'eqsl', letter: 'E', name: () => 'eQSL' },
  { service: 'clublog', letter: 'C', name: () => 'Club Log' },
  { service: 'card', letter: 'P', name: () => t('logbook.filters.card') },
]

/** A state's word, as the legend and the glyphs' words print it. */
export function qslStateWord(s: QslGlyphState): string {
  return s === 'confirmed' ? t('logbook.filters.confirmed') : uploadWord(s)
}

/** The sentence a confirmation by `service` reads as: what it is worth to the awards. */
function confirmedSentence(q: LoggedQso, service: QslService): string {
  switch (service) {
    case 'lotw':
      return t('logbook.row.qsl.lotw')
    case 'card':
      return t('logbook.row.qsl.card')
    case 'qrz':
      return t('logbook.row.qsl.qrz')
    case 'eqsl':
      // A record that names no channel: confirmed, and not by an award channel.
      if (!q.qslRcvd) return t('logbook.row.qsl.eqslOnly')
      return eqslAg(q) ? t('logbook.row.qsl.eqslAg') : t('logbook.row.qsl.eqsl')
    case 'clublog':
      return 'Club Log'
  }
}

function glyphState(q: LoggedQso, service: QslService): { state: QslGlyphState; note?: string } {
  const rcvd = q.qslRcvd
  switch (service) {
    case 'lotw':
      if (rcvd?.lotw) return { state: 'confirmed' }
      return { state: uploadMark(q.upload?.lotw) }
    case 'qrz':
      if (rcvd?.qrz) return { state: 'confirmed' }
      return { state: uploadMark(q.upload?.qrz) }
    case 'eqsl':
      // A record from before the per-service detail says only that it was confirmed, and not by an
      // award channel: that was eQSL, as the old cell said.
      if (rcvd?.eqsl || (!rcvd && q.confirmed && !q.awardConfirmed))
        return { state: 'confirmed', note: eqslAg(q) ? 'AG' : undefined }
      return { state: uploadMark(q.upload?.eqsl) }
    case 'clublog':
      // Club Log confirms nothing back to the log: its glyph is the upload's.
      return { state: uploadMark(q.upload?.clublog) }
    case 'card':
      if (rcvd?.card) return { state: 'confirmed' }
      if (q.qslSent?.sent) return { state: 'done', note: q.qslSent.via ?? undefined }
      return { state: cardQueued(q) ? 'waiting' : 'none' }
  }
}

/** The five glyphs of one contact, in the column's fixed order. */
export function qslGlyphs(q: LoggedQso): QslGlyph[] {
  return QSL_SERVICES.map(({ service, letter, name }) => {
    const { state, note } = glyphState(q, service)
    if (state === 'confirmed')
      return { service, letter, state, words: confirmedSentence(q, service), ag: service === 'eqsl' && note === 'AG' }
    // A paper card is sent or not, never "uploaded".
    const word =
      service === 'card' && state === 'done'
        ? t('logbook.filters.sent')
        : service === 'card' && state === 'none'
          ? t('logbook.filters.notSent')
          : qslStateWord(state)
    return { service, letter, state, words: `${name()}: ${word}${note ? ` (${note})` : ''}` }
  })
}
