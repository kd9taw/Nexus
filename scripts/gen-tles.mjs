#!/usr/bin/env node
// Build the amateur-satellite CATALOG mirror payload (tles.json + tles.txt).
//
// WHY A MIRROR: Celestrak's 2026 policies (a 2 h update cycle, one-download-
// per-cycle 403s on popular groups, per-IP caps, 50 HTTP errors in 2 h or
// 100 MB/day → firewall, and developers held responsible for their apps'
// fleet behavior) make every-install-fetches-directly a scaling liability.
// This script runs in CI every 6 h (.github/workflows/tles.yml) and publishes
// a rolling GitHub Release asset that hamradiotools.io/nexus/tles.json 302s
// to. Nexus installs refresh against the mirror with conditional GETs (the
// release asset serves an ETag; an unchanged set costs a ~300-byte 304) and
// touch Celestrak directly only as a narrow client-side fallback.
//
// WHY A UNION, NOT A GROUP: Celestrak's `GROUP=amateur` is 97 objects and
// roughly 40% derelict — measured against AMSAT's live status catalog, 60 of
// its birds had no report in 30 days, while 8 birds heard on the air THAT DAY
// (IO-86, Foresail-1p, SAKHACUBE, QMR-KWT 2, Ten-Koh 2, Marina, …) were not in
// it at all. The population the operator actually wants is SatNOGS's: alive
// satellites carrying a live amateur transmitter — 376 birds. So the mirror
// DERIVES the population from SatNOGS and then assembles elements for exactly
// those NORADs from three sources, in freshness order:
//   1. Celestrak GROUP=amateur   — the traditional set, Space-Track derived
//   2. Celestrak GROUP=satnogs   — purpose-built for this population (649)
//   3. SatNOGS /api/tle/         — 1668 records, and the ONLY source for the
//      ~334 birds with placeholder NORAD ids and for birds Celestrak 404s
//      (IO-86 / 40931 is SATCAT-operational, heard today, and gp.php?CATNR
//      answers "No GP data found").
//
// TWO TIERS, AND WHY. A bird is LISTED (a catalog row) on a far wider rule
// than it is DRAWN (published elements):
//   * ACTIVE  = the bird is IN ORBIT AND has at least one LIVE amateur
//     transmitter. Exactly this set gets elements — it is what "which bird can
//     I work" means. SatNOGS spelled "in orbit" as `alive` until 2026-08, when
//     it renamed the value and retired `dead`; both spellings are accepted and
//     the whole story is on IN_ORBIT_STATUSES, including what the retirement
//     of `dead` cost this predicate.
//   * LISTED  = every bird SatNOGS has ever given an amateur transmitter,
//     minus re-entries (and failed launches) older than RECENT_DECAY_DAYS. So
//     a bird that dies, goes silent, re-enters or is lost on the way up KEEPS
//     ITS ROW, carrying the status that says why.
// The second tier is not decoration: the client's whole honesty story — the
// dead / re-entered / pre-launch / alive-but-silent chips, and a ★ bird that
// stays clickable after it stops working — is unreachable without it. Publish
// only the active set and a starred bird that dies simply ceases to exist: no
// row in the birds list, none in the excluded list, no ★ left to switch off.
// Measured: 443 listed, 381 alive (376 of them active), 6 dead, 17 pre-launch,
// 39 recently re-entered. Elements are NOT published for the inactive tier —
// SGP4 on a decayed object is a fiction, and a bird with nothing left to work
// belongs in a row, not on the map. The same rule applies to an element that
// is a fiction through AGE: an active bird whose freshest available element is
// older than MAX_ELEMENT_AGE_DAYS is published in the same listed-without-
// elements shape. SatNOGS `/api/tle/` never expires a record, so without that
// ceiling a bird that leaves Celestrak's groups is republished forever with a
// frozen element ageing one day per day — read that constant for the census.
//
// NO PER-CATNR LOOP — deliberately. The three legs above leave 5 of 376 birds
// uncovered, and a per-CATNR fetch does not rescue them: both measured
// remainders (40931, 61757) answer HTTP 404. A loop over the uncovered set
// would spend its whole budget on 404s, and 50 of those inside 2 h firewalls
// the mirror's IP on its first pass. Uncovered birds are REPORTED (in the job
// log, and in the catalog as an entry with no `src`) rather than hammered for.
//
// IDENTITY — the single most load-bearing rule. SatNOGS mints placeholder
// NORAD ids in the 98xxx/99xxx range for birds USSPACECOM has not catalogued;
// 194 of them carry `norad_follow_id` = the real number once assigned. The
// rule is ASYMMETRIC, and inverting it silently loses 176 birds:
//   * Celestrak lookups, de-duplication, published identity → follow id
//   * SatNOGS /api/tle/ lookups                             → raw cat id
// Both ids are therefore tried against every element source, and the WINNING
// element line's NORAD becomes the published identity — the client keys birds
// by that number, so a catalog row that disagrees is a status stamped on the
// wrong bird (gate 9).
//
// SANITY GATES — ANY failure publishes NOTHING (exit 1; the Release keeps its
// last good asset, which clients re-validate on their side anyway; the Rust
// twin of gates 4–8 is propagation::live::tle::validate_tles):
//   1. Every fetch HTTP 200, and no Celestrak non-data 200 body — "No GP data
//      found" (cold cache) or "GP data has not updated since your last
//      successful download" (in-cycle refusal). Neither may read as zero
//      satellites. A 403/404 STOPS the run; it is never retried.
//   2. The amateur derivation is sane: listed population size in range, the
//      ACTIVE set's share of the alive catalog in range, and BOTH clauses
//      (`service == "Amateur"` and the ITU-band match) still finding birds on
//      their own — a fraction gate alone cannot see one clause going dark,
//      because the band clause is a strict superset of the service clause.
//   3. Bird count >= max(floor, ceil(0.85 × previous UNION count)) — the
//      ratchet against the previously published manifest catches a silent
//      mass shrink a fixed floor would wave through. TLES_RATCHET_OVERRIDE
//      waives it for ONE run (see the env seams below).
//   4. Bird count <= ceiling (a wrong or merged group would balloon).
//   5. Every NORAD numeric and unique.
//   6. Canaries: NORAD 25544 (ISS) present, plus at least 6 of the 7
//      most-worked birds — SO-50, RS-44, AO-91, AO-7, PO-101, AO-73, ISS. The
//      "6 of 7" shape is deliberate: requiring all seven stalls the mirror the
//      day one re-enters, requiring none cannot see the derivation breaking.
//      SO-50 in particular is the canary for the band clause — SatNOGS calls
//      every one of its transmitters `service: "Unknown"`.
//   7. Every element line exactly 69 chars with a valid mod-10 checksum, and
//      both lines naming the same catalog number (read through Alpha-5, see
//      `noradField` — objects above 99999 carry a letter there). A
//      failing line drops its BIRD; more than max(1, 2% of candidates)
//      dropping means the payload is bad, not the birds, and refuses the run.
//      The floor of one is deliberate: a single corrupt line in a 376-bird
//      feed must cost that bird, never the whole mirror cycle.
//   8. Epoch freshness: median age <= 7 d, p90 <= MAX_ELEMENT_AGE_DAYS, AND at
//      least 60% of birds under 3 d. Median-shaped, NEVER max — AO-10 is
//      legitimately old and must not fail a fresh set. The under-3-d floor
//      exists to mirror the CLIENT's stricter rule: validate_tles refuses any
//      set with fewer than half its birds under 3 d, so publishing one would
//      age every install's elements for nothing.
//      THE p90 CLAUSE IS NOW A BACKSTOP, not the rule. It was standing in for
//      a per-element ceiling that did not exist, and as a rank statistic over a
//      bimodal set it could not do the job: it never saw the 4534-day element
//      at all, and it moved 18 days on a single bird crossing the rank, which
//      is how this gate went permanently red in 2026-09 with the payload's
//      freshest 90% unchanged. MAX_ELEMENT_AGE_DAYS is the rule; p90 <= it is
//      now a CONSEQUENCE of the union, and it fires only if that ceiling is
//      removed.
//   9. Identity: every catalog entry claiming elements has them, under exactly
//      its own NORAD, and no element is published for a bird outside the
//      ACTIVE population.
//  10. Round-trip: re-serializing the parsed set and re-parsing it yields
//      identical elements (parser/format drift dies here, not on clients).
//
// Output:
//   tles.json — manifest-is-payload: {schema, generated, source, attribution,
//               count, catalogCount, medianEpochAgeDays, sources, elements,
//               catalog, receiveOnly?, weatherStatus?}. `receiveOnly` lists the
//               weather satellites that only send, and `weatherStatus` is this
//               script's own memory between runs (both optional: absent when
//               the status list is not known). `elements` keys match
//               crates/propagation sat::Tle
//               serde; `catalog` is the status-bearing bird list (norad, name,
//               SatNOGS status, amateur, decayed, `classes`, element source).
//               THE CLIENT CONTRACT is `MirrorManifest` in crates/propagation
//               live::tle: it deserializes `generated`, `elements` AND
//               `catalog` — the catalog has been consumed since it landed, and
//               is re-serialized into the client's own on-disk cache. What
//               keeps a new field ADDITIVE is not that clients ignore the
//               catalog, it is that every catalog field but norad/name/status
//               defaults and unknown keys are ignored: `schema`, `count`,
//               `catalogCount`, `medianEpochAgeDays`, `sources` and `source`
//               are publisher bookkeeping no client reads, and an older build
//               parses this manifest whole — it just cannot see the new field.
//               `classes` is what an operator WORKS the bird with, derived
//               from its live transmitters — any of linear / fm / digital /
//               beacon, in that order, and possibly several at once (see
//               `classifyTransmitter`). It stays on `schema: 2` for exactly
//               that reason, and the round trip runs BOTH ways: a build that
//               predates the field rewrites its cache without it, so absence
//               must read as "not classified" forever, never as a guess.
//               `attribution` travels INSIDE the payload (the same rule the
//               repo's other BY-SA source follows) so the licence survives the
//               file being copied out of the release asset.
//   tles.txt  — the union as raw 3LE text (the operator import path).
//
// LICENCE: the population, names and statuses are derived from the SatNOGS DB
// (CC BY-SA 4.0, © SatNOGS / Libre Space Foundation contributors) and the
// elements come from CelesTrak (Dr. T.S. Kelso) and the SatNOGS TLE API. The
// published artifact is therefore an adaptation of BY-SA material and is
// itself offered under CC BY-SA 4.0 — see NOTICE.
//
// ETIQUETTE: one run per 6 h, fetches strictly sequential with a delay
// between them, an honest UA naming the project and a contact URL, and no
// retry of anything — a non-200 fails the run and waits for a human. The one
// exception is CelesTrak's status list of weather satellites, asked for once a
// UTC day: a refusal prints a warning, keeps the last known states, and the run
// goes on.
//
// Run:  node scripts/gen-tles.mjs [outDir]
//   TLES_FIXTURE_DIR      — THE TEST SEAM: read all six sources from files in
//                           this directory instead of the network, and scale
//                           the absolute count floors to fixture size (every
//                           structural, ratio, canary and freshness gate still
//                           runs). scripts/fixtures/tles is the committed set.
//   TLES_PREV             — path to the previously published tles.json (the
//                           count ratchet's baseline); missing = fixed floor.
//   TLES_RATCHET_OVERRIDE — set to 1 to waive gate 3 for THIS RUN, logging the
//                           baseline it waived. The workflow sets it on
//                           workflow_dispatch only, never on the schedule: it
//                           exists for the ONE step change the ratchet is
//                           right to refuse (the 97-bird group → 376-bird
//                           union cutover), not as a way to live without it.
//   TLES_NOW              — override "now" (unix seconds or ISO date) for the
//                           freshness gate, so a committed fixture tests the
//                           same way forever.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SATNOGS_SATELLITES = 'https://db.satnogs.org/api/satellites/?format=json'
const SATNOGS_TRANSMITTERS = 'https://db.satnogs.org/api/transmitters/?format=json'
const SATNOGS_TLE = 'https://db.satnogs.org/api/tle/?format=json'
const CELESTRAK_AMATEUR = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle'
const CELESTRAK_SATNOGS = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=satnogs&FORMAT=tle'
const UA =
  'nexus-tles-mirror/2.0 (+https://hamradiotools.io; ham radio satellite catalog; CI, 4x/day; kd9taw@protonmail.com)'
