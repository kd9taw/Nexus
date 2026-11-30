// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, act, cleanup } from '@testing-library/react'
import { openLogGroup } from './Logbook.testkit'
import { Logbook } from './Logbook'
import * as api from '../api'
import * as toast from '../toast'
import type { LogQuestion } from '../features/logAnswers'
import { t } from '../i18n'
import { itemLabels, openRowSubmenu } from './Logbook.rowMenu.testkit'

// react-virtual (virtual-core) measures the scroll element and rows via offsetHeight + a
// ResizeObserver, neither of which jsdom implements — stub them so a non-trivial visible window is
// computed. offsetHeight (not getBoundingClientRect) is what virtual-core actually reads.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})
// Each test's Logbook unmounted when the test ends. Left mounted, it stays subscribed to the log
// answers still on their way, and one landing after this file's window is gone re-renders it
// there: "window is not defined", counted as an uncaught error against the run.
afterEach(cleanup)

/** The log the engine holds: `askLog` answers from it as the engine does (features/logAnswers.testkit). */
const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    deleteQsoById: noop(), editQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(),
    // #25 per-operator export: the Logbook asks on mount, so the mock must answer.
    // A vi.fn WITH a default implementation: the Logbook calls this on its own during render,
    // so a bare vi.fn returning undefined blows up on .then — and mockResolvedValue can still
    // override it per test.
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    // Same contract for the per-activation export: asked for on mount, so it must answer.
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    noteActivationExported: vi.fn(async () => {}),
    // Empty list => no satellite picker rendered, so this suite's DOM is unchanged.
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    saveTextToDownloads: noop(),
    openExternalUrl: vi.fn(async () => {}), revealInDownloads: vi.fn(async () => true),
    logQso: noop(), markQslSentById: noop(), purgeLog: noop(), qrzLookup: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn() }))

function fakeLog(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    call: `K${i}ABC`,
    grid: 'EN37',
    band: '20m',
    freqMhz: 14.074 + i * 1e-6,
    mode: 'FT8',
    rstSent: '-10',
    rstRcvd: '-12',
    name: null,
    qth: null,
    comment: null,
    notes: null,
    country: 'United States',
    whenUnix: 1_700_000_000 + i,
    confirmed: false,
    awardConfirmed: false,
    qslRcvd: null,
    qslSent: null,
    ota: null,
    upload: undefined,
  }))
}

describe('Logbook virtualization', () => {
  it('mounts only a small window of rows for a large (5k) log', async () => {
    const N = 5000
    engineLog.mockResolvedValue(fakeLog(N))
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    // Wait for the log's first page → the virtualized render (the spacer div appears only once the
    // log has loaded; before that .log-scroll's child is the "no contacts" <p>).
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
    // The virtualizer is engaged over the FULL set — the spacer reserves the whole scroll height
    // (~5000 rows) even though only a small window is realized.
    const spacer = container.querySelector('.log-rows') as HTMLElement
    expect(parseInt(spacer.style.height, 10)).toBeGreaterThan(5000 * 30)
    // A real (small) window is realized — proves rows actually render (catches a dropped scroll
    // ref / broken wiring, which would leave getVirtualItems() empty while the spacer still sized).
    const mounted = container.querySelectorAll('.logbook-row:not(.head)').length
    expect(mounted).toBeGreaterThan(0)
    // ...but nowhere near all 5000 — the whole point of virtualization.
    expect(mounted).toBeLessThan(200)
    // Default sort is newest-first, so the top of the window shows the highest-whenUnix call.
    expect(container.textContent).toContain('K4999ABC')
  })
})

