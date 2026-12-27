// THE STATION REPORT CARD (Station ▸ Report card): how strongly a station is heard and how well it hears, band by
// band, from the Open Spotting Network.
//
// What it guarantees:
//   · ⛔ ONLY A PRESS ASKS. `askOsnCard` is called by the click of "Show my card", "Show card" or a band's "Open", and
//     by nothing else: not on opening the screen, not by a timer, a key held down or the second click of a double
//     click, and not by Enter in the box. Opening the screen reads what the station holds (`getOsnCardState`), and
//     while a press is being answered it reads that again; a read asks the network nothing.
//   · What a press sends stands beside the button, always drawn.
//   · THE CALLSIGN TYPED IS KEPT NOWHERE: it is this component's state, and the box opens on the operator's own.
//   · NO FIGURE IS JUDGED. No colour, class or icon depends on a figure's sign or size, nothing is sorted, and there is
//     never a second station on screen.
//   · A part with no figure says so and why, as sent; never 0, a dash or a blank. ± is written with every figure that
//     has one. The limits and the credit are the reply's own, on screen with the figures.
//   · Nothing here tunes, keys, calls or queues, and nothing leads from here to a station.
//   · A computer driving a station, and a press that comes through a stream of the station's screen, ask nothing.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Bands, modes, directions, callsigns and figures
// are data; the server's reasons, limits and credit are drawn as sent, as text.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { askOsnCard, getOsnCardState } from '../../api'
import { drivesAnotherStation } from '../../features/durableStore'
import {
  betweenRuns,
  lastDay,
  SECTORS,
  signedDb,
  weekChange,
  type OsnCardFigure,
  type OsnCardHeld,
  type OsnCardMode,
  type OsnCardPart,
  type OsnCardRead,
  type OsnCardReply,
  type OsnCardRow,
  type OsnCardState,
} from '../../features/osnCard'
import { OSN_BANDS } from '../../features/osnFigures'
import { utcClock } from '../../features/zoneTime'
import { t } from '../../i18n'
import { isStreamInput } from '../../remote-native/stream-input'
import './report-card.css'

const DB = 'dB'
const IDLE: OsnCardState = { asking: false, outcome: 'idle', until: null, why: null, card: null }
const MODES: readonly OsnCardMode[] = ['FT8', 'FT4']
const SLOW_MS = 5000
const READ_AGAIN_MS = 1000

/** One press is one click: a key held on the button repeats its click, and a double click has a second. */
const noRepeat = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault()
}
const again = (e: MouseEvent) => e.detail > 1

function NotShown({ why }: { why?: string | null }) {
  return <span className="rc-dim">{why ? t('osn.card.notShown.why', { why }) : t('osn.card.notShown')}</span>
}

/** Where the figure lies about 0 dB, and its ±. The numbers beside it say the same. */
function Whisker({ db, pm }: { db: number; pm: number }) {
  const x = (v: number) => 23 + Math.max(-10, Math.min(10, v)) * 2.1
  return (
    <svg className="rc-whisker" width="46" height="12" aria-hidden="true">
      <line className="rc-zero" x1="23" y1="0" x2="23" y2="12" />
      <line className="rc-range" x1={x(db - pm)} y1="6" x2={x(db + pm)} y2="6" />
      <circle cx={x(db)} cy="6" r="3" />
    </svg>
  )
}

function Db({ db, pm }: { db: number; pm: number | null }) {
  return (
    <span className="rc-num">
      {signedDb(db)} {DB}{pm != null && ` ±${pm.toFixed(1)}`}
    </span>
  )
}

function Figure({ f, why }: { f: OsnCardFigure | null | undefined; why?: string | null }) {
  if (!f) return <NotShown why={why} />
  return (
    <span className="rc-fig">
      {f.pm != null && <Whisker db={f.db} pm={f.pm} />}
      <Db db={f.db} pm={f.pm} />
      <span className="rc-dim">
        {' · '}
        {f.pairHours}
        {f.receivers != null && ` · ${t('osn.card.receivers', { count: f.receivers })}`}
      </span>
    </span>
  )
}

