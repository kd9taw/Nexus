// JT65'S AND Q65'S OWN CONTROLS, as WSJT-X has them: the names, the letters and the values its boxes take. The engine
// holds each to the same lists (crates/tempo-app settings.rs `EME_FTOL_VALUES_HZ`, `JT65_SYNC_RANGE`).
import type { EmeTier } from '../../../api'

/** THE ONE PLACE that shows or hides the Moon panel's Doppler methods, its Sked/Rx/Tx line and its state line. Hidden
 *  until the radio is steered for Doppler: a choice that moves nothing is no choice. */
export const DOPPLER_CHOICES_SHOWN: boolean = false

/** WSJT-X's own name for the control, kept as it is in every language, as F Tol is. */
export const SYNC_LABEL = 'Sync'
/** The values F Tol takes (WSJT-X 3.0.2 widgets/mainwindow.cpp:11685). */
export const EME_FTOL_VALUES_HZ: readonly number[] = [1, 2, 5, 10, 20, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000]
/** JT65's Sync threshold: -1 to 10. */
export const JT65_SYNC_VALUES: readonly number[] = Array.from({ length: 12 }, (_, i) => i - 1)
/** How many submodes each has: JT65 A to C, Q65 A to E. */
export const EME_SUBMODES: Readonly<Record<EmeTier, number>> = { JT65: 3, Q65: 5 }

/** 0 is A. */
export const submodeLetter = (n: number): string => String.fromCharCode(65 + n)

export const isEmeTier = (tier: string | undefined): tier is EmeTier => tier === 'JT65' || tier === 'Q65'
