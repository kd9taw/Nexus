// The parts of the shell probe (its promises 1 to 8, each with its own controls), in a module of their own so a test can
// import them without starting the probe (shell-probe.mjs launches a dev server and a browser as it loads).
// scripts/gates.test.mjs imports this list to hold CI's two shell halves to it: every part here runs in exactly one half.

/** nav 1, languages 2, order 3, stop 4, timing 5, ftcount 6, still 7, logtag 8. */
export const ALL_PARTS = ['nav', 'languages', 'order', 'stop', 'timing', 'ftcount', 'still', 'logtag']
