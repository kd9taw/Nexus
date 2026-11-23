// THE PHONE AND CW SCREENS IN THEIR BOARD FRAMES — the hosts' own parts around the frame (components/PhoneCockpit and
// components/CwCockpit draw the frame itself): the board tools in the shell's second row, the head's stored height,
// and the voice keyer's fold in Phone's dock.
//
// WHAT IT GUARANTEES
//   · THE BOARD TOOLS NEITHER KEY NOR STOP ANYTHING: ⊞ Panels (which panes the board shows, Undo, and Reset back to
//     the factory board). They stand in the shell's second row (shell/shellSlots `boardTools`) only while the screen
//     is the one on screen, so a hidden Phone or CW never draws into another screen's row.
//   · THE HEAD'S HEIGHT IS STORED PER WINDOW, PER WIDTH CLASS, IN EM, one record per screen (ftScreen `useHeadFill`).
//   · THE VOICE KEYER'S FOLD NEVER HAPPENS BY ITSELF and never moves PTT: it is the operator's press on its own button,
//     its state is the screen's panel record (today's ⊞ "Voice keyer" tick: hidden is folded), and the keyer stands
//     above the PTT row in the dock's fixed-height body (cockpit-panes.css `.radio-dock-body`), whose log form takes
//     the room a fold frees, so the dock is one height and PTT and Stop TX are where they were. Folding unmounts the keyer,
//     which stops a message that is playing and drops a recording in progress, exactly as hiding its pane did; the
//     button says so before the press.
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { useShellSlot } from '../shell/shellSlots'
import './radioScreen.css'

/** The board tools in the shell's second row (see the header). */
export function RadioBoardTools({ active, panels }: { active: boolean; panels?: ReactNode }) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el) return null
  return createPortal(<>{panels}</>, slot.el)
}

/** The voice keyer's place in Phone's dock: the fold button, and the keyer itself while it is unfolded. */
export function VoiceKeyerFold({ open, onToggle, children }: { open: boolean; onToggle?: () => void; children: ReactNode }) {
  return (
    <div className="ph-keyer-dock" data-open={open ? 'on' : 'off'}>
      {onToggle && (
        <button
          type="button"
          className={`ph-keyer-fold${open ? ' on' : ''}`}
          aria-expanded={open}
          onClick={onToggle}
          title={open ? t('phone.keyer.fold.title') : t('phone.keyer.unfold.title')}
        >
          {t('phone.pane.voiceKeyer.title')}
        </button>
      )}
      {open && children}
    </div>
  )
}
