// @vitest-environment jsdom
//
// BESIDE TUNE while Tune is the Flex radio's own carrier: the radio's tune power, and its own
// transmit timeout, or, when it reports none, the warning the operator signed, word for word
// ("Warn only": Tune still starts). Drawn as the LAST child of each TX strip, so the controls keep
// their places; a station without it renders nothing new.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { RadioTuneNote, tuneNoteWords } from './RadioTuneNote'
import { CockpitTxStrip } from './CockpitTxStrip'
import { OperateQsoStrip } from './OperateQsoStrip'
import type { RadioStatus } from '../types'

afterEach(cleanup)

/** The signed text's item 4, word for word. */
const SIGNED_WARNING =
  "The radio's transmit timeout is off. If Nexus or the network fails during a tune, nothing will " +
  'end the carrier. Set a transmit timeout in SmartSDR.'

/** Why a Tune press during a split FT over keyed nothing, word for word. */
const OVER_REFUSED =
  'Tune keys nothing while a transmit period is on the air with Split Operation on: the radio may be ' +
  'transmitting from a moved frequency. Press Tune again after it.'

/** Not keyed, TX armed (the strips' own tests' fixture), with `extra`. */
function radio(extra: Partial<RadioStatus>): RadioStatus {
  return {
    dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', txAllowed: true,
    txEnabled: true, transmitting: false, tuning: false, txBusyReason: null, rigKeyed: false,
    holdTxFreq: false, txEven: true, txCycleAuto: true, ...extra,
  } as unknown as RadioStatus
}

/** The note's text, or null when it renders nothing. */
function note(r: RadioStatus): string | null {
  const { container } = render(<RadioTuneNote radio={r} />)
  const text = container.querySelector('.radio-tune-note')?.textContent ?? null
  cleanup()
  return text
}

