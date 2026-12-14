// A satellite contact is kept on the band it was RECEIVED on (the downlink): that is the band
// worked-before and the awards read. Its FREQ is the uplink, so a QO-100 row read "3cm" beside
// "2400.0417" and an operator "corrected" it to 13cm, which moved the contact to the wrong band.
// `crossBandLegs` is what the log shows instead: both legs, named exactly when the ADIF writer
// would send BAND (from FREQ) and BAND_RX (the record's band) as two different bands — the
// engine's `cross_band_tx_band`, so the screen and the export cannot disagree about a row.
import { describe, it, expect } from 'vitest'
import { crossBandLegs } from './band'

const QO100 = { band: '3cm', freqMhz: 2400.0417, freqRxMhz: 10489.5417 }

describe('crossBandLegs', () => {
  it('names both legs of a satellite contact: transmit from FREQ, receive the stored band', () => {
    expect(crossBandLegs(QO100)).toEqual({ tx: '13cm', rx: '3cm' })
    expect(crossBandLegs({ band: '70cm', freqMhz: 145.85, freqRxMhz: 435.6 })).toEqual({ tx: '2m', rx: '70cm' })
    expect(crossBandLegs({ ...QO100, band: '3CM' }), 'the stored band as written').toEqual({ tx: '13cm', rx: '3CM' })
  })

  it('is null for every row the writer sends with one band', () => {
    expect(crossBandLegs({ band: '20m', freqMhz: 14.074 }), 'simplex').toBeNull()
    expect(crossBandLegs({ band: '20m', freqMhz: 14.074, freqRxMhz: null }), 'no FREQ_RX').toBeNull()
    expect(crossBandLegs({ band: '20m', freqMhz: 14.025, freqRxMhz: 14.0255 }), 'a same-band split').toBeNull()
    // The row an operator moved to the uplink band: the writer sends BAND 13cm and no BAND_RX,
    // so the log shows 13cm — what is stored and what goes out (Log Check offers it back to 3cm).
    expect(crossBandLegs({ ...QO100, band: '13cm' }), 'band edited to the uplink').toBeNull()
    expect(crossBandLegs({ ...QO100, freqMhz: 2290 }), 'an uplink off every band').toBeNull()
    expect(crossBandLegs({ ...QO100, freqRxMhz: 435.6 }), 'a receive leg off the stored band').toBeNull()
    expect(crossBandLegs({ ...QO100, freqRxMhz: 0 }), 'no receive frequency').toBeNull()
    expect(crossBandLegs({ ...QO100, band: '' }), 'no band').toBeNull()
  })
})
