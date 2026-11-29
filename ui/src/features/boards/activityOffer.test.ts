// THE ACTIVITY OFFER, AS RULES (features/boards/activityOffer): which activity has STARTED and is still waiting for an
// answer, and which board is offered for it. Pure: the line that shows it is components/BoardOffer.
import { describe, expect, it } from 'vitest'
import { NO_ACTIVITY, followActivities, offerOf, type ActivitiesNow, type OfferState } from './activityOffer'
import type { Board } from './boardSchema'

const now = (over: Partial<ActivitiesNow> = {}): ActivitiesNow => ({ ...NO_ACTIVITY, ...over })
const board = (id: string, tags?: string[]): Board => ({ v: 1, id, name: id.toUpperCase(), frame: 'ft', layouts: { xl: { cols: 1, cells: [] } }, ...(tags ? { tags } : {}) }) as unknown as Board
const run = (...steps: ActivitiesNow[]): OfferState => steps.reduce<OfferState>((s, n) => followActivities(s, n), { seen: null, open: [] })

describe('what has started', () => {
  it('an activity already under way when the window opens has not started: nothing is offered for it', () => {
    expect(run(now({ contest: true, satpass: true })).open).toEqual([])
  })

  it('each of the four starts when it goes from off to on, and is open until it ends', () => {
    for (const a of ['contest', 'fieldday', 'activation', 'satpass'] as const) {
      expect(run(now(), now({ [a]: true })).open, a).toEqual([a])
      expect(run(now(), now({ [a]: true }), now({ [a]: true })).open, `${a}: still on`).toEqual([a])
      expect(run(now(), now({ [a]: true }), now()).open, `${a}: ended`).toEqual([])
    }
  })

  it('a start is offered once: answered, it does not open again while the activity goes on; a new start after it ends does', () => {
    const started = run(now(), now({ contest: true }))
    const answered: OfferState = { ...started, open: started.open.filter((a) => a !== 'contest') }
    expect(followActivities(answered, now({ contest: true })).open).toEqual([])
    const ended = followActivities(answered, now())
    expect(followActivities(ended, now({ contest: true })).open).toEqual(['contest'])
  })

  it('two under way are both open, in the fixed order', () => {
    expect(run(now(), now({ satpass: true, contest: true })).open).toEqual(['contest', 'satpass'])
  })
})

describe('which board is offered', () => {
  const boards = [board('plain'), board('run', ['contest']), board('run2', ['contest', 'fieldday']), board('birds', ['satpass']), board('dx', ['dxchase'])]

  it('the first board of the screen that carries the started activity’s tag, and never the board already on screen', () => {
    expect(offerOf(['contest'], boards, 'plain')).toEqual({ activity: 'contest', board: boards[1] })
    expect(offerOf(['contest'], boards, 'run'), 'on a tagged board already: nothing to offer').toBeNull()
    expect(offerOf(['satpass'], boards, 'plain')).toEqual({ activity: 'satpass', board: boards[3] })
    expect(offerOf(['fieldday'], boards, 'run')).toEqual({ activity: 'fieldday', board: boards[2] })
  })

  it('nothing where no board of the screen carries the tag, and nothing ever for DX chase, which has no start', () => {
    expect(offerOf(['activation'], boards, 'plain')).toBeNull()
    expect(offerOf([], boards, 'plain')).toBeNull()
    expect(offerOf(['dxchase' as never], boards, 'plain')).toBeNull()
  })

  it('with two open, the first in the fixed order that has a board', () => {
    expect(offerOf(['activation', 'satpass'], boards, 'plain')?.activity).toBe('satpass')
    expect(offerOf(['contest', 'satpass'], boards, 'plain')?.activity).toBe('contest')
  })
})
