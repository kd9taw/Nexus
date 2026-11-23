// THE LOGBOOK'S QSL GLYPH COLUMN AND ITS KEY (features/qslGlyphs says what a glyph means).
//
// What it guarantees:
//   · `QslGlyphCell` draws the five letters in their fixed order, each in its state's colour (the state
//     colours only: confirmed is the good-state green, a refusal the caution amber, the rest neutral
//     ink of falling weight), and names every service and state in words as the cell's accessible name
//     and tooltip, with whatever else the record says of its cards (`extra`: the eQSL card's arrival
//     day, the paper card sent and how) — so nothing the old cell said is lost and colour is never the
//     only carrier;
//   · `QslKey` names every letter and every state the column draws, in the same colours, beside the
//     summary line, so the column can be read without hovering.
import { t } from '../i18n'
import type { LoggedQso } from '../types'
import { QSL_SERVICES, qslGlyphs, qslStateWord, type QslGlyphState } from '../features/qslGlyphs'

/** The states the key shows, in the order an operator meets them. */
const KEY_STATES: readonly QslGlyphState[] = ['confirmed', 'done', 'waiting', 'failed', 'none']

export function QslGlyphCell({ q, extra }: { q: LoggedQso; extra: readonly (string | null)[] }) {
  const glyphs = qslGlyphs(q)
  // An old record that says only "award-confirmed", with no word on which service: the old cell's ✓.
  const award = !q.qslRcvd && q.awardConfirmed
  // The confirmations first, in the sentences the column has always said them in, then what else the
  // record says of its cards, then every other service's state.
  const confirmed = glyphs.filter((g) => g.state === 'confirmed').map((g) => g.words)
  const rest = glyphs.filter((g) => g.state !== 'confirmed').map((g) => g.words)
  const words = [
    ...confirmed,
    award ? t('logbook.row.qsl.confirmed') : null,
    // Nothing confirmed it: said first, before what was sent where.
    !confirmed.length && !award ? t('logbook.row.qsl.none') : null,
    ...extra,
    ...rest,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <span className="log-cell log-qslg" role="img" aria-label={words} title={words}>
      {glyphs.map((g) => (
        <span key={g.service} className={`log-qslg-letter is-${g.state}${g.ag ? ' ag' : ''}`}>
          {g.letter}
        </span>
      ))}
      {award && <span className="log-qslg-letter is-confirmed">✓</span>}
    </span>
  )
}

export function QslKey() {
  return (
    <span className="log-qsl-key">
      <span className="log-qsl-key-head">{t('logbook.qslKey.label')}</span>
      {QSL_SERVICES.map(({ service, letter, name }) => (
        <span key={service} className="log-qsl-key-item">
          <span className="log-qslg-letter mono">{letter}</span> {name()}
        </span>
      ))}
      <span className="log-qsl-key-sep" aria-hidden="true" />
      {KEY_STATES.map((s) => (
        <span key={s} className="log-qsl-key-item">
          <span className={`log-qslg-letter mono is-${s}`} aria-hidden="true">
            ■
          </span>{' '}
          {qslStateWord(s)}
        </span>
      ))}
    </span>
  )
}
