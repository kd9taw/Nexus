// THE PANE VOCABULARY MANIFEST — every id a cockpit's ⊞ Panels list, its arrangement or its stored panel record
// may name, written out by hand, one line per vocabulary (features/panelState).
//
// WHAT THIS MODULE GUARANTEES
//   · A PANE ID EXISTS ONLY BECAUSE IT IS LISTED HERE. paneVocabulary.manifest.test.ts holds every vocabulary
//     of features/panelState equal to its line below, id for id. A new id added to a vocabulary alone is red,
//     so a pane id is always a visible one-line change to THIS file, which is read for transmit safety.
//   · IT IS AN ALLOW-LIST, NOT A WORD LIST. What a pane id can do is tick a pane off the screen, arrange it and
//     be written to a record; so no control that keys, arms, tunes, sends or stops a transmitter may have one
//     (THE STOP LINE, features/panelState). The word guard there reads whole words and walks past a compound
//     like `pttButton` or `txMacros`; a reader of this list does not. The two transmit parts that once had an
//     id (FT's Tx1 to Tx6 machine, Phone's voice keyer) are absent, and the test says so by name.
//   · WHAT THE TX-LOOKING IDS HERE ARE: `txmeters` and `txMetersPane` are readouts (the meters read on
//     transmit and key nothing); SSTV's `txcompose` is the picture composer, which has no Send (Send and Stop
//     are SSTV's dock); `receiver` and `transmitter` are Phone's chains of rig settings in the cockpit as it
//     stood before the frame. RTTY's and PSK's `stream` is the decoded text.
//
// Pure data: it imports nothing.

/** Every pane id, by its vocabulary's view. Frozen: nothing adds to it at run time. */
export const PANE_VOCABULARY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  operate: ['waterfall', 'rfScope', 'bandActivity', 'callRoster', 'rxfreq', 'neededBand', 'guidedContact', 'guidedCallers', 'guidedWorkable', 'guidedWatching', 'moon', 'stations', 'txmeters', 'txMetersPane', 'recall', 'stats', 'recent', 'box1', 'box2', 'box3', 'box4', 'box5', 'box6'],
  sstv: ['scope', 'rfScope', 'txMetersPane', 'txcompose', 'gallery'],
  phone: ['scope', 'rigscope', 'txmeters', 'txMetersPane', 'receiver', 'transmitter', 'bandActivity', 'spots', 'needed', 'recent', 'stats', 'freedv', 'box1', 'box2', 'box3', 'box4', 'box5', 'box6'],
  cw: ['scope', 'scopeCtl', 'dsp', 'txmeters', 'txMetersPane', 'turnCue', 'rxdsp', 'bandActivity', 'copilot', 'decode', 'sent', 'spots', 'needed', 'recent', 'stats', 'box1', 'box2', 'box3', 'box4', 'box5', 'box6'],
  rtty: ['scope', 'rfScope', 'tuning', 'stream', 'recent', 'stats'],
  psk: ['scope', 'rfScope', 'stream', 'recent', 'stats'],
  jtty: ['scope', 'rfScope', 'all', 'rx'],
  js8: ['scope', 'rfScope', 'activity', 'offsets', 'stations', 'inbox', 'log', 'recent', 'stats', 'box1', 'box2', 'box3', 'box4', 'box5', 'box6'],
  connect: ['left1', 'left2', 'right1', 'right2', 'bottom1', 'bottom2', 'bottom3'],
  dashrail: ['rail1', 'rail2', 'rail3', 'rail4'],
})
