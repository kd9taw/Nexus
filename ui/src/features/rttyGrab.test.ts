import { describe, expect, it } from 'vitest'
import { classifyGrab, grabAt, tokenAt } from './rttyGrab'
import { contestDomain } from './contestDomains'
import { isFdClass } from '../fdEvent'

// Only example callsigns here (W1AW, K1ABC, W9XYZ, N0CALL and compounds of them) — this is
// the table a public repo publishes.

describe('tokenAt — the whitespace token under a caret offset', () => {
  const text = 'CQ TEST DE W1AW/P W1AW/P\r\nK'

  it('finds the token the offset falls inside, keeping the slash native selection breaks at', () => {
    expect(tokenAt(text, text.indexOf('W1AW') + 2)).toBe('W1AW/P')
    expect(tokenAt(text, text.indexOf('/P') + 1)).toBe('W1AW/P')
  })

  it('takes the token on the LEFT when the caret sits just past its last character', () => {
    // caretPositionFromPoint answers an insertion point: a click on the right half of the last
    // character lands AFTER it, on the space. That is still a click on the word.
    const end = text.indexOf('W1AW/P') + 'W1AW/P'.length
    expect(text[end]).toBe(' ')
    expect(tokenAt(text, end)).toBe('W1AW/P')
  })

  it('takes the token on the RIGHT when the caret sits at its first character', () => {
    expect(tokenAt(text, text.indexOf('DE'))).toBe('DE')
  })

  it('treats CR/LF as whitespace and answers nothing between two spaces', () => {
    expect(tokenAt(text, text.length)).toBe('K')
    expect(tokenAt(text, text.indexOf('\r') + 1)).toBe('')
    expect(tokenAt('CQ  W1AW', 3)).toBe('')
  })

  it('clamps an offset outside the string instead of reading past it', () => {
    expect(tokenAt('W1AW', 99)).toBe('W1AW')
    expect(tokenAt('W1AW', -3)).toBe('W1AW')
    expect(tokenAt('', 0)).toBe('')
  })
})

describe('classifyGrab — calls', () => {
  it.each([
    ['W1AW', 'W1AW'],
    ['K1ABC', 'K1ABC'],
    ['N0CALL', 'N0CALL'],
    ['w9xyz', 'W9XYZ'],
    // Compound calls, both halves of the slash.
    ['W1AW/P', 'W1AW/P'],
    ['VE3/K1ABC', 'VE3/K1ABC'],
    ['W9XYZ/7', 'W9XYZ/7'],
    ['KH6/W9XYZ/P', 'KH6/W9XYZ/P'],
    // PORTABLE: a US station outside its call area sends its call with the area's digit — the
    // "ends in a letter" rule belongs to the BASE call, never to the whole token.
    ['W1AW/7', 'W1AW/7'],
    ['K1ABC/9', 'K1ABC/9'],
    ['VE3/K1ABC/4', 'VE3/K1ABC/4'],
    ['K1ABC/M', 'K1ABC/M'],
    ['W9XYZ/MM', 'W9XYZ/MM'],
    ['N0CALL/QRP', 'N0CALL/QRP'],
    // Edge punctuation is stripped exactly as the sequencer's tokenizer strips it.
    ['W1AW?', 'W1AW'],
    ['(K1ABC),', 'K1ABC'],
  ])('%s → call %s', (token, call) => {
    expect(classifyGrab(token)).toEqual({ kind: 'call', value: call })
  })

  it('fills a FIGS-damaged call AS COPIED — the operator corrects it, the grab never refuses it', () => {
    // W1AW with the lost figures shift printing its 1 on the letters plane (Q). There is no
    // digit left in it at all, so a digit-requiring rule refuses the one call the operator most
    // needed help with.
    expect(classifyGrab('WQAW')).toEqual({ kind: 'call', value: 'WQAW' })
    expect(classifyGrab('KQABC/P')).toEqual({ kind: 'call', value: 'KQABC/P' })
  })
})

