# Nexus 1.26.3

A small fix release for 1.26.2, mostly about FT8 decoding: the JTDX-style decoder no longer takes almost every core
on a smaller computer, and it no longer loses weak decodes at random when it runs on several threads. On Linux the FT
screen asks much less of the processor.

## FT8 decoding

- **On a computer with 4 or fewer processor threads, the JTDX-style decoder leaves the window a core.** With Threads
  on automatic it took 3 of 4 threads, and the window could stall while a period decoded. Automatic now uses two
  fewer on such computers, never under one (2 on a 4-thread computer, 1 on 2 or 3). Computers with more threads keep
  WSJT-X's count, and a thread count you set yourself is unchanged.
- **Weak FT8 decodes are no longer lost at random when the decoder runs on several threads.** Two threads taking
  their decodes out of the shared audio at the same moment could spoil each other's work, so a few weak decodes went
  missing in up to one period in nine, and now and then a false one appeared. The threads now take turns at that
  step, which costs a few percent of decode time on four or more threads. Decoding on one thread is unchanged.

## Linux

- **The FT screen asks much less of the processor (#670).** The waterfall rewrote its dB reading eight times a second
  even when the number had not changed, and always drew with WebGL even where that is slow. The reading now changes
  only when the number does, and Nexus times the two ways of drawing and uses the faster one. On a computer without
  graphics acceleration the web engine's load fell by about a third. Nothing on the screen looks different.

## Other changes

- **The diagnostic log now times each step of a quit,** so a slow close can be traced to the step that held it up.
  How Nexus quits is unchanged.

**The full list of changes is in the CHANGELOG.**
