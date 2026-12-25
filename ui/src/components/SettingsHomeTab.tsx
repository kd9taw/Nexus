// Settings ▸ My station, the front page: the station as a chain from the operator to the antenna, what needs them, the
// transmit safety values, and six other checks. Drawn by SettingsPanel.tsx.
//
// What each light claims is settings/stationHealth.ts; this only draws it. A light is a colour, a shape and a word: the
// claim beside it is always written, and a screen reader hears the light's own word first.
//
// ⛔ NOTHING HERE SETS ANYTHING, and nothing asks the radio, a sound device or a service (settings/useStationReads.ts).
// A press goes to the line that cures what it says. Prove TX and Test CAT stay on the Radio page.
import { useContext, useId } from 'react'
import { t } from '../i18n'
import { alsoName, safetyName, type Landing, type Part } from '../settings/stationHealth'
import { SettingsSection } from './SettingsSection'
import { StationHealthContext } from './StationHealth'
import { LightMark, lightWord } from './StationLight'

interface Props {
  onLand: (to: Landing) => void
}

function partName(id: Part['id']): string {
  switch (id) {
    case 'station':
      return t('settings.tabs.station')
    case 'sound':
      return t('settings.tabs.sound')
    case 'radio':
      return t('settings.tabs.radio')
    case 'power':
      return t('settings.tabs.power')
    case 'antenna':
      return t('settings.tabs.antenna')
  }
}

function PartCard({ part, onLand }: { part: Part; onLand: Props['onLand'] }) {
  const id = useId()
  return (
    <li className="station-part">
      <button
        type="button"
        className="station-part-btn"
        data-part={part.id}
        data-light={part.light}
        aria-labelledby={`${id}-n ${id}-c`}
        aria-describedby={`${id}-f ${id}-o`}
        title={part.why}
        onClick={() => onLand(part.to)}
      >
        <span className="station-part-name" id={`${id}-n`}>{partName(part.id)}</span>
        <span className="station-part-facts" id={`${id}-f`}>
          {part.facts.map((f) => <span key={f}>{f}</span>)}
        </span>
        <span className="station-claim" id={`${id}-c`}>
          <LightMark light={part.light} />
          <span>{part.claim}</span>
        </span>
        <span className="station-part-others" id={`${id}-o`}>
          {part.others.map((o) => (
            <span className="station-other" key={o.claim} title={o.why}>
              <LightMark light={o.light} />
              <span>{o.claim}</span>
            </span>
          ))}
        </span>
      </button>
    </li>
  )
}

export function SettingsHomeTab({ onLand }: Props) {
  const { parts, needs, safety, also } = useContext(StationHealthContext)!
  const looks = [
    ...parts.filter((p) => p.light === 'look').map((p) => `${partName(p.id)} (${p.claim})`),
    ...also.filter((a) => a.light === 'look').map((a) => `${alsoName(a.id)} (${a.claim})`),
  ]
  return (
    <>
      <SettingsSection id="home-chain">
        <legend>{t('settings.home.chain.legend')}</legend>
        <p className="settings-note">{t('settings.home.chain.note')}</p>
        <ol className="station-chain">
          {parts.map((p) => <PartCard key={p.id} part={p} onLand={onLand} />)}
        </ol>
        <p className="station-key">
          {(['good', 'look', 'bad', 'unknown'] as const).map((l) => (
            <span key={l}>
              <span className="station-light" data-light={l} aria-hidden="true" /> {lightWord(l)}
            </span>
          ))}
        </p>
      </SettingsSection>

      <SettingsSection id="home-needs" aria-live="polite">
        <legend>{t('settings.home.needs.legend')}</legend>
        {needs.length === 0 && (
          // No light here: "nothing needs you" is not a check that came back good.
          <p className="settings-note" data-home-quiet>
            {t('settings.home.needs.none')}
            {looks.length > 0 && ` ${t('settings.home.needs.look', { list: looks.join(', ') })}`}
          </p>
        )}
        {needs.map((n) => (
          <div className="station-need" key={n.id} data-need={n.id} data-light={n.light}>
            <h4><LightMark light={n.light} />{n.title}</h4>
            {n.why.map((w) => <p key={w}>{w}</p>)}
            {n.causes.length > 0 && (
              <>
                <p>{t('settings.home.needs.causes')}</p>
                <ol>{n.causes.map((c) => <li key={c}>{c}</li>)}</ol>
              </>
            )}
            <button type="button" className="settings-test-btn" aria-label={t('settings.home.needs.go.aria', { what: n.title })} onClick={() => onLand(n.to)}>
              {t('settings.home.needs.go')}
            </button>
          </div>
        ))}
      </SettingsSection>

      <SettingsSection id="home-safety">
        <legend>{t('settings.home.safety.legend')}</legend>
        <dl className="station-safety">
          {safety.map((v) => (
            <div key={v.id} data-safety={v.id}>
              <dt>{safetyName(v.id)}</dt>
              <dd>{v.value}</dd>
            </div>
          ))}
        </dl>
        <button type="button" className="settings-linkbtn" onClick={() => onLand({ where: 'transmit-limits' })}>
          {t('settings.home.safety.change')}
        </button>
      </SettingsSection>

      <SettingsSection id="home-checks">
        <legend>{t('settings.home.also.legend')}</legend>
        <ul className="station-also">
          {also.map((a) => (
            <li key={a.id}>
              <button type="button" data-also={a.id} data-light={a.light} title={a.why} onClick={() => onLand(a.to)}>
                <LightMark light={a.light} />
                <span className="station-also-name">{alsoName(a.id)}</span>{' '}
                <span className="station-also-claim">{a.claim}</span>
              </button>
            </li>
          ))}
        </ul>
      </SettingsSection>
    </>
  )
}