describe('classifyGrab — what is never a call (no-op, no toast)', () => {
  it.each([
    // The brief's list, every entry.
    '599', '5NN', 'CQ', 'DE', 'TU', 'TEST', 'QRZ', 'AGN', 'K', 'KN', 'SK', '73', 'RR73',
    // The sequencer's own keywords beyond it (seq.rs KEYWORDS, mirrored).
    'QSL', 'PSE', 'NAME', 'QTH', 'UR', 'RST', 'BK', 'NR',
    // 599 printed on the letters plane is still a report (seq.rs normalize_rst).
    'TOO', 'TNN',
    // Maidenhead squares, 4 and 6 characters. (RR73 above is one too.)
    'EN61', 'FN31PR', 'fn31',
    // Numbers, junk, bare punctuation, broken slashes, and words run into figures: a call
    // ends in a LETTER, which is the one rule that refuses NR001 and TU73.
    '14', '0400', '100W', '20M', 'NR001', 'TU73', '?', '', '/', 'W1AW/', '/W1AW', 'W1AW//P',
  ])('%j → nothing', (token) => {
    expect(classifyGrab(token)).toBeNull()
  })
})

describe('classifyGrab — a contest exchange, from the session\'s own received slots', () => {
  // The shape the session publishes (`snap.fieldDay.receives`): CQ WW RTTY's W/VE exchange is
  // the report, a CQ zone and a QTH. Nothing about the contest is written in the classifier —
  // the bounds and the domain come from here, so the same grab serves the next ruleset.
  const QTH = new Set(['IL', 'WI', 'ON'])
  const receives = [
    { key: 'RST', kind: 'rst', required: true },
    { key: 'ZN', kind: 'number', required: true, min: 1, max: 40, adif: 'CQZ' },
    { key: 'QTH', kind: 'enum', required: false, domain: 'cqww_w_ve' },
  ]
  const contest = {
    slots: receives,
    knownCode: (domain: string | undefined, v: string) => domain === 'cqww_w_ve' && QTH.has(v),
  }

  it('reads a zone into the ZONE slot, by the slot\'s own bounds', () => {
    expect(classifyGrab('5', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '5' })
    expect(classifyGrab('05', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '5' })
    expect(classifyGrab('40', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '40' })
    // Out of the slot's bounds is not this slot's value, and nothing else claims it.
    for (const bad of ['0', '00', '41', '599']) expect(classifyGrab(bad, contest)).toBeNull()
  })

  it('reads a zone that arrived on the letters plane (unshift-on-space garble)', () => {
    // "599 05 05" from a sender without USOS prints "599 PT PT" here: the space unshifts.
    expect(classifyGrab('PT', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '5' })
    expect(classifyGrab('QR', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '14' })
    expect(classifyGrab('RP', contest)).toEqual({ kind: 'exchange', slot: 'ZN', value: '40' })
    expect(classifyGrab('TP', contest), '50 is outside the slot').toBeNull()
  })

  it('reads a QTH the domain knows — before the letters-plane number it could also be', () => {
    expect(classifyGrab('IL', contest)).toEqual({ kind: 'exchange', slot: 'QTH', value: 'IL' })
    expect(classifyGrab('on', contest)).toEqual({ kind: 'exchange', slot: 'QTH', value: 'ON' })
    // WI is also 28 on the letters plane; the domain answers first.
    expect(classifyGrab('WI', contest)).toEqual({ kind: 'exchange', slot: 'QTH', value: 'WI' })
  })

  it('fills nothing from a domain this build carries no values for', () => {
    // The strip's own `inDomain` answers TRUE for an unknown domain, which is right for a
    // while-typing verdict and would make EVERY word a QTH here — callsigns included.
    const unknown = { slots: receives, knownCode: () => false }
    expect(classifyGrab('IL', unknown)).toBeNull()
    expect(classifyGrab('W1AW', unknown)).toEqual({ kind: 'call', value: 'W1AW' })
    // …and a caller that passes no predicate at all recognises no code either.
    expect(classifyGrab('IL', { slots: receives })).toBeNull()
    expect(classifyGrab('W1AW', { slots: receives })).toEqual({ kind: 'call', value: 'W1AW' })
  })

  it('refuses to guess between two slots that would both take the number', () => {
    const two = {
      slots: [
        { key: 'SERIAL', kind: 'serial', required: true, min: 1, max: 9999 },
        { key: 'ZN', kind: 'number', required: true, min: 1, max: 40 },
      ],
    }
    expect(classifyGrab('5', two), 'both slots accept 5 — a guess would file it wrong').toBeNull()
    // …and a number only one of them takes still lands.
    expect(classifyGrab('600', two)).toEqual({ kind: 'exchange', slot: 'SERIAL', value: '600' })
  })

  it('a CALL-shaped word stays a call, even where a slot would take its letters-plane number', () => {
    // CQ WPX RTTY receives a serial, and a serial's ceiling is four digits — wide enough to
    // swallow a callsign read as a number. W9OP is 2990 on the letters plane and W1RY is 2146,
    // and filing the station's own call as their serial is the one mistake this must not make:
    // a double-click on a call is the commonest gesture in the cockpit.
    const wpx = {
      slots: [
        { key: 'RST', kind: 'rst', required: true },
        { key: 'NR', kind: 'serial', required: true, min: 1, max: 9999 },
      ],
    }
    expect(classifyGrab('W9OP', wpx)).toEqual({ kind: 'call', value: 'W9OP' })
    expect(classifyGrab('W1RY', wpx)).toEqual({ kind: 'call', value: 'W1RY' })
    // POSITIVE CONTROL: the garble path is not gone — a word that could not be a callsign
    // still fills the slot (PT is 05, and two characters are never a call).
    expect(classifyGrab('PT', wpx)).toEqual({ kind: 'exchange', slot: 'NR', value: '5' })
  })

  it('still grabs calls, and still refuses the report', () => {
    expect(classifyGrab('W1AW', contest)).toEqual({ kind: 'call', value: 'W1AW' })
    expect(classifyGrab('599', contest)).toBeNull()
    expect(classifyGrab('5NN', contest)).toBeNull()
  })

  it('POSITIVE CONTROL: outside a contest the same tokens are not exchange values', () => {
    // Without this, a classifier that always answered would pass the block above.
    for (const token of ['5', '05', 'PT', 'IL', 'ON']) expect(classifyGrab(token)).toBeNull()
    // …and WI outside a contest is neither a state nor a number nor a two-letter call.
    expect(classifyGrab('WI')).toBeNull()
  })
})

