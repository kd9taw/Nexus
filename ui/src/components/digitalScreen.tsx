// THE DIGITAL SCREENS IN THEIR BOARD FRAMES — the hosts' own parts around the frame (each keyboard or image cockpit
// draws the frame itself, `framed`): the board tools in the shell's second row, the radio line's one order, and the
// head's stored height.
//
// WHAT IT GUARANTEES
//   · THE BOARD TOOLS NEITHER KEY NOR STOP ANYTHING: ⊞ Panels (which panes the board shows, Undo, and Reset back to the
//     factory board). They stand in the shell's second row (shell/shellSlots `boardTools`) only while the screen is the
//     one on screen, so a hidden RTTY never draws into another screen's row.
//   · THE RADIO LINE HAS ONE ORDER ON EVERY DIGITAL SCREEN: the band preset and chip · the mode group · the dial · the
//     mode's tuning fields · [spring] · the mode's own tools. A screen leaves out a group it has nothing for and never
//     reorders. Its height is one line from md and depends on nothing the radio does; every control in it is the
//     screen's own, on the screen's handlers, and none keys or stops a transmission.
//   · WHAT THE LINE'S ROW CLIPS, THE KEYBOARD CANNOT REACH: the row cuts what it cannot hold at its right end, as
//     FT's does, and a control the cut reaches is `inert` while it is cut (RadioLine `useClippedInert`).
//   · THE HEAD'S HEIGHT IS STORED PER WINDOW, PER WIDTH CLASS, IN EM, one record per screen (ftScreen `useHeadFill`).
import { useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useShellSlot } from '../shell/shellSlots'
import { useFrameInfo } from '../features/boards/BoardFrame'
import { radioLineRows, useClippedInert } from '../features/widgets/ft/RadioLine'
import '../features/widgets/ft/radioLine.css'

/** The board tools in the shell's second row (see the header). */
export function DigitalBoardTools({ active, panels }: { active: boolean; panels?: ReactNode }) {
  const slot = useShellSlot('boardTools', active)
  if (!slot.el || panels == null) return null
  return createPortal(<>{panels}</>, slot.el)
}

/** A digital screen's radio line (see the header): each group its screen's own element. */
export function DigitalLine({ screen, band, mode, dial, fields, tools }: { screen: string; band?: ReactNode; mode?: ReactNode; dial?: ReactNode; fields?: ReactNode; tools?: ReactNode }) {
  const { tier } = useFrameInfo()
  const rows = radioLineRows(tier)
  const lineRef = useRef<HTMLDivElement>(null)
  useClippedInert(lineRef, true)
  const bandEl = band != null && <div className="rl-band">{band}</div>
  const modeEl = mode != null && <div className="rl-mode">{mode}</div>
  const dialEl = dial != null && <div className="rl-dial">{dial}</div>
  const fieldsEl = fields != null && <div className="rl-fields">{fields}</div>
  const toolsEl = tools != null && <div className="rl-tools">{tools}</div>
  return (
    <div ref={lineRef} className="radio-line digital-line" data-line={screen} data-rows={rows} data-frame-tier={tier ?? undefined}>
      {rows === 1 ? (
        <div className="rl-row">
          {bandEl}
          {modeEl}
          {dialEl}
          {fieldsEl}
          <span className="rl-spring" />
          {toolsEl}
        </div>
      ) : (
        <>
          <div className="rl-row">
            {bandEl}
            {dialEl}
          </div>
          <div className="rl-row">
            {modeEl}
            {fieldsEl}
            {toolsEl}
          </div>
        </>
      )}
    </div>
  )
}
