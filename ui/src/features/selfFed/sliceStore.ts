// SELF-FED PANES — the store a pane reads one slice of App's data from, in place of a prop App threads
// down to it. One store per slice, one window each (module state + listeners + useSyncExternalStore: the
// codebase's store pattern, as features/widgets/selectionBus and components/dashRailSwitch). A pane that
// reads its slice here renders the same wherever it stands — a cockpit, a box, the dashboard rail, a
// board widget — with nothing passed to it but where it is.
//
// WHAT IT GUARANTEES
//   · NO LAG, NO SECOND RENDER — WHILE APP NEVER RENDERS IN A CONCURRENT LANE. App STAGES a slice during
//     its own render (`stage`), before it returns the tree, so every pane rendered in that pass reads the
//     value App just built, exactly as it read the prop. Staging notifies nobody: notifying during a render
//     would update other components mid-render.
//     ⚠️ THE CONDITION: this is correct only while App's renders are synchronous and always commit — no
//     startTransition, useDeferredValue, Suspense or lazy above or inside App (true today; StrictMode's
//     double render is harmless, since both renders stage the same value). A concurrent render can be
//     thrown away after it staged, leaving the store ahead of what is on screen. A shell that introduces
//     any of those must first move the slices to a commit-phase publish.
//   · THE WAKE-UP, AFTER COMMIT. App's one `useCommitSlices()` tells each slice's readers that did NOT
//     render in that pass: the panes inside a keep-alive cockpit that sat the render out behind its hidden
//     host (keepAliveProps). It is a PASSIVE effect on purpose: React records the value each reader drew in
//     that reader's own passive effect, which runs before App's (children first), so a pane that rendered
//     with the value is not rendered again. From a layout effect every pane that rendered would render a
//     second time. The readers it wakes are hidden, so waking them after paint shows nothing late.
//   · A HIDDEN COCKPIT STAYS QUIET. A slice wakes its readers only when it changed IN VALUE, compared as
//     the keep-alive comparator compares a hidden cockpit's props (`quietlyEqual`: functions by identity,
//     the per-poll meter fields aside). So a hidden cockpit's pane renders for a slice exactly when the
//     cockpit would have rendered for that prop, no more: moving a slice off the props does not undo
//     what keepAliveProps saves. A reader that renders for any other reason reads the latest value.
//     The Spots and Needed boards go further: on a hidden screen they ask not to be woken (`use(false)`, feeds).
//   · NOTHING SHIMMED. Before App stages a slice, and after App goes, a slice is `undefined`, and its
//     panes do what they did with the prop absent (the hosted Remote page and the pop-out windows that
//     stage nothing keep exactly what they had; the FT pop-out stages its own, rule 5 below).
//
// PATTERN — moving one family of panes off App's props (repeat per family):
//   1. One module per family beside this one (features/selfFed/feeds is the first): a `sliceStore<T>()`
//      per slice the family reads, typed with the type the prop had, and a `use…` hook per slice.
//   2. In App: one `stage…` call where App already builds the value (no hook: App builds most of its
//      values after its loading early-return). `useCommitSlices()` is already called once, above that
//      return; it commits every slice of every family.
//   3. In each pane of the family: read the hook where it read the prop, and delete the prop — from the
//      pane's props type, from App's JSX, and from the lent-data types it rode in (the cockpit boxes'
//      BoxSource, and so the widgets' appLent).
//   4. Tests that handed the prop `publish` the slice instead (it notifies at once, outside a render);
//      the slices are cleared between tests.
//   5. A host other than App that rendered the pane with the prop (a pop-out window, a test kit) stages or
//      publishes the slice itself, or the pane stays prop-fed until it does: never both for one pane.
//   6. A handler in a slice that moves the rig (Work, QSY, HUNT, Point) stays App's handler, passed
//      through unchanged. A handler that keys a transmitter never rides a slice.
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { quietlyEqual } from '../../keepAliveProps'

/** One slice of App's data, as its panes read it (see the header). */
export interface Slice<T> {
  /** The value now, or undefined where nothing is staged. */
  get(): T | undefined
  /** The value, in a component: renders again when the slice changes in value. `live` false: it is read,
   *  and nothing wakes the reader (a feed's pane on a hidden screen, features/selfFed/feeds). */
  use(live?: boolean): T | undefined
  /** Write it during the publisher's render; readers that did not render are told at commit. */
  stage(value: T | undefined): void
  /** Write it and tell the readers now: outside a render only (a test, an effect). */
  publish(value: T | undefined): void
}

interface Committable {
  commit(): void
  clear(): void
}

const slices = new Set<Committable>()

/** The subscription of a reader that is not to be woken. */
const asleep = () => () => {}

/** A new slice store (one per slice, at module scope). */
export function sliceStore<T>(): Slice<T> {
  let current: T | undefined
  // What the readers were last told; a commit compares against it.
  let told: T | undefined
  const listeners = new Set<() => void>()
  const commit = () => {
    if (Object.is(current, told)) return
    // No reader to wake: no compare to make.
    if (listeners.size === 0) {
      told = current
      return
    }
    const quiet = quietlyEqual(told, current)
    told = current
    if (!quiet) for (const l of [...listeners]) l()
  }
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }
  const get = () => current
  const slice: Slice<T> = {
    get,
    // A hook: call it only as one, through a family's `use…`.
    use: (live = true) => useSyncExternalStore(live ? subscribe : asleep, get, get),
    stage: (value) => {
      current = value
    },
    publish: (value) => {
      current = value
      commit()
    },
  }
  slices.add({
    commit,
    clear: () => {
      current = undefined
      commit()
    },
  })
  return slice
}

/** App, once, above its loading return: commits every staged slice after each of its renders, and
 *  clears them all when App goes. */
export function useCommitSlices(): void {
  useEffect(() => {
    for (const s of slices) s.commit()
  })
  useLayoutEffect(
    () => () => {
      for (const s of slices) s.clear()
    },
    [],
  )
}

/** Tests: every slice empty, after every test (src/test-setup.ts). */
export function __resetSlicesForTests(): void {
  for (const s of slices) s.clear()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetSlicesForTests)
