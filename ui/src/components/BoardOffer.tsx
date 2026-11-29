// THE ACTIVITY OFFER'S LINE — "Contest started · Use “Run”? [Switch] [Not now]", in the screen's second row.
//
// When an activity starts (features/boards/activityOffer) and one of this screen's own boards carries its tag, the
// board is offered here, once. Nothing switches by itself.
//
// WHAT IT GUARANTEES
//   · IT NEVER TAKES THE KEYBOARD. Nothing in it is focused when it appears, and it does not appear while the
//     keyboard is in the row's section tabs, which it stands over: it waits until the keyboard has left them.
//   · IT NEVER SHOWS ON THE AIR. While the radio is on the air there is no line; the offer waits and stands once the
//     transmission has ended. A transmission that begins with the line up takes it down.
//   · SWITCH IS A BOARD SWITCH UNDER THE BOARD'S OWN LOCKS, read when it is PRESSED (features/widgets/boardLocks):
//     refused on the air, always. Under a contest's lock it is refused too, with ONE exception the operator ruled: the
//     offer made for the contest's own start (a contest beginning, Field Day switched on) is the one switch allowed,
//     because it is the operator's own press at the moment the lock arrives. Any other activity's offer keeps its
//     Switch off while the contest's lock holds.
//   · IT CHANGES ONE THING: which board the place shows (`showBoard`). It keys nothing, sends nothing, stops nothing.
//   · ONCE PER START: Switch and Not now both answer it, and it goes when its activity ends.
import { useEffect, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { answerOffer, offerOf, useOpenOffers, type OfferActivity } from '../features/boards/activityOffer'
import { homeFrame } from '../features/boards/homes'
import { placeHome } from '../features/boards/boardStore'
import { showBoard, useBoardInUse, useBoardLibrary } from '../features/widgets/boardHost'
import { placeLock, usePlaceLockOf } from '../features/widgets/boardLocks'

/** The place whose board a screen's row belongs to: an operating screen's is its frame's, Satellites' its section's.
 *  A screen with no board of its own in the row has none. */
const PLACE_OF_VIEW: Readonly<Record<string, string>> = { operate: 'ft', chat: 'tempo', phone: 'phone', cw: 'cw', rtty: 'rtty', psk: 'psk', jtty: 'jtty', sstv: 'sstv', aprs: 'aprs', js8: 'js8', sats: 'section-sats' }

/** What started, said whole. Each key written out, so the catalogue's checks can read them. */
function started(activity: OfferActivity): string {
  if (activity === 'contest') return t('boards.offer.contest')
  if (activity === 'fieldday') return t('boards.offer.fieldday')
  if (activity === 'activation') return t('boards.offer.activation')
  return t('boards.offer.satpass')
}

/** Whether the keyboard is in the row's section tabs now (the line stands over them, and would take them away). */
function useKeyboardInSections(): boolean {
  const read = () => typeof document !== 'undefined' && document.activeElement instanceof Element && document.activeElement.closest('.shell-sections') != null && document.activeElement.closest('.shell-offer') == null
  const [inside, setInside] = useState(read)
  useEffect(() => {
    const on = () => setInside(read())
    document.addEventListener('focusin', on)
    document.addEventListener('focusout', on)
    return () => {
      document.removeEventListener('focusin', on)
      document.removeEventListener('focusout', on)
    }
  }, [])
  return inside
}

/** The line for a screen (`view`), or null where there is nothing to offer there now. A hook, so the row can keep its
 *  section tabs where there is none. */
export function useBoardOffer(view: string): ReactNode {
  const place = PLACE_OF_VIEW[view] ?? ''
  const home = placeHome(place)
  const library = useBoardLibrary()
  const shown = useBoardInUse(place)
  const open = useOpenOffers()
  const lock = usePlaceLockOf(place)
  const typing = useKeyboardInSections()
  if (home == null || lock === 'air' || typing) return null
  const boards = (library.homes[home]?.boards ?? []).filter((b) => b.frame === homeFrame(home))
  const offer = offerOf(open, boards, shown?.id ?? null)
  if (!offer) return null
  const contestOwn = offer.activity === 'contest' || offer.activity === 'fieldday'
  const off = lock === 'contest' && !contestOwn
  const doSwitch = () => {
    // The lock of THIS moment: a transmission may have begun since the line was drawn.
    const now = placeLock(place)
    if (now === 'air' || (now === 'contest' && !contestOwn)) return
    showBoard(place, offer.board.id)
    answerOffer(offer.activity)
  }
  return (
    <div className="shell-edit shell-offer" role="group" aria-label={t('boards.offer.aria')}>
      <div className="shell-edit-words">
        <span className="shell-edit-badge">{started(offer.activity)}</span>
        <span className="shell-edit-name" title={offer.board.name}>
          {t('boards.offer.use', { name: offer.board.name })}
        </span>
      </div>
      <button type="button" className="theme-chip shell-offer-switch" aria-disabled={off || undefined} title={off ? t('boards.lock.contest') : undefined} onClick={off ? undefined : doSwitch}>
        {t('boards.offer.switch')}
      </button>
      <button type="button" className="theme-chip shell-offer-not" onClick={() => answerOffer(offer.activity)}>
        {t('boards.offer.notNow')}
      </button>
    </div>
  )
}

/** The line as a component (a test, a host with no tabs to keep). */
export function BoardOffer({ view }: { view: string }) {
  return <>{useBoardOffer(view)}</>
}
