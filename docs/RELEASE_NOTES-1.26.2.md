# Nexus 1.26.2

A small fix release for 1.26.1. Nothing moves and nothing new to learn: a radio that changes band keeps its mode,
an FTX-1 gets the repeater offset you set, an Icom keeps the screen you chose, and your logged state is a real state
code.

## Fixes

- **Changing band on the radio no longer changes its mode.** A band change made at the radio (its knob, a band key
  or a memory) used to send Nexus's own mode for the new band, which could take the radio out of C4FM or out of the
  mode its band stack had just recalled. The radio now stays in the mode it is in. A band change or a mode you pick
  in Nexus still sets the mode as before, and Nexus sets the mode it needs before its own next transmission.
- **An FTX-1 on 2 m or 70 cm gets the repeater offset you set,** not five times or half of it, so you transmit on
  the repeater's input. This includes a repeater tuned from the Remote page. Other bands and other radios are
  unchanged.
- **An Icom's scope screen stays the one you picked at the radio.** On an IC-7300 and other Icoms on Nexus's own
  connection, Nexus no longer switches the radio's scope back on after every transmission. If the scope is off at
  the radio, the RF scope pane says so and starts by itself when you turn it on. Needs checking on a real IC-7300
  and IC-9700.
- **Your state and county go on your contacts as a proper code.** In the US and Canada a contact carries your state
  only when Settings ▸ Station ▸ State holds a two-letter state or province code (typed "ok" logs "OK"), and your
  county is logged behind that same code. Anything else there logs no state rather than a wrong one, so the
  stations you work can count you for Worked All States. Contacts already logged are not changed.
- **The APRS Internet chip's settings show again.** Clicking **Internet** on the APRS screen now opens its panel as
  a dialog over the screen. The same settings are also in Settings ▸ APRS.
- **The POTA/SOTA and Settings headers have a space between their title and the words beside it.**

## A correction

- The 1.26.1 CHANGELOG counted a split fix for a FlexRadio on SmartSDR CAT as the answer to a report of split not
  holding and of the radio's own hand and foot PTT not working. It is not the whole answer: the radio's own PTT is
  still being looked into, and that report stays open.

**The full list of changes is in the CHANGELOG.**