/// Seconds between sequential fetches — five requests across two hosts, paced.
const FETCH_GAP_SECS = 3

/// ITU amateur-satellite service allocations (MHz), downlink side. A bird is
/// amateur if SatNOGS SAYS so (`service: "Amateur"`) OR if it transmits in one
/// of these — because `service` is sparsely curated and misses SO-50, AO-7's
/// CW beacon, RS-44's beacon and every ISS voice/APRS entry. The band clause
/// is a strict superset of the service clause today; the service clause is
/// kept anyway because it is the upstream's own assertion and will catch a
/// future allocation this table does not list.
const AMATEUR_BANDS_MHZ = [
  [29.3, 29.51],
  [144, 146],
  [435, 438],
  [1260, 1270],
  [2400, 2450],
  [3400, 3410],
  [5830, 5850],
  [10450, 10500],
  [24000, 24050],
]

/// WHAT AN OPERATOR WORKS A BIRD WITH — the four classes, in the order every
/// payload emits them (fixed so the published bytes are stable, and rarest-
/// workable first so a consumer that wants one label can take the first).
///
///   linear   an SSB/CW transponder: a passband you tune inside of
///   fm       an FM voice repeater: one channel up, one down, PTT and talk
///   digital  a packet/data channel pair: AFSK 1k2, GMSK 9k6, store-and-forward
///   beacon   a downlink and nothing else — receivable, not workable
///
/// A SET PER BIRD, not one label. Measured 2026-08-02 (UTC) over the live
/// API: 60 of the 372 active amateur birds carry more than one class, and
/// QO-100 carries three at once — linear, digital and beacon. Publishing a
/// single "primary" would throw away "this FM bird also has a linear
/// transponder" irrecoverably, and a consumer that wants one label can always
/// derive it from the set while the reverse is impossible.
const SAT_CLASSES = ['linear', 'fm', 'digital', 'beacon']

/// Voice modes that mean an FM repeater, both SatNOGS spellings plus the two
/// other sources' — the same vocabulary as tempo_core::doppler::FM_MODE_TOKENS,
/// narrowed to VOICE (a packet bird is FM to the radio but digital to the
/// operator, and this table answers the operator's question, not the rig's).
const FM_VOICE_MODES = new Set(['FM', 'FMN', 'NFM', 'DSTAR'])
/// …and the modes that mean a linear/SSB path carrying voice or CW.
const LINEAR_VOICE_MODES = new Set(['USB', 'LSB', 'SSB', 'CW'])

/// Classify ONE transmitter record by what an operator would work it with, or
/// `null` when the record says nothing usable.
///
/// `type` IS THE LOAD-BEARING FIELD, not `mode`. It is 100% populated and a
/// clean three-value enum, and it is the only field that answers "can I put a
/// signal INTO this". THE CENSUS BEHIND THAT — measured 2026-08-02 (UTC) over
/// the live API, and re-measurable because the API moves: of 2904 alive
/// records, 0 of the 2788 `Transmitter` records carry an uplink, against 85 of
/// 86 `Transceiver` and 25 of 30 `Transponder`. (The six exceptions are
/// receive-only legs filed under a two-way type — five of them QO-100's own
/// beacon segments — so the rule reads the right way round: `Transmitter`
/// means no uplink, without exception.) `mode` cannot carry the class on its
/// own — 1100 alive records are `Transmitter | FM`, which are FM-MODULATED
/// TELEMETRY BEACONS, and a mode-first rule would publish all 1100 of them as
/// "FM voice".
///
/// THE DOCUMENTED DECISION — a `Transponder` is LINEAR even when its own mode
/// says FM. Upstream is genuinely ambiguous here and no rule makes it clean,
/// so this one is written down with its counter-examples rather than assumed.
/// Of the 30 alive `Transponder` records, 9 say `FM`, and 8 of those 9
/// describe an SSB or digimode segment of a LINEAR transponder: QO-100
/// (43700) files its "SSB Only Transpoder" and "digimodes" segments as FM,
/// and 98533 files "Mode H/U - Linear Transponder" and "Mode V/U - Linear
/// Transponder" as FM. Reading `mode` there would file the two widest linear
/// transponders in the sky as FM voice repeaters. The cost of the rule is the
/// ninth record — 98533's genuine "Mode V/U - FM Transponder" — which reads
/// linear; that bird carries two real linear transponders anyway, so its own
/// classification is unchanged.
///
/// `mode` IS trusted on a transponder for one narrower question: whether the
/// leg carries DATA. All five alive `Transponder` records with a data mode
/// really do (QO-100's BPSK400 beacons, 49402's AFSK "Onboard SDR", NORSAT-2's
/// VDES GMSK) — 0 wrong, against 8 of 9 wrong on the FM axis.
export function classifyTransmitter(t) {
  const mode = String(t?.mode ?? '').trim().toUpperCase()
  switch (t?.type) {
    // Downlink only. Nothing to work, whatever it is modulated with.
    case 'Transmitter':
      return 'beacon'
    // A channel pair: an uplink and a downlink on fixed frequencies.
    case 'Transceiver':
      if (FM_VOICE_MODES.has(mode)) return 'fm'
      if (LINEAR_VOICE_MODES.has(mode)) return 'linear'
      // The residual is `digital`, deliberately: a channel pair that is not
      // voice is one worked through a modem, and SatNOGS' data vocabulary is
      // ~50 open-ended names long — a new one must degrade to "digital",
      // never silently become "FM voice".
      return 'digital'
    // A passband that repeats whatever is put through it.
    case 'Transponder':
      return FM_VOICE_MODES.has(mode) || LINEAR_VOICE_MODES.has(mode) || mode === ''
        ? 'linear'
        : 'digital'
    // An upstream type this table has never seen. Unclassifiable is reported
    // as unclassifiable — the one thing that must not happen is a guess.
    default:
      return null
  }
}

