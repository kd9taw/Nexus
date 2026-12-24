// SETTINGS ▸ APP ▸ OPEN SPOTTING NETWORK — the two switches, what each one sends, the status line,
// the count of records sent, the records waiting to be sent and the way to delete them.
//
// What it guarantees:
//   · THE TWO SWITCHES ARE SEPARATE and each says in a line what it does; everything each one sends
//     and the server keeps is the disclosure under them, in full. They are form fields: turned on,
//     nothing changes until Apply. TURNED OFF, each acts at once (`osnOff` in SettingsPanel.tsx), and `saved` stays
//     the table from before that until the next Apply, so a switch turned off and on again gives no new yes.
//   · THE OUTBOX SHOWN IS THE FILE THAT IS POSTED, byte for byte, but for one thing: a record whose
//     score the operator was not shown (`"shown":false`) has its `p` drawn as ••• here, with a note
//     saying so, so the screen never reveals a score that was hidden (the network's answer to the
//     question). The file, and so what is posted, is untouched; a line that is not a record is drawn
//     as it is. The station reads the file and this draws that text in a box of its own that scrolls.
//   · "Delete unsent records" removes that file at once (it sends nothing), and the box shows the
//     result read back from the station.
//   · EACH RADIO WINDOW HAS ITS OWN: the count and the file say they are this window's, so the Delete
//     under them is; from a computer driving the station, the radio window it drives. In the words
//     already there, not a line of their own: the App tab is held to its length (settings probe).
//   · THE COUNT is a plain running total of the records the server has accepted: there is no limit.
//   · THE CREDIT LINE IS THE REPLY'S OWN TEXT, never a copy in the code.
//   · WHAT IS SENT IS ON SCREEN ABOVE THE SWITCHES, always open (`OsnConsentPoints`, the points the
//     network's guide requires and what the band figures ask), and turning either switch on records that it was seen (`consented`):
//     until a screen like this one was answered, the station sends nothing whatever the switches say, so
//     without it both are drawn off here, and a click turns on the one clicked. The points and every switch
//     are one box that is never split over two columns (styles.css `.osn-choice`).
//   · THE BAND FIGURES HAVE NO SWITCH: a line says whether they are in use, which takes one of the two
//     switches and the operator's yes. That yes is given here by "Use the band figures", or by turning a
//     switch on where BOTH are off as SAVED (a fresh start, under the full text). A switch turned on beside
//     the other does not give it, nor one turned off and on again before Save. While they are in use, their notices can be turned off.
//   · AND IT IS TAKEN BACK AS EASILY: "Stop using the band figures" stands where "Use" was and leaves the two
//     switches alone, and both switches off ends it. A switch tried and turned off again before Save leaves
//     the network's table as it is saved, the consent included.
//   · "SHARE WHAT MY RADIO DECODES" IS A THIRD SWITCH, under "Share how my calls end", which it needs: without
//     it no switch is drawn, only a line under its name saying so (as the band figures' line does). What it sends is one of the consent
//     points above it. A switch turned on where BOTH were off as SAVED (a fresh start) sets it to follow
//     "Share how my calls end" (an operator ruling: on where outcomes are on); otherwise it is the
//     operator's own, and both switches off ends it, as the band figures' yes. Its batches are too many
//     to show, so they are counted, periods and messages, sent and waiting, and "Delete unsent decodes"
//     removes those waiting at once, the outcome records untouched.
//   · SET AT THE STATION ONLY: from a computer driving the station both switches are read-only and say
//     so. Taking part is consent given at the shack, and a save from afar keeps the shack's switches.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { deleteOsnUnsent, deleteOsnUnsentHeard, getOsnScores, getOsnStationPreview, getOsnView } from '../api'
import { documentLang, getLocale, t } from '../i18n'
import { utcClock, zonePair } from '../features/zoneTime'
import { OsnConsentPoints } from '../shell/OsnStep'
import type { OsnHeardCount, OsnSettings as OsnSwitches, OsnView } from '../types'

/** The outbox as drawn: each record whose `shown` is false with its `p` as •••, every other line as
 *  it is. Only the screen changes; the file is posted untouched. */
