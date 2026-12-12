import { describe, expect, it } from 'vitest'
import golden from './__fixtures__/contest-golden.json'
import { contestEntries } from './contestTable'
import { contestBadgeName, contestClubRefusal, contestName, contestSendsPower, contestShortName, contestSubmit } from '../fdEvent'
import { offTimeRule } from './contestOpTime'
import { contestDomain, multTotal } from './contestDomains'
import { groupContests } from './contestPick'

// ---------------------------------------------------------------------------
// ⭐ THE CONTESTS LOOK EXACTLY AS THEY DID WHEN THE SCREEN KEPT ITS OWN LISTS.
//
// `contest-golden.json` was written from the hand-written lists this screen kept before the rules
// file carried a contest's display facts (`CONTESTS`, `CLUB_SYNC_REFUSED`, `CONTESTS_SENDING_POWER`,
// the off-time table and the four county/QTH lists), by running those lists, once, before they were
// deleted. Every contest it holds must still be named, badged, ordered, answered for club sync and
// power, given its off time, and offered its value lists exactly as then — now from the station's
// answer for the bundled rules file. A contest added to the file later is not in it and needs no
// line here.
// ---------------------------------------------------------------------------

describe('every contest the screen used to list', () => {
  it('has the same name, short name, badge, upload address, club-sync and power answers and off time', () => {
    for (const was of golden.contests) {
      expect(
        {
          id: was.id,
          name: contestName(was.id),
          short: contestShortName(was.id),
          badge: contestBadgeName(was.id),
          submit: contestSubmit(was.id),
          clubRefusal: contestClubRefusal(was.id),
          sendsPower: contestSendsPower(was.id),
          offTime: offTimeRule(was.id),
        },
        was.id,
      ).toEqual(was)
    }
  })

  it('is listed, in the same order, with nothing left out', () => {
    const now = contestEntries().map((c) => c.id)
    expect(now.slice(0, golden.contests.length)).toEqual(golden.contests.map((c) => c.id))
    // With no dates known, the pick list is that order, all of it "Later".
    const later = groupContests(contestEntries(), [], null, 0).find((g) => g.key === 'later')!.rows.map((r) => r.id)
    expect(later.slice(0, golden.contests.length)).toEqual(golden.contests.map((c) => c.id))
  })

  it('offers the same value lists, in the same blocks, counting the same multipliers', () => {
    expect(golden.domains.length).toBe(7)
    for (const was of golden.domains) {
      const d = contestDomain(was.id)
      expect(d, was.id).toBeDefined()
      expect(
        { id: was.id, groups: d!.groups, total: d!.total, multTotal: multTotal(d!), same: d!.same ?? {} },
        was.id,
      ).toEqual(was)
    }
  })

  // POSITIVE CONTROL: the comparison sees one moved value.
  it('would see a name that moved', () => {
    const moved = { ...golden.contests[17], name: 'IL QSO Party' }
    expect(contestName(moved.id)).not.toBe(moved.name)
  })
})
