/** In-app confirmation for destructive actions.
 *
 * WHY THIS EXISTS. `window.confirm` is INERT in this webview. A JS confirm only appears if the
 * host implements WKWebView's `runJavaScriptConfirmPanel`; wry does not, so `confirm()` returns
 * `false` immediately and shows nothing. Every guard written as
 *
 *     if (!window.confirm('…')) return
 *
 * therefore returns instantly, and the action silently does nothing at all. Reported by the
 * operator on 2026-08-14 for Remove radio, then confirmed on Reset: no dialog, no effect, no
 * error. Fifteen destructive actions were built on it.
 *
 * WHY THE SUITE MISSED IT. Not, as first written here, because tests mocked `window.confirm` to
 * return `true` — nothing in the suite mocks it at all. It is simpler and worse: none of the
 * converted paths had ANY coverage. A guard nothing exercises cannot fail, whatever it returns.
 * `confirm.test.tsx` pins this primitive; `SettingsPanel.removeradio.test.tsx` pins one whole
 * path end to end, which is what would actually have caught it.
 *
 * THE LAST TWO ARE NOW CONVERTED (2026-09-18, operator sign-off: "fix the macOS confirms").
 * SetupHealth's Prove TX and SstvView's ISS 145.800 guard were held back because both are
 * transmit-path and moving them is a TX-behaviour change, not a UI pass. They sat for 32 days,
 * and the cost was exactly as predicted here: both read the inert `false` as "no", so each
 * BLOCKED its action — nothing ever keyed unasked, but on macOS Prove TX was a DEAD BUTTON and
 * SSTV could not be sent on 145.800 at all. Failing closed is what made a 32-day-old shipped
 * defect merely useless instead of dangerous, which is the argument for this file's default.
 * ⛔ NO `window.confirm` REMAINS in `ui/src`. Adding one back reintroduces the whole bug: it
 * shows nothing, returns false, and the action silently does not happen.
 *
 * FAIL CLOSED. If the host is not mounted, `confirmDialog` resolves FALSE — a destructive action
 * must never proceed unconfirmed. The opposite default would turn a missing dialog into a silent
 * deletion, which is the worse half of the same bug.
 */
import { useEffect, useRef, useState } from 'react'
import { Dialog } from './components/ui/Dialog'
import { focusedControl, giveBack, planReturn, type FocusReturn } from './focusReturn'

export interface ConfirmOptions {
  /** The question, as a title. Say what will happen, not "Are you sure?". */
  title: string
  /** What the operator needs to know before answering — scope, and what is NOT affected. */
  body?: string
  /** Label for the affirmative button. Name the ACT ("Remove radio"), never "OK". */
  confirmLabel?: string
  cancelLabel?: string
  /** Style the affirmative button as destructive. */
  danger?: boolean
}

/** Yes, no, or the second thing a question offers (`otherLabel`). */
export type Answer = boolean | 'other'

interface Request extends ConfirmOptions {
  otherLabel?: string
  resolve: (answer: Answer) => void
  /** The control the question was asked from (focused when `confirmDialog` was called). */
  opener: HTMLElement | null
}

let present: ((r: Request) => void) | null = null

/** Ask the operator to confirm. Resolves true only on an explicit yes. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return ask(opts, (answer) => answer === true)
}

/** Ask a question with a second thing to do, on a button of its own (`otherLabel`): 'other' only on
 *  that button, true only on an explicit yes, and false for everything else, as `confirmDialog`. */
export function chooseDialog(opts: ConfirmOptions & { otherLabel: string }): Promise<Answer> {
  return ask(opts, (answer) => answer)
}

function ask<T>(opts: ConfirmOptions & { otherLabel?: string }, read: (answer: Answer) => T): Promise<T> {
  if (!present) {
    // No host mounted. Refuse rather than proceed: see FAIL CLOSED above.
    console.error('confirmDialog: no <ConfirmHost/> mounted — refusing the action')
    return Promise.resolve(read(false))
  }
  // The control the question is asked from: the keyboard goes back to it when the question closes
  // — and, should a yes remove it, to the one that takes its place (focusReturn.ts).
  const opener = focusedControl()
  return new Promise<T>((resolve) => present?.({ ...opts, resolve: (answer) => resolve(read(answer)), opener }))
}


/** Mount ONCE, near the app root. */
export function ConfirmHost() {
  const [req, setReq] = useState<Request | null>(null)
  // The same request the state holds, kept where a callback can settle it without reading
  // through a render. Resolving inside a `setReq` updater would be a side effect in a function
  // React is free to call twice (StrictMode), and `close` reading `req` would answer whichever
  // request that closure captured rather than the one on screen.
  const pending = useRef<Request | null>(null)
  /** Planned by `close`, carried out once the dialog has let go of the keyboard. */
  const returning = useRef<FocusReturn | null>(null)

  useEffect(() => {
    present = (next) => {
      // A second question arriving while one is open REPLACES it, so the one being replaced must
      // be answered on its way out or its `await` never settles and the caller waits for the
      // lifetime of the window. Answered NO: the operator never saw it, and an unseen
      // destructive question is a refusal. Reachable from the fire-and-forget call sites in
      // RadioProgView, which do not await one another.
      // …and the keyboard goes back to where the FIRST was asked: the operator never left it.
      const first = pending.current
      first?.resolve(false)
      pending.current = first ? { ...next, opener: first.opener } : next
      setReq(pending.current)
    }
    return () => {
      present = null
    }
  }, [])

  const close = (answer: Answer) => {
    const opener = pending.current?.opener
    // Planned now, while the page is as the question found it — before the answer is acted on.
    returning.current = opener ? planReturn(opener, answer !== false) : null
    pending.current?.resolve(answer)
    pending.current = null
    setReq(null)
  }

  return (
    <Dialog
      open={req !== null}
      // ESC and overlay-click land here: anything that is not an explicit yes is a no.
      onOpenChange={(open) => {
        if (!open) close(false)
      }}
      title={req?.title ?? ''}
      description={req?.body}
      onCloseAutoFocus={(e) => {
        // Radix would focus a trigger this dialog does not have — which is to say, nothing.
        e.preventDefault()
        const plan = returning.current
        returning.current = null
        if (plan) giveBack(plan)
      }}
    >
      <div className="confirm-actions">
        <button type="button" className="settings-refresh" onClick={() => close(false)} autoFocus>
          {req?.cancelLabel ?? 'Cancel'}
        </button>
        {req?.otherLabel && (
          <button type="button" className="settings-refresh" onClick={() => close('other')}>
            {req.otherLabel}
          </button>
        )}
        <button
          type="button"
          className={req?.danger ? 'settings-save danger' : 'settings-save'}
          onClick={() => close(true)}
        >
          {req?.confirmLabel ?? 'Confirm'}
        </button>
      </div>
    </Dialog>
  )
}