// The purge dialog must warn that a purge also resets the LoTW/eQSL sync cursors. That coupling is
// the non-obvious half of a purge and it cost an operator his whole confirmation history: he purged,
// re-synced, and got 816 of 26,007 QSOs back confirmed, because the cursor still claimed he held
// everything matched up to the old date. The code now clears the cursors, so the pull is correct —
// but it is a FULL history download, far slower than a routine sync, and an operator who is not
// warned reads that wait as a hang. Renders the real dialog and reads the real text: a
// source-grep test would pass on prose that never reaches the screen.
describe('purge confirmation dialog', () => {
  it('warns that purging resets the LoTW/eQSL sync position', async () => {
    engineLog.mockResolvedValue(fakeLog(3))
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())

    await openLogGroup('Tools')
    // The button is disabled on an empty log, so this also proves the log actually loaded. It reads
    // the log's SIZE — an answer of its own, which the rows say nothing about — so wait for it.
    const btn = await waitFor(() => {
      const b = [...container.querySelectorAll('button')].find(
        (el) => el.textContent?.trim() === 'Purge log',
      ) as HTMLButtonElement
      expect(b).toBeTruthy()
      expect(b.disabled).toBe(false)
      return b
    })
    btn.click()

    const dialog = await waitFor(() => {
      const d = container.querySelector('.purge-confirm')
      expect(d).not.toBeNull()
      return d as HTMLElement
    })
    const text = dialog.textContent ?? ''

    // What the purge deletes, and both ways it is undone whole: the message's Undo, and Undo this
    // purge in Recently deleted — no time limit on the message, which stays when an undo is refused.
    expect(text).toMatch(/deletes all/i)
    expect(text).toMatch(/undo the whole purge from the message that follows/i)
    expect(text).toMatch(/Undo this purge in Recently deleted/)
    expect(text).not.toMatch(/15 seconds/)
    expect(text).not.toMatch(/no undo|permanently/i)

    // The new coupling warning: it must name BOTH services and say a full re-download follows.
    // Asserting the meaning, not one phrasing, so a reword does not red the suite falsely.
    expect(text).toMatch(/LoTW/)
    expect(text).toMatch(/eQSL/)
    expect(text).toMatch(/sync position|sync cursor/i)
    expect(text).toMatch(/re-?downloads?[^.]*confirmation history/i)
    // And that it sets the expectation about duration — the whole point of telling them.
    expect(text).toMatch(/longer|slower/i)
  })
})

// Per-operator export (#25). POTA and Field Day both require each operator to submit their own
// log; before the operator was stamped on the record there was nothing to split on.
describe('per-operator export', () => {
  it('is not offered to a single-op station', async () => {
    engineLog.mockResolvedValue(fakeLog(3))
    ;(api.logOperators as ReturnType<typeof vi.fn>).mockResolvedValue([])
    // This file keeps its mocks' calls between tests: count this render's asks only.
    vi.mocked(api.logOperators).mockClear()
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
    // The operator list is asked for once the log's SIZE is in (an answer of its own). Wait for
    // that list to have been applied, so "not offered" below is its answer, not a not-yet.
    await waitFor(() => expect(api.logOperators).toHaveBeenCalled())
    await openLogGroup('Export')
    await act(async () => {})
    // One operator, or none, means the split file would be identical to Export ADIF.
    expect(
      [...container.querySelectorAll('button')].some((b) =>
        b.textContent?.includes('Export per operator'),
      ),
      'a button that produces a duplicate of the file beside it is noise',
    ).toBe(false)
  })

  it('appears once the log holds more than one operator', async () => {
    engineLog.mockResolvedValue(fakeLog(3))
    ;(api.logOperators as ReturnType<typeof vi.fn>).mockResolvedValue(['G0PQR', 'W1ABC'])
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await openLogGroup('Export')
    const btn = await waitFor(() => {
      const b = [...container.querySelectorAll('button')].find((x) =>
        x.textContent?.includes('Export per operator'),
      )
      expect(b).toBeTruthy()
      return b as HTMLButtonElement
    })
    // The tooltip names them, because a wrong operator is silent until submission.
    expect(btn.title).toMatch(/G0PQR/)
    expect(btn.title).toMatch(/W1ABC/)
  })
})

