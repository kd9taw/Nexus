// @vitest-environment jsdom
//
// THE DIGITAL TRANSMIT STRIP (components/DigitalStrip): every screen's transmit cluster with the digital cockpits'
// cells round it. Proved here before any cockpit stands on it: the cells' order (ARM · MODE · STATE · GOING OUT · NOTE
// · METERS · ROTOR), a left-out cell leaving the order of the rest; ATU in its slot whether or not the radio reports a
// tuner; Stop TX the fourth button in every state; the alarm cell always drawn in the note; the rotor in one home.
import { readFileSync } from 'node:fs'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { DigitalStrip, rotorHome } from './DigitalStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { ShellSlotHost } from '../shell/shellSlots'
import type { RadioStatus } from '../types'
import { cmpSpec, parseRules } from '../cssCascade'

vi.mock('../api', () => ({ dismissTxAlarm: vi.fn() }))

afterEach(cleanup)

const RADIO = { txEnabled: true, txAllowed: true, transmitting: false, tuning: false, atu: null } as unknown as RadioStatus

function stripAt(tier: BoardTier, radio: Partial<RadioStatus> = {}, cells: Partial<Parameters<typeof DigitalStrip>[0]> = {}) {
  return render(
    <FrameInfoProvider value={{ tier, width: 1000, widgets: new Set() }}>
      <ShellSlotHost name="modeTools" className="slot-host" />
      <main className="board-frame">
        <DigitalStrip
          screen="rtty"
          active
          radio={{ ...RADIO, ...radio }}
          onSetTxEnabled={() => {}}
          onTune={() => {}}
          onAtuTune={() => {}}
          onStopTx={() => {}}
          alarm={<div className="ch-txalarm" />}
          mode={<button type="button">Auto</button>}
          state={<button type="button">Abort</button>}
          out={<span>TX line</span>}
          note={<>advice</>}
          power={<span>power</span>}
          meters={<span>bars</span>}
          rotor={<span>rotor</span>}
          {...cells}
        />
      </main>
    </FrameInfoProvider>,
  )
}

const cellOrder = (c: HTMLElement) =>
  [...c.querySelectorAll('.cockpit-txstrip .op-controls, .cockpit-txstrip .dstrip-mode, .cockpit-txstrip .cq-statecap, .cockpit-txstrip .dstrip-state, .cockpit-txstrip .dstrip-out, .cockpit-txstrip .dstrip-note, .cockpit-txstrip .dstrip-meters, .cockpit-txstrip .dstrip-rotor')].map((e) =>
    e.classList.contains('op-controls') ? 'arm' : e.classList.contains('cq-statecap') ? 'lamp' : e.className.replace('dstrip-', '').split(' ')[0],
  )