/// How long a re-entered bird keeps its catalog row. Long enough that an
/// operator who comes back to the shack after a season finds the row that says
/// where their ★ went; short enough that the catalog stays a catalog and not a
/// graveyard — SatNOGS carries 575 re-entered birds with amateur transmitters,
/// of which 32 fall inside this window. When SatNOGS has no decay date yet
/// (SATCAT fills it late; 88 records have none at all) the record's own
/// `updated` stamp stands in, so a bird marked re-entered TODAY is listed for
/// the whole window rather than vanishing the same day.
///
/// A `launch failed` bird rides the same window (see [`GONE_STATUSES`]).
const RECENT_DECAY_DAYS = 180

/// The statuses that mean "this bird is not up there and is not coming back",
/// and so age out on [`RECENT_DECAY_DAYS`] instead of keeping their row
/// forever. `re-entered` is the original. `launch failed` joined in 2026-11,
/// when SatNOGS grew it as a fourth value for a bird lost on the way up — the
/// first record was Stork 6 (99292), lost on LauncherOne on 2023-01-09, with
/// `decayed` stamped to the launch date. It is a re-entry in every sense this
/// file cares about: no orbit, no elements, nothing to work, and a decay date
/// to age out on. So it follows the re-entry rule rather than `dead`'s keep-
/// forever one: a bird a ★ was waiting on that fails at launch keeps the row
/// that says so for a season, and a failure from years ago is history, not a
/// catalog row (Stork 6 itself is long outside the window).
const GONE_STATUSES = new Set(['re-entered', 'launch failed'])

/// SatNOGS' word for "this bird is up there right now" — the field the ACTIVE
/// tier and the share gate's denominator both hang on.
///
/// THE 2026-08 RENAME. SatNOGS renamed this value from `alive` to `in orbit`
/// and dropped `dead` altogether. Measured against the live API 2026-08-28:
/// `/api/satellites/?status=alive` answers HTTP 400 — "Select a valid choice.
/// alive is not one of the available choices" — while `?status=in orbit`
/// returns 1704, and all 2771 records carry exactly `in orbit` (1704),
/// `re-entered` (1018) or `future` (49). GREENCUBE / IO-117, the bird this
/// file used to cite as `status: "dead"` with a live transmitter record, now
/// reads `in orbit`. That rename is what broke the mirror: the two
/// `status === 'alive'` tests below matched nothing, so the active set AND the
/// alive denominator both went to zero and gate 2 refused the run at 0.0%.
///
/// BOTH spellings stay in the set, deliberately. `alive` is not dead weight —
/// the committed fixture speaks the pre-rename vocabulary, and a mirror that
/// only understands the words of the day it was written is a mirror that
/// breaks on the next rename. `dead` is KNOWN but deliberately NOT in orbit:
/// upstream no longer emits it, and admitting it here would silently change
/// what the fixture's dead-bird case means. `launch failed` (2026-11) is the
/// same shape — known, never in orbit; see [`GONE_STATUSES`].
///
/// WHAT THE RENAME COST. `dead` was the editorial half of the liveness test —
/// "the orbit is fine, the bird is not" — and it is simply gone; SatNOGS' new
/// `reception_status` / `reception_evidence` fields look like its intended
/// replacement but read `Unknown` / empty on all 2771 records, so there is
/// nothing left to join on. Liveness now rests entirely on the second clause,
/// `transmitter.alive`, which still discriminates (AO-85 has three legs, all
/// dead, and stays listed-but-inactive).
///
/// The cost is EXACTLY THREE BIRDS, measured by diffing the last pre-rename
/// manifest (published 2026-08-27T10:06Z, 6 birds at `status: "dead"`) against
/// the first post-rename run: HAMSAT / VO-52 (28650), GREENCUBE / IO-117
/// (53106) and OMOTENASHI (55904) each carry transmitter records still
/// claiming `alive: true`, so with nothing left to contradict them they enter
/// the ACTIVE tier and get elements they did not have the day before. All
/// three are defunct in fact. Of the other three, CELESTA (53111) is still
/// caught by the transmitter clause — every leg dead — and two 98xxx/99xxx
/// placeholders have left the catalog entirely.
///
/// Shipping those three is the deliberate choice, and it is upstream's
/// judgement to mirror, not this script's to overrule. The alternative is a
/// hardcoded deny-list of birds we personally believe are dead — exactly the
/// guess the rest of this file refuses to make, with no principle for adding
/// the fourth and no way to notice when one of them is repaired. If SatNOGS
/// ever populates `reception_status` (today it reads `Unknown` on all 2771
/// records) that is the principled signal to restore this clause from.
const IN_ORBIT_STATUSES = new Set(['in orbit', 'alive'])

/// Every satellite status this script has an opinion about. SatNOGS' status is
/// a SMALL CURATED enumeration — the API 400s on anything outside it, and a
/// handful of values cover every live record (three across all 2771 in
/// 2026-08; `launch failed` made four in 2026-11, classified the day this
/// gate caught it) — not an open vocabulary like
/// transmitter `mode`. So an unseen value here is a vocabulary move, never a
/// stray record, and it is GATED rather than logged (the treatment
/// `classifyTransmitter`'s unseen types get). The reason is the PARTIAL move: a
/// wholesale rename crashes the share to 0% and gate 2 catches it, as it just
/// did, but a SPLIT — say `in orbit` divided into `in orbit` and `operational`
/// — would move a third of the catalog into a status this file has never seen,
/// quietly shrink the active tier, and leave the share sitting inside its band
/// with nothing tripped. A three-value enum growing a fourth value is worth a
/// human's attention before the payload ships to a thousand operators.
const KNOWN_SAT_STATUSES = new Set([...IN_ORBIT_STATUSES, 'dead', 'future', ...GONE_STATUSES])

const isInOrbit = (status) => IN_ORBIT_STATUSES.has(status)

/// The birds an amateur-satellite list exists to serve. Gate 6 requires ISS
/// unconditionally and at least `WORKED_CANARY_MIN` of these — see the header.
const WORKED_CANARIES = [
  [27607, 'SO-50'],
  [44909, 'RS-44'],
  [43017, 'AO-91'],
  [7530, 'AO-7'],
  [43678, 'PO-101'],
  [39444, 'AO-73'],
  [25544, 'ISS'],
]
const WORKED_CANARY_MIN = 6

/// How old an element may be and still be PUBLISHED — the per-element rule
/// gate 8's p90 ceiling was only ever a proxy for.
///
/// WHY IT EXISTS. The union below used to publish the freshest AVAILABLE
/// element for each active bird whatever its age, and SatNOGS `/api/tle/` —
/// the third leg, and the only source for placeholder-NORAD birds — is a
/// LAST-KNOWN-VALUE CACHE WITH NO EXPIRY: it serves a bird's final recorded
/// TLE forever. So the moment a bird drops out of Celestrak's two groups the
/// mirror fell back to a frozen element and republished it every six hours,
/// one day staler each time. Measured against live upstream 2026-09-07: 39 of
/// 374 published birds carried an element over 30 d old, every one of them
/// from `satnogs-tle`, the oldest a 2014 epoch — 4534 days. Four are objects
/// Celestrak's SATCAT says have RE-ENTERED, so the payload was telling an
/// operator where to point an antenna at something that burned up.
///
/// It is the same principle the ACTIVE tier already applies one line down —
/// "SGP4 on a decayed object is a fiction" — extended to an element that is a
/// fiction through age. A bird whose only element is over the ceiling keeps
/// its catalog row with no `src`: the listed-without-elements tier the client
/// already renders with its status chip.
///
/// WHY 30, AND WHY IT IS NOT A NEW NUMBER. It is the ceiling gate 8's p90
/// already declares, so this adds no policy — it ENFORCES the existing one per
/// element instead of hoping a rank statistic notices. Which it could not: p90
/// over a bimodal set reports which side of the cliff the 90th-ranked bird
/// lands on, moved 18 days on one bird crossing the rank, and could not see
/// the 4534-day element at all. The pick is not delicate either — the live
/// distribution has essentially nothing between 30 d and 51 d, so any ceiling
/// from 14 d to 60 d selects the same set to within 6 birds.
///
/// AND IT CANNOT MASK AN OUTAGE. Gate 3 floors the published count at 0.85×
/// the previous publish: a Celestrak failure would leave only the fresh
/// SatNOGS remainder, far under that floor, and the run refuses loudly. That
/// is the right backstop already — resist adding a second staleness budget.
const MAX_ELEMENT_AGE_DAYS = 30

