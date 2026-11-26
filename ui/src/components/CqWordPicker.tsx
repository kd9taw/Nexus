// THE TX 6 CQ CHIP: the word a CQ carries (CQ DX, CQ POTA, CQ NA …), picked from a short list instead of typed into the
// Tx6 box. ⚠️ FT-MODE TX CONTENT (WSJT-X is the contract): it is exactly a Tx6 edit of the box's second word, WSJT-X's
// `m_CQtype` (`on_tx6_editingFinished`, mainwindow.cpp 10075-10087), and nothing else. Picking SENDS NOTHING: the machine
// (useFtTxMachine `pickCqType`) writes Tx6 again as `genCQMsg` writes it and tells the engine, whose word the chip
// shows (a word typed into Tx6, or an activation's, shows here too: one word, not two).
//
// The list: plain CQ, then DX, POTA, the continents of WSJT-X's own Fox direction list that pack as a standard CQ, and
// TEST (txMessages `CQ_PRESETS`); Other… takes a typed word, checked against the packer's rule (`isCqToken`: 1-4 letters
// or exactly 3 digits, `packjt77.f90` `pack28` 759-777) and refused in words otherwise.
//
// WHAT IT GUARANTEES
//   · A TX CONTROL OF THE DOCK ONLY: no pane-vocabulary id, never on a board, no stop word, not a Tx row's fire button.
//   · ONE WIDTH IN EVERY STATE (ftDock.css `.ftdock-cqword`): four characters and the caret, so the Tx 6 row never
//     moves for the word it carries.
//   · Disabled, with the reason in its tooltip, where the word cannot go out: a contest WSJT-X has an activity for
//     (it shows that contest's word; the operator's waits underneath), and a nonstandard call (no directed CQ packs).
//
// ⚠️ Migrated from birth (i18n/hardcoded-strings.test.ts). The words themselves are tokens.
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { Menu, type MenuItem } from './ui/Menu'
import { Dialog } from './ui/Dialog'
import { CQ_PRESETS, cqTypeFromTx6, isCqToken, isStdCall } from '../txMessages'
import { upperTyped } from '../typedInput'

/** The chip's word for a plain CQ, and the start of every CQ: a protocol token. */
const CQ = 'CQ'
const CARET = '▾'

interface Props {
  /** The CQ word Tx6 carries now; null for a plain CQ. */
  word: string | null
  /** Picks a word (null: plain CQ). */
  onPick: (word: string | null) => void
  /** The contest's CQ standing in Tx6 (`snap.contestCq`), or null. */
  contestCq: string | null
  /** The station's call (Settings): a nonstandard one has no directed CQ. */
  mycall: string
}

export function CqWordPicker({ word, onPick, contestCq, mycall }: Props) {
  const [otherOpen, setOtherOpen] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  const nonstandard = mycall.trim() !== '' && !isStdCall(mycall)
  const contestWord = contestCq != null ? cqTypeFromTx6(contestCq) ?? null : null
  const disabled = contestCq != null || nonstandard
  // A nonstandard call's CQ is always plain, whatever its Tx6 row reads as a word.
  const shown = contestCq != null ? contestWord ?? CQ : nonstandard ? CQ : word ?? CQ
  const title =
    contestCq != null
      ? t('operate.tx.cqWord.contest.title', { word: shown })
      : nonstandard
        ? t('operate.tx.cqWord.nonstandard.title', { call: mycall.trim().toUpperCase() })
        : t('operate.tx.cqWord.title', { cq: word ? `${CQ} ${word}` : CQ })
  const item = (w: string | null): MenuItem => ({
    label: w ? `${CQ} ${w}` : t('operate.tx.cqWord.plain'),
    hint: w === word ? t('operate.tx.cqWord.current') : undefined,
    onSelect: () => onPick(w),
  })
  const button = (
    <button
      ref={chip}
      type="button"
      className="ftdock-cqword mono"
      disabled={disabled}
      title={title}
      aria-label={t('operate.tx.cqWord.aria', { word: shown })}
    >
      <span className="ftdock-cqword-word">{shown}</span>
      <span aria-hidden="true">{CARET}</span>
    </button>
  )
  return (
    <>
      {disabled ? (
        button
      ) : (
        <Menu
          trigger={button}
          items={[
            item(null),
            ...CQ_PRESETS.map(item),
            {
              label: t('operate.tx.cqWord.other'),
              hint: word && !CQ_PRESETS.includes(word) ? `${CQ} ${word}` : undefined,
              separatorBefore: true,
              onSelect: () => setOtherOpen(true),
            },
          ]}
        />
      )}
      <OtherWord open={otherOpen} onOpenChange={setOtherOpen} onPick={onPick} returnTo={chip} />
    </>
  )
}

/** Other…: a word typed, taken only if the packer takes it after CQ. */
function OtherWord({
  open,
  onOpenChange,
  onPick,
  returnTo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (word: string) => void
  returnTo: React.RefObject<HTMLButtonElement | null>
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setText('')
    setError(null)
  }, [open])
  const submit = () => {
    const w = text.trim()
    if (!w) return
    if (!isCqToken(w)) {
      setError(t('operate.tx.cqWord.other.refused', { word: w }))
      return
    }
    onPick(w)
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('operate.tx.cqWord.other.title')}
      description={t('operate.tx.cqWord.other.rule')}
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        returnTo.current?.focus({ preventScroll: true })
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label className="settings-field">
          <span className="settings-label">{t('operate.tx.cqWord.other.label')}</span>
          <input
            className="settings-input mono"
            value={text}
            maxLength={6}
            onChange={(e) => {
              setText(upperTyped(e.target))
              setError(null)
            }}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </label>
        {error && (
          <div className="settings-error" role="alert">
            {error}
          </div>
        )}
        <div className="confirm-actions">
          <button type="button" className="settings-refresh" onClick={() => onOpenChange(false)}>
            {t('operate.tx.cqWord.other.cancel')}
          </button>
          <button type="submit" className="settings-save" disabled={!text.trim()}>
            {t('operate.tx.cqWord.other.ok')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
