// REPORT A PROBLEM — the dialog that makes one text file for a bug report (Help ▸ Report a problem…,
// Settings ▸ Logging's diagnostic-log row, a section's error screen, and the after-crash notice).
//
// WHAT IT GUARANTEES
//   · NOTHING IS WRITTEN UNTIL "SAVE THE FILE", AND NOTHING IS SENT. Opening it builds the report in
//     memory (`problemReportBuild`); a tick-box renders it again (`problemReportRender`); neither writes
//     a file. Save (`problemReportSave`) writes the text last rendered, for exactly the options it was
//     rendered with (`report.options`), so the file is the preview. Nexus makes no network call: the
//     bug form opens in the operator's browser, by their own click, through the app's one checked opener.
//   · WHAT YOU SEE IS THE FILE. The right-hand view is the section's own text as the file holds it, and
//     "The whole file, as saved" is every byte. A very long section is drawn by its first and last
//     lines (features/problemReport `previewText`), and says so; the file has all of it.
//   · THE BUG FORM'S ADDRESS HOLDS FOUR SHORT FIELDS (features/problemReport `bugFormUrl`), never the log.
//   · A SECTION THAT COULD NOT BE READ SAYS WHY, AND THE REST STILL SAVES.
//   · NOTHING IN IT KEYS, SENDS OR STOPS, AND IT DRAWS NO SCRIM OF ITS OWN: it is a ui/Dialog, which covers
//     Stop TX where it stands over it, until it closes; Esc is still a stop (useEscStop) where the cockpit
//     under it has one, and it closes the dialog. Saving uses no system file window.
//   · THE KEYBOARD GOES BACK to the control it was opened from (`useFocusReturn`).
//
// LAYOUT: two columns in a wrapping flex row (the list, the text), so a narrow window stacks them with
// no size query; the text view is the one inner scroller, with a height that yields; the dialog box
// keeps the primitive's own cap and scrolls the rest, the action row last in it.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  openExternalUrl,
  problemReportBuild,
  problemReportRender,
  problemReportSave,
  revealInDownloads,
  type ProblemReport,
  type ReportOptions,
  type ReportRemoved,
  type ReportSection,
  type ReportSectionId,
  type SavedReport,
} from '../api'
import {
  BUG_FORM_CHOOSER,
  DEFAULT_REPORT_OPTIONS,
  REPORT_EMAIL,
  bugFormUrl,
  previewText,
  reportUiContext,
} from '../features/problemReport'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { Dialog } from './ui/Dialog'

/** The items, in file order. Each id is also its option's name. */
const ITEMS: readonly ReportSectionId[] = ['summary', 'crash', 'logRecent', 'logFull', 'settings', 'audioDevices']
type Selected = ReportSectionId | 'file'

/** An item's name. Each key written out, so the catalogue's checks can read them. */
function itemName(id: Selected): string {
  if (id === 'summary') return t('report.item.summary')
  if (id === 'crash') return t('report.item.crash')
  if (id === 'logRecent') return t('report.item.logRecent')
  if (id === 'logFull') return t('report.item.logFull')
  if (id === 'settings') return t('report.item.settings')
  if (id === 'audioDevices') return t('report.item.audioDevices')
  return t('report.item.file')
}

/** How big an item is: its lines, or (the whole log before it is read) its size on disk. */
function itemSize(s: ReportSection | undefined): string {
  if (!s) return ''
  if (s.lines != null) return t('report.size.lines', { n: s.lines })
  const mb = s.bytes / (1024 * 1024)
  return mb >= 0.1 ? t('report.size.mb', { n: mb.toFixed(1) }) : t('report.size.kb', { n: Math.max(1, Math.round(s.bytes / 1024)) })
}

const REMOVED_KINDS: readonly (keyof ReportRemoved)[] = [
  'myCallsign',
  'otherCallsigns',
  'userPaths',
  'gridShortened',
  'coordinates',
  'credentials',
  'emailAddresses',
  'networkAddresses',
  'hardwareAddresses',
  'messages',
]