// POTA park on the edit form (#60). The park round-trips through the DTO and shows in the table's
// Park column, but the EDIT form never rendered a control for it, so a park could not be viewed,
// corrected or added on an existing QSO — and the fix must not become an ADIF-field-loss bug of its
// own (the backend's ota-preserve guard checks only the four park fields, not iota).
describe('POTA park on logbook edit (#60)', () => {
  function logWithOta(ota: unknown) {
    const [row] = fakeLog(1)
    return [{ ...row, ota }]
  }

  it('shows the stored park in the edit form', async () => {
    engineLog.mockResolvedValue(
      logWithOta({ theirProgram: 'POTA', theirRef: 'US-1234' }),
    )
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
    fireEvent.click(container.querySelector('button[aria-label="Edit K0ABC"]') as HTMLButtonElement)
    // RED before the fix: the form rendered no park control at all, so this input did not exist.
    await waitFor(() =>
      expect(
        (container.querySelector('input[title*="you worked"]') as HTMLInputElement)?.value,
      ).toBe('US-1234'),
    )
  })

  it('does not drop an IOTA reference when editing a POTA QSO', async () => {
    engineLog.mockResolvedValue(
      logWithOta({ theirProgram: 'POTA', theirRef: 'US-1234', iota: 'NA-001' }),
    )
    // The real withErrorToast runs its callback; the module mock is a bare stub that never does,
    // so override it here or editQsoById is never reached and the assertion is vacuous.
    ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation((fn: () => unknown) =>
      fn(),
    )
    const editQsoById = api.editQsoById as ReturnType<typeof vi.fn>
    editQsoById.mockResolvedValue({ kind: 'applied' })
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
    fireEvent.click(container.querySelector('button[aria-label="Edit K0ABC"]') as HTMLButtonElement)
    await waitFor(() =>
      expect(container.querySelector('input[title*="you worked"]')).not.toBeNull(),
    )
    fireEvent.click(container.querySelector('.logbook-form button[type="submit"]') as HTMLButtonElement)
    await waitFor(() => expect(editQsoById).toHaveBeenCalled())
    const edit = editQsoById.mock.calls[0][1]
    // Editing a POTA QSO that also carries an island reference must keep the iota (the guard's
    // blind spot): a park-only ota built from the four editable fields would silently drop it.
    // The IOTA box opens on the stored reference, so the edit carries it back unchanged beside
    // the park and its programme (tempo-core `QsoEdit::record`, pinned by its IOTA test).
    expect(edit.ota).toEqual({ myProgram: null, myRef: null, theirProgram: 'POTA', theirRef: 'US-1234', iota: 'NA-001' })
  })
})

