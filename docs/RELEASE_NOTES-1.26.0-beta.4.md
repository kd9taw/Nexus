Nexus 1.26.0 beta 4

This beta fixes what testers found in beta 3, gives custom boards their handles back, and closes two ways a bad file
could stop part of Nexus working. It is still a beta: please run it alongside your usual setup, not in place of it, for
anything that matters, such as a contest or a DXpedition pile-up.

## What testers asked for

- **Nexus no longer reports stations it did not hear when the sound card stops (#591).** If the radio was switched
  off or its USB sound card dropped out while Nexus stayed open, Nexus kept decoding the last 15 seconds of audio it
  held, every period, and sent those decodes to PSK Reporter and to programs on the WSJT-X UDP feed as if they were
  new. Every earlier version had this. Nexus now decodes a period only when that period's audio has arrived, as WSJT-X
  does, so when the audio stops the decode lists go quiet. As a second safeguard, decodes that come back unchanged in
  the next period still show on screen but are not reported. A period whose audio starts part-way through (at launch,
  after the sound card is reopened, or after a mode change) is decoded the way WSJT-X decodes it.
- **Getting Out counts your HF reports again (#595).** Once the 6m/VHF board had been open on Conditions, every Getting
  Out box outside Conditions counted only receivers on 6 m and up, so on HF it stayed empty. Only the 6m/VHF board
  itself counts 6 m and up now.
- **An empty callsign card gives its column back (#596).** On an FT board where the callsign card has a column of its
  own, the column no longer stays as a blank gap when the QSO ends: as in 1.25.1, the panels beside it spread out, and
  the card comes back in its own place, at its own width, when there is a station to show. While it is hidden, the
  board offers no drag handles, so a drag can never change the hidden card's saved width.
- **The callsign card works on Phone and CW boards (#598).** In Arrange an empty card shows its name, its ✕ and its
  handle like every other panel, and on Phone and CW it follows the call in your log entry.
- **Hide on a POTA/SOTA, Spots or Needed row now hides it (#599).** Hide for 1 hour, 2 hours, the rest of today (UTC)
  or until you bring it back takes the station off all three boards at once and keeps it off as new spots arrive. A
  chip shows how many are hidden, with ✕ to bring one back.
- **An ADIF export for another logging program (#600).** Logbook ▸ Export ▸ **ADIF for** now offers **Nexus (full
  backup)**, as before, or **Another logging program**, which writes the standard ADIF fields only, with your notes
  kept, so another logger imports it without warnings about Nexus's own fields.
- **The 2 m band is always on the band filters (#594)**, the **CW screen's top bar shows CW, not USB or LSB (#593)**,
  the **CQ and needed-station pop-ups show the signal report (#589)**, and the **SSTV gallery stays in step between two
  copies of Nexus (#590)**.
- **My bands: hide the bands you never use (#588).** Settings ▸ Station ▸ My bands, or right-click a band button or
  chip and choose Hide this band.

## Boards

- **Panels on a board have their handles back.** Drag a title bar to move a panel, drag an edge or a corner to resize,
  drop on the middle of another panel to swap. On a board of your own this works without entering Arrange, and each
  change shows one line with **Undo**. Every drag also has a keyboard and menu twin with numbers in each panel's ⋯.
- **The slot timing's panel stays open when the window is resized.**

## Fixed so a bad file can't stop Nexus

- **A WAV file with an impossible sample rate no longer closes Nexus.** The voice keyer now reads files of 8,000 to
  192,000 samples a second, up to 8 channels and 10 minutes, and says plainly why it refuses anything else.
- **A contact whose award credit holds an accented letter no longer stops the award lists from loading.**
- **An imported contact whose note says `<EOH>` is no longer lost**, in the import and in every other place Nexus reads
  ADIF, including the safety copy of your log taken when it opens.
- **An APRS station is never put off the edge of the map**, and a POTA, SOTA or WWFF spot with a nonsense frequency is
  left off the board instead of being clickable.