/// Absolute counts the gates floor and ceiling on. Only these numbers differ
/// between a production run and a fixture run — every structural, ratio,
/// canary, identity and freshness gate is identical in both.
export const PROD_LIMITS = {
  /// Published elements. 371 measured; a wrong or merged group balloons past
  /// the ceiling (GROUP=active alone is 16114 objects).
  minElements: 250,
  maxElements: 900,
  /// The derived amateur population (376 measured).
  minCatalog: 250,
  maxCatalog: 900,
  /// Its share of SatNOGS' alive catalog (376 / 1690 = 22.2% measured).
  minAmateurShare: 0.05,
  maxAmateurShare: 0.5,
  /// Each clause on its own (176 service-only, 376 band-only measured) — the
  /// census that sees one of them going dark.
  minServiceOnly: 100,
  minBandOnly: 250,
}

/// Fixture scale: the committed fixture is a hand-picked 13-bird population,
/// deliberately dense in amateur birds, so only the absolute counts and the
/// share band relax.
export const FIXTURE_LIMITS = {
  minElements: 1,
  maxElements: 900,
  minCatalog: 1,
  maxCatalog: 900,
  minAmateurShare: 0.01,
  maxAmateurShare: 1,
  minServiceOnly: 1,
  minBandOnly: 1,
}

/// A refused payload. Thrown rather than exited so the gates are unit-testable;
/// `main` turns it into the unmasked exit 1 that publishes nothing.
export class GateError extends Error {
  constructor(msg) {
    super(msg)
    this.name = 'GateError'
  }
}

const fail = (msg) => {
  throw new GateError(msg)
}

// TLE mod-10 line checksum (column 69): sum of digits, '-' counts 1, over the
// first 68 columns. Matches propagation::live::tle::tle_line_checksum_ok.
export function checksumOk(line) {
  if (line.length !== 69) return false
  let sum = 0
  for (const c of line.slice(0, 68)) {
    if (c >= '0' && c <= '9') sum += +c
    else if (c === '-') sum += 1
  }
  return sum % 10 === +line[68]
}

// TLE epoch (line 1 cols 19–32: 2-digit year + fractional day-of-year) → unix
// seconds. Matches propagation::sat::tle_age_days' year window (57 pivot).
export function epochUnix(line1) {
  const yy = parseInt(line1.slice(18, 20), 10)
  const doy = parseFloat(line1.slice(20, 32))
  if (!Number.isFinite(yy) || !Number.isFinite(doy) || doy < 1) return null
  const year = yy < 57 ? 2000 + yy : 1900 + yy
  return Date.UTC(year, 0, 1) / 1000 + (doy - 1) * 86400
}

/// ALPHA-5: the TLE catalog field (columns 3–7, both lines) → the catalog
/// number, or `null` when the field is not one.
///
/// The field is five columns wide, and the catalog passed 99999. Space-Track's
/// answer is Alpha-5 (space-track.org/documentation, "Alpha-5"): for objects
/// 100000–339999 the FIRST character becomes a capital letter worth 10–33 ten-
/// thousands, the letters I and O skipped so they never read as 1 and 0 —
/// A=10 … H=17, J=18 … N=22, P=23 … Z=33. Its own examples: 100000 = A0000,
/// 148493 = E8493, 182931 = J2931, 234018 = P4018, 301928 = W1928, 339999 =
/// Z9999. Objects under 100000 are written exactly as before. The checksum is
/// untouched by the scheme: a letter counts 0, as any non-digit always has.
///
/// This is not hypothetical. On 2026-11-24 SatNOGS `/api/tle/` served 76
/// Space-Track element sets in this form (TITANIA, 100900, as `A0900`), and a
/// field read as a plain number rejected all of them — more than the gate-7
/// budget, so the whole run refused. The client decodes the same field the
/// same way (propagation::sat::norad_id, and the sgp4 crate under it), so the
/// lines publish verbatim and the catalog keys the bird by its real number.
const ALPHA5 = 'ABCDEFGHJKLMNPQRSTUVWXYZ' // index + 10 = the leading value
export function noradField(field) {
  const f = field.trim()
  if (/^\d{1,5}$/.test(f)) return Number(f)
  if (!/^[A-Z]\d{4}$/.test(f)) return null
  const lead = ALPHA5.indexOf(f[0])
  return lead < 0 ? null : (lead + 10) * 10000 + Number(f.slice(1))
}

/// One candidate bird from an element source, with the two facts every later
/// stage needs (its catalog number and its epoch) already extracted. Both
/// lines must name the SAME object: the client's SGP4 refuses a pair that
/// does not, so such a pair is a bird that could never be drawn.
function candidate(name, line1, line2, source) {
  const norad = noradField(line1.slice(2, 7))
  const epoch = epochUnix(line1)
  const ok =
    checksumOk(line1) &&
    checksumOk(line2) &&
    norad !== null &&
    norad > 0 &&
    noradField(line2.slice(2, 7)) === norad &&
    epoch !== null
  return ok ? { name, line1, line2, norad, epoch, source } : null
}

