// THE SHELL'S SLOTS — a place in the shell's second row that a widget may draw into (a portal), so a tool
// group that has no room in its widget at a width class can stand in the row instead (features/widgets/ft/
// toolHomes: the radio line's station tools at md). The codebase's store pattern (module state + listeners +
// useSyncExternalStore): one per window.
//
// WHAT IT GUARANTEES
//   · NOTHING IS DRAWN UNTIL A WIDGET ASKS. The shell mounts the host (`ShellSlotHost`), which only says the
//     slot exists; the element it draws into appears while at least one widget holds the slot, and goes
//     when the last lets it go. So the row is exactly what it was for every screen that does not use it.
//   · A WINDOW WITH NO SHELL HAS NO SLOT, UNLESS IT HOSTS ONE ITSELF. A hosted page mounts no host:
//     `useShellSlot` answers that the slot is unavailable, and the widget keeps its tools in its own More
//     menu. The FT pop-out, which draws the FT frame, hosts the board tools' slot in a row of its own
//     (DetachedPanel), and no other.
//   · NOTHING THAT TRANSMITS IS EVER PUT IN A SLOT: the radio line's station tools key nothing (Rec, Hound,
//     the signal source, Spot), nor do FT's board tools (the layout picker, the map, the pop-out). The slot is
//     a place, and what stands in it is the widget's own code.
//   · A SCREEN KEPT MOUNTED WHILE HIDDEN HOLDS NO SLOT: FT's frame claims its slots only while it is the screen
//     on screen (the FT frame's `active`), so it never draws into another screen's row.
import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react'

export type ShellSlotName = 'modeTools' | 'boardTools'

interface SlotState {
  /** The shell has mounted the host. */
  available: boolean
  /** Widgets holding the slot now. */
  claims: number
  /** The element the host draws while the slot is held. */
  el: HTMLElement | null
}

const EMPTY: SlotState = Object.freeze({ available: false, claims: 0, el: null })
const slots = new Map<ShellSlotName, SlotState>()
const listeners = new Set<() => void>()

function read(name: ShellSlotName): SlotState {
  return slots.get(name) ?? EMPTY
}

function write(name: ShellSlotName, patch: Partial<SlotState>): void {
  const cur = read(name)
  const next = { ...cur, ...patch }
  if (next.available === cur.available && next.claims === cur.claims && next.el === cur.el) return
  slots.set(name, next)
  for (const l of [...listeners]) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

function useSlot(name: ShellSlotName): SlotState {
  return useSyncExternalStore(subscribe, () => read(name), () => EMPTY)
}

/** The shell's side: the slot exists here, and while a widget holds it, this is where it draws. */
export function ShellSlotHost({ name, className }: { name: ShellSlotName; className: string }) {
  const { claims } = useSlot(name)
  useLayoutEffect(() => {
    write(name, { available: true })
    return () => write(name, { available: false, el: null })
  }, [name])
  const ref = useCallback((el: HTMLDivElement | null) => write(name, { el }), [name])
  return claims > 0 ? <div className={className} data-shell-slot={name} ref={ref} /> : null
}

/** A widget's side: whether the shell offers the slot, and (while `want`) the element to portal into. */
export function useShellSlot(name: ShellSlotName, want: boolean): { available: boolean; el: HTMLElement | null } {
  const s = useSlot(name)
  useLayoutEffect(() => {
    if (!want) return
    write(name, { claims: read(name).claims + 1 })
    return () => write(name, { claims: Math.max(0, read(name).claims - 1) })
  }, [name, want])
  return { available: s.available, el: want ? s.el : null }
}

/** Tests: every slot gone. */
export function __resetShellSlotsForTests(): void {
  slots.clear()
  for (const l of [...listeners]) l()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetShellSlotsForTests)
