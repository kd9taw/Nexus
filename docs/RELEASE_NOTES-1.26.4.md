# Nexus 1.26.4

A small fix for the ARRL America250 event. The W1AW stations operating from the states, December 23 to 31, now show
and log as what they are: United States stations, each in its own state.

## W1AW and other calls with a state after the slash

- **W1AW/5AR is the United States, and Arkansas (#741, #742).** Nexus 1.26.3 and earlier took the ending for a country
  prefix: W1AW/5AR showed as Libya, W1AW/8OH as Botswana, W1AW/4GA as the Philippines, and W1AW/2NJ as no country at
  all. They came up as new countries and new zones, with the alerts and beam headings that go with them. Nexus now reads
  a US call followed by a call area and a state as that state, with its CQ zone. W1AW/7AK counts as Alaska and
  W1AW/6HI as Hawaii, which are DXCC entities of their own.
- **The state is the one in the call.** The callbook's record for W1AW is the ARRL's address in Newington, Connecticut.
  Its state, town and grid no longer go into the log for W1AW/5AR.

## If you already worked some of them

- Nexus fills in what was left blank in those contacts, such as the state, by itself. It does not change a country or a
  state that is already written, and it uploads nothing again.
- A contact logged as Libya or the Philippines stays that way until you correct it. The Logbook chapter of the user
  guide has the steps.

Nothing else has changed since 1.26.3.

**The full list of changes is in the CHANGELOG.**
