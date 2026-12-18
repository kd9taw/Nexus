// ON THE AIR NOW — one row per DXpedition on the air, in the order of the operator's next chance.
//
// What it guarantees:
//   · THE ANSWER IS IN THE ROW: what the operation is for the operator, when it ends, and the next
//     window ("OPEN NOW · 15m until 17:20", or how long until it opens), with the day's 24 hours as
//     a strip beside it. Nothing here needs a click to be read.
//   · A ROW'S CALL IS THE BUTTON THAT SELECTS IT for the detail panel; the row's other controls
//     (Work, the chase star, the alarm) act on that operation and do not change the selection.
//   · ▶ WORK moves the rig and opens a cockpit, exactly as the work-now card's did. It keys nothing.
//     It works the band the row's window names, and stands beside the call, so on the widest window
//     it is never a screen's width from the station it works.
//   · THE WINDOW IS THE MODEL'S, and its column says so.
//   · THE CALL MENU IS THE ROW'S, as it was the card's: a right-click or the menu key on a row.
//   · A row with no window to work (no band opens today) has no Work button, never a dead one.
//   · THE OPEN SPOTTING NETWORK'S SCORE stands beside the call when the station holds one for it on the
//     band the row works, in FT8 or FT4 (the chip of the Spots and Needed boards), and only on a row whose
//     Work opens the FT screen: the announced modes are read by Work's own rule (`dxpedWorkMode`), so a
//     CW-only or phone-only operation, which Work opens in CW or SSB, never shows one. None otherwise.
import type { OnAirRow, WorkTarget } from '../../features/dxpedBoard'
import type { CallMenu } from '../useCallMenu'
import { OPEN_THRESHOLD } from '../../propViz'
import { t } from '../../i18n'
import { lastDay, needChip, windowWords } from './dxpedWords'
import { OsnCredit, OsnScoreChip } from '../OsnScoreChip'
import { scoreFor, useOsnScores } from '../../features/osnScores'
import { dxpedWorkMode } from '../connect/paneFormat'

/** The day's 24 UTC hours as one strip: an open hour deepens toward the open-band colour. */
export function DayStrip({ strip, nowUnix, label }: { strip: number[]; nowUnix: number; label: string }) {
  const nowHour = Math.floor((((nowUnix % 86_400) + 86_400) % 86_400) / 3600)
  return (
    <span className="dxo-strip" role="img" aria-label={label}>
      {strip.map((s, h) => (
        <span
          key={h}
          className={`dxo-hour${s >= OPEN_THRESHOLD ? ' open' : ''}${h === nowHour ? ' now' : ''}`}
          style={s >= OPEN_THRESHOLD ? { opacity: Math.min(1, 0.35 + s * 0.65) } : undefined}
        />
      ))}
    </span>
  )
}