describe('the digital strip', () => {
  it('stands its cells in one order, and a left-out cell leaves the rest in it', () => {
    const { container } = stripAt('lg')
    expect(cellOrder(container)).toEqual(['arm', 'mode', 'lamp', 'state', 'out', 'note', 'meters', 'rotor'])
    cleanup()
    const bare = stripAt('lg', {}, { mode: undefined, out: undefined, rotor: undefined })
    expect(cellOrder(bare.container)).toEqual(['arm', 'lamp', 'state', 'note', 'meters'])
  })

  it('draws ATU in its slot whether or not the radio reports a tuner, and Stop TX is the fourth button', () => {
    for (const atu of [null, false, true]) {
      const { container } = stripAt('lg', { atu } as Partial<RadioStatus>)
      const arm = [...container.querySelectorAll<HTMLButtonElement>('.op-controls > button')]
      expect(arm.map((b) => b.className.split(' ')[1])).toEqual(['monitor', 'tune', 'atu', 'stop'])
      expect(arm[2].disabled, `ATU with atu=${atu}`).toBe(atu == null)
      // Both faces in the box, so its width is the widest face's in every state.
      expect([...arm[2].querySelectorAll('.txstrip-face')].map((f) => f.textContent)).toEqual(['ATU', 'ATU ON'])
      cleanup()
    }
  })

  it('says where the radio transmits when it does not hold the shift shown, in place of the advisory', () => {
    const note = (radio: Partial<RadioStatus>) => {
      const { container } = stripAt('lg', radio)
      const words = [...container.querySelectorAll('.dstrip-note > .dstrip-advice')].map((e) => e.textContent)
      cleanup()
      return words
    }
    expect(note({ txEmissionMhz: 144.39 })).toEqual(['advice'])
    const [held, ...rest] = note({ txEmissionMhz: 143.79, repeaterNotTaken: 'holds', transmitting: true })
    expect(held).toMatch(/not set.*143\.79000 MHz/)
    expect(rest).toEqual([])
    const [unknown] = note({ txEmissionMhz: 144.39, repeaterNotTaken: 'unknown' })
    expect(unknown).toMatch(/not set/)
    expect(unknown).not.toContain('144.39')
  })

  it('keeps the alarm cell in the note in every state', () => {
    for (const note of [undefined, <>advice</>]) {
      const { container } = stripAt('lg', {}, { note })
      expect(container.querySelector('.cockpit-txstrip .dstrip-note > .ch-txalarm')).not.toBeNull()
      cleanup()
    }
  })

  it('marks the readout that holds the alarm cell, so it keeps the alarm cell’s floor and one height', () => {
    // At 514×342 the readout stood on a full line at a zero floor, squeezed to 8 px, and the alarm's words were clipped
    // out of sight (alarmcell-probe): the class carries the floor (cockpit-panes.css `.cockpit-txstrip-readout-alarm`).
    const { container } = stripAt('sm')
    const readout = container.querySelector('.cockpit-txstrip-readout')
    expect(readout?.querySelector('.dstrip-note > .ch-txalarm')).not.toBeNull()
    expect(readout?.classList.contains('cockpit-txstrip-readout-alarm')).toBe(true)
  })

  it('puts the rotor in the strip from lg and in the shell row at md, never both', () => {
    expect(rotorHome('md')).toBe('shell')
    for (const tier of ['lg', 'xl', 'sm'] as BoardTier[]) expect(rotorHome(tier)).toBe('strip')
    const md = stripAt('md')
    expect(md.container.querySelector('.cockpit-txstrip .dstrip-rotor')).toBeNull()
    expect(md.container.querySelector('.slot-host .dstrip-rotor')).not.toBeNull()
    cleanup()
    const lg = stripAt('lg')
    expect(lg.container.querySelector('.cockpit-txstrip .dstrip-rotor')).not.toBeNull()
    expect(lg.container.querySelector('.slot-host .dstrip-rotor')).toBeNull()
  })

  it('below md a keyboard screen leaves the meters and the rotor to its dock; SSTV keeps them; from md the strip has them', () => {
    for (const tier of ['xs', 'sm', 'md', 'lg'] as BoardTier[]) {
      for (const where of ['dock', 'strip'] as const) {
        const { container } = stripAt(tier, {}, { narrowExtras: where })
        const narrow = (tier === 'xs' || tier === 'sm') && where === 'dock'
        expect(container.querySelector('.cockpit-txstrip .dstrip-meters') != null, `${tier} ${where}: meters in the strip`).toBe(!narrow)
        expect(container.querySelector('.dstrip-rotor') != null, `${tier} ${where}: a rotor drawn by the strip`).toBe(!narrow)
        cleanup()
      }
    }
  })

  it('gives an empty rotor slot no room on the line: no rotor answering, the tail is not drawn', () => {
    // RotorStrip draws nothing while no rotator answers. Its slot at the strip's end stayed a box of no width, so a
    // line the other cells fill exactly broke before it onto a second line of no height, and the strip's row gap made
    // RTTY's strip 3 px taller with no rotor at all (1600×900: 40 → 43 px). Computed through the real sheets, with the
    // browser's own selector matching, so a rule the cascade loses, or one that never matches, fails here.
    const blank = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
    const rules = parseRules(['../styles.css', '../cockpit-panes.css', './radioScreen.css', './digitalStrip.css'].map(read).join('\n'))
    const display = (el: Element) => {
      let win: (typeof rules)[number] | null = null
      for (const r of rules) {
        if (!r.decls.some((d) => d.prop === 'display')) continue
        let hit = false
        try {
          hit = el.matches(r.selector)
        } catch {
          hit = false
        }
        if (hit && (!win || cmpSpec(r.spec, win.spec) >= 0)) win = r
      }
      return win?.decls.filter((d) => d.prop === 'display').pop()?.value ?? null
    }
    const Silent = () => null
    for (const [rotor, drawn] of [[<Silent />, false], [<span>ROTOR 123°</span>, true]] as const) {
      const { container } = stripAt('lg', {}, { rotor })
      const tail = container.querySelector('.cockpit-txstrip-tail')
      expect(tail, 'the rotor slot').not.toBeNull()
      expect(display(tail!) !== 'none', `rotor ${drawn ? 'answering' : 'silent'}: the slot drawn`).toBe(drawn)
      cleanup()
    }
  })
})
