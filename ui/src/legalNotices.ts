// WHAT NEXUS SAYS ABOUT ITSELF IN LAW: the Appropriate Legal Notices the GPL (version 3, sections 0 and
// 5d) asks an interactive interface to display, and the copyright notice WSJT-X asks every derivative
// work to display. Help ▸ About Nexus, Settings ▸ Nexus itself and the setup wizard show them
// (components/AboutNexus.tsx), and so do the Nexus Remote page (components/LegalNotices.tsx), the TV page and
// Stations on this network (components/AboutFoot.tsx).
//
// English in every language: these are the legal texts themselves, not words about them.
// legalNotices.test.ts holds them to NOTICE and COPYING at the repository root.

export const COPYRIGHT = 'Copyright (C) 2026 KD9TAW'

/** Section 5a: that the work was modified, by whom, and when. */
export const MODIFIED_WORK =
  'Nexus is a modified work built on WSJT-X. Its modem is built from WSJT-X source code, modified by KD9TAW ' +
  'in 2026. Nexus is a separate program, not a release of WSJT-X.'

/** WSJT-X 3.0.2, Help ▸ Copyright Notice (widgets/mainwindow.cpp), word for word, as NOTICE carries it. */
export const WSJTX_NOTICE =
  'The algorithms, source code, look-and-feel of WSJT-X and related programs, and protocol specifications for the ' +
  'modes FSK441, FST4, FT8, JT4, JT6M, JT9, JT65, JTMS, QRA64, Q65, MSK144 are Copyright (C) 2001-2026 by one or ' +
  'more of the following authors: Joseph Taylor, K1JT; Bill Somerville, G4WJS; Steven Franke, K9AN; Nico Palermo, ' +
  'IV3NWV; Greg Beam, KI7MT; Michael Black, W9MDB; Edson Pereira, PY2SDR; Philip Karn, KA9Q; Uwe Risse, DG2YCB; ' +
  'Brian Moran, N9ADG; Roger Rehr, W3SZ; John Nelson, G4KLA; Charlie Suckling, DL3WDG; Terrell Deppe, KJ5HST; and ' +
  'other members of the WSJT Development Group.'

export const NO_WARRANTY = 'Nexus comes with ABSOLUTELY NO WARRANTY, to the extent permitted by applicable law.'

export const LICENSE_NAME = 'GNU General Public License'

export const MAY_CONVEY =
  `Nexus is free software: you may pass it on, changed or not, under the terms of the ${LICENSE_NAME}, version 3.`

/** How to read the license from About Nexus, whose button carries its name in every language. */
export const HOW_TO_READ = `To read the license, press “${LICENSE_NAME}” below.`

/** Whose work Nexus is built from besides WSJT-X, as NOTICE names them. */
export const BUILT_FROM = [
  'Phil Karn, KA9Q', 'Nico Palermo, IV3NWV', 'Decodium', 'JTDX', 'JS8Call', 'fldigi', 'slowrx', 'AetherSDR', 'Hamlib',
  'libusb', 'wl2k-go', 'ARSFI', 'DeepCW', 'FFTW', 'Boost', 'OpenSSL', 'Opus', 'libvpx', 'SQLite',
]

const REPOSITORY = 'https://github.com/kd9taw/Nexus'

/** Where the source code of exactly this build is: its commit, which the build stamp ends in (vite.config.ts
 *  `buildId`) or, on the Remote page, is (vite.remote.config.ts). Built outside a git checkout there is no
 *  commit to name, and the version's own tag is the source. */
export function sourceUrl(build: string, version: string): string {
  const commit = /(?:^|@)([0-9a-f]{7,40})(?:-dirty)?$/.exec(build)?.[1]
  const at = commit ?? (version ? `v${version}` : null)
  return at ? `${REPOSITORY}/tree/${at}` : REPOSITORY
}
