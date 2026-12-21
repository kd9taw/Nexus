# Nexus 1.26.3

A fix release, first of all for Linux and macOS: it removes what we found behind the long freezes of 1.26.2 and behind
memory that kept climbing while feeds are busy. FT8's JTDX-style decoder also leaves smaller computers a core, and no
longer loses weak decodes at random when it runs on several threads. Installing an update now waits for any
transmission, in every mode, and no longer waits for ever on a contact that is over.

## Linux and macOS

- **The cause of the long freezes in 1.26.2 is gone (#670, #704).** On Linux the window could freeze for many seconds at
  a time, over a minute in our tests, while its lists refreshed; on a Mac it lagged more and more the longer Nexus ran.
  A style rule new in 1.26.2 made the web engine that Linux and macOS use check the whole window again for every row
  that changed. The rule is gone, and nothing on the screen looks different. If Nexus still freezes on your computer
  with 1.26.3, please tell us.

## Linux

- **The main window's memory no longer climbs while feeds are busy (#670).** Since 1.26.0, the RTTY, PSK and JS8 screens kept full copies of
  the Needed and Spots lists while you were on another screen. On Linux the window's memory kept growing because of it,
  past 3 GB within minutes in our busiest test. Those lists now stay empty until you open the screen, and come back as
  you left them; in the same test the window stayed near 560 MB for the full 15 minutes. Windows and macOS kept the
  same copies, and no longer do.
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

- **The Needed board stays quick and light however long it gets (#670).** It now draws only the stations in view and a
  few either side, wherever it appears: the Needed screen, its own window, every cockpit's Needed pane, the dashboard
  and Conditions. With 5,000 needed stations its window went from about 67,600 page elements to about 530. The sort,
  filters, clicks and keys work as before, and the list holds the station under your pointer in place as stations come
  and go. Select all, find in page and printing take in only the stations drawn; the board's own search covers them all.
- **Installing an update can no longer cut off a transmission.** **Install and restart** now waits for any
  transmission, in every mode, not only an FT over or a tune, and checks again at the last moment before the installer
  starts or Nexus restarts. When nothing is on the air it runs Stop TX's halt and makes sure the radio has unkeyed
  before handing over. The hand-off itself never stops a voice or CW memory the radio is playing by itself.
- **The update prompt no longer waits for ever on a contact that is over (#720).** It used to keep saying "In a QSO
  with" a station after the contact ended or nobody answered. It now waits only while a contact or a CQ run is really
  going on.
- **Help ▸ Report a problem keeps more personal details out of the report (#492).** A USB serial adapter's serial
  number, your sound devices' names (shown as `<device-1>`, `<device-2>`, with their kind where the name says it), the
  company in a work OneDrive folder and a Mac's network name are now masked. Tick **Audio device names** to share the
  device names. The log on your computer is unchanged.
- **Open Spotting Network: each radio window keeps its own call records waiting to be sent.** A window that was on
  could send the records of a window you had switched off or a contest had paused, and **Delete unsent records** in one
  window deleted the others'. Each window now has its own records, count and limit of 500. The records the windows
  shared stay with the main window if Nexus has never opened a radio in a window of its own, and are otherwise deleted
  unsent; the CHANGELOG has the details.
- **The popped-out waterfall's card on the FT screen says why its space is kept (#604),** for example "space kept while
  TX is on, freed at TX Off". When the space comes back is unchanged.
- **The Spots panes on Phone, CW, RTTY, PSK and JTTY come back as you left them (#686).** Each pane now remembers its own
  bands and modes when Nexus restarts, and still shows the band the radio is on. The chip for the pane's own mode, such
  as **Phone** on the Phone screen, no longer goes missing after a restart.
- **The diagnostic log now times each step of a quit,** so a slow close can be traced to the step that held it up.
  How Nexus quits is unchanged.

**The full list of changes is in the CHANGELOG.**
