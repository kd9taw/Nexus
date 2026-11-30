// FREQUENCIES WITH DOPPLER — for the next pass, where to listen and where to transmit at its rise, its
// closest approach and its set, for each live transmitter the bird lists.
//
// What it guarantees:
//   · THE PASS IS THE BOARD'S OWN FIRST ONE (features/conditions/satPlan), the pass the Next pass box shows.
//   · THE NUMBERS ARE features/conditions/satDoppler's: the bird's published frequencies (the catalogue's,
//     a passband at its centre) shifted by the STATION'S range rates for this pass. When the station has
//     sent none for this pass, the box is its one line: it estimates nothing.
//   · IT SAYS WHAT IT DOES NOT KNOW: a bird with no live transmitter listed, and a bird whose frequencies
//     have not been fetched, each get their own sentence.
//   · IT TUNES NOTHING AND HOLDS NO CONTROL. The Satellites section's tracker corrects the radio
//     continuously through a pass; this box is where the dial will be at three instants.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Bird names, the catalogue's
// transmitter descriptions and modes, frequencies and UTC times are data.
import { t } from '../../i18n'
import { useSatDetail, useSatPlan } from '../../features/conditions/useSatPlan'
import { dopplerRows } from '../../features/conditions/satDoppler'

/** Between a transmitter's descriptors. A separator, not prose. */
const SEP = ' · '

/** How far the station's pass may start from the planned one and still be the same pass, seconds. */
const SAME_PASS_SECS = 180

const p2 = (n: number) => String(n).padStart(2, '0')
const hhmmZ = (unix: number) => {
  const d = new Date(unix * 1000)
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}Z`
}
/** A frequency as MHz to 100 Hz: what a dial shows. */
const mhz = (hz: number) => (hz / 1e6).toFixed(4)

export function SatDopplerPane() {
  const { passes } = useSatPlan()
  const next = passes[0] ?? null
  const detail = useSatDetail(next?.name ?? null)
  const basic = <p className="pane-basic">{t('connect.pane.satDoppler.basic')}</p>
  if (!next || !detail) return basic
  const same = detail.pass != null && Math.abs(detail.pass.aosUnix - next.aosUnix) <= SAME_PASS_SECS
  const rates = same ? detail.passRates : undefined
  if (!rates || rates.length !== 3) return basic
  if (detail.transmittersCovered === false) return <p className="pane-basic">{t('connect.satDoppler.notFetched', { name: next.name })}</p>
  const rows = dopplerRows(detail.transmitters, rates)
  if (rows.length === 0) return <p className="pane-basic">{t('connect.satDoppler.none', { name: next.name })}</p>
  const lead = rows[0]
  return (
    <div className="satdop">
      <p className="satdop-line">
        {t('connect.satDoppler.line', { name: next.name, mhz: (lead.down[1] / 1e6).toFixed(3), khz: (Math.abs(lead.down[0] - lead.down[2]) / 1000).toFixed(1) })}
      </p>
      <table className="satdop-table">
        <thead>
          <tr className="satdop-head">
            <th scope="col" />
            <th scope="col">{`${t('connect.satNext.rises')} ${hhmmZ(rates[0][0])}`}</th>
            <th scope="col">{`${t('connect.satDoppler.closest')} ${hhmmZ(rates[1][0])}`}</th>
            <th scope="col">{`${t('connect.satNext.sets')} ${hhmmZ(rates[2][0])}`}</th>
          </tr>
        </thead>
        {rows.map((r, i) => (
          <tbody className="satdop-tx" key={i}>
            <tr className="satdop-what">
              <th scope="rowgroup" colSpan={4} className="satdop-name">
                {[r.description, r.mode, r.invert ? t('connect.satDoppler.inverting') : null, r.simplex ? t('connect.satDoppler.simplex') : null].filter(Boolean).join(SEP)}
              </th>
            </tr>
            <tr>
              <th scope="row">{t('connect.satDoppler.down')}</th>
              {r.down.map((hz, k) => (
                <td key={k}>{mhz(hz)}</td>
              ))}
            </tr>
            {r.up && (
              <tr>
                <th scope="row">{t('connect.satDoppler.up')}</th>
                {r.up.map((hz, k) => (
                  <td key={k}>{mhz(hz)}</td>
                ))}
              </tr>
            )}
          </tbody>
        ))}
      </table>
      <p className="satdop-note">{t('connect.satDoppler.note')}</p>
    </div>
  )
}
