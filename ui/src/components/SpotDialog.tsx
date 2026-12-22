import { useEffect, useId, useState } from 'react'
import { postSpot } from '../api'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { parseOperatorNumber } from '../numInput'
import { onAmateurBand } from '../band'
import { useFocusReturn } from '../focusReturn'
import { Dialog } from './ui/Dialog'

// Compose + post a DX-cluster spot. The backend `post_spot` command validates the callsign,
// checks a cluster is connected, and sanitizes the line — this is just the reviewable popup the
// operator asked for: call + freq + comment, editable, one button to send. On ui/Dialog, drawn with
// the shared `.logconfirm` modal styling inside it (`.spot-dialog`, styles.css).
//
// THE DIALOG HOLDS THE KEYBOARD while it is up: Tab and Shift+Tab go round its own controls, and Esc
// closes it from any of them (ui/Dialog's trap). On a page of its own it let Tab walk out onto the
// screen behind it, and heard Esc in its three boxes only. Closed — cancelled, escaped or posted —
// the keyboard goes back to where the dialog was opened from (`useFocusReturn`): from a menu item,
// that menu's button; if that control has gone meanwhile (a row scrolled or refreshed away), its
// neighbour or its group, never the page itself.
//
// ⛔ FROM A BROWSER the same press rides the station's `spot` log change, which needs STATION
// CONTROL — it posts publicly from the station's own cluster login, so it is not a logging-grant
// action. Without that grant the Spot button is dead, and every press is confirmed first, naming
// the call and the frequency that will go out, exactly as the self-spot press is. Nothing is
// remembered between presses.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The callsign and the
// frequency the operator types are wire values that go to the cluster untouched — the dialog
// never formats either. The dial it opens on is filled in to 100 Hz (`.toFixed(4)`), as a spot
// is given: to the nearest kHz, a spot from 7.1733 went out as 7.173.
export function SpotDialog({
  open,
  onClose,
  initialCall,
  freqMhz,
  defaultComment,
}: {
  open: boolean
  onClose: () => void
  initialCall: string
  freqMhz: number
  defaultComment: string
}) {
  const [call, setCall] = useState(initialCall)
  const [freq, setFreq] = useState('')
  const [comment, setComment] = useState(defaultComment)
  const [busy, setBusy] = useState(false)
  const freqNoteId = useId()

  // The call box is the dialog's first control, so the trap puts the keyboard there as it opens.
  const returnFocus = useFocusReturn(open)

  // Filled as the dialog opens, and only then: the cockpits pass the LIVE dial and mode, and a box that
  // followed them posted the station on the frequency the radio had moved to, over whatever was typed.
  useEffect(() => {
    if (open) {
      setCall(initialCall)
      setFreq(freqMhz > 0 ? freqMhz.toFixed(4) : '')
      setComment(defaultComment)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the values of the moment it opens
  }, [open])

  // `parseFloat('14,074')` is 14 — a comma-decimal operator (Greek-Windows report, 2026-08)
  // spotted the whole cluster onto 14 MHz, out of band, and the Spot button looked perfectly
  // happy about it. The guard below is what turns an unreadable entry, or one in no amateur
  // band (kHz typed for MHz), into a greyed-out button and a line that says why, instead of a
  // wrong spot in front of everyone.
  const freqNum = parseOperatorNumber(freq)
  const freqOk = onAmateurBand(freqNum)
  const freqRefused = freq.trim() !== '' && !freqOk
  const canSpot = call.trim().length > 0 && freqOk

  const submit = async () => {
    if (!canSpot || busy) return
    setBusy(true)
    try {
      const c = call.trim().toUpperCase()
      await postSpot(freqNum, c, comment.trim())
      pushToast(t('spots.post.done', { call: c }), 'success', 2500)
      onClose()
    } catch (e) {
      // The station's refusal while a contest that allows spotting only over amateur RF runs
      // (Winter Field Day) is a token; it says why in words.
      pushToast(
        e === 'spotRfOnly' ? t('spots.post.rfOnly') : typeof e === 'string' ? e : t('spots.post.failed'),
        'error',
        e === 'spotRfOnly' ? 6000 : 3500,
      )
    } finally {
      setBusy(false)
    }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void submit()
  }

  // The dialog's name stays the short one it always had; the visible heading is the longer title.
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('spots.post.aria')}
      hideTitle
      className="spot-dialog"
      onCloseAutoFocus={returnFocus}
    >
      <div className="logconfirm">
        <div className="logconfirm-head">
          <h2>{t('spots.post.title')}</h2>
        </div>
        <label className="settings-field">
          <span className="settings-label">{t('spots.post.call.label')}</span>
          <input
            className="settings-input"
            value={call}
            onChange={(e) => setCall(e.target.value)}
            onKeyDown={onKey}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="settings-field">
          <span className="settings-label">{t('spots.post.freq.label')}</span>
          <input
            className={freqRefused ? 'settings-input invalid' : 'settings-input'}
            value={freq}
            inputMode="decimal"
            aria-invalid={freqRefused}
            aria-describedby={freqRefused ? freqNoteId : undefined}
            onChange={(e) => setFreq(e.target.value)}
            onKeyDown={onKey}
            autoComplete="off"
          />
        </label>
        {freqRefused && (
          <div id={freqNoteId} className="settings-error" role="alert">
            {t('spots.post.freq.outside')}
          </div>
        )}
        <label className="settings-field">
          <span className="settings-label">{t('spots.post.comment.label')}</span>
          <input
            className="settings-input"
            value={comment}
            maxLength={30}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={onKey}
            autoComplete="off"
          />
        </label>
        <div className="logconfirm-actions">
          <button type="button" className="logconfirm-discard" onClick={onClose}>
            {t('spots.post.cancel')}
          </button>
          <button type="button" className="logconfirm-log" onClick={submit} disabled={!canSpot || busy}>
            {busy ? t('spots.post.busy') : t('spots.post.submit')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