// OPERATOR REPORT (2026-08-23): "Notes (shared) are not visible in the program... They should
// also be visible in the Log viewer. I've never found anywhere that 'Private' note show up
// either."
//
// Half right, and this is the half that was wrong. Both fields were WRITE-ONLY in the log
// table: the row editor took a Comment and multi-line Notes, saved them, and the table showed
// neither back — so the only way to read a note was to open the row you had no way of knowing
// held one. (The callsign-recall card DOES surface them, which is the other half of the
// report; that path has its own tests in RecallPanel.test.tsx.)
describe('the log table shows the comment and flags a private note', () => {
  function withNotes(over: { comment?: string | null; notes?: string | null }) {
    return [{ ...fakeLog(1)[0], ...over }]
  }

  it('shows the shared comment inline', async () => {
    engineLog.mockResolvedValue(
      withNotes({ comment: 'Rag chew about his 6-el yagi' }),
    )
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.log-note')).not.toBeNull())
    expect((container.querySelector('.log-note') as HTMLElement).textContent).toContain(
      'Rag chew about his 6-el yagi',
    )
  })

  it('flags a private note with 📝 and carries the text in the tooltip', async () => {
    engineLog.mockResolvedValue(
      withNotes({ comment: null, notes: 'Runs a KX3 at 5W from a sailboat' }),
    )
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.log-note-flag')).not.toBeNull())
    const cell = container.querySelector('.log-note') as HTMLElement
    // The marker is visible; the multi-line text itself lives in the tooltip, because a
    // multi-line note in a one-line table cell is how a row height starts fighting the
    // virtualizer's measurement.
    expect(cell.textContent).toContain('📝')
    expect(cell.title).toContain('Runs a KX3 at 5W from a sailboat')
  })

  it('POSITIVE CONTROL — a row with neither shows no marker and no tooltip', async () => {
    engineLog.mockResolvedValue(
      withNotes({ comment: null, notes: null }),
    )
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.log-note')).not.toBeNull())
    const cell = container.querySelector('.log-note') as HTMLElement
    expect(container.querySelector('.log-note-flag')).toBeNull()
    expect(cell.title).toBe('')
  })

  it('keeps the header and the data rows on the SAME track count', async () => {
    // The row is a CSS grid with a fixed template; a header cell added without its data cell
    // (or the reverse) silently shears every column after it. Counting both is the cheap guard
    // that a rendered-structure test can actually make in jsdom.
    engineLog.mockResolvedValue(fakeLog(2))
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head)')).not.toBeNull())
    const head = container.querySelectorAll('.logbook-row.head > .log-cell').length
    const row = container.querySelectorAll('.logbook-row:not(.head)')[0].querySelectorAll(':scope > .log-cell').length
    expect(row).toBe(head)
  })
})

// #152, REPORTED AGAIN AFTER THE 1.8.0 FIX SHIPPED (rgoiko). The control existed and could not
// be reached: it was gated on `needsConfirmOnly && !q.qslSent?.sent`.
//
// Both halves were wrong. The filter half meant the menu only appeared while the "needs
// confirmation" chip happened to be on, so an operator working through a stack of cards in the
// ordinary Logbook found nothing. The sent half is worse — a paper QSL is a ROUND TRIP, so
// removing the menu the moment a card was marked sent deleted the control for the arrival, and
// the very card the feature exists to record could never be recorded.
describe('#152 — recording a QSL card does not depend on a filter, or on not having sent one', () => {
  // ⚠️ SCOPED TO THIS RENDER'S OWN CONTAINER, not `document`. Until this file cleaned up after each
  // test (2026-09-25), a document-wide query found the FIRST Logbook still mounted from an earlier
  // test — which is exactly how the second case below passed alone and failed in the file,
  // reading another test's row and reporting the opposite answer.
  // The QSL entries of the row's ⋯ menu, by label.
  const entries = async () => itemLabels(await openRowSubmenu(fakeLog(1)[0].call, 'QSL'))
  const CARD = t('logbook.row.qslRcvd.card')
  const BUREAU = t('logbook.row.qslSent.bureau')

  it('is reachable in the ORDINARY logbook, with no filter chip set', async () => {
    engineLog.mockResolvedValue(fakeLog(1))
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head)')).not.toBeNull())
    expect(await entries(), 'the QSL menu must be on an ordinary row, and it offers the inbound card').toContain(CARD)
  })

  it('still offers the arriving card AFTER one has been marked sent — the round trip', async () => {
    const sent = [{ ...fakeLog(1)[0], qslSent: { sent: true, via: 'B' } }]
    engineLog.mockResolvedValue(sent)
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head)')).not.toBeNull())
    const after = await entries()
    expect(after, 'the menu must survive marking a card sent: the inbound card is still recordable').toContain(CARD)
    // …and you still cannot send twice.
    expect(after, 'the send entries are gone once sent').not.toContain(BUREAU)
  })
})


