// ⭐ WHAT THE TWO FIELD DAYS SEND, EVENT BY EVENT: the sections a station outside the ARRL/RAC list
// gives (June: DX; winter: DX, MX and the sponsor's YT), and each event's class letters, held to the
// rules file the engine reads. A class of the other event keeps the contest from starting, in words.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ContestFieldSpec, FieldDayQso } from '../types'
import { CLASS_LETTERS, classKnown } from './fieldDayExchange'
import { blockerTarget, blockerText, startBlocker } from './contestStart'
import { editForm, editOf, modeOptions } from './contestEdit'
import { fdFieldOk } from './contestSlots'

const SECTION: ContestFieldSpec = { key: 'SECTION', kind: 'enum', required: true, domain: 'fd_sections' }
const CLASS: ContestFieldSpec = { key: 'CLASS', kind: 'pattern', required: true }
const takes = (event: string | undefined) =>
  ['WI', 'TER', 'DX', 'MX', 'YT', 'ZZ', ''].filter((s) => fdFieldOk(SECTION, s, undefined, null, event))

describe('the other station’s section', () => {
  it('winter takes DX, MX and YT beside the 85; June takes DX; neither takes an unknown one or a blank', () => {
    expect(takes('wfd')).toEqual(['WI', 'TER', 'DX', 'MX', 'YT'])
    expect(takes('arrlfd')).toEqual(['WI', 'TER', 'DX'])
  })

  it('typed in lower case too, as the boxes are', () => {
    expect(fdFieldOk(SECTION, ' mx ', undefined, null, 'wfd')).toBe(true)
  })

  it('CONTROL: another contest’s section box takes what it did', () => {
    expect(takes('some_contest')).toEqual(['WI', 'TER'])
  })

  it('an edit of a logged contact takes what the log line takes', () => {
    const row = { call: 'XE1ABC', class: '1H', section: 'TX', band: '20m', mode: 'CW', submode: '', whenUnix: 1 } as FieldDayQso
    const form = (section: string) => ({ ...editForm([row], [CLASS, SECTION]), fields: { CLASS: '1H', SECTION: section } })
    expect(editOf(form('MX'), [row], [CLASS, SECTION], undefined, null, 'wfd')).toMatchObject({
      edit: { rows: [[['CLASS', '1H'], ['SECTION', 'MX']]] },
    })
    expect(editOf(form('ZZ'), [row], [CLASS, SECTION], undefined, null, 'wfd')).toHaveProperty('why')
    expect(editOf(form('MX'), [row], [CLASS, SECTION], undefined, null, 'arrlfd')).toHaveProperty('why')
  })
})

describe('the class letters', () => {
  it('are the rules file’s own, for both events', () => {
    const seed = JSON.parse(readFileSync(resolve(process.cwd(), '../crates/tempo-core/src/fd_rules.seed.json'), 'utf8')) as {
      rulesets: { event: string }[]
    }
    for (const event of ['arrlfd', 'wfd']) {
      const patterns = JSON.stringify(seed.rulesets.find((r) => r.event === event)).match(/\^\[0-9\]\{1,2\}\[[A-Z]+\]\$/g) ?? []
      expect(new Set(patterns), event).toEqual(new Set([`^[0-9]{1,2}[${CLASS_LETTERS[event]}]$`]))
    }
  })

  it('each event knows its own and not the other’s; a blank and another contest are not judged', () => {
    expect(['2O', '1h', '12M', '3A', '2', 'H', '3AB'].filter((c) => classKnown('wfd', c))).toEqual(['2O', '1h', '12M'])
    expect(['3A', '1f', '2O', '1H'].filter((c) => classKnown('arrlfd', c))).toEqual(['3A', '1f'])
    expect(classKnown('wfd', ' ')).toBe(true)
    expect(classKnown('ilqp', '3A')).toBe(true)
  })

  it('a class of the other event keeps the contest from starting, and the sentence names the right letters', () => {
    const winter = startBlocker({ fdEvent: 'wfd', fdClass: '3A', fdSection: 'WI' }, null)!
    expect(blockerText(winter, 'Winter Field Day')).toBe(
      'Winter Field Day has no class 3A. Your class is the number of transmitters and one of these letters: H, I, O, M.',
    )
    expect(blockerTarget(winter)).toBe('field-day')
    const june = startBlocker({ fdEvent: 'arrlfd', fdClass: '2O', fdSection: 'WI' }, null)!
    expect(blockerText(june, 'ARRL Field Day')).toBe(
      'ARRL Field Day has no class 2O. Your class is the number of transmitters and one of these letters: A, B, C, D, E, F.',
    )
    // CONTROLS: the right class starts; a blank is still the blank's own sentence.
    expect(startBlocker({ fdEvent: 'wfd', fdClass: '2O', fdSection: 'WI' }, null)).toBeNull()
    expect(startBlocker({ fdEvent: 'wfd', fdClass: '', fdSection: 'WI' }, null)).toEqual({ fields: ['category'] })
    expect(startBlocker({ fdEvent: 'ilqp', fdClass: '3A', fdSection: 'WI' }, null)).toBeNull()
  })
})

it('an edit offers SSTV, so a contact logged as voice can be put right', () => {
  const row = { call: 'K1ABC', mode: 'PH', submode: '', band: '20m' } as FieldDayQso
  expect(modeOptions(row).map((m) => m.value)).toContain('SSTV')
})
