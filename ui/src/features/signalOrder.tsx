// WHICH FEEDS COLOUR THEIR ROWS BY THE SIGNALS — the highlight list's colour order (features/needSignals
// `colourOrder`), handed by a frame to the feeds it draws. A feed drawn inside a provider marks each row with the
// meaning that colours it (`data-signal`, features/needSignals `leadSignal`), and the frame's sheet paints it
// (features/widgets/ft/ftSignals.css); a feed drawn anywhere else marks nothing and keeps its own look, so a
// screen that has not moved to the signals yet is not changed by one that has.
import { createContext, useContext, useMemo } from 'react'
import type { SignalId } from '../tokens/signals'
import { colourOrder } from './needSignals'
import { useSignalHighlights } from './signalHighlights'

const Ctx = createContext<readonly SignalId[] | null>(null)

/** A frame whose feeds colour their rows by the signals (see the header). */
export const SignalOrderProvider = Ctx.Provider

/** The colour order a feed's rows are marked by, or null where its frame does not use the signals. */
export function useSignalOrder(): readonly SignalId[] | null {
  return useContext(Ctx)
}

/** The colour order of the list on screen, one array while the list is unchanged (rows memoise on it). */
export function useHighlightOrder(): readonly SignalId[] {
  const { rows } = useSignalHighlights()
  const order = colourOrder(rows)
  const key = order.join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => order, [key])
}
