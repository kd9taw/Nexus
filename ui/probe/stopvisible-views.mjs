// The views the stop-visibility probe walks, in a module of their own so a test can import them without starting the
// probe (stopvisible-probe.mjs launches a dev server and a browser as it loads). scripts/gates.test.mjs imports this
// list to hold CI's two stopvisible halves to it: every view here runs in exactly one half.

/** [label, route]. Tempo is the `chat` view. */
export const VIEWS = [['FT', 'operate'], ['Tempo', 'chat'], ['Phone', 'phone'], ['CW', 'cw'], ['RTTY', 'rtty'], ['PSK', 'psk'],
  ['JTTY', 'jtty'], ['SSTV', 'sstv'], ['APRS', 'aprs'], ['JS8', 'js8'],
  // FT in its own window (the pop-out): the same frame under a tools row of its own, opened as that window is
  // (`?panel=operate`), not through the main window's route.
  ['FT pop-out', 'pop:operate']]