/** A kind of removal, with its count. */
function removedLine(k: keyof ReportRemoved, n: number): string {
  if (k === 'myCallsign') return t('report.removed.myCallsign', { n })
  if (k === 'otherCallsigns') return t('report.removed.otherCallsigns', { n })
  if (k === 'userPaths') return t('report.removed.userPaths', { n })
  if (k === 'gridShortened') return t('report.removed.gridShortened', { n })
  if (k === 'coordinates') return t('report.removed.coordinates', { n })
  if (k === 'credentials') return t('report.removed.credentials', { n })
  if (k === 'emailAddresses') return t('report.removed.emailAddresses', { n })
  if (k === 'networkAddresses') return t('report.removed.networkAddresses', { n })
  if (k === 'hardwareAddresses') return t('report.removed.hardwareAddresses', { n })
  return t('report.removed.messages', { n })
}

/** Why a kind is removed: one sentence. */
function removedWhy(k: keyof ReportRemoved): string {
  if (k === 'myCallsign') return t('report.why.myCallsign')
  if (k === 'otherCallsigns') return t('report.why.otherCallsigns')
  if (k === 'userPaths') return t('report.why.userPaths')
  if (k === 'gridShortened') return t('report.why.gridShortened')
  if (k === 'coordinates') return t('report.why.coordinates')
  if (k === 'credentials') return t('report.why.credentials')
  if (k === 'emailAddresses') return t('report.why.emailAddresses')
  if (k === 'networkAddresses') return t('report.why.networkAddresses')
  if (k === 'hardwareAddresses') return t('report.why.hardwareAddresses')
  return t('report.why.messages')
}

/** A command's refusal as the operator should read it. An internal failure's own wording is not for them. */
function failure(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return /without an answer/i.test(m) ? t('report.failed.internal') : m
}

const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {})

export interface ReportProblemDialogProps {
  onClose: () => void
  /** The screen in use, for the Summary ("Operate / FT8"). */
  screen?: string
  /** Opened from a section's error screen: its error becomes the crash section. */
  uiError?: { message: string; componentStack?: string | null } | null
  /** The item to show first (the after-crash notice opens on the crash). */
  focusItem?: ReportSectionId
}