describe('the note beside Tune', () => {
  it('renders nothing on a station whose Tune is not the radio’s own carrier', () => {
    expect(note(radio({}))).toBeNull()
    expect(note(radio({ flexTune: null }))).toBeNull()
  })

  it('shows the radio’s tune power and its transmit timeout, in seconds or whole minutes', () => {
    expect(note(radio({ flexTune: { powerPct: 10, txTimeoutMs: 30_000 } }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s',
    )
    expect(note(radio({ flexTune: { powerPct: 25, txTimeoutMs: 600_000 } }))).toBe(
      'Radio tune power 25 %Radio TX timeout 10 min',
    )
    expect(note(radio({ flexTune: { powerPct: 10, txTimeoutMs: 1_500 } }))).toBe(
      'Radio tune power 10 %Radio TX timeout 1.5 s',
    )
  })

  it('shows the signed warning, word for word, when the radio reports no timeout or none yet', () => {
    for (const txTimeoutMs of [0, null, undefined]) {
      render(<RadioTuneNote radio={radio({ flexTune: { powerPct: 10, txTimeoutMs } })} />)
      const el = screen.getByRole('note')
      expect(el.textContent).toBe(`Radio tune power 10 %${SIGNED_WARNING}`)
      expect(el.classList.contains('warn')).toBe(true)
      cleanup()
    }
    // The control: with a timeout reported, no warning and no warning style.
    render(<RadioTuneNote radio={radio({ flexTune: { powerPct: 10, txTimeoutMs: 30_000 } })} />)
    expect(screen.getByRole('note').textContent).not.toContain(SIGNED_WARNING)
    expect(screen.getByRole('note').classList.contains('warn')).toBe(false)
  })

  it('says why Tune keys nothing when the licence refuses Nexus’s own tune tone here', () => {
    render(<RadioTuneNote radio={radio({ tuneToneRefused: true })} />)
    const el = screen.getByRole('note')
    expect(el.textContent).toBe(
      'Tune keys nothing here: its 1500 Hz tone would be outside your license privileges on this frequency.',
    )
    expect(el.classList.contains('warn')).toBe(true)
    cleanup()
    // The control: not refused, nothing.
    expect(note(radio({ tuneToneRefused: false }))).toBeNull()
  })

  it('says why Tune keys nothing when it was pressed during a transmit period with Split Operation on', () => {
    render(<RadioTuneNote radio={radio({ tuneOverRefused: true })} />)
    expect(screen.getByRole('note').textContent).toBe(OVER_REFUSED)
    cleanup()
    expect(note(radio({ tuneOverRefused: false }))).toBeNull()
  })

  it('says what power a Tune left the radio on when its own could not be given back', () => {
    render(<RadioTuneNote radio={radio({ tuneLeftAtPct: 10 })} />)
    const el = screen.getByRole('note')
    expect(el.textContent).toBe('Tune left the radio at 10 %: set your RF power')
    expect(el.classList.contains('warn')).toBe(true)
    cleanup()
    for (const none of [null, undefined]) expect(note(radio({ tuneLeftAtPct: none }))).toBeNull()
    // Both strips draw it: the one every cockpit shares and FT's.
    expect(tuneNoteWords(radio({ tuneLeftAtPct: 10 })).length).toBe(1)
    expect(tuneNoteWords(radio({})).length).toBe(0)
  })

  it('says that a Tune goes out at the power set on a radio whose power Nexus cannot set', () => {
    render(<RadioTuneNote radio={radio({ tunePowerNotSettable: true })} />)
    const el = screen.getByRole('note')
    expect(el.textContent).toBe("Tune goes out at the radio's own power: Nexus cannot set it")
    expect(el.classList.contains('warn')).toBe(true)
    cleanup()
    expect(note(radio({ tunePowerNotSettable: false }))).toBeNull()
    expect(tuneNoteWords(radio({ tunePowerNotSettable: true })).length).toBe(1)
  })

  it('says why Tune keys nothing when the licence refuses the radio’s carrier here', () => {
    expect(
      note(radio({ flexTune: { powerPct: 10, txTimeoutMs: 30_000 }, flexTuneRefused: true })),
    ).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s' +
        "Tune keys nothing here: the radio's own carrier would be outside your CW privileges on this frequency.",
    )
  })
})

describe('beside the ATU, while the ATU is the radio’s own', () => {
  const atu = (extra: Partial<NonNullable<RadioStatus['flexAtu']>>) => ({
    tune: { powerPct: 10, txTimeoutMs: 30_000 },
    status: 'NONE',
    refused: null,
    ...extra,
  })

  it('shows the same readouts, and the warning, with Tune not the radio’s own', () => {
    expect(note(radio({ flexAtu: atu({}) }))).toBe('Radio tune power 10 %Radio TX timeout 30 s')
    render(<RadioTuneNote radio={radio({ flexAtu: atu({ tune: { powerPct: 10, txTimeoutMs: 0 } }) })} />)
    const el = screen.getByRole('note')
    expect(el.textContent).toBe(`Radio tune power 10 %${SIGNED_WARNING}`)
    expect(el.classList.contains('warn')).toBe(true)
  })

  it('shows the radio’s word for its cycle, and nothing before the first', () => {
    expect(note(radio({ flexAtu: atu({ status: 'TUNE_SUCCESSFUL' }) }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 sRadio ATU: TUNE_SUCCESSFUL',
    )
    expect(note(radio({ flexAtu: atu({ status: 'TUNE_FAIL' }) }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 sRadio ATU: TUNE_FAIL',
    )
    expect(note(radio({ flexAtu: atu({ status: null }) }))).toBe('Radio tune power 10 %Radio TX timeout 30 s')
  })

  it('says why the last press started no cycle, in the station’s words, in place of the status', () => {
    const why = 'ATU not started: the radio refused it (0x5000002C).'
    expect(note(radio({ flexAtu: atu({ status: 'TUNE_SUCCESSFUL', refused: why }) }))).toBe(
      `Radio tune power 10 %Radio TX timeout 30 s${why}`,
    )
  })

  it('still says why Tune keys nothing when Tune is Nexus’s own tone beside the radio’s own ATU', () => {
    expect(note(radio({ flexAtu: atu({}), tuneToneRefused: true }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s' +
        'Tune keys nothing here: its 1500 Hz tone would be outside your license privileges on this frequency.',
    )
    expect(note(radio({ flexAtu: atu({}), tuneOverRefused: true }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s' + OVER_REFUSED,
    )
  })

  // #506: the line read like a licence refusal of the over itself, and a US Extra on 60 m FT8 took
  // it to mean he could not transmit. It is shown only while the current mode MAY key
  // (engine: `tx_allowed()`), so it says the refusal is the ATU's tune carrier alone.
  it('says why the ATU keys nothing on any CAT path, naming the tune carrier at the dial, and that the mode may transmit', () => {
    render(<RadioTuneNote radio={radio({ atuCarrierRefusedMhz: 14.024 })} />)
    expect(screen.getByRole('note').textContent).toBe(
      'ATU keys nothing here: its tune carrier would go out at your dial, 14.0240 MHz, outside what your license ' +
        'allows for a carrier. This refuses only the ATU: your current mode may transmit here.',
    )
    cleanup()
    expect(note(radio({ atuCarrierRefusedMhz: null }))).toBeNull()
  })

  it('on a 60 m channel, says the tune carrier must sit on the channel centre, and that FT8 may transmit (#506)', () => {
    expect(note(radio({ dialMhz: 5.3715, band: '60m', atuCarrierRefusedMhz: 5.3715 }))).toBe(
      "ATU keys nothing here: its tune carrier would go out at your dial, 5.3715 MHz, and on a 60 m channel a carrier must sit on the channel's center. " +
        'This refuses only the ATU: your current mode, FT8 included, may transmit here.',
    )
  })

  // Review of #506: off a channel the 60 m line was wrong. A dial just below the 60 m segment
  // (5.3505, FT8 at +1500 Hz on 5.3520) is refused for the ATU and is on no channel, so it gets
  // the general line. The 60 m line is chosen by a channel's span (centre −1.5 kHz to +1.4 kHz).
  it('off a 60 m channel the note does not claim one', () => {
    expect(note(radio({ dialMhz: 5.3505, band: '60m', atuCarrierRefusedMhz: 5.3505 }))).toBe(
      'ATU keys nothing here: its tune carrier would go out at your dial, 5.3505 MHz, outside what your license ' +
        'allows for a carrier. This refuses only the ATU: your current mode may transmit here.',
    )
    for (const mhz of [5.3305, 5.3334, 5.3465, 5.4035, 5.4064]) {
      expect(note(radio({ atuCarrierRefusedMhz: mhz })), `${mhz} is on a channel`).toContain('on a 60 m channel')
    }
    expect(note(radio({ atuCarrierRefusedMhz: 5.3335 })), 'just above ch 5.3320').not.toContain('on a 60 m channel')
  })

  it('says why the ATU keys nothing when the licence refuses the radio’s carrier here', () => {
    expect(note(radio({ flexAtu: atu({}), flexAtuRefused: true }))).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s' +
        "ATU keys nothing here: the radio's own carrier would be outside your CW privileges on this frequency.",
    )
  })

  it('with Tune the radio’s own too: the readouts once, then each line', () => {
    expect(
      note(
        radio({
          flexTune: { powerPct: 10, txTimeoutMs: 30_000 },
          flexTuneRefused: true,
          flexAtu: atu({ status: 'TUNE_SUCCESSFUL' }),
          flexAtuRefused: true,
        }),
      ),
    ).toBe(
      'Radio tune power 10 %Radio TX timeout 30 s' +
        "Tune keys nothing here: the radio's own carrier would be outside your CW privileges on this frequency." +
        "ATU keys nothing here: the radio's own carrier would be outside your CW privileges on this frequency." +
        'Radio ATU: TUNE_SUCCESSFUL',
    )
  })
})

describe('in the TX strips: the last child, after the controls and the TX state', () => {
  const tune = { flexTune: { powerPct: 10, txTimeoutMs: 0 } }

  it('the shared TX strip', () => {
    const { container } = render(
      <CockpitTxStrip radio={radio(tune)} onTune={() => {}} onStopTx={() => {}} />,
    )
    const strip = container.querySelector('.cockpit-txstrip')!
    expect(strip.lastElementChild?.classList.contains('radio-tune-note')).toBe(true)
    expect(strip.lastElementChild?.textContent).toBe(`Radio tune power 10 %${SIGNED_WARNING}`)
    // The controls are where they were: the cluster comes first, Tune and Stop TX in it.
    const cluster = strip.firstElementChild!
    expect(cluster.classList.contains('cq-txctl')).toBe(true)
    expect(screen.getByRole('button', { name: /^tune$/i }).closest('.cq-txctl')).toBe(cluster)
    expect(screen.getByRole('button', { name: /^stop tx$/i }).closest('.cq-txctl')).toBe(cluster)
    cleanup()
    // Without Tune on the screen there is nothing for it to sit beside.
    const bare = render(<CockpitTxStrip radio={radio(tune)} onStopTx={() => {}} />)
    expect(bare.container.querySelector('.radio-tune-note')).toBeNull()
  })

  it('Operate’s strip', () => {
    const noop = vi.fn()
    const { container } = render(
      <OperateQsoStrip
        qso={null}
        radio={radio(tune)}
        onSetMode={noop}
        onCallCq={noop}
        onResend={noop}
        onFreetext={noop}
        onLog={noop}
        onSetTxEnabled={noop}
        onSetTune={noop}
        onHaltTx={noop}
        onSetHoldTxFreq={noop}
      />,
    )
    // FT's strip says it in its note cell (one line, the highest note), never on a line of its own.
    const note = container.querySelector('.cockpit-ftstrip .ftstrip-note')!
    const said = note.querySelector('.ftstrip-note-words > .radio-tune-note')
    expect(said, 'the tune note is the note cell’s').not.toBeNull()
    expect(said!.textContent).toBe(`Radio tune power 10 %${SIGNED_WARNING}`)
    // One line, and it can cut the words: the whole of them on hover.
    const words = note.querySelector<HTMLElement>('.ftstrip-note-words')!
    expect(words.title).toBe(`Radio tune power 10 %\n${SIGNED_WARNING}`)
  })
})
