// THE PHONE/CW RADIO WIDGETS ON ONE PAGE (probe/widgets3.html): every face of features/widgets/radio with
// fixtures, laid out roughly as the Console board will hold them, in receive and on the air, for
// screenshots and a real browser's layout. Not a board: the cells here are the page's, not the engine's.
//
// `?theme=light` draws the light theme; `&skin=<id>` a palette (Console by default).
import '../styles.css'
import '../cockpit-panes.css'
import type { CSSProperties, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { BandCondition, BandConditionState } from '../bandConditions'
import { MeterBars, type MeterLimits } from '../features/widgets/radio/MeterBars'
import { NeedleMeter } from '../features/widgets/radio/NeedleMeter'
import { FilterShape } from '../features/widgets/radio/FilterShape'
import { BandPlanBar } from '../features/widgets/radio/BandPlanBar'
import { BandButtons } from '../features/widgets/radio/BandButtons'
import { CompassDial } from '../features/widgets/radio/CompassDial'
import type { PrivilegeSpans } from '../types'
import { UNITS_KEY } from '../units'

const params = new URLSearchParams(location.search)
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
document.documentElement.setAttribute('data-theme', theme)
const skin = params.get('skin') ?? (theme === 'dark' ? 'console' : null)
if (skin) document.documentElement.setAttribute('data-skin', skin)
localStorage.clear()
localStorage.setItem(UNITS_KEY, 'metric')

const FORECAST: Record<string, BandConditionState> = {
  '80m': 'marginal',
  '60m': 'marginal',
  '40m': 'open',
  '30m': 'open',
  '20m': 'open',
  '17m': 'open',
  '15m': 'marginal',
  '12m': 'closed',
  '10m': 'closed',
  '6m': 'closed',
}
const condition = (band: string): BandCondition => {
  const state = FORECAST[band] ?? 'unknown'
  return { state, word: state, color: null, title: `${band}: ${state}` }
}
const GENERAL_PHONE: PrivilegeSpans = { class: 'general', mode: 'phone', unrestricted: false, spans: [[1.8, 2.0], [3.8, 4.0], [7.175, 7.3], [14.225, 14.35], [18.11, 18.168], [21.275, 21.45], [24.93, 24.99], [28.3, 29.7]] }
const GENERAL_CW: PrivilegeSpans = { class: 'general', mode: 'cw', unrestricted: false, spans: [[1.8, 2.0], [3.525, 3.6], [7.025, 7.125], [14.025, 14.15], [21.025, 21.2]] }
const LIMITS: MeterLimits = { ratedW: 100, setW: 80, swrCutoff: null, swrVerified: true }

const S: Record<string, CSSProperties> = {
  page: { background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-sans)', minHeight: '100vh', padding: 12, boxSizing: 'border-box', display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(0, 3fr) minmax(240px, 1.2fr)', gap: 8, alignItems: 'start' },
  col: { display: 'grid', gap: 8, minWidth: 0 },
  box: { background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', minWidth: 0, display: 'grid', gap: 6 },
  h: { margin: 0, fontSize: '0.85em', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-dim)', fontWeight: 600 },
  row: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)', gap: 10, alignItems: 'center' },
  freq: { fontFamily: 'var(--font-mono)', fontSize: '2.9em', color: 'var(--accent)', lineHeight: 1.1 },
  sub: { fontSize: '0.8em', color: 'var(--text-faint)' },
}
const Box = ({ title, children, note }: { title: string; children: ReactNode; note?: string }) => (
  <section style={S.box}>
    <h4 style={S.h}>
      {title}
      {note ? <span style={{ ...S.sub, float: 'right', textTransform: 'none', letterSpacing: 0 }}>{note}</span> : null}
    </h4>
    {children}
  </section>
)

