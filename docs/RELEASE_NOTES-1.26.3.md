# Nexus 1.26.3

A fix release, first of all for Linux: it removes what we found behind the long freezes of 1.26.2 and behind memory that
kept climbing while feeds are busy. FT8's JTDX-style decoder also leaves smaller computers a core, and no longer loses weak
decodes at random when it runs on several threads.

## Linux

- **The cause of the long freezes in 1.26.2 is gone (#670).** The window could freeze for many seconds at a time, over a minute in
  our tests, while its lists refreshed. A style rule new in 1.26.2 made the Linux web engine check the whole window
  again for every row that changed. The rule is gone, and nothing on the screen looks different. If Nexus still freezes
  on your computer with 1.26.3, please tell us.
- **The main window's memory no longer climbs while feeds are busy (#670).** Since 1.26.0, the RTTY, PSK and JS8 screens kept full copies of
  the Needed and Spots lists while you were on another screen. On Linux the window's memory kept growing because of it,
  past 3 GB within minutes in our busiest test. Those lists now stay empty until you open the screen, and come back as
  you left them; in the same test the window stayed near 560 MB for the full 15 minutes. Windows and macOS kept the
  same copies, and no longer do. A Needed list popped out into its own window can still use a lot of memory on busy
  feeds, as before.
- **A choice to draw the window with the graphics card (#670).** If every typed letter takes about a second to appear, try
  **Settings ▸ App ▸ Performance ▸ Use the graphics card to draw the window**, then start Nexus again. It is off unless
  you tick it. If the window then comes up blank, the troubleshooting guide has the way back.
- **The FT screen asks much less of the processor (#670).** The waterfall rewrote its dB reading eight times a second
  even when the number had not changed, and always drew with WebGL even where that is slow. The reading now changes
  only when the number does, and Nexus times the two ways of drawing and uses the faster one. On a computer without
  graphics acceleration the web engine's load fell by about a third. Nothing on the screen looks different.
- **The Voice keyer's label on Phone reads the right way up (#692).** On Linux it was upside down and lying flat, and wide
  enough to crowd the keys beside it. It now reads upwards along its side, as on Windows. The folded **Layers** and
  **Propagation** tabs on the maps, whose words ran past the edge of the tab, are put right too.

## FT8 decoding

- **On a computer with 4 or fewer processor threads, the JTDX-style decoder leaves the window a core.** With Threads
  on automatic it took 3 of 4 threads, and the window could stall while a period decoded. Automatic now uses two
  fewer on such computers, never under one (2 on a 4-thread computer, 1 on 2 or 3). Computers with more threads keep
  WSJT-X's count, and a thread count you set yourself is unchanged.
- **Weak FT8 decodes are no longer lost at random when the decoder runs on several threads.** Two threads taking
  their decodes out of the shared audio at the same moment could spoil each other's work, so a few weak decodes went
  missing in up to one period in nine, and now and then a false one appeared. The threads now take turns at that
  step, which costs a few percent of decode time on four or more threads. Decoding on one thread is unchanged.

## Other changes

- **The Spots panes on Phone, CW, RTTY, PSK and JTTY come back as you left them (#686).** Each pane now remembers its own
  bands and modes when Nexus restarts, and still shows the band the radio is on. The chip for the pane's own mode, such
  as **Phone** on the Phone screen, no longer goes missing after a restart.
- **The diagnostic log now times each step of a quit,** so a slow close can be traced to the step that held it up.
  How Nexus quits is unchanged.

**The full list of changes is in the CHANGELOG.**