export function DxpedOnAir({
  rows,
  nowUnix,
  selected,
  onSelect,
  chasing,
  onToggleChase,
  alarms,
  onToggleAlarm,
  onWork,
  menu,
}: {
  rows: OnAirRow[]
  nowUnix: number
  /** The selected operation's call (upper case), or null. */
  selected: string | null
  onSelect: (call: string) => void
  chasing?: Set<string>
  onToggleChase?: (call: string) => void
  alarms?: Record<string, { leadMin: number }>
  onToggleAlarm?: (call: string) => void
  onWork?: (target: WorkTarget) => void
  /** The call menu (Best times first, then watch and hide), on a right-click or the menu key on a row. */
  menu?: CallMenu
}) {
  // The Open Spotting Network's scores the station already holds (features/osnScores.ts): only for stations
  // its radio decoded in FT8 or FT4, so a row shows one only while the operation is on the air in one of
  // those modes on the row's band. Nothing more is asked of the network for this screen.
  const osn = useOsnScores()
  return (
    <section className="pane-frame dxped-onair" aria-label={t('dxped.onAir.head')}>
      <div className="pane-head">
        <h2 className="pane-title">
          {t('dxped.onAir.head')}
          <span className="dxped-sub">{t('dxped.onAir.sorted')}</span>
        </h2>
        {rows.length > 0 && <span className="dxped-count">{t('dxped.onAir.count', { count: rows.length })}</span>}
      </div>
      <div className="pane-body">
        {rows.length === 0 ? (
          <p className="dx-none">{t('dxped.onAir.none')}</p>
        ) : (
          <table className="dxo-table">
            <thead>
              <tr>
                <th scope="col">{t('dxped.onAir.col.call')}</th>
                <th scope="col" className="dxo-acts">
                  <span className="sr-only">{t('dxped.onAir.col.actions')}</span>
                </th>
                <th scope="col" className="dxo-where">
                  {t('dxped.onAir.col.where')}
                </th>
                <th scope="col">{t('dxped.onAir.col.forYou')}</th>
                <th scope="col" className="dxo-ends">
                  {t('dxped.onAir.col.ends')}
                </th>
                <th scope="col">
                  {t('dxped.onAir.col.window')}
                  <span className="pane-basis" title={t('connect.answer.basis.modelled.title')}>
                    {t('connect.answer.basis.modelled')}
                  </span>
                </th>
                <th scope="col" className="dxo-today">
                  {t('dxped.onAir.col.today')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const key = r.call.toUpperCase()
                const isSel = selected === key
                const chip = needChip(r.need)
                const win = windowWords(r.next, nowUnix)
                const isChased = chasing?.has(key) ?? false
                const alarm = alarms?.[key]
                return (
                  <tr key={key} className={`dxo-row${isSel ? ' selected' : ''}`} data-selected={isSel || undefined} onClick={() => onSelect(r.call)} {...menu?.on(key, r.call, { band: r.work?.band })}>
                    <th scope="row" className="dxo-call">
                      {menu?.at(key)}
                      <button type="button" className="dxo-pick" aria-pressed={isSel} title={t('dxped.onAir.pick.title', { call: r.call })} onClick={() => onSelect(r.call)}>
                        {r.call}
                      </button>
                      {/* Only where Work opens the FT screen (a mode of null: mixed, digital or none announced),
                          on the band it works: FT8 first, the FT screen's default, then FT4. */}
                      {r.work && dxpedWorkMode(r.work.modes) === null && (
                        <OsnScoreChip p={scoreFor(osn, r.call, r.work.band, 'FT8') ?? scoreFor(osn, r.call, r.work.band, 'FT4')} />
                      )}
                    </th>
                    {/* The row's own controls: a press on one is not a press on the row. */}
                    <td className="dxo-acts" onClick={(e) => e.stopPropagation()}>
                      {onToggleChase && (
                        <button
                          type="button"
                          className={`wn-chase${isChased ? ' active' : ''}`}
                          onClick={() => onToggleChase(r.call)}
                          title={isChased ? t('dxped.chase.toggle.on.title') : t('dxped.chase.toggle.off.title')}
                          aria-pressed={isChased}
                        >
                          {isChased ? '★' : '☆'}
                        </button>
                      )}
                      {onToggleAlarm && (
                        <button
                          type="button"
                          className={`wn-chase cal-alarm${alarm ? ' active' : ''}`}
                          onClick={() => onToggleAlarm(r.call)}
                          title={alarm ? t('dxped.alarm.toggle.on.title', { lead: alarm.leadMin }) : t('dxped.alarm.toggle.off.title')}
                          aria-pressed={!!alarm}
                        >
                          ⏰
                        </button>
                      )}
                      {onWork && r.work && (
                        <button type="button" className="wn-work dxo-work" onClick={() => onWork(r.work!)} title={t('dxped.card.work.title', { band: r.work.band })}>
                          {t('dxped.card.work.label', { band: r.work.band })}
                        </button>
                      )}
                    </td>
                    <td className="dxo-where" title={r.entity}>
                      {r.entity}
                    </td>
                    <td className="dxo-for">
                      {chip && (
                        <span className="dxped-need" style={{ color: `var(${chip.cssVar})` }}>
                          <span aria-hidden="true">{chip.glyph}</span> {chip.label}
                        </span>
                      )}
                    </td>
                    <td className="dxo-ends">{r.entry ? t('dxped.onAir.until', { date: lastDay(r.entry.endUnix) }) : ''}</td>
                    <td className="dxo-window">
                      <span className={`dxped-window ${win.state}`}>{win.text}</span>
                    </td>
                    <td className="dxo-today">{r.strip && <DayStrip strip={r.strip} nowUnix={nowUnix} label={t('dxped.onAir.strip.aria', { call: r.call })} />}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        <OsnCredit book={osn} />
      </div>
    </section>
  )
}
