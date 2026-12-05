// WELCOME TO THE NEW DESIGN — the one screen an operator who knew the previous layout is shown once, and
// can open from Help ▸ Welcome at any time (welcomeRule.ts has the rule for offering it).
//
// One dialog, read by scrolling, with nothing to step through:
//   1. the header: everything is still here, some of it moved, nothing here keys the radio;
//   2. CHANGED ON THIS COMPUTER: only the lines that are true here (the UI scale reset with its Keep,
//      the dark default, the Simple layout offer, the scaled-display question), so often none, and then
//      the block is not drawn;
//   3. WHERE THINGS WENT: the table of moves (whatMovedRows.ts), grouped by screen, the group of the
//      screen under the dialog first;
//   4. MAKE NEXUS YOURS: the looks, the layout and the boards, each a sentence and the way there;
//   5. the foot: the guides, the release notes, Report a problem, and Start operating.
//
// What it guarantees:
//   · NOTHING IS CHANGED BY READING IT, and nothing in it touches the radio or the transmit latch.
//     Every button either closes it, opens another screen, or answers a line of block 2 — save one:
//     the Open Spotting Network step's Continue (OsnStep.tsx, osnRule.ts), which answers that step.
//   · THE OPEN SPOTTING NETWORK STEP, where it is due, is a page of its own BEFORE the rest (`osn:
//     'first'`), or the whole of the dialog (`osn: 'only'`). Its box is ticked as it opens; its
//     Continue tells AppShell the answer, and only a Continue with the box ticked is a yes. Closed on
//     that page any other way, the answer is no. The rest of the welcome follows its Continue.
//   · THE KEYBOARD STARTS ON START OPERATING: Enter pressed without reading closes it and undoes nothing.
//   · NO BUTTON LIES UNDER STOP TX. Stop TX stays clickable above every dialog at its own place
//     (components/StopLayer.tsx), and that place depends on the screen under the box, so it is READ
//     from the stop layer's mirrors (`useStopClear`): the buttons of the body stand in one column on
//     the side of the box the mirror is not on, and a mirror reaching into the foot ends the box above
//     it. The mirror may lie over words, never over a button.
//   · ONE SCROLLER, the dialog's own; the foot stays in view at its end.
import { useCallback, useRef, useState } from 'react'
import { Dialog } from '../components/ui/Dialog'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'
import type { View } from '../features/registry'
import { MOVED_GROUPS, MOVED_ROWS, groupOfScreen, groupsInOrder } from './whatMovedRows'
import { OsnStepPage } from './OsnStep'

/** One thing that changed on this computer: its lines, and the buttons that answer it. */
export interface WelcomeChange {
  id: string
  lines: string[]
  actions: { label: string; run: () => void; /** The button also closes the welcome, for good. */ closes?: boolean }[]
}

interface Props {
  open: boolean
  /** Opened by itself at launch (transmit is off then, and the header says so), not from Help. */
  byItself: boolean
  /** The screen under the dialog: its group of moves is listed first. */
  view: View | undefined
  changes: WelcomeChange[]
  /** Closed, for good. Every "go there" button calls this first. */
  onClose: () => void
  onChooseTheme: () => void
  onChooseLayout: () => void
  onOpenGuide: () => void
  onOpenWalk?: () => void
  onOpenReport?: () => void
  /** The Open Spotting Network step: its own page before the rest, the whole dialog, or none. */
  osn?: 'first' | 'only' | null
  /** The step's answer: `true` only from its Continue with the box ticked. Called once, before any
   *  close the step's page makes. */
  onOsnAnswer?: (join: boolean) => void
}

/** The release notes. A link, so nothing is fetched until it is pressed, and then by the browser
 *  (externalLinks.ts routes it there in the desktop app). */
export const RELEASE_NOTES_URL = 'https://hamradiotools.io/whats-new/'

/** The box's greatest height, as a share of the window (styles.css `.ui-dialog`). */
const MAX_VH = 0.84
/** The least height the box keeps above a stop at its foot; shorter, and the stop is left over the body. */
const MIN_H = 200

/** Where Stop TX's mirrors stand over the box, written on the box for the sheet: `data-stop-side` (the
 *  side a mirror is on; the body's buttons take the other) and `--welcome-max-h` (the box ends above a
 *  mirror at its foot). With them, `--welcome-foot-h`: the foot's height, which the box's scroll keeps
 *  clear, so a button the keyboard walks to is never brought to rest under the foot.
 *  Returns the ref of the dialog's body: measured as it is drawn (before paint), and again when the
 *  stop layer, the foot's height or the window changes. */