function Page() {
  return (
    <div style={S.page}>
      <div style={S.col}>
        <Box title="Band" note="tinted by the forecast">
          <BandButtons current="20m" condition={condition} />
        </Box>
        <Box title="Filter · Phone" note="2.4 kHz · notch 1640 Hz">
          <FilterShape mode="USB" widthHz={2400} shiftHz={0} notchHz={1640} />
        </Box>
        <Box title="Filter · CW" note="500 Hz · shift +100">
          <FilterShape mode="CW" widthHz={500} shiftHz={100} notchHz={null} />
        </Box>
        <Box title="Filter · not reported">
          <FilterShape mode="USB" widthHz={null} shiftHz={null} notchHz={null} />
        </Box>
      </div>
      <div style={S.col}>
        <Box title="Meters · receive" note="S9+5">
          <div style={S.row}>
            <NeedleMeter sDb={5} poW={null} onAir={false} ratedW={100} setW={80} />
            <MeterBars readings={{ sDb: 5 }} limits={LIMITS} />
          </div>
        </Box>
        <Box title="Meters · on the air" note="78 W of 80 · SWR 1.3 · COMP 13 dB">
          <div style={S.row}>
            <NeedleMeter sDb={null} poW={78} onAir ratedW={100} setW={80} />
            <MeterBars readings={{ poW: 78, swr: 1.3, alc: 0.4, compDb: 13 }} limits={LIMITS} />
          </div>
        </Box>
        <Box title="Meters · on the air, act now" note="95 W over 80 · SWR 2.7 · ALC pinned · COMP 23 dB">
          <div style={S.row}>
            <NeedleMeter sDb={null} poW={95} onAir ratedW={100} setW={80} />
            <MeterBars readings={{ poW: 95, swr: 2.7, alc: 0.97, compDb: 23 }} limits={LIMITS} />
          </div>
        </Box>
        <Box title="Meters · CW, strong signal, unverified SWR scale" note="S9+45">
          <div style={S.row}>
            <NeedleMeter sDb={45} poW={null} onAir={false} ratedW={100} setW={null} />
            <MeterBars readings={{ sDb: 45, swr: 1.8 }} limits={{ ...LIMITS, swrVerified: false, cw: true }} />
          </div>
        </Box>
        <Box title="VFO A · 20 m USB" note="General class: hatching where phone is not yours">
          <div style={S.freq}>14.250.000</div>
          <BandPlanBar band="20m" lines="fcc" dialMhz={14.25} privileges={GENERAL_PHONE} />
        </Box>
        <Box title="VFO B · TX when split" note="the transmit caret in red">
          <div style={S.freq}>14.255.000</div>
          <BandPlanBar band="20m" lines="fcc" dialMhz={14.25} txMhz={14.255} privileges={GENERAL_PHONE} />
        </Box>
        <Box title="VFO A · 40 m CW" note="the US plan: CW to 7.070, data to 7.125">
          <div style={S.freq}>7.030.000</div>
          <BandPlanBar band="40m" lines="fcc" dialMhz={7.03} privileges={GENERAL_CW} />
        </Box>
        <Box title="VFO A · 40 m LSB, a Region 1 station" note="IARU Region 1: phone from 7.053">
          <div style={S.freq}>7.150.000</div>
          <BandPlanBar band="40m" lines="iaru" dialMhz={7.15} privileges={null} />
        </Box>
        <Box title="VFO A · 160 m CW" note="the US plan on 160 m is the ARRL plan: CW 1.810 to 1.843">
          <div style={S.freq}>1.825.000</div>
          <BandPlanBar band="160m" lines="fcc" dialMhz={1.825} privileges={GENERAL_CW} />
        </Box>
      </div>
      <div style={S.col}>
        <Box title="Bearing" note="live rotator">
          <CompassDial azDeg={118.4} targetDeg={135} targetCall="JA1XYZ" />
        </Box>
        <Box title="VK2ABC" note="no rotator">
          <CompassDial azDeg={null} targetDeg={78} targetCall="VK2ABC" km={15870} targetGrid="QF56" />
        </Box>
        <Box title="Strip glyph" note="the same rose, compact, in the strip's ink">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: '0.65em', opacity: 0.55, fontWeight: 600, letterSpacing: '0.08em' }}>ROT</span>
            <CompassDial size="compact" azDeg={118} />
            <span>118°T</span>
            <CompassDial size="compact" azDeg={300} px={32} />
            <span>300°T</span>
          </div>
        </Box>
      </div>
      <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'start' }}>
        <Box title="Needle at its floor" note="25 em">
          <div style={{ width: 'calc(25 * 14px - 36px)' }}>
            <NeedleMeter sDb={22} poW={null} onAir={false} ratedW={100} setW={80} />
          </div>
        </Box>
        <Box title="Compass at its floor" note="23 em">
          <div style={{ width: 'calc(23 * 14px - 36px)' }}>
            <CompassDial azDeg={118.4} targetDeg={135} targetCall="JA1XYZ" />
          </div>
        </Box>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
