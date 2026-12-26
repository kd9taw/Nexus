// THE BAND MAP AS A WIDGET — the radio's band on a frequency scale, the live cluster spots as tags on it, the
// operator's phone segment shaded (components/BandMap), for the Spots section's board beside its table.
//
// WHAT IT GUARANTEES
//   · SELF-FED: the radio from the radio store (features/selfFed/radio), the spots and their Work from the Spots
//     feed (features/selfFed/feeds); a host that holds the window's need tags hands them in (`needByCall`) so the
//     tags are coloured as the rows are. With no radio or no feed staged it draws nothing.
//   · A CLICK WORKS THE SPOT AS ITS ROW DOES: the Spots board's own Work (it moves the rig and opens a cockpit). It
//     keys nothing. This copy of the map does not tune by the wheel or a drag and keeps no frequency markers (the
//     band-map window keeps those): it is the list's companion, and the dial is the radio's.
//   · ITS SPOT MODE FOLLOWS THE RADIO: CW spots on CW, phone spots otherwise.
import type { NeedTag } from '../../../types'
import { BandMap } from '../../../components/BandMap'
import { useRadio } from '../../selfFed/radio'
import { useSpotsFeed } from '../../selfFed/feeds'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { txOtherDialWords } from '../../txOtherDial'

export function BandMapColumn({ needByCall }: { needByCall?: Map<string, NeedTag> }) {
  const radio = useRadio()
  const feed = useSpotsFeed()
  if (!radio || !feed) return null
  const spotMode: 'CW' | 'Phone' = radio.operatingMode === 'cw' ? 'CW' : 'Phone'
  return (
    <section className="panel section-bandmap" data-widget="bandMap">
      <BandMap
        band={radio.band}
        dialMhz={radio.dialMhz}
        txAllowed={radio.txAllowed}
        lockWords={txOtherDialWords(radio)}
        phoneSegLo={spotMode === 'Phone' ? radio.phoneSegLo : null}
        phoneSegHi={spotMode === 'Phone' ? radio.phoneSegHi : null}
        spots={feed.rows}
        spotMode={spotMode}
        needByCall={needByCall}
        onWorkSpot={feed.board.onWork}
      />
    </section>
  )
}

export function BandMapWidget(_props: CockpitWidgetProps) {
  return <BandMapColumn />
}