function useStopClear(): (body: HTMLDivElement | null) => void {
  const watching = useRef<(() => void) | null>(null)
  return useCallback((body: HTMLDivElement | null) => {
    watching.current?.()
    watching.current = null
    const box = body?.closest<HTMLElement>('.ui-dialog')
    if (!body || !box) return
    const measure = () => {
      const b = box.getBoundingClientRect()
      const over = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')]
        .map((m) => m.getBoundingClientRect())
        .filter((q) => q.width > 0 && q.height > 0 && q.left < b.right && b.left < q.right && q.bottom > b.top)
      const foot = box.querySelector('.shell-welcome-foot')?.getBoundingClientRect().height ?? 0
      const footH = `${Math.ceil(foot)}px`
      if (box.style.getPropertyValue('--welcome-foot-h') !== footH) box.style.setProperty('--welcome-foot-h', footH)
      // The foot's band with the box at its natural height: a mirror reaching into it ends the box above it.
      const natural = b.top + Math.min(MAX_VH * window.innerHeight, box.scrollHeight)
      const low = over.filter((q) => q.bottom > natural - foot && q.top < natural && q.top - 1 - b.top >= MIN_H).map((q) => q.top - 1)
      const end = low.length ? Math.min(...low) : null
      const want = end == null ? '' : `${Math.floor(end - b.top)}px`
      if (box.style.getPropertyValue('--welcome-max-h') !== want) {
        if (want) box.style.setProperty('--welcome-max-h', want)
        else box.style.removeProperty('--welcome-max-h')
      }
      // The body's buttons stand on the right; a mirror on the right half of the box sends them left.
      const above = over.filter((q) => end == null || q.top < end)
      const mid = (b.left + b.right) / 2
      const side = above.some((q) => (q.left + q.right) / 2 > mid) ? 'right' : above.length ? 'left' : ''
      if ((box.dataset.stopSide ?? '') !== side) {
        if (side) box.dataset.stopSide = side
        else delete box.dataset.stopSide
      }
    }
    measure()
    const layer = document.querySelector('.stop-layer')
    const mo = new MutationObserver(measure)
    if (layer) mo.observe(layer, { childList: true, subtree: true, attributes: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    const foot = box.querySelector('.shell-welcome-foot')
    if (foot) ro?.observe(foot)
    ro?.observe(body)
    window.addEventListener('resize', measure)
    watching.current = () => {
      mo.disconnect()
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])
}

export function Welcome({ open, byItself, view, changes, onClose, onChooseTheme, onChooseLayout, onOpenGuide, onOpenWalk, onOpenReport, osn = null, onOsnAnswer }: Props) {
  const body = useStopClear()
  // The step's page and its box, both back to the start each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(open)
  const [pastOsn, setPastOsn] = useState(false)
  const [join, setJoin] = useState(true)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPastOsn(false)
      setJoin(true)
    }
  }
  const osnPage = osn != null && !pastOsn
  // THE KEYBOARD STARTS ON START OPERATING, and the screen opens at its top: the focus scrolls nothing
  // (the button is in the foot, which is in view at every scroll position). Taken as the button is
  // drawn, which is before the dialog looks for its first control; the callback never changes, so it
  // runs when the button mounts and not again.
  const start = useCallback((el: HTMLButtonElement | null) => el?.focus({ preventScroll: true }), [])
  // Closed, the keyboard goes back to where the welcome was opened from: Help's button (focusReturn.ts).
  const returnFocus = useFocusReturn(open)
  /** A "go there" button: the welcome closes for good, then the place opens. */
  const go = (there: (() => void) | undefined) => () => {
    onClose()
    there?.()
  }
  const here = groupOfScreen(view)
  const intro = byItself ? `${t('frame.welcome.intro')} ${t('frame.welcome.txOff')}` : t('frame.welcome.intro')
  /** The step's Continue: the answer, then the rest of the welcome, or the end where it is all there is. */
  const continueOsn = () => {
    onOsnAnswer?.(join)
    if (osn === 'only') onClose()
    else setPastOsn(true)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) return
        // Closed on the step's page by any way but its Continue: a no, never a yes.
        if (osnPage) onOsnAnswer?.(false)
        onClose()
      }}
      title={osn === 'only' ? t('osn.step.title') : t('frame.welcome.title')}
      description={osn === 'only' ? t('osn.intro') : intro}
      className="shell-welcome"
      onCloseAutoFocus={returnFocus}
    >
      {osnPage ? (
        <>
          <div className="shell-welcome-body" ref={body}>
            <OsnStepPage join={join} onJoin={setJoin} titled={osn !== 'only'} />
          </div>
          <div className="shell-welcome-foot">
            <div className="shell-welcome-foot-row">
              <span className="shell-welcome-links" />
              <button type="button" className="wizard-go" onClick={continueOsn}>
                {t('osn.step.continue')}
              </button>
            </div>
          </div>
        </>
      ) : (
      <>
      <div className="shell-welcome-body" ref={body}>
        {changes.length > 0 && (
          <section aria-labelledby="shell-welcome-changed">
            <h3 className="shell-welcome-h" id="shell-welcome-changed">
              {t('frame.welcome.changed.title')}
            </h3>
            {changes.map((c) => (
              <div className="shell-welcome-line" key={c.id} data-change={c.id}>
                <ul className="shell-welcome-lines">
                  {c.lines.map((words) => (
                    <li key={words}>{words}</li>
                  ))}
                </ul>
                <div className="shell-welcome-acts">
                  {c.actions.map((a) => (
                    <button key={a.label} type="button" className="wizard-everything" onClick={a.closes ? go(a.run) : a.run}>
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        )}

        <section aria-labelledby="shell-welcome-moved">
          <h3 className="shell-welcome-h" id="shell-welcome-moved">
            {t('frame.welcome.moved.title')}
          </h3>
          <p className="shell-welcome-sub">{t('frame.moved.intro')}</p>
          {groupsInOrder(here).map((id) => {
            const group = MOVED_GROUPS.find((g) => g.id === id)!
            return (
              <div className="shell-welcome-group" key={id} data-group={id}>
                <h4 className="shell-welcome-group-h">
                  {group.label()}
                  {id === here && <span className="shell-welcome-here"> ({t('frame.welcome.moved.here')})</span>}
                </h4>
                <table className="shell-moved-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('frame.moved.col.what')}</th>
                      <th scope="col">{t('frame.moved.col.from')}</th>
                      <th scope="col">{t('frame.moved.col.to')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MOVED_ROWS.filter((r) => r.group === id).map((r) => {
                      // The row's three cells, each a catalog entry named in the rows table, with the
                      // on-screen words its sentence names.
                      const words = r.words?.()
                      return (
                        <tr key={r.id} data-row={r.id}>
                          {[r.whatKey, r.fromKey, r.toKey].map((key, i) => {
                            const cell = t(key, words)
                            return i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          })}
        </section>

        <section aria-labelledby="shell-welcome-yours">
          <h3 className="shell-welcome-h" id="shell-welcome-yours">
            {t('frame.look.title')}
          </h3>
          <div className="shell-welcome-line">
            <p>
              {t('frame.look.intro')} {t('frame.look.later')}
            </p>
            <div className="shell-welcome-acts">
              <button type="button" className="wizard-everything" onClick={go(onChooseTheme)}>
                {t('frame.look.open')}
              </button>
            </div>
          </div>
          <div className="shell-welcome-line">
            <p>{t('frame.welcome.yours.layout', { full: t('layout.full'), simple: t('layout.simple') })}</p>
            <div className="shell-welcome-acts">
              <button type="button" className="wizard-everything" onClick={go(onChooseLayout)}>
                {t('frame.welcome.yours.layoutOpen')}
              </button>
            </div>
          </div>
          <p className="shell-welcome-boards">{t('frame.welcome.yours.boards', { boards: t('boards.menu.button'), arrange: t('boards.arrange') })}</p>
        </section>
      </div>

      <div className="shell-welcome-foot">
        <div className="shell-welcome-foot-row">
          <div className="shell-welcome-links">
            <button type="button" className="wizard-skip" onClick={go(onOpenGuide)}>
              {t('gettingStarted.title')}
            </button>
            {onOpenWalk && (
              <button type="button" className="wizard-skip" onClick={go(onOpenWalk)}>
                {t('firstContact.title')}
              </button>
            )}
            {/* The one way on that leaves the welcome open: it opens the browser, not a screen. */}
            <a className="wizard-skip" href={RELEASE_NOTES_URL} target="_blank" rel="noreferrer">
              {t('frame.welcome.notes')}
            </a>
            {onOpenReport && (
              <button type="button" className="wizard-skip" onClick={go(onOpenReport)}>
                {t('report.menu')}
              </button>
            )}
          </div>
          {/* The keyboard starts here: Enter on a screen nobody read yet closes it and undoes nothing. */}
          <button type="button" className="wizard-go" ref={start} onClick={onClose}>
            {t('frame.welcome.start')}
          </button>
        </div>
        <p className="shell-welcome-again">{t('frame.welcome.again', { help: t('topbar.help.label'), welcome: t('frame.welcome.menu') })}</p>
      </div>
      </>
      )}
    </Dialog>
  )
}