/** Every band with a row, 160 m to 6 m, in both modes. */
function Bands({ reply, disabled, onOpen }: { reply: OsnCardReply; disabled: boolean; onOpen: (band: string) => void }) {
  const row = (band: string, mode: OsnCardMode) => reply.bands.find((r) => r.band === band && r.mode === mode)
  return (
    <>
      <table className="rc-table">
        <thead>
          <tr>
            <th>{t('needed.column.band')}</th>
            {MODES.flatMap((mode) => [
              <th key={`${mode}s`}>{t('osn.card.col.sending', { mode })} <small>{t('osn.card.col.units')}</small></th>,
              <th key={`${mode}h`}>{t('osn.card.col.hearing', { mode })} <small>{t('osn.card.col.units')}</small></th>,
            ])}
            <td />
          </tr>
        </thead>
        <tbody>
          {OSN_BANDS.filter((band) => MODES.some((mode) => row(band, mode))).map((band) => (
            <tr key={band}>
              <th scope="row" className="rc-num">{band}</th>
              {MODES.flatMap((mode) => {
                const r = row(band, mode)
                return [
                  <td key={`${mode}s`}><Figure f={r?.sending} why={r?.why.sending} /></td>,
                  <td key={`${mode}h`}><Figure f={r?.hearing} why={r?.why.hearing} /></td>,
                ]
              })}
              <td>
                <button
                  type="button"
                  className="export-btn"
                  aria-label={t('osn.card.open.band', { band })}
                  disabled={disabled}
                  onKeyDown={noRepeat}
                  onClick={(e) => { if (!again(e)) onOpen(band) }}
                >
                  {t('osn.card.open')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rc-note">{t('osn.card.open.note')}</p>
    </>
  )
}

function balanceWords({ db, pm }: { db: number; pm: number | null }): string | null {
  // Nearer 0 than its ±, it says neither.
  if (pm == null || db === 0 || Math.abs(db) < pm) return null
  return db > 0 ? t('osn.card.balance.heard') : t('osn.card.balance.hears')
}

function weekWords(weekly: NonNullable<OsnCardRow['weekly']>): string[] {
  return (['sending', 'hearing'] as const).flatMap((side) => {
    const change = weekChange(weekly, side)
    if (!change) return []
    const words = change === 'changed' ? t('osn.card.week.changed') : t('osn.card.week.same')
    return [`${side === 'sending' ? t('osn.card.sending') : t('osn.card.hearing')}: ${words}`]
  })
}

/** One mode of an opened band, every part or its reason. */
function Detail({ r }: { r: OsnCardRow }) {
  const { balance, direction, pattern, dayNight, worstHours, reach, middleHalf, weekly } = r
  const part = (name: OsnCardPart, label: string, shown: ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd data-part={name}>{shown || <NotShown why={r.why[name]} />}</dd>
    </>
  )
  const half = (side: 'sending' | 'hearing') => {
    const range = middleHalf?.[side]
    if (!range) return <><span>{side === 'sending' ? t('osn.card.sending') : t('osn.card.hearing')}: </span><NotShown /></>
    const [from, to] = range.map(signedDb)
    return <span>{side === 'sending' ? t('osn.card.half.sending', { from, to }) : t('osn.card.half.hearing', { from, to })}</span>
  }
  const week = (db: number | null) => (db == null ? t('osn.card.ns') : signedDb(db))
  return (
    <section className="rc-mode">
      <h4>{r.mode} · {r.band}</h4>
      <dl>
        {part('sending', t('osn.card.sending'), r.sending && <Figure f={r.sending} />)}
        {part('hearing', t('osn.card.hearing'), r.hearing && <Figure f={r.hearing} />)}
        {part('balance', t('osn.card.balance'), balance && <><Db {...balance} /> <span className="rc-dim">{balanceWords(balance)}</span></>)}
        {part('direction', t('osn.card.direction'), direction && (
          <>
            <span className="rc-sectors">
              {SECTORS.map((s, i) => (
                <span key={s}><b>{s}</b> {direction.db[i] == null ? t('osn.card.ns') : signedDb(direction.db[i])}</span>
              ))}
            </span>
            <span className="rc-dim">{t('osn.card.direction.note')}</span>
          </>
        ))}
        {part('pattern', t('osn.card.pattern'), pattern && (typeof pattern === 'string'
          ? t('osn.card.pattern.none')
          : t('osn.card.pattern.clear', { best: pattern.best, worst: pattern.worst, spread: pattern.spread.toFixed(1) })))}
        {part('dayNight', t('osn.card.dayNight'), dayNight && <><Db db={dayNight.db} pm={null} /> <span className="rc-dim">{t('osn.card.dayNight.note')}</span></>)}
        {part('worstHours', t('osn.card.worst'), worstHours
          && t('osn.card.worst.value', { hour: String(worstHours.worst).padStart(2, '0'), swing: worstHours.swing.toFixed(1) }))}
        {part('reach', t('osn.card.reach'), reach && (
          <>
            {t('osn.card.reach.value', { n: reach.receivers, far: reach.far })}{' '}
            <span className="rc-dim">{t('osn.card.reach.area', { n: reach.area.receivers, far: reach.area.far })}</span>
          </>
        ))}
        {part('middleHalf', t('osn.card.half'), middleHalf && <>{half('sending')} · {half('hearing')}</>)}
        {part('weekly', t('osn.card.week'), weekly && (
          <>
            <span className="rc-weeks">
              {weekly.weeks.map((w) => (
                <span key={w.to}>{lastDay(w.to, false)}: {week(w.sending)} / {week(w.hearing)}</span>
              ))}
            </span>
            <span className="rc-dim">{[t('osn.card.week.note'), ...weekWords(weekly)].join(' ')}</span>
          </>
        ))}
      </dl>
    </section>
  )
}

/** What the card's own status says, in the network's words; none for a full card. */
function statusWords({ status, call }: OsnCardReply): string | null {
  switch (status) {
    case 'provisional': return t('osn.card.status.early')
    case 'thin': return t('osn.card.status.thin', { call })
    case 'none': return t('osn.card.status.none', { call })
    case 'withheld': return t('osn.card.status.withheld')
    default: return null
  }
}

/** How the last press ended, where that is not a card. */
function outcomeWords(s: OsnCardState): string | null {
  switch (s.outcome) {
    case 'idle': return t('osn.card.idle')
    case 'card': return null
    case 'notCallsign': return t('osn.card.notCallsign')
    case 'contest': return t('osn.card.contest')
    // Once the wait is over the line would be untrue: the button is back, and says enough.
    case 'wait': return s.until == null ? null : t('osn.card.wait', { time: utcClock(s.until) })
    case 'noAnswer': return t('osn.card.noAnswer')
    case 'refused': return t('osn.card.refused', { why: s.why ?? '' })
    // The sentence ends here, so a reason that brings its own full stop lends it.
    case 'noCards': return t('osn.card.noCards', { why: (s.why ?? '').replace(/\.$/, '') })
    case 'unreadable': return t('osn.card.unreadable')
    case 'driving': return t('osn.card.driving')
  }
}

function Heading({ held, read }: { held: OsnCardHeld; read: OsnCardRead }) {
  const { reply } = read
  return (
    <>
      <p className="rc-meta">
        <strong className="rc-num">{reply.call}{reply.band && ` · ${reply.band}`}</strong>
        <span>
          {betweenRuns(reply)
            ? t('osn.card.early', { time: utcClock(reply.asOf) })
            : t('osn.card.days', { days: reply.days, date: `${lastDay(reply.asOf, true)}, 24:00 UTC` })}
        </span>
        <span>{t('osn.card.readAt', { time: utcClock(read.readAt) })}</span>
      </p>
      {held.asked !== reply.call && <p className="rc-note">{t('osn.card.reads', { typed: held.asked, call: reply.call })}</p>}
    </>
  )
}

export function ReportCardView({ mycall }: { mycall: string }) {
  const own = mycall.trim().toUpperCase()
  const [typed, setTyped] = useState<string | null>(null)
  const [state, setState] = useState<OsnCardState>(IDLE)
  /** The band opened, of the card held. */
  const [open, setOpen] = useState<string | null>(null)
  const [slow, setSlow] = useState(false)
  const pressed = useRef(false)
  const shown = useRef(true)

  const call = (typed ?? own).trim().toUpperCase()
  const mine = call !== '' && call === own
  const { asking, until } = state
  /** Another station is driven from here: its card is asked for there. */
  const away = drivesAnotherStation()
  const held = state.card

  // What the station holds: read as the screen opens, and again while a press made before that is being answered.
  useEffect(() => {
    shown.current = true
    const read = () => {
      if (pressed.current || away) return
      void getOsnCardState().then((s) => { if (s && shown.current && !pressed.current) setState(s) }, () => {})
    }
    read()
    const timer = asking ? setInterval(read, READ_AGAIN_MS) : undefined
    return () => {
      shown.current = false
      clearInterval(timer)
    }
  }, [asking, away])

  useEffect(() => {
    setSlow(false)
    if (!asking) return
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [asking])

  // The server's wait is over: the button comes back. The station still has the last word on a press.
  useEffect(() => {
    if (until == null) return
    const timer = setTimeout(() => setState((s) => ({ ...s, until: null })), Math.max(0, until * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [until])

  /** ⛔ THE ONE REQUEST. Called by a click, and by nothing else. */
  async function press(callsign: string, band: string | null) {
    if (pressed.current || asking) return
    // Read before anything waits, while the stream's own event is being handled.
    if (away || isStreamInput()) {
      setState((s) => ({ ...s, outcome: 'driving' }))
      return
    }
    pressed.current = true
    setState((s) => ({ ...s, asking: true }))
    const answer = await askOsnCard(callsign, band).catch(() => null)
    pressed.current = false
    if (!shown.current) return
    setState((s) => answer ?? { ...s, asking: false, outcome: 'noAnswer', why: null })
    if (band == null) setOpen(null)
    else if (answer?.outcome === 'card') setOpen(band)
  }

  const opened = open == null ? undefined : held?.bands.find((b) => b.reply.band === open)
  const read = opened ?? held
  const lines = asking
    ? [`${t('osn.fig.asking')}${slow ? ` ${t('osn.card.slow')}` : ''}`]
    : [away ? t('osn.card.driving') : outcomeWords(state)]
  if (read?.reply.stale) lines.push(t('osn.card.status.stale'))
  if (read) lines.push(statusWords(read.reply))
  const blocked = asking || until != null || away

  return (
    <section className="panel report-card" aria-label={t('osn.card.title')}>
      <div className="rc-ask">
        <h2>{t('osn.card.title')}</h2>
        <p className="rc-what">{t('osn.card.what')}</p>
        <label htmlFor="rc-call">{t('osn.card.call')}</label>
        <div className="rc-press">
          <input
            id="rc-call"
            className="settings-input"
            value={typed ?? own}
            maxLength={16}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button type="button" className="export-btn rc-show" disabled={blocked} onKeyDown={noRepeat} onClick={(e) => { if (!again(e)) void press(call, null) }}>
            {mine ? t('osn.card.show.mine') : t('osn.card.show.other')}
          </button>
        </div>
        {!mine && own !== '' && (
          <button type="button" className="settings-linkbtn" onClick={() => setTyped(null)}>{t('osn.card.back')}</button>
        )}
        <p className="rc-dim"><strong>{t('osn.card.only')}</strong> {t('osn.card.only.rest')}</p>
        <div className="rc-sends">
          <h3>{t('osn.card.sends.h')}</h3>
          <p>{t('osn.card.sends.where')}</p>
          <p>{t('osn.card.sends.kept')}</p>
          <p>{t('osn.card.sends.saved')}</p>
        </div>
      </div>
      <div className="rc-card">
        <div className="rc-head">
          {held && read && <Heading held={held} read={read} />}
          <div role="status">
            {lines.map((line) => line && <p className="rc-status" key={line}>{line}</p>)}
          </div>
        </div>
        {read && (
          <>
            <div className="rc-scroll">
              {opened ? (
                <>
                  <button type="button" className="export-btn" onClick={() => setOpen(null)}>{t('osn.card.allBands')}</button>
                  <div className="rc-modes">{opened.reply.bands.map((r) => <Detail key={r.mode} r={r} />)}</div>
                </>
              ) : (
                read.reply.bands.length > 0 && (
                  <Bands
                    reply={read.reply}
                    disabled={blocked}
                    onOpen={(band) => {
                      // A band opened already is here: it is shown again, and nothing is asked.
                      if (held?.bands.some((b) => b.reply.band === band)) setOpen(band)
                      else void press(read.reply.call, band)
                    }}
                  />
                )
              )}
            </div>
            <div className="rc-foot">
              <p>{t('osn.card.explain.figure')}</p>
              <p>{t('osn.card.explain.pm')}</p>
              <ul>{read.reply.limits.map((l, i) => <li key={i}>{l}</li>)}</ul>
              <p className="rc-credit">{read.reply.attribution}</p>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
