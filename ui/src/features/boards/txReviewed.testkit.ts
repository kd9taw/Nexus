// THE TRANSMIT-CAPABLE CALLS A PANEL MAKES, READ AND KEPT — the short list the transmit seam's test
// (features/widgets/txSeam.test.ts), the generated-board safety tests (features/boards/boards.safety.test.tsx)
// and the Chrome half (src/probe/boardsafety.tsx) all read, so none of them can allow what another refuses.
//
// Each entry is a module a registered panel can reach that imports a transmit-capable api call
// (features/boards/txApi.testkit): what it imports, the panels it is reached through, and why it stays. None of
// them keys, arms, tunes, sends or stops a transmitter; each sets something the transmit path reads, from a
// control that is on the screen today. The seam's test holds the list to the graph both ways: a module that
// starts importing such a call is red until it is read and listed here, and an entry that is no longer true is
// red too. `neverFree`: the panels it stands in may not stand on a free board (asserted from the manifest).
//
// Nothing here imports the app, so the probe page bundles it.
export interface ReviewedPanelCall {
  file: string
  calls: readonly string[]
  widgets: readonly string[]
  neverFree: boolean
  why: string
}

export const PANEL_TX_REVIEWED: readonly ReviewedPanelCall[] = [
  {
    file: 'components/SplitControl.tsx',
    calls: ['setSplit'],
    widgets: ['radioLine'],
    neverFree: true,
    why: "the radio line's Split: where the rig transmits when working split. The radio line is the operating frame's own head control, stands in operating frames only and cannot be removed from a board",
  },
  {
    file: 'components/TuningStrip.tsx',
    calls: ['setXit'],
    widgets: ['radioLine'],
    neverFree: true,
    why: "the radio line's XIT beside its RIT: the transmit incremental tuning. As Split above",
  },
  {
    file: 'features/widgets/ft/RadioLine.tsx',
    calls: ['setEmeSubmode', 'setMsk144Period', 'setXit'],
    widgets: ['radioLine'],
    neverFree: true,
    why: "the radio line's MSK144 period picker, shown in MSK144 alone: the transmit/receive period, beside the mode it belongs to; the JT65 and Q65 submode in its More, shown in those two alone; and its XIT beside its RIT (the line's More menu on a narrow frame), the transmit incremental tuning, as TuningStrip's. As Split above",
  },
  {
    file: 'components/useAmpControl.ts',
    calls: ['ampCommand'],
    widgets: ['amp'],
    neverFree: false,
    why: "the Amplifier panel's Operate/Standby and band buttons, as on Conditions today: they switch the amplifier, key nothing, a press while anything is keyed is refused, and the interlock that guards the amplifier is the backend's",
  },
  {
    file: 'components/SatellitesView.tsx',
    calls: ['confirmSatUplink'],
    widgets: ['satSchedule'],
    neverFree: false,
    why: "the Satellites view's pass rail: the operator confirming how the rig is wired for the uplink, for the radio the rail names. It keys nothing and the consent is the backend's own state; the view is the Satellites section's lead and stands on free boards alone",
  },
]

const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const CALLS = new Set(PANEL_TX_REVIEWED.flatMap((r) => r.calls.map(squash)))

/** Whether a backend call (an api function's name, or the command it invokes) is one of the reviewed ones. */
export function isReviewedPanelCall(name: string): boolean {
  return CALLS.has(squash(name))
}

/** Whether `widget` is a panel a reviewed call may come from. */
export function reviewedFor(widget: string, call: string): boolean {
  return PANEL_TX_REVIEWED.some((r) => r.widgets.includes(widget) && r.calls.some((c) => squash(c) === squash(call)))
}