// The receiving half of #192 (kr4fqg): a previous-contact row in a cockpit's recall card switches
// to the Logbook with that callsign already filtering it. The SEARCH BOX is the seam on purpose —
// a `LoggedQso` has no stable id and the edit/delete API addresses rows by index, so an index
// carried across a view switch is stale by construction. Landing in the visible box also means the
// operator can SEE what is filtering the log and clear it with the ✕ that is already there.
describe('recall-card handoff (#192)', () => {
  it('opens filtered to the handed-over callsign, and reports the handoff consumed', async () => {
    engineLog.mockResolvedValue([
      { ...fakeLog(1)[0], call: 'W1AW' },
      { ...fakeLog(1)[0], call: 'K9XYZ', whenUnix: fakeLog(1)[0].whenUnix - 100 },
    ])
    const onConsume = vi.fn()
    const { container } = render(
      <Logbook
        defaultBand="20m"
        defaultFreqMhz={14.074}
        defaultMode="FT8"
        focusCall={{ call: 'W1AW', ts: 1 }}
        onConsumeFocusCall={onConsume}
      />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head)')).not.toBeNull())
    // The box shows the filter rather than applying one invisibly.
    const box = container.querySelector('.log-search') as HTMLInputElement
    expect(box.value).toBe('W1AW')
    await waitFor(() => {
      const calls = [...container.querySelectorAll('.logbook-row:not(.head)')].map(
        (r) => r.textContent ?? '',
      )
      expect(calls.some((c) => c.includes('W1AW'))).toBe(true)
      expect(calls.some((c) => c.includes('K9XYZ'))).toBe(false)
    })
    // …and the parent is told to clear it, so a later trip through the nav opens unfiltered.
    expect(onConsume).toHaveBeenCalled()
  })

  it('opens unfiltered when nothing was handed over', async () => {
    engineLog.mockResolvedValue(fakeLog(3))
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head)')).not.toBeNull())
    expect((container.querySelector('.log-search') as HTMLInputElement).value).toBe('')
    expect(container.querySelectorAll('.logbook-row:not(.head)').length).toBe(3)
  })
})

// OPERATOR REPORT (2026-09-08): editing a QSO with WW9WTF, the CALL box read "WW9WT" — the
// trailing F gone — and QRZ held the short call. These two pin the DATA half of that report:
// the form loads the whole call, and a save writes the whole call back, so nothing on this
// path corrupts the stored record. What the operator saw is the input CLIPPING its value (the
// CALL cell shares a 140px grid track with the QRZ button — styles.css `.logbook-form-grid`);
// a clip is invisible to jsdom, which lays nothing out, so it is guarded in styles-*.test.ts.
describe('the edit form carries a whole callsign', () => {
  const oneCall = (call: string) => [{ ...fakeLog(1)[0], call }]

  const openEdit = async (call: string) => {
    engineLog.mockResolvedValue(oneCall(call))
    ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation((fn: () => unknown) =>
      fn(),
    )
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />,
    )
    // THIS call's row: the window's log answers outlive a render, so a second open in one test is
    // first drawn from the answer the one before it got, until this log's answer lands.
    await waitFor(() => expect(container.querySelector(`button[aria-label="Edit ${call}"]`)).not.toBeNull())
    fireEvent.click(
      container.querySelector(`button[aria-label="Edit ${call}"]`) as HTMLButtonElement,
    )
    await waitFor(() => expect(container.querySelector('.logbook-form')).not.toBeNull())
    return container
  }

  const callInput = (c: HTMLElement) =>
    c.querySelector('.logbook-form .settings-input-row input') as HTMLInputElement

  it('prefills CALL with every character of the reported callsign', async () => {
    const container = await openEdit('WW9WTF')
    expect(callInput(container).value).toBe('WW9WTF')
  })

  it('saves the whole call back, at and past the reported boundary', async () => {
    for (const call of ['WW9WTF', 'KD9TAW/P', 'SV9/KD9TAW/P']) {
      const editQsoById = api.editQsoById as ReturnType<typeof vi.fn>
      editQsoById.mockReset()
      editQsoById.mockResolvedValue({ kind: 'applied' })
      const container = await openEdit(call)
      expect(callInput(container).value).toBe(call)
      fireEvent.click(
        container.querySelector('.logbook-form button[type="submit"]') as HTMLButtonElement,
      )
      await waitFor(() => expect(editQsoById).toHaveBeenCalled())
      expect(editQsoById.mock.calls[0][1].call).toBe(call)
    }
  })
})