/// STRICT 3LE parse: name / line1 / line2 triples and nothing else. A
/// STRUCTURAL surprise (a line count that is not a multiple of 3, an element
/// line where a name belongs) is a feed fault and fails the run by line
/// number; a PER-BIRD integrity failure drops that bird into `rejected`, for
/// the 2% budget in gate 7 to judge.
export function parse3le(text, source) {
  for (const marker of ['No GP data found', 'GP data has not updated']) {
    if (text.includes(marker)) {
      fail(`${source}: Celestrak answered "${marker}…" — that is not zero satellites`)
    }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  if (lines.length % 3 !== 0) {
    fail(`${source}: line count ${lines.length} is not a multiple of 3 — truncated or reformatted feed`)
  }
  const elements = []
  const rejected = []
  for (let i = 0; i < lines.length; i += 3) {
    const name = lines[i].replace(/^0 /, '').trim()
    const l1 = lines[i + 1].trimEnd()
    const l2 = lines[i + 2].trimEnd()
    if (name.startsWith('1 ') || name.startsWith('2 ')) {
      fail(`${source}: line ${i + 1}: expected a name line, got an element line`)
    }
    if (!l1.startsWith('1 ')) fail(`${source}: line ${i + 2}: expected TLE line 1`)
    if (!l2.startsWith('2 ')) fail(`${source}: line ${i + 3}: expected TLE line 2`)
    const c = candidate(name, l1, l2, source)
    if (c) elements.push(c)
    else rejected.push(name)
  }
  return { elements, rejected }
}

/// Parse SatNOGS `/api/tle/` — already split into tle0/tle1/tle2, so there is
/// no 3LE structure to be surprised by, only per-bird integrity. Records are
/// keyed by their RAW `norad_cat_id` (the asymmetry in the header): SatNOGS
/// files 176 placeholder birds under the placeholder and NONE under the
/// follow id.
export function parseSatnogsTle(json, source = 'satnogs-tle') {
  const arr = asArray(json, source)
  const elements = []
  const rejected = []
  for (const r of arr) {
    const l1 = String(r?.tle1 ?? '').trimEnd()
    const l2 = String(r?.tle2 ?? '').trimEnd()
    const name = String(r?.tle0 ?? '').replace(/^0 /, '').trim()
    if (!l1.startsWith('1 ') || !l2.startsWith('2 ')) {
      rejected.push(name || String(r?.norad_cat_id ?? '?'))
      continue
    }
    const c = candidate(name, l1, l2, source)
    if (!c) {
      rejected.push(name || String(r?.norad_cat_id ?? '?'))
      continue
    }
    // The record's own key wins over the line's — that is what a SatNOGS
    // lookup will match — but they agree in every observed record.
    const key = Number(r?.norad_cat_id)
    elements.push({ ...c, key: Number.isInteger(key) && key > 0 ? key : c.norad })
  }
  return { elements, rejected }
}

function asArray(json, what) {
  let v
  try {
    v = JSON.parse(json)
  } catch (e) {
    fail(`${what}: response was not valid JSON: ${e.message}`)
  }
  if (!Array.isArray(v)) fail(`${what}: response was not a JSON array (API shape change?)`)
  return v
}

const inAmateurBand = (hz) => {
  if (!Number.isFinite(hz) || hz <= 0) return false
  const mhz = hz / 1e6
  return AMATEUR_BANDS_MHZ.some(([lo, hi]) => mhz >= lo && mhz <= hi)
}

/// Is a bird still worth a catalog ROW? Everything except the historical
/// tail: alive, dead, pre-launch and unrecognised statuses all stay listed
/// (an unseen upstream value degrades to a label, exactly as the client's
/// status chip does), and only a re-entry or failed launch ([`GONE_STATUSES`])
/// older than [`RECENT_DECAY_DAYS`] drops out — by then it has been gone for
/// half a year and its elements could not be used anyway.
function listable(status, decayed, updated, now) {
  if (!GONE_STATUSES.has(status)) return true
  const stamp = Date.parse(decayed || updated || '')
  if (!Number.isFinite(stamp)) return false // no date at all = long gone
  return (now - stamp / 1000) / 86400 <= RECENT_DECAY_DAYS
}

/// Derive the amateur population from the two SatNOGS catalogs. A satellite
/// LISTS when it carries at least one amateur transmitter record — declared
/// `service: "Amateur"` or transmitting in an ITU amateur-satellite
/// allocation — and [`listable`] still counts it as news. It is ACTIVE (the
/// element-bearing tier; see the TWO TIERS note in the header) only when the
/// bird is IN ORBIT (see [`IN_ORBIT_STATUSES`], and read its rename note — the
/// upstream word for this was `alive` until 2026-08) AND one of those
/// transmitters is itself `alive`.
///
/// `satellite.status` is authoritative over `transmitter.alive`: a bird that
/// is not in orbit is inactive however lively its transmitter records look,
/// and a bird whose every transmitter is silent is inactive however healthy
/// the orbit is (AO-85 — three legs, all dead, listed and not active). Since
/// the `dead` status was retired upstream the first clause only excludes
/// re-entries, failed launches and pre-launch birds; IO-117, which used to be this comment's
/// example of the first clause, is now caught by neither and is active.
/// Neither loses its row — that is the whole point:
/// "this bird stopped working" is a fact the operator is owed, and a bird that
/// disappears from the catalog cannot report anything.
///
/// Transmitters join by `sat_id` when both sides carry one — the stable key —
/// falling back to `norad_cat_id` for records that do not.
/// `now` is REQUIRED (unix seconds): the re-entry window is a clock decision,
/// and a default here would make a committed fixture's expected population
/// change with the calendar.
export function deriveAmateurCatalog(satellites, transmitters, now) {
  const bySatId = new Map()
  const byNorad = new Map()
  /// Upstream `type` values [`classifyTransmitter`] has never seen, counted by
  /// value so the run can NAME them. Dropping a leg from the classification is
  /// invisible everywhere else — the bird keeps its row and its status, its
  /// `classes` just quietly do not include that leg — and a new upstream type
  /// arriving on a whole population is exactly how "nothing to work here"
  /// would start shipping as the truth. So it is counted here and said out
  /// loud by [`assemble`], never capped silently.
  const unclassified = new Map()
  for (const t of transmitters) {
    const claim = {
      service: t?.service === 'Amateur',
      band: inAmateurBand(Number(t?.downlink_low)),
      live: t?.alive === true,
      /// What this leg is worked with — see [`classifyTransmitter`]. Derived
      /// here, inside the join that already exists, so every listed bird is
      /// classified by construction: a bird is only listed because it has at
      /// least one claim, and every claim carries this.
      class: classifyTransmitter(t),
    }
    if (!claim.service && !claim.band) continue
    let joined = false
    if (typeof t.sat_id === 'string' && t.sat_id) {
      push(bySatId, t.sat_id, claim)
      joined = true
    }
    if (Number.isInteger(t.norad_cat_id)) {
      push(byNorad, t.norad_cat_id, claim)
      joined = true
    }
    // Live AND joined only: a dead leg contributes no class either way, and a
    // record that reaches no bird was never in a classification to be dropped
    // from — counting either would cry wolf.
    if (joined && claim.live && claim.class === null) {
      const kind = t?.type === undefined || t?.type === null ? '(no type)' : String(t.type)
      unclassified.set(kind, (unclassified.get(kind) ?? 0) + 1)
    }
  }
  const birds = []
  let alive = 0
  /// Status values [`KNOWN_SAT_STATUSES`] has never seen, counted by value so
  /// the run can NAME them. Gated by [`assemble`] — see that constant for why
  /// this one refuses where the transmitter-type census only reports.
  const unknownStatus = new Map()
  for (const s of satellites) {
    const cat = Number.isInteger(s?.norad_cat_id) ? s.norad_cat_id : null
    if (cat === null) continue // one live record has a null NORAD — not a bird
    const status = String(s.status ?? '')
    if (!KNOWN_SAT_STATUSES.has(status)) {
      const kind = status === '' ? '(no status)' : status
      unknownStatus.set(kind, (unknownStatus.get(kind) ?? 0) + 1)
    }
    if (isInOrbit(status)) alive++
    const claims =
      (typeof s.sat_id === 'string' && bySatId.get(s.sat_id)) || byNorad.get(cat) || null
    if (!claims) continue // never an amateur bird — not ours to list
    if (!listable(status, s.decayed, s.updated, now)) continue
    const follow = Number.isInteger(s?.norad_follow_id) ? s.norad_follow_id : null
    // The clause census measures the LIVE claims: it exists to prove the
    // predicate that selects the active set is still finding birds.
    const live = claims.filter((c) => c.live)
    birds.push({
      // The identity: the catalogued number once USSPACECOM assigns one.
      norad: follow ?? cat,
      // The id SatNOGS itself files this bird under — /api/tle/ keys on it.
      satnogsNorad: cat,
      name: String(s.name ?? '').trim(),
      status,
      decayed: Boolean(s.decayed),
      /// Something is still transmitting on an amateur allocation.
      amateur: live.length > 0,
      /// …and the orbit is alive: the element-bearing tier.
      active: isInOrbit(status) && live.length > 0,
      /// The classes the bird's LIVE amateur transmitters add up to, in
      /// [`SAT_CLASSES`] order — the same "live claims only" rule `amateur`
      /// and `active` use, for the same reason: a dead transmitter is not a
      /// way to work a bird. EMPTY is a real answer (a bird whose every
      /// transmitter has gone silent), and it is a DIFFERENT answer from the
      /// field being absent, which only ever means "this payload predates the
      /// classification".
      classes: SAT_CLASSES.filter((c) => live.some((x) => x.class === c)),
      serviceAmateur: live.some((c) => c.service),
      bandAmateur: live.some((c) => c.band),
    })
  }
  // A bird can be filed twice — once under a placeholder carrying the follow
  // id, once under the catalogued number itself. Collapse on the published
  // identity, keeping the PLACEHOLDER record: its `satnogsNorad` is the key
  // /api/tle/ actually files elements under.
  const seen = new Map()
  for (const b of birds) {
    const prev = seen.get(b.norad)
    if (!prev || (prev.satnogsNorad === prev.norad && b.satnogsNorad !== b.norad)) {
      seen.set(b.norad, b)
    }
  }
  const deduped = [...seen.values()]
  return {
    birds: deduped,
    stats: {
      alive,
      listed: deduped.length,
      active: deduped.filter((b) => b.active).length,
      serviceOnly: deduped.filter((b) => b.serviceAmateur).length,
      bandOnly: deduped.filter((b) => b.bandAmateur).length,
      /// `[upstream type, live amateur records dropped from the
      /// classification]`, commonest first. Empty on a healthy run.
      unclassified: [...unclassified.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      /// `[upstream satellite status, birds carrying it]` for values outside
      /// [`KNOWN_SAT_STATUSES`], commonest first. Empty on a healthy run.
      unknownStatus: [...unknownStatus.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    },
  }
}

/// THE SATELLITES THAT ONLY SEND: weather satellites whose pictures come down on 137 MHz (#773).
///
/// By rule, never by a list of names, so the set follows the data:
///   1. SatNOGS has the satellite in orbit, with a LIVE transmitter in 137-138 MHz whose mode is a
///      picture mode ([`PICTURE_MODES`]);
///   2. Celestrak's SATCAT calls it fully operational (`OPS_STATUS_CODE` `+`).
/// The second clause is there because SatNOGS leaves transmitters marked alive on satellites long
/// silent: the first alone gave METOP-A, Meteor-M 1 and Meteor-M 2 as well (2026-12-30). Together
/// they give Meteor-M2 3 and Meteor-M2 4. Meteor-M2 2 fails both, and NOAA 15, 18 and 19 fail the
/// first: their APT is off, and what still comes down on 137 MHz is no picture.
///
/// One that can be worked is never in here, whatever it sends (`workableNorads`). A satellite the
/// amateur catalog has for a beacon alone can be: Meteor-M2 3 is listed there for its telemetry at
/// 3405 MHz, in an amateur band.
const PICTURE_MODES = new Set(['LRPT', 'APT'])

export function derivePictureSatellites(satellites, transmitters, operational, workableNorads) {
  const sending = new Set()
  for (const t of transmitters) {
    const hz = Number(t?.downlink_low)
    if (t?.alive === true && PICTURE_MODES.has(t.mode) && hz >= 137e6 && hz <= 138e6) {
      sending.add(t.norad_cat_id)
    }
  }
  return satellites
    .filter((s) => isInOrbit(s?.status) && sending.has(s.norad_cat_id))
    .filter((s) => operational.includes(s.norad_cat_id) &&!workableNorads.has(s.norad_cat_id))
    .map((s) => ({ norad: s.norad_cat_id, name: String(s.name ?? '').trim() }))
    .sort((a, b) => a.norad - b.norad)
}

/// Celestrak's SATCAT answer as rows, or `null` when it is not one (prose, an error page, nothing).
function satcatRows(text) {
  try {
    const rows = JSON.parse(text)
    return Array.isArray(rows) && rows.length > 0 ? rows : null
  } catch {
    return null
  }
}

/// The weather satellites Celestrak calls operational, asked for at most once a day (UTC): the
/// SATCAT changes once or twice a day, and Celestrak asks for one download per update. `prev` is
/// the published manifest's `weatherStatus`: the day of the last question and what is known, so the
/// runs in between ask nothing. No usable answer keeps what is known and is not tried again that
/// day. It is for a person to look at, so it goes out as the line GitHub shows as a warning on the
/// run. `operational` is null for as long as no list ever arrived.
export async function dailyWeatherStatus(prev, now, ask) {
  const asked = new Date(now * 1000).toISOString().slice(0, 10)
  const known = Array.isArray(prev?.operational) ? prev.operational : null
  if (prev?.asked === asked) return { asked, operational: known }
  try {
    const rows = satcatRows(await ask())
    if (rows === null) throw new Error('the answer is not a status list')
    const operational = rows
      .filter((r) => r?.OPS_STATUS_CODE === '+')
      .map((r) => Number(r.NORAD_CAT_ID))
    return { asked, operational }
  } catch (e) {
    const why = String(e.message).replace(/\s+/g, ' ')
    console.log(
      `::warning::Celestrak gave no weather satellite status (${why}). The last known states are ` +
        `kept and it is not asked again today. If it refuses, a person has to find out why.`,
    )
    return { asked, operational: known }
  }
}

/// A name that can always be written down. Upstream records do come through
/// nameless; every consumer of this payload — the 3LE serializer above all —
/// needs SOMETHING, and the catalog number is the honest fallback.
const label = (name, norad) => (name && name.trim()) || `NORAD ${norad}`

function push(map, key, v) {
  const cur = map.get(key)
  if (cur) cur.push(v)
  else map.set(key, [v])
}

function parseNow(env) {
  if (!env) return Date.now() / 1000
  const n = Number(env)
  if (Number.isFinite(n) && n > 0) return n
  const t = Date.parse(env)
  if (Number.isFinite(t)) return t / 1000
  fail(`TLES_NOW=${env} is neither unix seconds nor an ISO date`)
}

/// The whole pipeline minus I/O: six source payloads in, a gated manifest
/// out. Throws [`GateError`] on any refusal — the caller publishes nothing.
export function assemble({
  satellites,
  transmitters,
  satnogsTle,
  ctAmateur,
  ctSatnogs,
  weatherStatus = null,
  now,
  prevCount = 0,
  prevCatalog = [],
  ratchetOverride = false,
  limits = PROD_LIMITS,
}) {
  const log = []
  const say = (m) => {
    log.push(m)
    return m
  }

  // --- gate 2: the amateur derivation ---------------------------------------
  const { birds, stats } = deriveAmateurCatalog(
    asArray(satellites, 'satnogs satellites'),
    asArray(transmitters, 'satnogs transmitters'),
    now,
  )
  say(
    `amateur population ${stats.listed} listed, ${stats.active} active of ${stats.alive} alive ` +
      `(service clause ${stats.serviceOnly}, band clause ${stats.bandOnly})`,
  )
  if (stats.unclassified.length) {
    // NOT a gate: an unseen type is upstream news, not a broken run, and the
    // catalog is still right about everything else. But it is never silent —
    // name what was dropped, name why, and name the fix.
    const total = stats.unclassified.reduce((n, [, c]) => n + c, 0)
    say(
      `UNCLASSIFIED: ${total} live amateur transmitter record(s) carry an upstream type ` +
        `classifyTransmitter has never seen ` +
        `(${stats.unclassified.map(([k, c]) => `${k} ×${c}`).join(', ')}) — those legs add no ` +
        `class, so their birds publish a class set that omits them. Nothing is guessed and no ` +
        `row is dropped; teach classifyTransmitter the new type.`,
    )
  }
  // The vocabulary gate goes FIRST: every number below is computed off
  // `satellite.status`, so if that field has moved under us the population and
  // share failures are symptoms and this is the diagnosis. Naming the value is
  // the whole point — the 2026-08 `alive` → `in orbit` rename cost a hunt
  // through five healthy-looking fetches to find.
  if (stats.unknownStatus.length) {
    fail(
      `satellite status vocabulary moved: ${stats.unknownStatus
        .map(([k, c]) => `"${k}" ×${c}`)
        .join(', ')} — value(s) KNOWN_SAT_STATUSES has never seen. The in-orbit tier is decided ` +
        `by this field, so an unrecognised value silently drops those birds out of the active set ` +
        `and out of the share denominator. Classify each value — into IN_ORBIT_STATUSES if it ` +
        `means the bird is up there, into KNOWN_SAT_STATUSES alone if it does not — before this ` +
        `publishes.`,
    )
  }
  if (stats.listed < limits.minCatalog || stats.listed > limits.maxCatalog) {
    fail(
      `amateur population ${stats.listed} outside [${limits.minCatalog}, ${limits.maxCatalog}] — the join broke`,
    )
  }
  const share = stats.alive ? stats.active / stats.alive : 0
  if (share < limits.minAmateurShare || share > limits.maxAmateurShare) {
    fail(
      `amateur share ${(share * 100).toFixed(1)}% of the alive catalog outside ` +
        `[${limits.minAmateurShare * 100}%, ${limits.maxAmateurShare * 100}%] — the join stopped discriminating`,
    )
  }
  if (stats.serviceOnly < limits.minServiceOnly) {
    fail(`only ${stats.serviceOnly} birds match service=="Amateur" — has the field gone empty upstream?`)
  }
  if (stats.bandOnly < limits.minBandOnly) {
    fail(`only ${stats.bandOnly} birds match an amateur band — has downlink_low changed shape?`)
  }

  // --- gates 1 + 7: the element sources -------------------------------------
  const legs = [
    ['celestrak-amateur', parse3le(ctAmateur, 'celestrak-amateur')],
    ['celestrak-satnogs', parse3le(ctSatnogs, 'celestrak-satnogs')],
    ['satnogs-tle', parseSatnogsTle(satnogsTle)],
  ]
  const pool = new Map() // NORAD (as each source files it) → best candidate
  let candidates = 0
  let rejected = 0
  for (const [name, leg] of legs) {
    candidates += leg.elements.length + leg.rejected.length
    rejected += leg.rejected.length
    if (leg.rejected.length) {
      say(`${name}: rejected ${leg.rejected.length} bird(s) on line integrity: ${leg.rejected.join(', ')}`)
    }
    for (const c of leg.elements) {
      const key = c.key ?? c.norad
      const prev = pool.get(key)
      // Newest epoch wins across sources; a tie keeps the earlier leg, which
      // is the more authoritative one.
      if (!prev || c.epoch > prev.epoch) pool.set(key, c)
    }
  }
  // A bad bird drops alone; a bad PAYLOAD (truncation, format drift) takes
  // the run. One drop is always tolerated — see gate 7 in the header.
  const rejectBudget = Math.max(1, Math.floor(candidates * 0.02))
  if (rejected > rejectBudget) {
    fail(
      `${rejected} of ${candidates} candidate elements failed integrity checks ` +
        `(budget ${rejectBudget}) — the payload is bad, not the birds`,
    )
  }

  // --- the union: elements for exactly the ACTIVE population ----------------
  // Both ids are tried, per the asymmetry rule in the header: Celestrak files
  // the catalogued number, SatNOGS the placeholder.
  const catalog = []
  const chosen = new Map() // published NORAD → element
  const uncovered = []
  const staleDropped = []
  for (const b of birds) {
    // Only the ACTIVE tier looks for elements (see TWO TIERS in the header):
    // a dead, re-entered, pre-launch or gone-silent bird gets its row and
    // nothing else. That row is what keeps a ★ readable and clickable after
    // the bird stops working; elements for it would be a fiction on a decayed
    // orbit and a distraction on a mute one.
    let best = null
    if (b.active) {
      const ids = b.satnogsNorad === b.norad ? [b.norad] : [b.norad, b.satnogsNorad]
      let offered = false
      for (const id of ids) {
        const c = pool.get(id)
        if (!c) continue
        offered = true
        // THE STALENESS CEILING (see MAX_ELEMENT_AGE_DAYS): INELIGIBLE, not
        // merely out-ranked. A frozen element must never win by being the only
        // one on offer — that is exactly how a 2014 epoch reached the payload.
        if ((now - c.epoch) / 86400 > MAX_ELEMENT_AGE_DAYS) continue
        if (!best || c.epoch > best.epoch) best = c
      }
      // Both are ACTIVE birds published without elements, and both are worth
      // naming in the job log — the rest are listed without elements ON
      // PURPOSE. They are reported apart because they are different questions:
      // `uncovered` means no source carries this bird at all (coverage),
      // `staleDropped` means every source that does has only a frozen element
      // (curation — the bird has left Celestrak's groups and is not coming
      // back on its own).
      if (!best) (offered ? staleDropped : uncovered).push(b)
    }
    if (!best) {
      catalog.push({
        norad: b.norad,
        name: label(b.name, b.norad),
        status: b.status,
        amateur: b.amateur,
        decayed: b.decayed,
        classes: b.classes,
      })
      continue
    }
    // The element line's NORAD is the published identity — the client keys
    // birds by it (gate 9).
    const prev = chosen.get(best.norad)
    if (prev && prev.epoch >= best.epoch) continue // already drawn, freshest kept
    // A SatNOGS record may carry an empty `tle0`, and the 3LE form has nowhere
    // to put a nameless bird: serializing one writes a blank line that the
    // re-parse drops, failing gate 10 for the whole run over one upstream
    // typo. The catalog's own name stands in, and the NORAD behind that.
    const name = label(best.name || b.name, best.norad)
    chosen.set(best.norad, { ...best, name })
    catalog.push({
      norad: best.norad,
      name,
      status: b.status,
      amateur: b.amateur,
      decayed: b.decayed,
      classes: b.classes,
      src: best.source,
    })
  }
  // A second SatNOGS record resolving onto an element already drawn would
  // leave a duplicate catalog row behind; collapse on the published NORAD.
  const rows = new Map()
  for (const row of catalog) {
    const prev = rows.get(row.norad)
    if (!prev || (!prev.src && row.src)) rows.set(row.norad, row)
  }
  const finalCatalog = [...rows.values()].sort((a, b) => a.norad - b.norad)
  const els = [...chosen.values()].sort((a, b) => a.norad - b.norad)
  if (uncovered.length) {
    say(
      `uncovered: ${uncovered.length} ACTIVE amateur bird(s) have no current elements from any source ` +
        `— ${uncovered.map((b) => `${b.name} (${b.norad})`).join(', ')}`,
    )
  }
  if (staleDropped.length) {
    const names = staleDropped.slice(0, 25).map((b) => `${b.name} (${b.norad})`).join(', ')
    say(
      `STALE-DROPPED: ${staleDropped.length} ACTIVE amateur bird(s) have elements, but none newer ` +
        `than ${MAX_ELEMENT_AGE_DAYS} d — listed without elements rather than published stale: ` +
        `${names}${staleDropped.length > 25 ? ', …' : ''}`,
    )
  }
  const listedOnly =
    finalCatalog.filter((r) => !r.src).length - uncovered.length - staleDropped.length
  say(`listed without elements: ${listedOnly} bird(s) outside the active tier (dead, re-entered, pre-launch, silent)`)
  // The count ratchet is blind to a SWAP: 50 birds curated out and 50 new ones
  // in passes it silently. The previous manifest names its birds, so name the
  // ones that are gone — the job log is where a curation regression is caught.
  const listedNow = new Set(finalCatalog.map((r) => r.norad))
  // The one place the derivation can disagree with the list Nexus used to
  // ship: an object Celestrak files under GROUP=amateur that SatNOGS gives no
  // amateur transmitter at all. Two of 97, measured — but a silent drop of
  // birds operators already had is exactly what must not happen quietly.
  const unlisted = legs[0][1].elements.filter((c) => !listedNow.has(c.norad))
  if (unlisted.length) {
    say(
      `celestrak GROUP=amateur carries ${unlisted.length} object(s) the SatNOGS derivation does not ` +
        `list (no amateur transmitter on record): ${unlisted.map((c) => `${c.name} (${c.norad})`).join(', ')}`,
    )
  }
  const departed = prevCatalog.filter((r) => !listedNow.has(r.norad))
  if (departed.length) {
    const names = departed.slice(0, 25).map((r) => `${r.name} (${r.norad})`).join(', ')
    say(
      `departed: ${departed.length} bird(s) in the previous catalog are no longer listed — ` +
        `${names}${departed.length > 25 ? ', …' : ''}`,
    )
  }
  const sources = {}
  for (const e of els) sources[e.source] = (sources[e.source] ?? 0) + 1

  // --- gates 3 + 4: plausible count, ratcheted ------------------------------
  const floor = Math.max(limits.minElements, Math.ceil(prevCount * 0.85))
  if (els.length < floor) {
    if (!ratchetOverride) {
      fail(
        `only ${els.length} birds (< the ratchet floor max(${limits.minElements}, 0.85×${prevCount}) = ${floor}) — ` +
          `set TLES_RATCHET_OVERRIDE=1 on a dispatch run if this shrink is intended`,
      )
    }
    say(`RATCHET OVERRIDE: ${els.length} birds published against a baseline of ${prevCount} (floor ${floor})`)
  } else if (ratchetOverride) {
    say(`RATCHET OVERRIDE set but not needed: ${els.length} birds clears the floor of ${floor}`)
  }
  if (els.length > limits.maxElements) {
    fail(`${els.length} birds — that is not the amateur population`)
  }

  // --- gates 5 + 6: unique NORADs, canaries ---------------------------------
  const norads = new Set()
  for (const e of els) {
    if (norads.has(e.norad)) fail(`${e.name}: duplicate NORAD ${e.norad}`)
    norads.add(e.norad)
  }
  if (!norads.has(25544)) {
    fail('canary NORAD 25544 (ISS) missing — wrong sources or a mangled payload')
  }
  const present = WORKED_CANARIES.filter(([n]) => norads.has(n))
  if (present.length < WORKED_CANARY_MIN) {
    const missing = WORKED_CANARIES.filter(([n]) => !norads.has(n)).map(([n, s]) => `${s} (${n})`)
    fail(
      `worked-bird canary: only ${present.length} of ${WORKED_CANARIES.length} present — missing ${missing.join(', ')}`,
    )
  }

  // --- gate 8: epoch freshness ---------------------------------------------
  const ages = els.map((e) => (now - e.epoch) / 86400).sort((a, b) => a - b)
  const median = ages[Math.floor(ages.length / 2)]
  const p90 = ages[Math.min(ages.length - 1, Math.floor(ages.length * 0.9))]
  const under3 = ages.filter((a) => a < 3).length
  if (median > 7) fail(`median epoch age ${median.toFixed(1)} d (> 7 d) — the feed has gone stale`)
  // Reads the ceiling constant deliberately: with MAX_ELEMENT_AGE_DAYS applied
  // per element this can no longer fire on a healthy run — it is the BACKSTOP
  // that catches the ceiling being removed or bypassed, so the two numbers must
  // never drift apart.
  if (p90 > MAX_ELEMENT_AGE_DAYS) {
    fail(`p90 epoch age ${p90.toFixed(1)} d (> ${MAX_ELEMENT_AGE_DAYS} d) — too much of the set is stale`)
  }
  if (under3 * 10 < ages.length * 6) {
    fail(
      `only ${under3} of ${ages.length} birds under 3 d old (< 60%) — the CLIENT's validate_tles ` +
        `would refuse this set, so publishing it would age every install for nothing`,
    )
  }

  // --- gate 9: identity -----------------------------------------------------
  for (const row of finalCatalog) {
    if (!row.src) continue
    const e = chosen.get(row.norad)
    if (!e) fail(`catalog ${row.norad} claims elements it has not got`)
    if (e.norad !== row.norad) fail(`catalog ${row.norad} carries element ${e.norad}`)
  }
  const active = new Set(finalCatalog.filter((r) => r.src).map((r) => r.norad))
  for (const e of els) {
    if (!active.has(e.norad)) fail(`${e.name} (${e.norad}) is published but not in the amateur catalog`)
  }

  // --- gate 10: round-trip --------------------------------------------------
  const elements = els.map((e) => ({ name: e.name, line1: e.line1, line2: e.line2 }))
  const threeLe = elements.map((e) => `${e.name}\n${e.line1}\n${e.line2}`).join('\n') + '\n'
  const reparsed = parse3le(threeLe, 'round-trip').elements.map((e) => ({
    name: e.name,
    line1: e.line1,
    line2: e.line2,
  }))
  if (JSON.stringify(reparsed) !== JSON.stringify(elements)) {
    fail('round-trip re-parse mismatch — parser drift')
  }

  // --- the satellites that only send, beside the amateur set -----------------
  // Their own key, so no gate above counts them and a Nexus from before they existed ignores them
  // instead of listing them as birds to work. A status list that never arrived is not an answer:
  // the key is left out, clients keep what they have, and the amateur set publishes all the same.
  let receiveOnly
  const operational = weatherStatus?.operational ?? null
  if (operational === null) {
    say('RECEIVE-ONLY SKIPPED: no usable SATCAT weather list, clients keep the set they have')
  } else {
    receiveOnly = []
    const workable = new Set(
      birds
        .filter((b) => b.classes.some((c) => c !== 'beacon'))
        .flatMap((b) => [b.norad, b.satnogsNorad]),
    )
    for (const s of derivePictureSatellites(
      asArray(satellites, 'satnogs satellites'),
      asArray(transmitters, 'satnogs transmitters'),
      operational,
      workable,
    )) {
      const e = pool.get(s.norad)
      if (!e || (now - e.epoch) / 86400 > MAX_ELEMENT_AGE_DAYS) {
        say(`receive-only: ${s.name} (${s.norad}) has no current elements, not published`)
        continue
      }
      receiveOnly.push({ name: label(e.name || s.name, s.norad), line1: e.line1, line2: e.line2 })
    }
    say(`receive-only: ${receiveOnly.map((e) => e.name).join(', ') || 'none'}`)
  }

  say(
    `ok: ${elements.length} birds with elements of ${finalCatalog.length} listed ` +
      `(${Object.entries(sources).map(([k, v]) => `${k} ${v}`).join(', ')}), ` +
      `median epoch age ${median.toFixed(2)} d, p90 ${p90.toFixed(2)} d, ${under3} under 3 d`,
  )

  return {
    manifest: {
      schema: 2,
      // The real publication stamp; TLES_NOW only steers the freshness gate.
      generated: new Date().toISOString(),
      source: 'satnogs amateur population × celestrak amateur+satnogs groups + satnogs tle',
      // Travels INSIDE the payload so it survives the file being copied out of
      // the release asset — the same rule NOTICE states for the repo's other
      // share-alike source.
      attribution: {
        license: 'CC-BY-SA-4.0',
        text:
          'Satellite population, names and status derived from the SatNOGS DB ' +
          '(https://db.satnogs.org) © SatNOGS / Libre Space Foundation contributors, ' +
          'CC BY-SA 4.0. Orbital elements courtesy of CelesTrak (https://celestrak.org), ' +
          'Dr. T.S. Kelso, and the SatNOGS TLE API. Operational status of weather ' +
          'satellites courtesy of CelesTrak. This derived catalog is offered ' +
          'under CC BY-SA 4.0.',
      },
      count: elements.length,
      catalogCount: finalCatalog.length,
      medianEpochAgeDays: +median.toFixed(2),
      sources,
      elements,
      catalog: finalCatalog,
      ...(receiveOnly && { receiveOnly }),
      // For the next run alone ([`dailyWeatherStatus`]); no client reads it.
      ...(weatherStatus && { weatherStatus }),
    },
    threeLe,
    log,
  }
}

/// ONE fetch, no retry. A 403/404 is Celestrak's (and SatNOGS') "stop asking":
/// retrying is how an IP reaches their firewall, so it fails the run and waits
/// for a human, exactly as their M2M policy asks.
async function fetchOnce(url, client = UA) {
  console.error(`fetching ${url} …`)
  const resp = await fetch(url, { headers: { 'user-agent': client } })
  if (resp.status === 403 || resp.status === 404) {
    fail(`HTTP ${resp.status} from ${url} — a refusal, NOT retried; investigate before the next run`)
  }
  if (!resp.ok) fail(`HTTP ${resp.status} from ${url}`)
  return resp.text()
}

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000))

const CELESTRAK_SATCAT_WEATHER =
  'https://celestrak.org/satcat/records.php?GROUP=weather&FORMAT=JSON'

/// Read the five sources every run needs: from `TLES_FIXTURE_DIR` when set,
/// else the network, strictly sequentially with a gap between requests. The
/// sixth, [`weatherStatusText`], is not asked for by every run.
async function loadSources(fixtureDir) {
  const files = {
    satellites: 'satnogs-satellites.json',
    transmitters: 'satnogs-transmitters.json',
    satnogsTle: 'satnogs-tle.json',
    ctAmateur: 'celestrak-amateur.tle',
    ctSatnogs: 'celestrak-satnogs.tle',
  }
  if (fixtureDir) {
    const out = {}
    for (const [k, f] of Object.entries(files)) out[k] = readFileSync(join(fixtureDir, f), 'utf8')
    return out
  }
  const urls = {
    satellites: SATNOGS_SATELLITES,
    transmitters: SATNOGS_TRANSMITTERS,
    satnogsTle: SATNOGS_TLE,
    ctAmateur: CELESTRAK_AMATEUR,
    ctSatnogs: CELESTRAK_SATNOGS,
  }
  const out = {}
  let first = true
  for (const [k, url] of Object.entries(urls)) {
    if (!first) await sleep(FETCH_GAP_SECS)
    first = false
    out[k] = await fetchOnce(url)
  }
  return out
}

/// The sixth source, the weather satellites' status (see [`dailyWeatherStatus`]).
async function weatherStatusText(fixtureDir) {
  if (fixtureDir) return readFileSync(join(fixtureDir, 'celestrak-satcat-weather.json'), 'utf8')
  await sleep(FETCH_GAP_SECS)
  return fetchOnce(CELESTRAK_SATCAT_WEATHER, 'satellite-list/1.0')
}

async function main() {
  const outDir = process.argv[2] || process.cwd()
  const fixtureDir = process.env.TLES_FIXTURE_DIR || null
  if (fixtureDir) console.error(`FIXTURE RUN: sources from ${fixtureDir} (count floors scaled down)`)

  const src = await loadSources(fixtureDir)
  let prevCount = 0
  let prevCatalog = []
  let prevStatus = null
  if (process.env.TLES_PREV) {
    try {
      const prev = JSON.parse(readFileSync(process.env.TLES_PREV, 'utf8'))
      prevCount = prev.count | 0
      if (Array.isArray(prev.catalog)) prevCatalog = prev.catalog
      prevStatus = prev.weatherStatus
    } catch {
      console.error('no previous manifest — the count gate uses the fixed floor only')
    }
  }

  const now = parseNow(process.env.TLES_NOW)
  const { manifest, threeLe, log } = assemble({
    ...src,
    weatherStatus: await dailyWeatherStatus(prevStatus, now, () => weatherStatusText(fixtureDir)),
    now,
    prevCount,
    prevCatalog,
    ratchetOverride: process.env.TLES_RATCHET_OVERRIDE === '1',
    limits: fixtureDir ? FIXTURE_LIMITS : PROD_LIMITS,
  })
  for (const line of log) console.error(line)

  writeFileSync(join(outDir, 'tles.json'), JSON.stringify(manifest) + '\n')
  writeFileSync(join(outDir, 'tles.txt'), threeLe)
}

const entry = process.argv[1] && realpathSync(process.argv[1])
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e instanceof GateError ? `GATE FAILED: ${e.message}` : e)
    process.exit(1)
  })
}
