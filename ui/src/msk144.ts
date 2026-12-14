// MSK144's two receive controls, as WSJT-X has them. The engine owns both rules (it snaps F Tol to
// this list and holds the Rx marker to this range); these are what the controls offer.

/** F Tol's values, Hz: WSJT-X 3.0.2 `widgets/mainwindow.cpp:11513`,
 *  `ui->sbFtol->values({20, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500})`. */
export const MSK144_FTOL_VALUES_HZ: readonly number[] = [20, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500]
/** F Tol until one is chosen: WSJT-X's `Ftol_MSK144` default (`mainwindow.cpp:1773`). */
export const MSK144_FTOL_DEFAULT_HZ = 50
/** The Rx box's range and step on MSK144, Hz: `mainwindow.cpp:11494-11496`,
 *  `RxFreqSpinBox->setMinimum(1400)`, `setMaximum(1600)`, `setSingleStep(10)`. */
export const MSK144_RX_MIN_HZ = 1400
export const MSK144_RX_MAX_HZ = 1600
export const MSK144_RX_STEP_HZ = 10