// ⭐ PER-ACTIVATION EXPORT — the file POTA actually asks for.
//
// From a real activation (2026-09-09): 17 SSB contacts from one park, all uploaded fine, but the
// operator could not get an ADIF holding only those 17 — a date range of "today to today" swept
// in his own non-POTA contacts from earlier the same UTC day, and a second park later the same
// day had no answer at all. The unit here is (your park) × (UTC day) × (the callsign you signed).
//
// These render the REAL Logbook with the five props App.tsx passes it — nothing stubbed but the
// api/toast module boundaries — because the defect being fixed lives in the wiring between the
// picker, the export call and the filename, and a stubbed component proves none of it.
describe('per-activation export', () => {
  const DAY = Date.UTC(2026, 8, 9) / 1000
  const MORNING = {
    program: 'POTA',
    reference: 'US-1234',
    dayStartUnix: DAY,
    date: '2026-09-09',
    callsign: 'KD9TAW',
    qsos: 17,
  }
  const AFTERNOON = { ...MORNING, reference: 'US-5678', qsos: 4 }

  function mountWith(activations: unknown[]) {
    engineLog.mockResolvedValue(fakeLog(3))
    ;(api.logOperators as ReturnType<typeof vi.fn>).mockResolvedValue([])
    ;(api.logActivations as ReturnType<typeof vi.fn>).mockResolvedValue(activations)
    const mounted = render(
      <Logbook
        focusCall={null}
        onConsumeFocusCall={() => {}}
        defaultBand="20m"
        defaultFreqMhz={14.074}
        defaultMode="SSB"
      />,
    )
    // The activation's picker and buttons are in the toolbar's Export group.
    void openLogGroup('Export')
    return mounted
  }

  const picker = (c: HTMLElement) =>
    c.querySelector('.log-export-activation') as HTMLSelectElement | null
  const exportBtn = (c: HTMLElement) =>
    [...c.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Export activation'),
    ) as HTMLButtonElement | undefined

  it('is not offered to a station that has never activated', async () => {
    // This file keeps its mocks' calls between tests: count this render's asks only.
    vi.mocked(api.logActivations).mockClear()
    const { container } = mountWith([])
    await waitFor(() => expect(container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
    // The activations are asked for once the log's SIZE is in: wait for that answer to have been
    // applied, so the absence below is the answer and not a not-yet.
    await waitFor(() => expect(api.logActivations).toHaveBeenCalled())
    await act(async () => {})
    expect(picker(container), 'a hunter-only log has no activation to pick').toBeNull()
    expect(exportBtn(container)).toBeUndefined()
  })

  it('lists two parks worked in one UTC day as two separate activations', async () => {
    const { container } = mountWith([MORNING, AFTERNOON])
    const sel = await waitFor(() => {
      const s = picker(container)
      expect(s).not.toBeNull()
      return s as HTMLSelectElement
    })
    // The empty "none" option plus one row per activation — his second question, answered by
    // the shape of the list rather than by date arithmetic.
    const options = [...sel.querySelectorAll('option')].map((o) => o.textContent ?? '')
    expect(options).toHaveLength(3)
    expect(options[1]).toContain('US-1234')
    expect(options[1]).toContain('KD9TAW')
    expect(options[1]).toContain('2026-09-09')
    expect(options[1]).toContain('17')
    expect(options[2]).toContain('US-5678')
  })

  it("shows the count, and flags a park-day short of POTA's ten", async () => {
    const { container } = mountWith([MORNING, AFTERNOON])
    const sel = await waitFor(() => {
      const s = picker(container)
      expect(s).not.toBeNull()
      return s as HTMLSelectElement
    })
    const options = [...sel.querySelectorAll('option')].map((o) => o.textContent ?? '')
    // The four-QSO afternoon did not qualify. Not an error — but the operator must see it here,
    // not discover it after uploading.
    expect(options[2], 'a short activation is not flagged').toMatch(/under 10/)
    expect(options[1], 'a qualifying activation must not be flagged').not.toMatch(/under 10/)
  })

  it("exports the chosen activation under POTA's filename and ignores the date range", async () => {
    ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation((fn: () => unknown) =>
      fn(),
    )
    ;(api.exportLogForActivation as ReturnType<typeof vi.fn>).mockResolvedValue({
      text: 'Nexus logbook\n<EOH>\n<CALL:5>W9AAA<EOR>\n',
      saving: 0,
      held: 0,
    })
    ;(api.saveTextToDownloads as ReturnType<typeof vi.fn>).mockResolvedValue('/dl/x.adi')
    const { container } = mountWith([MORNING, AFTERNOON])
    const sel = await waitFor(() => {
      const s = picker(container)
      expect(s).not.toBeNull()
      return s as HTMLSelectElement
    })
    // A date range left over from a previous export — the state that produced the bug.
    const dates = [...container.querySelectorAll('.log-export-date')] as HTMLInputElement[]
    fireEvent.change(dates[0], { target: { value: '2026-01-01' } })
    fireEvent.change(dates[1], { target: { value: '2026-12-31' } })

    fireEvent.change(sel, { target: { value: `US-5678|${DAY}|KD9TAW` } })
    const btn = exportBtn(container) as HTMLButtonElement
    expect(btn.disabled, 'an activation is chosen; the button must arm').toBe(false)
    fireEvent.click(btn)

    await waitFor(() =>
      expect(api.exportLogForActivation).toHaveBeenCalledWith('US-5678', DAY, 'KD9TAW'),
    )
    // The range is SUPERSEDED, not intersected: nothing about those two dates reached the call,
    // and the ranged export was not the path taken.
    expect(api.exportGeneralLog).not.toHaveBeenCalled()
    // `callsign@parkNumber-activationDate.adi` — POTA's own convention, so the file is already
    // named for submission (docs.pota.app submitting_logs, read 2026-09-09).
    expect(api.saveTextToDownloads).toHaveBeenCalledWith(
      'KD9TAW@US-5678-20260909.adi',
      expect.stringContaining('W9AAA'),
    )
  })

  // The way on to POTA's page exists only once a file does, and only for the file the picker names.
  describe("POTA's upload page", () => {
    const uploadBtn = (c: HTMLElement) =>
      [...c.querySelectorAll('button')].find((b) =>
        b.textContent?.includes("Open POTA's upload page"),
      ) as HTMLButtonElement | undefined

    async function pick(container: HTMLElement, key: string) {
      const sel = await waitFor(() => {
        const s = picker(container)
        expect(s).not.toBeNull()
        return s as HTMLSelectElement
      })
      fireEvent.change(sel, { target: { value: key } })
    }

    function exportWorks() {
      ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation((fn: () => unknown) =>
        fn(),
      )
      ;(api.exportLogForActivation as ReturnType<typeof vi.fn>).mockResolvedValue({
        text: 'Nexus logbook\n<EOH>\n<CALL:5>W9AAA<EOR>\n',
        saving: 0,
        held: 0,
      })
      ;(api.saveTextToDownloads as ReturnType<typeof vi.fn>).mockResolvedValue(
        '/dl/KD9TAW@US-5678-20260909.adi',
      )
    }

    it('is not offered until the file has been written, then opens the page and shows that file', async () => {
      exportWorks()
      vi.mocked(api.openExternalUrl).mockClear()
      vi.mocked(api.revealInDownloads).mockClear()
      const { container } = mountWith([MORNING, AFTERNOON])
      await pick(container, `US-5678|${DAY}|KD9TAW`)
      expect(uploadBtn(container), 'no file yet, so nothing to take to POTA').toBeUndefined()

      fireEvent.click(exportBtn(container) as HTMLButtonElement)
      const btn = await waitFor(() => {
        const b = uploadBtn(container)
        expect(b).toBeDefined()
        return b as HTMLButtonElement
      })
      expect(api.openExternalUrl, 'exporting alone must not open a browser').not.toHaveBeenCalled()

      fireEvent.click(btn)
      await waitFor(() =>
        expect(api.openExternalUrl).toHaveBeenCalledWith('https://pota.app/#/user/logs'),
      )
      expect(api.revealInDownloads).toHaveBeenCalledWith('KD9TAW@US-5678-20260909.adi')
    })

    it('is not offered when the export failed', async () => {
      exportWorks()
      ;(api.saveTextToDownloads as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('disk full'))
      ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation(
        (fn: () => Promise<unknown>) => fn().catch(() => {}),
      )
      vi.mocked(api.saveTextToDownloads).mockClear()
      const { container } = mountWith([MORNING, AFTERNOON])
      await pick(container, `US-5678|${DAY}|KD9TAW`)
      fireEvent.click(exportBtn(container) as HTMLButtonElement)
      await waitFor(() => expect(api.saveTextToDownloads).toHaveBeenCalled())
      await act(async () => {})
      expect(uploadBtn(container)).toBeUndefined()
    })

    it('goes away when another activation is picked: it would show the wrong park', async () => {
      exportWorks()
      const { container } = mountWith([MORNING, AFTERNOON])
      await pick(container, `US-5678|${DAY}|KD9TAW`)
      fireEvent.click(exportBtn(container) as HTMLButtonElement)
      await waitFor(() => expect(uploadBtn(container)).toBeDefined())
      await pick(container, `US-1234|${DAY}|KD9TAW`)
      expect(uploadBtn(container)).toBeUndefined()
    })

    it('is not offered for a summit: POTA takes no SOTA log', async () => {
      exportWorks()
      const SUMMIT = { ...MORNING, program: 'SOTA', reference: 'W9/IL-001' }
      vi.mocked(api.saveTextToDownloads).mockClear()
      const { container } = mountWith([SUMMIT])
      await pick(container, `W9/IL-001|${DAY}|KD9TAW`)
      fireEvent.click(exportBtn(container) as HTMLButtonElement)
      await waitFor(() => expect(api.saveTextToDownloads).toHaveBeenCalled())
      await act(async () => {})
      expect(uploadBtn(container)).toBeUndefined()
    })
  })

  it('a portable callsign cannot put a slash in the filename', async () => {
    ;(toast.withErrorToast as ReturnType<typeof vi.fn>).mockImplementation((fn: () => unknown) =>
      fn(),
    )
    ;(api.exportLogForActivation as ReturnType<typeof vi.fn>).mockResolvedValue({
      text: '<EOH>\n',
      saving: 0,
      held: 0,
    })
    ;(api.saveTextToDownloads as ReturnType<typeof vi.fn>).mockResolvedValue('/dl/x.adi')
    const portable = { ...MORNING, callsign: 'KD9TAW/P' }
    const { container } = mountWith([portable])
    const sel = await waitFor(() => {
      const s = picker(container)
      expect(s).not.toBeNull()
      return s as HTMLSelectElement
    })
    fireEvent.change(sel, { target: { value: `US-1234|${DAY}|KD9TAW/P` } })
    fireEvent.click(exportBtn(container) as HTMLButtonElement)
    // The ADIF still carries the call exactly as logged; only the FILENAME folds the slash,
    // because no filesystem holds one — and `saveTextToDownloads` reduces to a bare name, so an
    // unfolded slash would silently truncate the callsign off the front of the file.
    await waitFor(() =>
      expect(api.exportLogForActivation).toHaveBeenCalledWith('US-1234', DAY, 'KD9TAW/P'),
    )
    expect(api.saveTextToDownloads).toHaveBeenCalledWith(
      'KD9TAW-P@US-1234-20260909.adi',
      expect.any(String),
    )
  })
})