describe('the ARRL RTTY Roundup: a state or a serial, into its own box', () => {
  // The session's receives for either role (the rules seed): RST, then QTH (a W/VE station's state
  // or province) and NR (a DX station's serial). The cockpit's own `knownCode`: the domain registry.
  const rru = {
    slots: [
      { key: 'RST', kind: 'rst' },
      { key: 'QTH', kind: 'enum', domain: 'arrl_rtty_qth' },
      { key: 'NR', kind: 'serial' },
    ],
    knownCode: (domain: string | undefined, v: string) => contestDomain(domain)?.codes.has(v) ?? false,
  }
  it('a state or province fills QTH, a serial fills NR, and a call is a call', () => {
    expect(classifyGrab('IL', rru)).toEqual({ kind: 'exchange', slot: 'QTH', value: 'IL' })
    expect(classifyGrab('LB', rru)).toEqual({ kind: 'exchange', slot: 'QTH', value: 'LB' })
    expect(classifyGrab('12', rru)).toEqual({ kind: 'exchange', slot: 'NR', value: '12' })
    expect(classifyGrab('1001', rru)).toEqual({ kind: 'exchange', slot: 'NR', value: '1001' })
    // ⚠️ A three-digit serial that reads as a report (the rules' own example, "WK6I 599 428") is
    // left to the operator, as in every serial contest: the grab cannot tell it from an RST.
    expect(classifyGrab('428', rru)).toBeNull()
    expect(classifyGrab('K9CT', rru)).toEqual({ kind: 'call', value: 'K9CT' })
    expect(classifyGrab('599', rru)).toBeNull()
  })
  it('Alaska and Hawaii are not on its list (they are DXCC entities here), so they are not grabbed as a state', () => {
    expect(classifyGrab('AK', rru)).toBeNull()
    expect(classifyGrab('HI', rru)).toBeNull()
  })
})

