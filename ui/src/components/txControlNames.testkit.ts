// A TRANSMIT CONTROL, BY ITS ACCESSIBLE NAME — the one word list the sweeps that hold "no transmit control
// here" read (the dashboard rail's, components/DashRail.test.tsx; the widgets', features/widgets/
// registry.test.tsx), so the two cannot drift apart. Nothing here is a test of its own.
//
// It is the stop line's vocabulary and every sender's words, whole words, any case. It reads NAMES, not
// wiring: a sweep that uses it also needs the stop line's own wiring sweeps beside it (stop-line.test.tsx).
export const TX_CONTROL_NAME = /\b(ptt|push to talk|tx|transmit\w*|key(ing)?|unkey|tune|cq|send\w*|halt|abort)\b/i