function maskHidden(file: string): string {
  return file
    .split('\n')
    .map((line) => {
      let r: unknown
      try {
        r = JSON.parse(line)
      } catch {
        return line
      }
      const rec = r as { p?: unknown; shown?: unknown } | null
      if (!rec || typeof rec !== 'object' || rec.shown !== false || typeof rec.p !== 'number') return line
      return line.replace(/(?<=[{,])"p":\s*-?[0-9.eE+-]+/, '"p":•••')
    })
    .join('\n')
}

/** A count of what the radio decodes, as the section's lines name it, in the operator's own digits. */
function heardCount(n: OsnHeardCount | undefined): { periods: string; messages: string } {
  const lang = documentLang(getLocale())
  return { periods: (n?.periods ?? 0).toLocaleString(lang), messages: (n?.messages ?? 0).toLocaleString(lang) }
}

/** How often the open section reads the status line and the outbox again. */
export const OSN_VIEW_POLL_MS = 5000

const OFF: OsnSwitches = { takePart: false, showScores: false, consented: false }

/** The station's status line with the time it names in both clocks, as the rest of Nexus gives a
 *  time: "Last sent 14:02 UTC · 08:02 local". The line is the station's words; only its time changes. */
export function bothClocks(status: string, at: number | null | undefined): string {
  if (at == null) return status
  const utc = `${utcClock(at)} UTC`
  return status.endsWith(utc) ? status.slice(0, -utc.length) + zonePair(at) : status
}

interface Props {
  /** The form's value; absent reads as both off, as the station reads it. */
  value: OsnSwitches | undefined
  /** The value as it is saved, which the form's edits have not reached: what decides a fresh start. */
  saved: OsnSwitches | undefined
  onChange: (next: OsnSwitches) => void
  /** Told of the same press just before `onChange`: Settings turns off at the station, at once, what it turns off. */
  onTurn?: (next: OsnSwitches) => void
  /** The operator's own answer on the decodes switch in this form, or null before one. It is held with the form,
   *  by whoever holds the form, never in this section: Settings draws the section only while the App tab shows,
   *  and an answer kept here would be forgotten on leaving the tab while the form's unsaved edits live on, so
   *  another switch would turn a no back into a yes. */
  heardChoice: boolean | null
  onHeardChoice: (choice: boolean | null) => void
  /** The same for the band figures: the operator's own press of "Use" or "Stop using the band figures" in this
   *  form, or null before one. A no, saved, answers the band figures page (Settings' `saveForm`). */
  onFiguresChoice?: (choice: boolean) => void
  /** Settings ▸ Station, where the station details come from. */
  onOpenStation?: () => void
  /** From a computer driving the station: both switches are set at the station only (taking part is
   *  consent given at the shack), so each shows read-only, and `setAtStation` says so. */
  locked?: boolean
  setAtStation?: ReactNode
}

export function OsnSettingsSection({
  value,
  saved,
  onChange: change,
  onTurn,
  heardChoice,
  onHeardChoice,
  onFiguresChoice,
  onOpenStation,
  locked = false,
  setAtStation,
}: Props) {
  const onChange = (next: OsnSwitches) => {
    onTurn?.(next)
    change(next)
  }
  const held = value ?? OFF
  // Without the network's consent the station sends nothing: both switches are off, whatever is stored.
  const osn = held.consented ? held : { ...held, takePart: false, showScores: false }
  const savedOff = !saved?.consented || !(saved.takePart || saved.showScores)
  const [view, setView] = useState<OsnView | null>(null)
  const [credit, setCredit] = useState('')
  const [station, setStation] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [heardFailed, setHeardFailed] = useState(false)
  // `heardChoice`: a no given on the decodes switch is never turned back into a yes by another switch. A yes given
  // there is ended by both switches off, as every yes is.
  const read = useCallback(() => {
    // A read that cannot be made (no station to ask) leaves the section as it is: quiet.
    try {
      getOsnView().then((v) => setView(v && typeof v.outbox === 'string' ? v : null), () => {})
      getOsnScores().then((s) => setCredit(typeof s?.attribution === 'string' ? s.attribution : ''), () => {})
      getOsnStationPreview().then((p) => setStation(typeof p === 'string' && p !== '' ? p : null), () => {})
    } catch {
      /* no data layer here */
    }
  }, [])
  useEffect(() => {
    read()
    const id = setInterval(read, OSN_VIEW_POLL_MS)
    return () => clearInterval(id)
  }, [read])
  const remove = () => {
    setFailed(false)
    deleteOsnUnsent().then(setView, () => setFailed(true))
  }
  const removeHeard = () => {
    setHeardFailed(false)
    deleteOsnUnsentHeard().then(setView, () => setHeardFailed(true))
  }
  const eitherOn = osn.takePart || osn.showScores
  const inUse = eitherOn && osn.figures === true
  const heardOn = osn.takePart && osn.sendHeard === true
  const flip = (key: 'takePart' | 'showScores'): OsnSwitches => {
    const next = { ...osn, [key]: !osn[key] }
    // Turned on here, with what is sent on screen above it: the operator has seen it (consented). From both off
    // it starts the figures too where that is a fresh start; before a Save it puts back what is saved. In a
    // fresh start the decodes follow "Share how my calls end", whichever switch is turned on first, until the
    // operator answers the decodes switch; a no given there stays a no.
    if (next[key]) {
      const heard =
        heardChoice === false
          ? { sendHeard: false }
          : savedOff
            ? { sendHeard: heardChoice ?? next.takePart }
            : eitherOn
              ? {}
              : { sendHeard: saved?.sendHeard }
      return { ...next, consented: true, ...(eitherOn ? {} : { figures: savedOff || saved?.figures }), ...heard }
    }
    if (next.takePart || next.showScores) return next
    // Both off ends the yes. Where they were off as saved, nothing was turned on: the table as it is saved.
    const { takePart, showScores, consented } = saved ?? OFF
    return {
      ...next,
      ...(savedOff ? { takePart, showScores, consented } : {}),
      figures: saved?.figures ? false : saved?.figures,
      sendHeard: saved?.sendHeard ? false : saved?.sendHeard,
    }
  }
  // Both switches off ends a yes given on the decodes switch; a no given there stands.
  const endsYes = (key: 'takePart' | 'showScores') => () => {
    const next = { ...osn, [key]: !osn[key] }
    if (!next.takePart && !next.showScores && heardChoice) onHeardChoice(null)
  }
  const toggle = (on: boolean, next: OsnSwitches, label: string, hint: string, pressed?: () => void) => (
    <div className="settings-field">
      <label className="settings-toggle">
        <span className="settings-label">{label}</span>
        <button
          disabled={locked}
          data-setting="osn"
          type="button"
          role="switch"
          aria-checked={on}
          className={`toggle${on ? ' on' : ''}`}
          onClick={() => {
            pressed?.()
            onChange(next)
          }}
        >
          <span className="toggle-knob" />
        </button>
      </label>
      <span className="settings-hint">{hint}</span>
      {setAtStation}
    </div>
  )
  const outbox = view ? maskHidden(view.outbox) : null
  const sent = heardCount(view?.heardSent)
  const waiting = heardCount(view?.heardWaiting)
  return (
    <div className="settings-grid osn-settings">
      <p className="settings-hint">{t('osn.intro')}</p>
      <div className="settings-grid osn-choice">
        <OsnConsentPoints on="settings" />
        {toggle(osn.takePart, flip('takePart'), t('osn.settings.takePart.label'), t('osn.settings.takePart.short'), endsYes('takePart'))}
        {toggle(osn.showScores, flip('showScores'), t('osn.settings.showScores.label'), t('osn.settings.showScores.short'), endsYes('showScores'))}
        {osn.takePart ? (
          toggle(heardOn, { ...osn, sendHeard: !heardOn }, t('osn.settings.heard.label'), t('osn.settings.heard.short'), () =>
            onHeardChoice(!heardOn),
          )
        ) : (
          <div className="settings-field osn-heard-needs">
            <span className="settings-label">{t('osn.settings.heard.label')}</span>
            <span className="settings-hint">{`${t('osn.settings.heard.short')} ${t('osn.settings.heard.needsTakePart')}`}</span>
          </div>
        )}
        <div className="settings-field">
          <span className="settings-hint">
            {!eitherOn ? t('osn.settings.figures.needsSwitch') : inUse ? t('osn.settings.figures.on') : t('osn.settings.figures.off')}
          </span>
          {/* One button, so the keyboard stays on it as "Use" becomes "Stop" and back. The second click of a
              double click would land on the opposite answer: it is not one. */}
          {eitherOn && (
            <div>
              <button
                type="button"
                className="settings-test-btn"
                data-setting="osn"
                disabled={locked}
                onClick={(e) => {
                  if (e.detail < 2) {
                    onFiguresChoice?.(!inUse)
                    onChange({ ...osn, figures: !inUse })
                  }
                }}
              >
                {inUse ? t('osn.settings.figures.stop') : t('osn.settings.figures.use')}
              </button>
            </div>
          )}
          {eitherOn && setAtStation}
        </div>
        {inUse &&
          toggle(
            osn.notices !== false,
            { ...osn, notices: osn.notices === false },
            t('osn.settings.notices.label'),
            `${t('osn.settings.notices.hint')} ${t('osn.consent.notices')}`,
          )}
      </div>
      {/* Everything each switch sends and the server keeps, in full: one click away, so the section
          stays a screen long (the App tab's length is held by the settings probe). */}
      <details className="osn-details">
        <summary>{t('osn.settings.details')}</summary>
        <p className="settings-hint">{t('osn.settings.takePart.hint')}</p>
        <p className="settings-hint">{t('osn.settings.showScores.hint')}</p>
        <p className="settings-hint">{t('osn.settings.figures.hint')}</p>
        <p className="settings-hint">{t('osn.settings.heard.hint')}</p>
        <p className="settings-hint">{t('osn.settings.counts')}</p>
        <p className="settings-hint">{t('osn.settings.marker')}</p>
        <p className="settings-hint">{t('osn.settings.limit')}</p>
      </details>
      <div className="settings-field">
        <span className="settings-label">{t('osn.settings.status.label')}</span>
        <span className="osn-status" role="status">
          {view?.stoppedFor
            ? t('osn.settings.status.notAmateur', { call: view.stoppedFor })
            : view?.status
              ? bothClocks(view.status, view.statusAt)
              : t('osn.settings.status.none')}
        </span>
        <span className="settings-hint osn-sent">
          {locked
            ? t('osn.settings.sentCount.remote', { sent: (view?.countedSent ?? 0).toLocaleString(documentLang(getLocale())) })
            : t('osn.settings.sentCount', { sent: (view?.countedSent ?? 0).toLocaleString(documentLang(getLocale())) })}
        </span>
      </div>
      <div className="settings-field">
        <span className="settings-label" id="osn-outbox-label">
          {t('osn.settings.outbox.label')}
        </span>
        <span className="settings-hint osn-outbox-hint">{locked ? t('osn.settings.outbox.hint.remote') : t('osn.settings.outbox.hint')}</span>
        {outbox !== null && outbox !== view?.outbox && (
          <span className="settings-hint osn-outbox-masked">{t('osn.settings.outbox.masked')}</span>
        )}
        {view && outbox ? (
          <pre className="osn-outbox" aria-labelledby="osn-outbox-label" tabIndex={0}>
            {outbox}
          </pre>
        ) : (
          <span className="settings-hint osn-outbox-empty">{t('osn.settings.outbox.empty')}</span>
        )}
        <div>
          <button type="button" className="settings-test-btn" onClick={remove} disabled={!view || view.outbox === ''}>
            {t('osn.settings.delete')}
          </button>
          {failed && (
            <span className="settings-hint" role="alert">
              {' '}
              {t('osn.settings.delete.failed')}
            </span>
          )}
        </div>
      </div>
      {/* WHAT THE RADIO DECODES: counted, not shown (a batch a minute is too many lines to read). */}
      <div className="settings-field">
        <span className="settings-label">{t('osn.settings.heard.counts.label')}</span>
        <span className="settings-hint osn-heard-sent">{t('osn.settings.heard.sent', { periods: sent.periods, messages: sent.messages })}</span>
        <span className="settings-hint osn-heard-waiting">{t('osn.settings.heard.waiting', { periods: waiting.periods, messages: waiting.messages })}</span>
        <div>
          <button type="button" className="settings-test-btn" onClick={removeHeard} disabled={!view || !(view.heardWaiting?.periods ?? 0)}>
            {t('osn.settings.heard.delete')}
          </button>
          {heardFailed && (
            <span className="settings-hint" role="alert">
              {' '}
              {t('osn.settings.heard.delete.failed')}
            </span>
          )}
        </div>
      </div>
      {/* STATION DETAILS: never asked here. What would be sent is read from the Station settings and
          shown as it would be sent; the way to change it is the Station tab. */}
      <div className="settings-field">
        <span className="settings-label" id="osn-station-label">
          {t('osn.settings.station.label')}
        </span>
        <span className="settings-hint">
          {t('osn.settings.station.from')}{' '}
          {onOpenStation && (
            <button type="button" className="settings-linkbtn" onClick={onOpenStation}>
              {t('osn.settings.station.open')}
            </button>
          )}
        </span>
        {station ? (
          <pre className="osn-outbox" aria-labelledby="osn-station-label" tabIndex={0}>
            {station}
          </pre>
        ) : (
          <span className="settings-hint">{t('osn.settings.station.none')}</span>
        )}
      </div>
      {credit && <p className="settings-hint osn-settings-credit">{credit}</p>}
    </div>
  )
}