describe('the two Field Days: a class as sent, into the Class box', () => {
  // What the cockpit passes: the session's two slots, the section list, and its event's classes.
  const fieldDay = (event: string) => ({
    slots: [
      { key: 'CLASS', kind: 'pattern', required: true },
      { key: 'SECTION', kind: 'enum', required: true, domain: 'fd_sections' },
    ],
    knownCode: (domain: string | undefined, v: string) => contestDomain(domain)?.codes.has(v) ?? false,
    isClass: (v: string) => isFdClass(event, v),
  })
  const winter = fieldDay('wfd')
  const june = fieldDay('arrlfd')
  const cls = (value: string) => ({ kind: 'exchange', slot: 'CLASS', value })

  it.each(['1H', '12O', '3I', '2M', '1O', '6M', '10I', '25O'])('winter: %s → Class', (v) => {
    expect(classifyGrab(v, winter)).toEqual(cls(v))
    expect(classifyGrab(v.toLowerCase() + ',', winter)).toEqual(cls(v))
  })

  it.each(['2A', '1D', '3F', '1B', '4C', '1E', '12E', '28A'])('June: %s → Class', (v) => {
    expect(classifyGrab(v, june)).toEqual(cls(v))
  })

  it('a blank event is ARRL Field Day, as everywhere else', () => {
    expect(classifyGrab('2A', fieldDay(''))).toEqual(cls('2A'))
    expect(classifyGrab('1H', fieldDay(''))).toBeNull()
  })

  it('only with that contest on: never the other event’s class, and none in another contest or outside one', () => {
    for (const v of ['1H', '12O', '3I', '2M']) expect(classifyGrab(v, june), v).toBeNull()
    for (const v of ['2A', '1D', '3F']) expect(classifyGrab(v, winter), v).toBeNull()
    for (const v of ['1H', '2M', '2A', '1D']) {
      expect(classifyGrab(v), `${v} outside a contest`).toBeNull()
      expect(classifyGrab(v, fieldDay('ilqp')), `${v} in another contest`).toBeNull()
      // A contest that receives no class has no box for one.
      expect(classifyGrab(v, { ...winter, slots: [winter.slots[1]] }), `${v} with no Class box`).toBeNull()
    }
  })

  it('a call is a call, a section a section, and a report nothing', () => {
    for (const ctx of [winter, june]) {
      for (const call of ['W1H', 'W1AW', 'K1ABC', 'W1AW/1', 'N0CALL/M', 'K2M']) {
        expect(classifyGrab(call, ctx), call).toEqual({ kind: 'call', value: call })
      }
      for (const section of ['WI', 'EPA', 'IL']) {
        expect(classifyGrab(section, ctx), section).toEqual({ kind: 'exchange', slot: 'SECTION', value: section })
      }
      // 59O and 33E are 599 and 333 with the last figure printed on the letters plane.
      for (const report of ['599', '5NN', 'TOO', '59O', '57I', '33E']) expect(classifyGrab(report, ctx), report).toBeNull()
      expect(classifyGrab('DX', ctx)).not.toEqual(cls('DX'))
    }
  })

  it('a band is no class: 40M could be either, so it is left to type', () => {
    for (const band of ['10M', '15M', '20M', '40M', '80M', '160M']) expect(classifyGrab(band, winter), band).toBeNull()
    for (const band of ['2M', '6M', '40M']) expect(classifyGrab(band, june), band).toBeNull()
  })

  it('garbled text takes nothing', () => {
    // EA is 3A and QH is 1H with the figures shift lost: two letters, which could be anything.
    for (const v of ['EA', 'QH', 'H1', '1HH', '1H2', '123H', '0H', '00O', '1-H', 'H', '1']) {
      expect(classifyGrab(v, winter), v).toBeNull()
      expect(classifyGrab(v, june), v).toBeNull()
    }
  })
})

describe('grabAt — the offset and the classifier together', () => {
  it('grabs the compound call under the caret from a live-looking transcript', () => {
    const text = 'RYRYRY CQ TEST DE VE3/K1ABC VE3/K1ABC CQ\r\n'
    expect(grabAt(text, text.indexOf('K1ABC') + 3)).toEqual({ kind: 'call', value: 'VE3/K1ABC' })
    expect(grabAt(text, text.indexOf('TEST') + 1)).toBeNull()
  })
})