export function ReportProblemDialog({ onClose, screen, uiError, focusItem }: ReportProblemDialogProps) {
  const onCloseAutoFocus = useFocusReturn(true)
  const [report, setReport] = useState<ProblemReport | null>(null)
  const [buildError, setBuildError] = useState<string | null>(null)
  // The tick-boxes as the operator has set them; `report.options` is what the shown text was rendered for.
  const [wanted, setWanted] = useState<ReportOptions>({ ...DEFAULT_REPORT_OPTIONS })
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Selected>(focusItem ?? 'summary')
  const [saved, setSaved] = useState<SavedReport | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [offlineOpen, setOfflineOpen] = useState(false)
  // The summary as text for "Copy the summary": the first one built, kept if the box is later unticked.
  const [summaryText, setSummaryText] = useState('')
  const seq = useRef(0)
  const rows = useRef<Map<Selected, HTMLButtonElement>>(new Map())

  // The report, gathered once as the dialog opens. Nothing is written.
  useEffect(() => {
    let live = true
    const context = reportUiContext(screen, uiError)
    Promise.resolve()
      .then(() => problemReportBuild(context, { ...DEFAULT_REPORT_OPTIONS }))
      .then(
        (r) => {
          if (!live) return
          setReport(r)
          setSummaryText(r.sections.find((s) => s.id === 'summary')?.text ?? '')
        },
        (e) => live && setBuildError(failure(e)),
      )
    return () => {
      live = false
    }
    // Once, as it opens: the context is what the window was when the operator asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** A tick-box changed: render the held report again for the new options. Writes nothing. */
  const setOption = useCallback(
    (key: keyof ReportOptions, on: boolean) => {
      if (!report) return
      const options = { ...wanted, [key]: on }
      setWanted(options)
      const mine = ++seq.current
      setBusy(true)
      setRenderError(null)
      problemReportRender(report.id, options).then(
        (r) => {
          if (mine !== seq.current) return
          setReport(r)
          setBusy(false)
        },
        (e) => {
          if (mine !== seq.current) return
          setRenderError(failure(e))
          setBusy(false)
        },
      )
    },
    [report, wanted],
  )

  const save = () => {
    if (!report || busy) return
    setSaveError(null)
    setBusy(true)
    // The options the shown text was rendered with: the file is byte for byte what is on screen.
    problemReportSave(report.id, report.options).then(
      (s) => {
        setSaved(s)
        setBusy(false)
      },
      (e) => {
        setSaveError(failure(e))
        setBusy(false)
      },
    )
  }

  const openForm = () => {
    if (!report) return
    openExternalUrl(bugFormUrl(report.form)).catch((e) => {
      pushToast(t('externalLink.failed', { detail: e instanceof Error ? e.message : String(e) }), 'error')
      setOfflineOpen(true)
    })
  }

  /** Up and Down move between the items, as in any list. */
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const order: Selected[] = [...ITEMS, 'file']
    const at = order.indexOf(selected)
    const next = order[Math.min(order.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]
    e.preventDefault()
    setSelected(next)
    const el = rows.current.get(next)
    el?.focus({ preventScroll: true })
    el?.scrollIntoView?.({ block: 'nearest' })
  }

  const close = (open: boolean) => !open && onClose()
  const sectionOf = (id: ReportSectionId) => report?.sections.find((s) => s.id === id)

  if (saved && report) {
    return (
      <Dialog open onOpenChange={close} title={t('report.title')} onCloseAutoFocus={onCloseAutoFocus} className="report-dialog">
        <p className="report-saved" role="status">
          {t('report.saved', { path: saved.path })}
        </p>
        <div className="report-row-actions">
          <button
            type="button"
            className="settings-linkbtn"
            onClick={() => void revealInDownloads(saved.fileName).catch((e) => pushToast(failure(e), 'error'))}
          >
            {t('report.reveal')}
          </button>
        </div>
        <h3 className="report-head">{t('report.next.heading')}</h3>
        <ol className="report-steps">
          <li>{t('report.next.open')}</li>
          <li>{t('report.next.say')}</li>
          <li>{t('report.next.drag')}</li>
        </ol>
        <button type="button" className="settings-save" onClick={openForm} autoFocus>
          {t('report.openForm')}
        </button>
        <p className="report-note">{t('report.openForm.note')}</p>
        <details className="report-disclosure" open={offlineOpen} onToggle={(e) => setOfflineOpen(e.currentTarget.open)}>
          <summary>{t('report.offline.heading')}</summary>
          <ul className="report-offline">
            <li>
              {t('report.offline.email', { email: REPORT_EMAIL })}{' '}
              <button type="button" className="settings-linkbtn" onClick={() => copy(REPORT_EMAIL)}>
                {t('report.copyEmail')}
              </button>
            </li>
            <li>
              {t('report.offline.elsewhere', { url: BUG_FORM_CHOOSER })}{' '}
              <button type="button" className="settings-linkbtn" onClick={() => copy(BUG_FORM_CHOOSER)}>
                {t('report.copyAddress')}
              </button>
            </li>
            <li>
              <button type="button" className="settings-linkbtn" onClick={() => copy(summaryText)}>
                {t('report.copySummary')}
              </button>
            </li>
          </ul>
        </details>
        <div className="confirm-actions">
          <button type="button" className="settings-linkbtn" onClick={() => setSaved(null)}>
            {t('report.back')}
          </button>
          <button type="button" className="settings-save" onClick={onClose}>
            {t('report.done')}
          </button>
        </div>
      </Dialog>
    )
  }

  const shown = selected === 'file' ? null : sectionOf(selected)
  const shownText = selected === 'file' ? (report?.text ?? null) : (shown?.text ?? null)
  const preview = shownText != null ? previewText(shownText) : null

  return (
    <Dialog
      open
      onOpenChange={close}
      title={t('report.title')}
      description={t('report.intro')}
      onCloseAutoFocus={onCloseAutoFocus}
      className="report-dialog"
    >
      {buildError && (
        <p className="report-error" role="alert">
          {t('report.failed', { detail: buildError })}
        </p>
      )}
      {!report && !buildError && <p className="report-note">{t('report.reading')}</p>}
      {report && (
        <div className="report-cols">
          <div className="report-items">
            <h3 className="report-head">{t('report.items.heading')}</h3>
            <ul className="report-list" onKeyDown={onListKey}>
              {ITEMS.map((id) => {
                const s = sectionOf(id)
                const ticked = wanted[id]
                const size = itemSize(s)
                return (
                  <li key={id} className="report-item" data-selected={selected === id ? '' : undefined} data-out={s?.included ? undefined : ''}>
                    <input
                      type="checkbox"
                      checked={ticked}
                      aria-label={
                        s?.included ? t('report.item.aria.in', { name: itemName(id), size }) : t('report.item.aria.out', { name: itemName(id), size })
                      }
                      onChange={(e) => setOption(id, e.currentTarget.checked)}
                    />
                    <button
                      type="button"
                      className="report-item-pick"
                      aria-pressed={selected === id}
                      ref={(el) => {
                        if (el) rows.current.set(id, el)
                        else rows.current.delete(id)
                      }}
                      onClick={() => setSelected(id)}
                    >
                      <span className="report-item-name">
                        {itemName(id)}
                        {id === 'logRecent' && <span className="report-item-sub">{t('report.item.logRecent.sub')}</span>}
                      </span>
                      <span className="report-item-size">{size}</span>
                    </button>
                  </li>
                )
              })}
              <li className="report-item report-item--file" data-selected={selected === 'file' ? '' : undefined}>
                <button
                  type="button"
                  className="report-item-pick"
                  aria-pressed={selected === 'file'}
                  ref={(el) => {
                    if (el) rows.current.set('file', el)
                    else rows.current.delete('file')
                  }}
                  onClick={() => setSelected('file')}
                >
                  <span className="report-item-name">{itemName('file')}</span>
                </button>
              </li>
            </ul>
            <label className="report-mycall">
              <input
                type="checkbox"
                checked={wanted.includeMyCallsign}
                onChange={(e) => setOption('includeMyCallsign', e.currentTarget.checked)}
              />
              {t('report.myCallsign')}
            </label>

            <h3 className="report-head">{t('report.removed.heading')}</h3>
            <ul className="report-removed">
              {REMOVED_KINDS.map((k) => (
                <li key={k} title={removedWhy(k)}>
                  {removedLine(k, report.removed[k])}
                </li>
              ))}
            </ul>
            <details className="report-disclosure">
              <summary>{t('report.removed.why')}</summary>
              <ul className="report-why">
                {REMOVED_KINDS.map((k) => (
                  <li key={k}>{removedWhy(k)}</li>
                ))}
              </ul>
            </details>
            <details className="report-disclosure">
              <summary>{t('report.never.heading')}</summary>
              <ul className="report-why">
                <li>{t('report.never.secrets')}</li>
                <li>{t('report.never.logbook')}</li>
                <li>{t('report.never.decodes')}</li>
                <li>{t('report.never.recordings')}</li>
                <li>{t('report.never.identity')}</li>
                <li>{t('report.never.position')}</li>
                <li>{t('report.never.otherPrograms')}</li>
              </ul>
            </details>
          </div>

          <div className="report-view">
            <div className="report-view-head">
              <h3 className="report-head">{itemName(selected)}</h3>
              {shownText != null && (
                <button type="button" className="settings-linkbtn" onClick={() => copy(shownText)}>
                  {t('report.copy')}
                </button>
              )}
            </div>
            {shown?.error && (
              <p className="report-error" role="alert">
                {t('report.view.error', { reason: shown.error })}
              </p>
            )}
            {preview ? (
              <pre className="view-crash-detail report-text" tabIndex={0} role="region" aria-label={t('report.view.aria', { name: itemName(selected) })}>
                {preview.head}
                {preview.skipped > 0 && `\n\n${t('report.view.cut', { n: preview.skipped })}\n\n${preview.tail}`}
              </pre>
            ) : (
              !shown?.error && <p className="report-note">{busy ? t('report.reading') : t('report.view.out')}</p>
            )}
          </div>
        </div>
      )}
      {renderError && (
        <p className="report-error" role="alert">
          {t('report.failed', { detail: renderError })}
        </p>
      )}
      <p className="report-note">{t('report.screenshot')}</p>
      {saveError && (
        <div className="report-error" role="alert">
          <p>{t('report.saveFailed', { detail: saveError })}</p>
          {report && (
            <button type="button" className="settings-linkbtn" onClick={() => copy(report.text)}>
              {t('report.copyAll')}
            </button>
          )}
        </div>
      )}
      <div className="confirm-actions">
        <button type="button" className="settings-linkbtn" onClick={onClose}>
          {t('report.close')}
        </button>
        <button type="button" className="settings-save" onClick={save} disabled={!report || busy}>
          {t('report.save')}
        </button>
      </div>
    </Dialog>
  )
}
