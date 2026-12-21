// The screens the menu-over-stops probe covers (its checks 4 to 6 and 10 to 11), in a module of their own so a test can
// import them without starting the probe (menustop-probe.mjs launches a dev server and a browser as it loads).
// scripts/gates.test.mjs imports this list to hold CI's two menustop halves to it: every screen here runs in exactly one
// half, and the checks that are not per screen (1 to 3, the Simple rows, 9) ride with the half that has `operate`.

/** `needed`: the Needed section, its board's filter bar open (its Countries menu), under the shell's Stop TX. */
export const ALL_COVER_SCREENS = ['operate', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'sstv', 'js8', 'needed']
