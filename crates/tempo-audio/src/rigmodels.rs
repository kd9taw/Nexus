//! Hamlib rig model numbers for the rig-control UI, split into two tiers.
//!
//! [`rig_models`] is the **verified** tier: `(model, name)` pairs we've
//! sanity-checked and that cover the radios most likely to be used for Field
//! Day / digital work. It's what the default Settings dropdown shows.
//!
//! [`all_rig_models`] is the **full** catalog: the verified tier plus a much
//! broader set of common amateur transceivers so an operator whose exact rig
//! isn't in the short list can still find it (surface this behind a "show all
//! models" toggle). Rigctld actually speaks 250+ models; this covers the
//! common transmitting amateur rigs across the major makers. For anything
//! still not listed, the operator can type the raw Hamlib model number — the
//! definitive list for their installed Hamlib is `rigctl -l`.
//!
//! Every number here is anchored on Hamlib's `include/hamlib/riglist.h`
//! (`model = 1000 * backend + index`, e.g. Dummy=1, NET=2, FLRig=4,
//! IC-7300=3073). Model indices are append-only and never renumbered across
//! Hamlib releases, so a number verified in one 4.x release holds in the next.

/// `(hamlib_model_number, friendly_name)` for the curated **verified** set of
/// common rigs. This is the default UI list.
///
/// Ordered roughly Dummy/NET first, then by manufacturer. Not exhaustive —
/// for the long tail use [`all_rig_models`] or type the model number directly;
/// `rigctl -l` is the definitive list for the operator's Hamlib version.
pub fn rig_models() -> Vec<(u32, &'static str)> {
    // Numbers verified against Hamlib 4.7.1 `include/hamlib/riglist.h`:
    // model = 1000 * backend + index (RIG_MAKE_MODEL), anchored on
    // Dummy=1, NET=2, FLRig=4, IC-7300=3073. Curated to common amateur rigs;
    // `rigctl -l` is the definitive list for the operator's Hamlib version.
    vec![
        // Hamlib built-ins
        (1, "Hamlib Dummy"),
        (2, "NET rigctl (remote rigctld)"),
        (4, "FLRig (flrig)"),
        // Icom
        (3073, "Icom IC-7300"),
        (3085, "Icom IC-705"),
        (3078, "Icom IC-7610"),
        // IC-7600 — moved up from the extended tier on a tester report ("the Icom IC-7600
        // doesn't appear to be supported"). It WAS supported; it was only ever reachable from
        // Settings' full catalog, never from the wizard, because "Show all models" defaults
        // OFF. That is precisely the criterion
        // `the_sdr_program_profiles_are_in_the_default_list` records: an entry that lives only
        // in `extended_rig_models` is invisible to exactly the operator who has the problem.
        // Sits here rather than with the older Icoms so a 7610 owner's neighbour is findable —
        // the curated lineage otherwise jumps IC-756PROIII straight to IC-7610.
        (3063, "Icom IC-7600"),
        // IC-7850 / IC-7851 (#412): one Hamlib model for both, `RIG_MODEL_IC785x`, Stable in the
        // bundled 4.7.1 (`rigctl -l`: "IC-7850/7851"). Hamlib only: Nexus's own CI-V and Icom
        // network clients do not speak to it, and no one has run it on a bench yet.
        (3075, "Icom IC-7850/7851"),
        (3081, "Icom IC-9700"),
        // IC-7760 (split control-head/RF-deck flagship). Verified index 92 in the bundled
        // Hamlib 4.7.1 riglist.h → model 3092. Driven via Hamlib rigctld over the controller's
        // USB B socket (the RF deck's USB port carries I/Q only: IC-7760 Basic Manual, PDF
        // pp. 88 and 90), NOT Nexus's native CI-V/scope path over USB (that stays limited to
        // the 7300-family radios `icom_scope_model` lists). On its LAN port the 7760 speaks
        // Icom's own network protocol, which the bundled Hamlib has no model for (4.7.1's
        // `rigctl -l` lists no Icom network model); Nexus's own Icom network client drives it
        // there (`icom_lan_model`, Beta), with its native scope (A7788-8EX-2, PDF p. 25: 0–200,
        // 689 points). Neither path has been on a bench here. Adding it here is what makes CAT
        // work — before, the 7760 was absent from every table, so it fell through to a
        // wrong/zero model and CAT was dead.
        (3092, "Icom IC-7760"),
        // IC-7300MKII — `RIG_MODEL_IC7300MK2 = RIG_MAKE_MODEL(RIG_ICOM, 94)` in the bundled
        // 4.7.0 riglist.h → 3094 (`rigctl -l` names it `IC-7300MK2`, Beta). Driven via rigctld,
        // NOT the native CI-V/scope path over USB: `icom_scope_model` stays limited to the radios
        // whose `0x27` stream we have actually seen. Over its network connection Nexus's own
        // Icom network client drives it (`icom_lan_model`, Beta); neither has been on a bench.
        (3094, "Icom IC-7300MKII"),
        (3070, "Icom IC-7100"),
        (3013, "Icom IC-718"),
        // The IC-725/726/728/729 family. Added 2026-08-06 from a field report: an operator
        // with an IC-728 could not find it in either tier, picked "Icom IC-705 (3085)" as the
        // nearest-looking Icom, and Nexus drove his 1990s rig with the IC-705's CI-V address
        // and command set — every read timed out, forever, while WSJT-X (which has the model)
        // worked on the same cable. Selecting 3085 also exposed and armed Native Icom CI-V,
        // a 115200-baud scope path, on a radio running at 1200. A missing catalog row is not a
        // cosmetic gap: it makes an operator choose a wrong one.
        (3014, "Icom IC-725"),
        (3015, "Icom IC-726"),
        (3016, "Icom IC-728"),
        (3017, "Icom IC-729"),
        (3060, "Icom IC-7000"),
        (3023, "Icom IC-746"),
        (3046, "Icom IC-746PRO"),
        (3057, "Icom IC-756PROIII"),
        (3044, "Icom IC-910"),
        (3090, "Icom IC-905"),
        // Yaesu
        (1035, "Yaesu FT-991 / FT-991A"),
        (1049, "Yaesu FT-710"),
        // FTX-1 — `RIG_MODEL_FTX1 = RIG_MAKE_MODEL(RIG_YAESU, 51)` → 1051 (`rigctl -l`: `FTX-1`,
        // Beta; its own backend, dated 20251224.0, not the shared newcat one). Yaesu's current
        // portable: shipping now, and absent from every table here until this entry.
        (1051, "Yaesu FTX-1"),
        (1042, "Yaesu FTDX10"),
        (1040, "Yaesu FTDX101D"),
        (1044, "Yaesu FTDX101MP"),
        (1036, "Yaesu FT-891"),
        (1022, "Yaesu FT-857 / FT-857D"),
        (1043, "Yaesu FT-897D"),
        (1020, "Yaesu FT-817 / FT-817ND"),
        (1041, "Yaesu FT-818 / FT-818ND"),
        // FT-847 — moved up from the extended tier, for the IC-7600's reason above. CAT Auto-test
        // seeds it (`port_prober::COMMON_CAT_MODELS`), and a seeded hit fills in only the port and
        // baud, leaving the operator to pick the model: from the extended tier that is a radio
        // its owner cannot find while "Show all models" is off. `rigctl -l`: 1001 `FT-847`.
        (1001, "Yaesu FT-847"),
        (1046, "Yaesu FT-450D"),
        (1028, "Yaesu FT-950"),
        (1029, "Yaesu FT-2000"),
        (1034, "Yaesu FTDX1200"),
        (1037, "Yaesu FTDX3000"),
        (1032, "Yaesu FTDX5000"),
        (1024, "Yaesu FT-1000MP"),
        // FT-1000 and FT-1000D — their own backend (`ft1000d.c`; bundled `rigctl -l`: 1002
        // `FT-1000` Beta, 1003 `FT-1000D` Stable), not the MP's. Without these rows an owner
        // picked the MP above, whose backend misreads their status record.
        (1002, "Yaesu FT-1000"),
        (1003, "Yaesu FT-1000D"),
        // Kenwood
        (2031, "Kenwood TS-590S"),
        (2037, "Kenwood TS-590SG"),
        (2041, "Kenwood TS-890S"),
        (2039, "Kenwood TS-990S"),
        (2028, "Kenwood TS-480 (SAT/HX)"),
        (2014, "Kenwood TS-2000"),
        (2010, "Kenwood TS-870S"),
        (2009, "Kenwood TS-850"),
        // Elecraft (Kenwood-family backend)
        (2029, "Elecraft K3"),
        (2043, "Elecraft K3S"),
        (2047, "Elecraft K4"),
        (2044, "Elecraft KX2"),
        (2045, "Elecraft KX3"),
        // FlexRadio. 2036 is the WSJT-X-proven path: it speaks the Flex dialect
        // of Kenwood CAT served by the SmartSDR CAT app's TCP/serial ports on
        // the PC. SmartSDR CAT's DEFAULT TCP port 5002 is directed at slice A;
        // its per-slice extras are B=60001, C=60002, D=60003 (60000 base).
        // 23005 talks the radio's native API directly and is alpha-grade in
        // Hamlib (failed on a real 6400M with WSAEADDRNOTAVAIL) — keep it
        // selectable, but nothing auto-picks it anymore.
        // ⚠️ THE NAME CARRIES BOTH SERIES ON PURPOSE (2026-08-17 Flex audit, completeness-critic
        // gap #9 — "the FLEX-8000 series does not exist in this product"). The 8000s are
        // FlexRadio's current flagship line, and the whole app said "6xxx" — so an 8400/8600
        // owner reading the dropdown, or the Flex page, found a 6000-only product and no
        // statement either way about their $7k radio. The CAT dialect is a property of the
        // **SmartSDR CAT app**, not of the radio: FlexRadio's own SmartSDR CAT User Guide
        // (rev 4.1.5) covers FLEX-6000, FLEX-8000 and Aurora in ONE command table, and its `ID`
        // reply enumerates 910 = FLEX-8400/8400M and 911 = FLEX-8600/8600M beside the 6000s.
        // Verified rather than assumed: driven against a SmartSDR-CAT emulator answering ID910,
        // Hamlib model 2036 opens and serves freq, mode, set-mode, `send_morse` (`KY …;`) and
        // PTT identically to ID908 — `flex6k_open` does not gate on the ID at all. So this is a
        // LABEL, not a new model number, and adding a second entry would have been a lie about
        // there being a second code path.
        (2036, "FlexRadio FLEX-6xxx / 8xxx (SmartSDR CAT)"),
        (23005, "FlexRadio SmartSDR native (experimental)"),
        // SDR console SOFTWARE — here the PROGRAM is the rig. A Hermes Lite 2, an ANAN, a
        // legacy Flex has no CAT port of its own: CAT is served by the program running on
        // the PC, over TCP or a virtual COM pair. So these are named for what the operator
        // LAUNCHED, not for the board on the desk. Field report 2026-08: an HL2 owner on
        // Thetis searched this list for his hardware, found nothing, and settled on the
        // FLEX-6xxx profile — which connects, then drives Thetis with the FLEX-6000 command
        // set (2036 has no RIG_LEVEL_STRENGTH at all, so the S-meter goes dead).
        // Numbers verified in the bundled Hamlib 4.7.1 riglist.h:
        //   RIG_MODEL_THETIS     = RIG_MAKE_MODEL(RIG_KENWOOD, 54) → 2054
        //   RIG_MODEL_POWERSDR   = RIG_MAKE_MODEL(RIG_KENWOOD, 48) → 2048
        //   RIG_MODEL_HPSDR      = RIG_MAKE_MODEL(RIG_KENWOOD, 40) → 2040 (OpenHPSDR, PiHPSDR)
        //   RIG_MODEL_SDRCONSOLE = RIG_MAKE_MODEL(RIG_KENWOOD, 56) → 2056
        // 2054/2048 share `rigs/kenwood/flex6xxx.c`'s powersdr caps: STRENGTH, SWR and
        // RFPOWER_METER present, and `flex6k_set_ptt` keys with `ZZTX1;ZZTX` (key AND read
        // back). NOT a TS-2000 emulation — the old 2048 label said so and was wrong; the
        // dialect is PowerSDR's own ZZ-prefixed set (`ZZMD%02d` for mode).
        (2054, "Thetis (Hermes Lite 2 / ANAN / HPSDR)"),
        (2048, "PowerSDR / mRX PS (Apache ANAN / legacy FLEX)"),
        (2040, "piHPSDR / OpenHPSDR (Hermes Lite 2 / ANAN)"),
        (2056, "SDR Console (SDR-Radio.com)"),
        // Ten-Tec
        (16013, "Ten-Tec Eagle (599)"),
        (16008, "Ten-Tec Orion (565)"),
        (16011, "Ten-Tec Omni VII (588)"),
        // Xiegu (Icom-family backend)
        (3088, "Xiegu G90"),
        (3087, "Xiegu X6100"),
        (3091, "Xiegu X6200"),
        (3089, "Xiegu X5105"),
        // QRP / kit rigs (Kenwood-family backend — they all speak Kenwood-style CAT).
        // Numbers off the bundled 4.7.0 riglist.h: QRPLABS=RIG_MAKE_MODEL(RIG_KENWOOD,52),
        // FX4=…53, TRUSDX=…55, QRPLABS_QMX=…57.
        (2057, "QRP Labs QMX"),
        (2052, "QRP Labs QCX / QDX"),
        // BG2FX's FX-4 family — one Hamlib backend for all four variants (`rigctl -l` prints
        // `FX4/C/CR/L`), so the variants are spelled here rather than given numbers they do
        // not have.
        (2053, "BG2FX FX-4 (C/CR/L)"),
        // The DL2MAN/PE1NNZ kit. Named exactly as the project spells it, because that is what
        // its owner types into the box.
        (2055, "(tr)uSDX"),
        // Alinco
        (17002, "Alinco DX-SR8"),
    ]
}

/// The additional (beyond-verified) common amateur transceivers that fill out
/// the full catalog. Kept private; callers want [`all_rig_models`] (verified +
/// these) or [`rig_models`] (verified only).
///
/// Every number is anchored on Hamlib's `riglist.h` (`model = 1000 * backend +
/// index`). These are drawn from the authoritative header — no guessed numbers.
fn extended_rig_models() -> Vec<(u32, &'static str)> {
    vec![
        // Hamlib built-in bridges (backend 0)
        (5, "TRX-Manager (rig control)"),
        // ⚠️ NO model 7 ("TCI (SunSDR / ExpertSDR)"). The number is real in `riglist.h`, but the
        // Hamlib we SHIP cannot load it — measured on the delivery path, 2026-08-06:
        //   ./rigctld.exe -m 7 -r 127.0.0.1:50001 -t 4599
        //     → "Unknown rig num 7, or initialization error."   (model 1 starts fine)
        //   ./rigctl.exe -l | grep -i "tci\|sunsdr\|expert"     → nothing
        // Offering it meant an operator who ticked "Show all models" could pick a rig whose
        // daemon then refuses to start. **A `strings libhamlib-4.dll | grep tci1x` hit (29 of
        // them) does NOT establish the backend ships** — that check passed twice while this was
        // broken. Source strings can be in the DLL with the backend unregistered in the build;
        // the only check that settles it is starting rigctld on the model. TCI itself is a
        // different protocol from Hamlib CAT — SunSDR/ExpertSDR owners use the CAT server port
        // (13013), which is where the network-port hint now points them.
        // Icom (backend 3)
        (3011, "Icom IC-706MKIIG"),
        (3010, "Icom IC-706MKII"),
        (3009, "Icom IC-706"),
        (3055, "Icom IC-703"),
        (3061, "Icom IC-7200"),
        (3067, "Icom IC-7410"),
        (3062, "Icom IC-7700"),
        (3056, "Icom IC-7800"),
        (3068, "Icom IC-9100"),
        (3026, "Icom IC-756"),
        (3027, "Icom IC-756PRO"),
        (3047, "Icom IC-756PROII"),
        (3019, "Icom IC-735"),
        // Yaesu (backend 1)
        (1010, "Yaesu FT-736R"),
        (1021, "Yaesu FT-100 / FT-100D"),
        (1023, "Yaesu FT-897"),
        (1027, "Yaesu FT-450"),
        (1014, "Yaesu FT-920"),
        // Verified against the BUNDLED rigctl.exe -l (Stable backend): the vintage-rig
        // field ask — an FT-890 owner could already type 1015, now the picker names it.
        (1015, "Yaesu FT-890"),
        (1030, "Yaesu FTDX9000"),
        (1004, "Yaesu FT-1000MP Mark-V"),
        (1016, "Yaesu FT-990"),
        // Kenwood (backend 2)
        (2001, "Kenwood TS-50S"),
        (2002, "Kenwood TS-440S"),
        (2003, "Kenwood TS-450S"),
        (2004, "Kenwood TS-570D"),
        (2016, "Kenwood TS-570S"),
        (2005, "Kenwood TS-690S"),
        (2007, "Kenwood TS-790"),
        (2011, "Kenwood TS-940S"),
        (2013, "Kenwood TS-950SDX"),
        (2025, "Kenwood TS-140S"),
        (2034, "Kenwood TM-D710"),
        (2035, "Kenwood TM-V71"),
        // Kenwood-family backend: Elecraft K2 + SDRs that speak Kenwood CAT
        (2021, "Elecraft K2"),
        // 2040 (OpenHPSDR / PiHPSDR) was here; it moved UP into the verified tier with the
        // other SDR-program profiles — behind the Show-all toggle it was unfindable by the
        // Hermes Lite 2 owner who needs it. The tiers must stay disjoint.
        (2049, "Malachite DSP SDR"),
        (2050, "Lab599 Discovery TX-500"),
        (2051, "SDRuno (SDRplay)"),
        // Ten-Tec (backend 16)
        (16001, "Ten-Tec TT-550 Pegasus"),
        (16002, "Ten-Tec TT-538 Jupiter"),
        (16007, "Ten-Tec TT-516 Argonaut V"),
        (16009, "Ten-Tec TT-585 Paragon"),
        // Xiegu (Icom-family backend)
        (3076, "Xiegu X108G"),
        // Alinco (backend 17)
        (17001, "Alinco DX-77"),
    ]
}

/// The full rig catalog: the [`rig_models`] verified set first (in curated
/// order), then [`extended_rig_models`] grouped by manufacturer. Use this for
/// the "show all models" view; the two tiers never share a model number, so a
/// caller can badge verified entries by membership in [`rig_models`].
pub fn all_rig_models() -> Vec<(u32, &'static str)> {
    rig_models()
        .into_iter()
        .chain(extended_rig_models())
        .collect()
}

/// Friendly name for a Hamlib model number, if it's anywhere in the full
/// catalog (verified or extended). Returns `None` for an unknown number, so a
/// typed-in model that Hamlib supports but we don't name still shows as blank
/// rather than mislabeled.
pub fn rig_model_name(model: u32) -> Option<&'static str> {
    all_rig_models()
        .into_iter()
        .find(|(m, _)| *m == model)
        .map(|(_, name)| name)
}

/// Does Hamlib carry [`crate::rig::ATU_START_TUNE`] — `set_func TUNER 2`, "start tuning" — all
/// the way to THIS radio, or does its backend clamp it to "switch the tuner in line"?
///
/// Read out of Hamlib's own source, because the difference is invisible on the wire (both
/// clamping backends answer `RPRT 0`, so the rig accepts a command that tunes nothing):
///  * **Icom** — `rigs/icom/icom.c:7085`, `icom_set_func`: `fctbuf[0] = status ? 0x01 : 0x00`,
///    so `RIG_FUNC_TUNER` can only ever send `1C 01 01`, "tuner in line". Icom's own
///    start-tune byte `02` is simply not reachable through that function.
///  * **Kenwood** — `rigs/kenwood/kenwood.c`, `kenwood_set_func`: `"AC1%c0"` with
///    `(status == 0) ? '0' : '1'`, whose THIRD digit is the tune-start and is hard-coded `0`.
///  * **Yaesu** — `rigs/yaesu/newcat.c`, `newcat_set_func`: `"AC00%d"` with the status passed
///    straight through, so 2 becomes `AC002` — a real tune-up. This is the backend #322 was
///    reported and fixed on.
///
/// ⚠️ KEYED ON THE BACKEND NUMBER, NOT THE DISPLAY NAME (transmit review R4, 2026-09-19).
/// The name test shipped in this function's first form and was WRONG: Hamlib's model number
/// is `backend * 1000 + model`, and the Icom backend carries five rigs whose name does not
/// start with "Icom" — the **Xiegu** G90, X6100, X6200, X5105 and X108G, all of which have an
/// internal ATU. `rigs/icom/xiegu.c` gives every one of them `.set_func = icom_set_func`, so
/// they take the clamp above and answer `RPRT 0` to a tune-up that never runs. What decides
/// this question is which backend COMPOSES THE COMMAND, so that is what it asks.
///
/// The two overrides inside those backends, both read from 4.7.1 rather than assumed:
///  * **Elecraft** (`rigs/kenwood/k3.c`) does override `set_func`, and its `RIG_FUNC_TUNER`
///    arm sends `SWT16` — a front-panel button TAP, ignoring the value entirely. It never
///    runs: `RIG_FUNC_TUNER` is not in `K3_FUNC_ALL`/`K4_FUNC_ALL`, and `rig_set_func`
///    (`src/settings.c:515`) refuses on the capability mask before reaching the backend. The
///    same mask guards `rig_get_func`, so an Elecraft reports no tuner and is offered no ATU
///    button at all. (Their real start-tune is a VFO op — `SWT19`/`SWT20`/`SWT44`/`SW40` in
///    `k3_vfo_op` — which is the door to knock on if we ever add them.)
///  * **PowerSDR / Thetis** (`rigs/kenwood/flex6xxx.c`) passes the value through as
///    `ZZTU<status>`. WHAT `ZZTU2` MEANS THERE IS NOT SETTLED — PowerSDR's CAT reference is
///    not something this machine has — so it keeps the safe answer rather than a guess.
///    (The FLEX-6xxx entry beside it, model 2036, declares `has_set_func = RIG_FUNC_NONE` and
///    has no `set_func` at all, so it never shows the button either way.)
///
/// An unknown model answers `true` — the pre-1.14 behaviour. The asymmetry is deliberate in
/// the other direction too: where this is wrong the operator loses a button and uses the one
/// on the radio, and where the OLD answer was wrong the sequencer stood a live QSO down for a
/// tune-up that never happened.
pub fn hamlib_atu_start_tune_reaches(model: u32) -> bool {
    /// `rigs/icom/*` — `icom_set_func` clamps the status to 0/1.
    const ICOM_BACKEND: u32 = 3;
    /// `rigs/kenwood/*` — `kenwood_set_func`'s `AC1x0` has no tune-start digit.
    const KENWOOD_BACKEND: u32 = 2;
    !matches!(model / 1000, ICOM_BACKEND | KENWOOD_BACKEND)
}

/// Is `model` one of Hamlib's Icom backend (`rigs/icom/*`, model numbers 3000–3999: every Icom
/// and the Xiegus Hamlib drives as Icoms)? That backend is the one with a `civaddr` parameter,
/// which rigctld's `-c` sets (verified on rigctld 4.6.5: `-c 150` on 3073 shows `civaddr` Value
/// 150 in `--show-conf`). Icom marine radios are a different backend (30xxx) and are not.
pub fn hamlib_icom_backend(model: u32) -> bool {
    model / 1000 == 3
}

/// The `U TUNER <n>` value that STARTS this radio's tune-up: [`crate::rig::ATU_START_TUNE`]
/// for every model but the Yaesu FT-710, whose start is 3.
///
/// Yaesu's FT-710 CAT manual (Japanese edition, page 8, `AC` ANTENNA TUNER CONTROL), P3 with
/// the internal or external tuner selected (P2 = 0): `0` tuner OFF, `1` tuner ON, `2`
/// (unused), `3` tuning start. So the 2 that starts the other Yaesus' tune-up is a command the
/// FT-710 does not use: an FT-710 took `U TUNER 2`, Hamlib answered `RPRT 0`, nothing tuned.
///
/// Hamlib 4.7.1 knows it, in `rigs/yaesu/newcat.c`:
///  * `newcat_vfo_op`, `RIG_OP_TUNE` (`newcat.c:7494`): `is_ft710` sends `AC003`, every other
///    rig `AC002` — the only model its tune-start special-cases;
///  * `newcat_set_func`, `RIG_FUNC_TUNER` (`newcat.c:6325`), which is what `U TUNER` reaches:
///    `"AC00%d"` with the status passed straight through, so the value chosen here is the
///    digit the radio receives.
pub fn hamlib_atu_start_tune_value(model: u32) -> u8 {
    /// `RIG_MODEL_FT710`, `RIG_MAKE_MODEL(RIG_YAESU, 49)` in `include/hamlib/riglist.h`.
    const FT710: u32 = 1049;
    /// The FT-710's `AC` P3 "tuning start".
    const FT710_START_TUNE: u8 = 3;
    if model == FT710 {
        FT710_START_TUNE
    } else {
        crate::rig::ATU_START_TUNE
    }
}

/// The `L AGC <n>` value to send this radio for the Hamlib AGC enum `hamlib` (#403): the enum
/// itself for every model but the Yaesu FTX-1, which gets its own `GT` code.
///
/// Hamlib's enum (`include/hamlib/rig.h`, `enum agc_level_e`): OFF 0, SUPERFAST 1, FAST 2, SLOW 3,
/// USER 4, MEDIUM 5, AUTO 6. rigctld passes `L AGC <n>` through as that int (`rigctl_parse.c`
/// `set_level`, `sscanf("%d")`), and the other Yaesus' `newcat_set_level` turns it into the
/// radio's code (`newcat.c:4136`: OFF→`GT00`, FAST→`GT01`, MEDIUM→`GT02`, SLOW→`GT03`,
/// AUTO→`GT04`). Hamlib 4.7.1's FTX-1 backend does not: `ftx1_set_level` hands the int straight
/// to `ftx1_set_agc` (`ftx1/ftx1_func.c:360`), which writes `"GT%d%d;"` with it as P2
/// (`ftx1/ftx1_audio.c:631`). So FAST went out as `GT02` (the radio's MID) and MEDIUM/AUTO as
/// `GT05`/`GT06`, which are not set values.
///
/// Yaesu's FTX-1 CAT manual (2508-C, `GT` AGC FUNCTION), Set P2: 0 OFF, 1 FAST, 2 MID, 3 SLOW,
/// 4 AUTO. This sends those codes, so Hamlib's pass-through puts the right one on the wire.
/// ⚠️ Recheck when the bundled Hamlib changes: a Hamlib that maps the enum itself would make this
/// a double translation.
pub fn hamlib_agc_to_wire(model: u32, hamlib: u8) -> u8 {
    if model != FTX1 {
        return hamlib;
    }
    match hamlib {
        2 => 1,         // FAST
        5 => 2,         // MEDIUM → MID
        6 => 4,         // AUTO
        other => other, // OFF 0 and SLOW 3 are the same number on both sides
    }
}

/// The Hamlib AGC enum for the `l AGC` reply `wire` from this radio: the reply itself for every
/// model but the FTX-1, whose reply is its own `GT` code ([`hamlib_agc_to_wire`] has the
/// sources). `None` when the FTX-1 answers a code its manual does not define.
///
/// `ftx1_get_agc` (`ftx1/ftx1_audio.c:636`) returns the answer's P3 unchanged. The manual's
/// Answer P3 is 0 OFF, 1 FAST, 2 MID, 3 SLOW, 4 AUTO-FAST, 5 AUTO-MID, 6 AUTO-SLOW; the three
/// AUTO answers all read as AUTO, as `newcat_get_level` reads them for the other Yaesus
/// (`newcat.c:5902`).
pub fn hamlib_agc_from_wire(model: u32, wire: u8) -> Option<u8> {
    if model != FTX1 {
        return Some(wire);
    }
    Some(match wire {
        0 => 0,     // OFF
        1 => 2,     // FAST
        2 => 5,     // MID → MEDIUM
        3 => 3,     // SLOW
        4..=6 => 6, // AUTO-FAST / AUTO-MID / AUTO-SLOW → AUTO
        _ => return None,
    })
}

/// `RIG_MODEL_FTX1`, `RIG_MAKE_MODEL(RIG_YAESU, 51)` in `include/hamlib/riglist.h`.
pub(crate) const FTX1: u32 = 1051;

/// Does Hamlib WRITE this radio's power to answer a READ of it (`get_level RFPOWER`)? (#381)
///
/// ⚠️ A READ THAT WRITES. `rigs/kenwood/kenwood.c`, `kenwood_get_level`: the `RIG_LEVEL_RFPOWER`
/// arm calls `kenwood_get_power_minmax(…, restore = 0)` on the first read after a connect and on
/// the first after every mode change. That sends `PC;PC000;PC;PC255;PC;PC000;` — read, set 0,
/// read, set 255, read, set 0 — to learn the power range, and with `restore = 0` nothing puts the
/// power back. Kenwood's TS-590S PC command reference (`PC`): a value below the minimum is entered
/// as the minimum and one above the maximum as the maximum. So the radio goes to full power for an
/// instant and is left at its floor, 5 W on a TS-590S, and Hamlib answers with the level it read
/// FIRST, so nothing on screen disagrees. Nexus's heavy poll asks for RFPOWER every 750 ms, and
/// every mode change (FT8, RTTY) set it off again.
///
/// MEASURED, not read off the source: Hamlib 4.7.1 (the version Nexus bundles), every
/// Kenwood-protocol model 2001–2057 driven against a fake radio that clamps `PC` as Kenwood's
/// manual says, one `l RFPOWER` each, the wire checked for a power set inside the read. These
/// fourteen wrote. The rest either read with a plain `PC;`/`ZZPC;` (TS-480, TS-570D/S, TS-870S,
/// TS-890S, TS-990S, the K3/K3S/KX2/KX3/K4, FLEX-6xxx, PowerSDR, Thetis, PiHPSDR, TX-500) or
/// refuse the read. Only `kenwood_get_level` reaches the probe, and every backend that calls it is
/// in that range. ⚠️ Re-measure when the bundled Hamlib changes.
pub fn hamlib_rfpower_read_writes_power(model: u32) -> bool {
    matches!(
        model,
        2001 // TS-50S
            | 2003 // TS-450S
            | 2014 // TS-2000 (and the SDR programs that answer as one)
            | 2021 // Elecraft K2
            | 2022 // TS-930
            | 2030 // TRC-80
            | 2031 // TS-590S
            | 2037 // TS-590SG
            | 2046 // Hilberling PT-8000A
            | 2051 // SDRplay SDRuno
            | 2052 // QRP Labs QCX/QDX
            | 2053 // BG2FX FX4
            | 2055 // DL2MAN (tr)uSDX
            | 2056 // SDR Console
    )
}

/// Is a forward power of 0 W (`l RFPOWER_METER_WATTS`) this radio's own answer? Some drivers answer
/// 0 without asking the radio, and that says nothing about what goes out:
///
/// - TS-590S, TS-590SG and FX4: whenever Hamlib itself did not key the radio (`ts590.c`,
///   `ts590_get_level`, looks at Hamlib's own PTT memory). Keyed by VOX, or by RTS/DTR on a port of
///   Nexus's own, they read 0 through every over.
/// - NET rigctl: whatever radio is at the other end, so the same doubt.
/// - FLRig: for every radio FLRig has no power meter for (an IC-718, a QDX), however it is keyed.
/// - Dummy: there is no radio.
///
/// Read in the source of the bundled Hamlib 4.7.1 for every model that declares the level, and the
/// Kenwood ones run against a simulated radio: a TS-890S, PowerSDR and Thetis ask the radio.
/// ⚠️ Look again when the bundled Hamlib changes.
pub fn zero_watts_is_the_radios(model: u32, keyed_over_cat: bool) -> bool {
    match model {
        1 | 4 => false,
        2 | 2031 | 2037 | 2053 => keyed_over_cat,
        _ => true,
    }
}

/// The Hamlib models whose CAT PTT can choose the radio's MIC or DATA input
/// (`RIG_PTT_RIG_MICDATA`), and so the only ones Settings offers "Transmit audio source (CAT PTT):
/// Rear/Data" on (#381). Rear/Data keys with rigctld `T 3`, `RIG_PTT_ON_DATA`, which such a driver
/// sends as a DATA transmit — `TX1;` on a Kenwood, whose manual reads "1: DATA SEND (ACC2/USB
/// input)"; a driver without the capability has nothing to send it as. WSJT-X asks the same caps
/// field before it offers its own Rear/Data.
///
/// MEASURED over every model of the bundled Hamlib 4.7.1 by `scripts/gen-hamlib-ptt-micdata.mjs`
/// (the `ptt_type` value of `rigctl -m <model> -L`; `--dump-caps` cannot show it, see the script),
/// into `tests/fixtures/hamlib_ptt_micdata.json`, which the test holds this list to, less
/// [`PTT_DATA_NEVER_KEYS`]. Model 2 is NET rigctl, which passes `T 3` on to the rigctld at the
/// other end. On the FTDX-5000 (1032) Hamlib keys the DATA input by writing the radio's menu 103
/// first (`EX1031;` then `TX1;`, `rigs/yaesu/newcat.c:2191-2206`), and a plain `T 1` does not
/// write it back.
pub const PTT_MIC_DATA_RIGS: &[u32] = &[
    2,     // Hamlib NET rigctl
    1032,  // Yaesu FTDX-5000
    2028,  // Kenwood TS-480
    2031,  // Kenwood TS-590S
    2037,  // Kenwood TS-590SG
    2039,  // Kenwood TS-990S
    2041,  // Kenwood TS-890S
    2046,  // Hilberling PT-8000A
    2053,  // BG2FX FX4/C/CR/L
    2055,  // DL2MAN (tr)uSDX
    3086,  // Icom IC-F8101
    33001, // ELAD FDM-DUO
];

/// Measured mic/data models NOT offered Rear/Data, because their driver's DATA key can never key.
/// The Vertex Standard VX-1700 (1033) declares mic/data PTT, but Hamlib 4.7.1's driver answers a
/// DATA key in SSB or RTTY with `vx1700_set_ptt_gps_jack`, a stub marked FIXME that returns
/// `-RIG_EINVAL` whatever it is asked (`rigs/yaesu/vx1700.c:938-952`), and refuses it in every
/// other mode: `T 3` can never key it, so offering Rear/Data would offer a radio that never
/// transmits.
pub const PTT_DATA_NEVER_KEYS: &[u32] = &[1033];

/// Can this model's Hamlib CAT PTT choose MIC or DATA? See [`PTT_MIC_DATA_RIGS`].
pub fn hamlib_ptt_mic_data(model: u32) -> bool {
    PTT_MIC_DATA_RIGS.contains(&model)
}

/// The Hamlib models that **cannot send CW over CAT**: their driver has no `send_morse`, so
/// rigctld's `b <text>` (Hamlib's `rig_send_morse`) answers `-RIG_ENAVAIL` (`RPRT -11`) every
/// time and the CAT keyer can never key them. Every Xiegu model of Hamlib 4.7.1 is one (its
/// `rigs/icom/xiegu.c` has never had a `send_morse`), and so are the older Icoms, Kenwoods and
/// Yaesus the CW settings hint already warns about.
///
/// MEASURED over every model of the bundled Hamlib 4.7.1 by `scripts/gen-hamlib-send-morse.mjs`
/// (the `Can send Morse:` line of `rigctl -m <model> -u`, Hamlib's own answer), into
/// `tests/fixtures/hamlib_send_morse.json`, which the test holds this list to exactly.
///
/// ⚠️ IT IS ABOUT THE RIG MODEL PICKED, NOT THE RADIO. An operator who picks an Icom model for a
/// Xiegu (as DXLab advises) is on that Icom's driver, which has a `send_morse`, and whether the
/// radio keys from it is the radio's firmware to say. So every sentence built on this list names
/// the rig model, never the radio.
pub const CAT_CW_NO_MORSE_RIGS: &[u32] = &[
    4,     // FLRig FLRig
    5,     // TRXManager TRXManager 5.7.630+
    8,     // N3FJP ACLog
    9,     // Airspy SDR#/gpredict
    10,    // N2ADR James Ahlstrom Quisk
    11,    // GQRX GQRX
    1001,  // Yaesu FT-847
    1002,  // Yaesu FT-1000
    1003,  // Yaesu FT-1000D
    1004,  // Yaesu FT-1000MP MARK-V
    1005,  // Yaesu FT-747GX
    1006,  // Yaesu FT-757GX
    1007,  // Yaesu FT-757GXII
    1009,  // Yaesu FT-767GX
    1010,  // Yaesu FT-736R
    1011,  // Yaesu FT-840
    1013,  // Yaesu FT-900
    1014,  // Yaesu FT-920
    1015,  // Yaesu FT-890
    1016,  // Yaesu FT-990
    1017,  // Yaesu FRG-100
    1018,  // Yaesu FRG-9600
    1019,  // Yaesu FRG-8800
    1020,  // Yaesu FT-817
    1021,  // Yaesu FT-100
    1022,  // Yaesu FT-857
    1023,  // Yaesu FT-897
    1024,  // Yaesu FT-1000MP
    1025,  // Yaesu FT-1000MP MARK-V Field
    1026,  // Yaesu VR-5000
    1031,  // Yaesu FT-980
    1033,  // Vertex Standard VX-1700
    1038,  // Yaesu FT-847UNI
    1039,  // Yaesu FT-600
    1041,  // Yaesu FT-818
    1043,  // Yaesu FT-897D
    1045,  // M0NKA mcHF QRP
    1047,  // Yaesu FT-650
    1048,  // Yaesu FT-990 Old Rom
    2001,  // Kenwood TS-50S
    2002,  // Kenwood TS-440S
    2003,  // Kenwood TS-450S
    2005,  // Kenwood TS-690S
    2006,  // Kenwood TS-711
    2007,  // Kenwood TS-790
    2008,  // Kenwood TS-811
    2009,  // Kenwood TS-850
    2011,  // Kenwood TS-940S
    2012,  // Kenwood TS-950S
    2013,  // Kenwood TS-950SDX
    2015,  // Kenwood R-5000
    2017,  // Kenwood TH-D7A
    2019,  // Kenwood TH-F6A
    2020,  // Kenwood TH-F7E
    2022,  // Kenwood TS-930
    2023,  // Kenwood TH-G71
    2024,  // Kenwood TS-680S
    2025,  // Kenwood TS-140S
    2026,  // Kenwood TM-D700
    2027,  // Kenwood TM-V7
    2030,  // Kenwood TRC-80
    2032,  // SigFox Transfox
    2033,  // Kenwood TH-D72A
    2034,  // Kenwood TM-D710(G)
    2035,  // Kenwood TM-V71(A)
    2038,  // Elecraft XG3
    2042,  // Kenwood TH-D74
    2046,  // Hilberling PT-8000A
    2049,  // Malachite DSP
    2056,  // SDR Radio SDRConsole
    2057,  // QRPLabs QMX
    3002,  // Icom IC-1275
    3003,  // Icom IC-271
    3004,  // Icom IC-275
    3005,  // Icom IC-375
    3006,  // Icom IC-471
    3007,  // Icom IC-475
    3008,  // Icom IC-575
    3009,  // Icom IC-706
    3010,  // Icom IC-706MkII
    3011,  // Icom IC-706MkIIG
    3012,  // Icom IC-707
    3013,  // Icom IC-718
    3014,  // Icom IC-725
    3015,  // Icom IC-726
    3016,  // Icom IC-728
    3017,  // Icom IC-729
    3019,  // Icom IC-735
    3020,  // Icom IC-736
    3021,  // Icom IC-737
    3022,  // Icom IC-738
    3023,  // Icom IC-746
    3024,  // Icom IC-751
    3026,  // Icom IC-756
    3027,  // Icom IC-756PRO
    3028,  // Icom IC-761
    3029,  // Icom IC-765
    3030,  // Icom IC-775
    3031,  // Icom IC-781
    3032,  // Icom IC-820H
    3034,  // Icom IC-821H
    3035,  // Icom IC-970
    3036,  // Icom IC-R10
    3037,  // Icom IC-R71
    3038,  // Icom IC-R72
    3039,  // Icom IC-R75
    3040,  // Icom IC-R7000
    3041,  // Icom IC-R7100
    3042,  // Icom IC-R8500
    3043,  // Icom IC-R9000
    3044,  // Icom IC-910
    3045,  // Icom IC-78
    3046,  // Icom IC-746PRO
    3047,  // Icom IC-756PROII
    3051,  // Ten-Tec Omni VI Plus
    3052,  // Optoelectronics OptoScan535
    3053,  // Optoelectronics OptoScan456
    3054,  // Icom IC ID-1
    3055,  // Icom IC-703
    3057,  // Icom IC-756PROIII
    3058,  // Icom IC-R20
    3060,  // Icom IC-7000
    3061,  // Icom IC-7200
    3064,  // Ten-Tec Delta II
    3065,  // Icom IC-92D
    3066,  // Icom IC-R9500
    3068,  // Icom IC-9100
    3069,  // Icom IC-RX7
    3071,  // Icom ID-5100
    3072,  // Icom IC-2730
    3074,  // Microtelecom Perseus
    3076,  // Xiegu X108G
    3077,  // Icom IC-R6
    3079,  // Icom IC-R8600
    3080,  // Icom IC-R30
    3082,  // Icom ID-4100
    3083,  // Icom ID-31
    3084,  // Icom ID-51
    3086,  // Icom IC-F8101
    3087,  // Xiegu X6100
    3088,  // Xiegu G90
    3089,  // Xiegu X5105
    3091,  // Xiegu X6200
    3093,  // Icom ID-52A/E PLUS
    4001,  // Icom IC-PCR1000
    4002,  // Icom IC-PCR100
    4003,  // Icom IC-PCR1500
    4004,  // Icom IC-PCR2500
    5001,  // AOR AR8200
    5002,  // AOR AR8000
    5003,  // AOR AR7030
    5004,  // AOR AR5000
    5005,  // AOR AR3030
    5006,  // AOR AR3000A
    5008,  // AOR AR2700
    5013,  // AOR AR8600
    5014,  // AOR AR5000A
    5015,  // AOR AR7030 Plus
    5016,  // AOR SR2200
    6001,  // JRC JST-145
    6002,  // JRC JST-245
    6005,  // JRC NRD-525
    6006,  // JRC NRD-535D
    6007,  // JRC NRD-545 DSP
    8001,  // Uniden BC780xlt
    8002,  // Uniden BC245xlt
    8003,  // Uniden BC895xlt
    8004,  // Radio Shack PRO-2052
    8006,  // Uniden BC250D
    8010,  // Uniden BCD-396T
    8011,  // Uniden BCD-996T
    8012,  // Uniden BC898T
    9001,  // Drake R-8
    9002,  // Drake R-8A
    9003,  // Drake R-8B
    10004, // Lowe HF-235
    11003, // Racal RA6790/GM
    11005, // Racal RA3702
    12004, // Watkins-Johnson WJ-8888
    14002, // Skanti TRP8000
    14004, // Skanti TRP 8255 S R
    16001, // Ten-Tec TT-550
    16002, // Ten-Tec TT-538 Jupiter
    16003, // Ten-Tec RX-320
    16004, // Ten-Tec RX-340
    16005, // Ten-Tec RX-350
    16007, // Ten-Tec TT-516 Argonaut V
    16009, // Ten-Tec TT-585 Paragon
    16011, // Ten-Tec TT-588 Omni VII
    16012, // Ten-Tec RX-331
    16013, // Ten-Tec TT-599 Eagle
    17001, // Alinco DX-77
    17002, // Alinco DX-SR8
    18001, // Kachina 505DSP
    22001, // TAPR DSP-10
    23001, // FlexRadio SDR-1000
    23003, // DTTS Microwave Society DttSP IPC 20200319.0
    23004, // DTTS Microwave Society DttSP UDP 20200319.0
    24001, // RFT EKD-500
    25001, // Elektor Elektor 3/04
    25002, // SAT-Schneider DRT1
    25006, // AmQRP DDS-60
    25008, // mRS miniVNA
    25009, // SoftRock Si570 AVR-USB
    25011, // KTH-SDR kit Si570 PIC-USB
    25012, // FiFi FiFi-SDR
    25013, // AMSAT-UK FUNcube Dongle
    25014, // N2ADR HiQSDR
    25015, // Funkamateur FA-SDR
    25016, // AE9RB Si570 Peaberry V1
    25017, // AE9RB Si570 Peaberry V2
    25018, // AMSAT-UK FUNcube Dongle Pro+
    25019, // HobbyPCB RS-HFIQ
    27001, // Rohde&Schwarz ESMC
    27002, // Rohde&Schwarz EB200
    27003, // Rohde&Schwarz XK2100
    27004, // Rohde&Schwarz EK895/6
    27005, // Rohde&Schwarz XK852
    28001, // Philips/Simoco PRM8060
    29001, // ADAT www.adat.ch ADT-200A
    30001, // Icom IC-M700PRO
    30002, // Icom IC-M802
    30003, // Icom IC-M710
    30004, // Icom IC-M803
    31001, // Dorji DRA818V
    31002, // Dorji DRA818U
    32001, // Barrett 2050
    32002, // Barrett 950
    32003, // Barrett 4050
    32004, // Rhode&Schwarz 4100
    33001, // ELAD FDM-DUO
    34001, // CODAN Envoy
    34002, // CODAN NGT
    34003, // CODAN 2110
    35001, // GOMSPACE GS100
    36001, // MDS 4710
    36002, // MDS 9710
    37001, // AnyTone D578A
    38001, // Micom Micom 2/3
    39001, // Commradio CTX-10
    40001, // GUOHETEC PMR-171
    40002, // GUOHETEC Q900
    41001, // Bunzee Labs Simple CAT
    42001, // Harris PRC-138
];

/// Can this rig model's Hamlib send CW over CAT at all? See [`CAT_CW_NO_MORSE_RIGS`].
pub fn hamlib_can_send_morse(model: u32) -> bool {
    !CAT_CW_NO_MORSE_RIGS.contains(&model)
}

/// [`CAT_CW_NO_MORSE_RIGS`] for the settings UI, across the Tauri boundary as a list for
/// [`portless_rig_models`]'s reason; the UI must not keep a copy, since the list is re-measured at
/// every Hamlib bump.
pub fn cat_cw_no_morse_rig_models() -> Vec<u32> {
    CAT_CW_NO_MORSE_RIGS.to_vec()
}

/// The rigctld (verb, token) pairs Nexus must NEVER send to this model's Hamlib driver, because
/// the driver turns them into something other than what the radio's own CAT manual defines. The
/// connection refuses them before a byte is written ([`crate::rig::Rig::set_never_send`]).
///
/// **Yaesu FTX-1 (1051)** — executed against a fake FTX-1 answering in the formats of Yaesu's
/// FTX-1 CAT reference, the wire read per command. The funcs NB, NR, ANF, COMP, VOX and MN, the
/// levels RFPOWER, MICGAIN, COMP, NOTCHF, AF, RF, SQL, ATT, PREAMP, NR, AGC and STRENGTH, and PTT,
/// mode, VFO and dial all map as Yaesu's table says. These three do not:
///  * `MON` → `MX` (`rigs/yaesu/ftx1/ftx1_tx.c`, "Set TX Monitor (MX P1;)"). Yaesu: **MX is
///    MOX.** `U MON 1` sends `MX1;` and the radio transmits, past every guard Nexus has, because
///    to Nexus it is a DSP switch. `u MON` reads the MOX state.
///  * `MONITOR_GAIN` → `ML0` (`ftx1_audio.c` takes P1 for the VFO). Yaesu: `ML0` is the
///    monitor's on/off and `ML1` its level, so a read shows the switch as a level and a write puts
///    000-100 into the switch.
///  * `TUNER` → `EX030104`, the TUNER SELECT menu (INT / INT FAST / EXT / ATAS). `U TUNER 2` is
///    clamped to 1: it sets the tuner type to INT (FAST) and tunes nothing. The read answers from
///    the same menu, so refusing it also takes away an ATU button that could only do that.
///
/// **The fourteen of [`hamlib_rfpower_read_writes_power`]** — the RF power READ only: their SET
/// ends at the commanded value, so a power the operator asks for still goes out.
///
/// ⚠️ Measured on Hamlib 4.7.1, the version Nexus bundles; re-measure when that changes.
pub fn hamlib_never_send(model: u32) -> &'static [(crate::rig::HamlibVerb, &'static str)] {
    use crate::rig::HamlibVerb::{GetFunc, GetLevel, SetFunc, SetLevel};
    const FTX1: &[(crate::rig::HamlibVerb, &str)] = &[
        (GetFunc, "MON"),
        (SetFunc, "MON"),
        (GetLevel, "MONITOR_GAIN"),
        (SetLevel, "MONITOR_GAIN"),
        (GetFunc, "TUNER"),
        (SetFunc, "TUNER"),
    ];
    const RFPOWER_READ: &[(crate::rig::HamlibVerb, &str)] = &[(GetLevel, "RFPOWER")];
    if model == 1051 {
        FTX1
    } else if hamlib_rfpower_read_writes_power(model) {
        RFPOWER_READ
    } else {
        &[]
    }
}

/// Catalog entries where **the program is the rig**: CAT is served by an application on a PC
/// (or by the radio's own Ethernet API), over TCP or a virtual COM pair. None of them is ever
/// a USB device that enumerates with a descriptor.
///
/// ⚠️ **THIS IS WHAT KEEPS A NAME OUT OF THE USB AUTO-DETECT CORPUS.** A catalog name is not
/// only dropdown text: [`crate::usbrig::match_rig_model`] tokenises every VERIFIED-tier name
/// and substring-matches the tokens against `manufacturer + product`. Adding the SDR-program
/// profiles therefore made `LITE`, `SDR`, `HPSDR`, `ANAN`, `APACHE`, `HERMES` and `FLEX` live
/// claims about USB hardware, and a **Digirig Lite** — a cable [`crate::usbrig::match_interface`]
/// recognises by that exact string — started resolving to 2054 "Thetis", an SDRplay RSPdx to
/// 2056 "SDR Console". Both consumers act on it: `detect_rigs` writes `suggested_model` into
/// the Rig Model field, and `port_prober::candidates_from` takes a name match as its "exact,
/// trusted" candidate and drops the operator's configured model.
///
/// The fix is membership, not naming — the names are the whole point of the profiles, and an
/// HL2 owner has to be able to read his hardware in one.
///
/// - `2036` / `23005` — FlexRadio 6000: Ethernet radio, CAT served by the SmartSDR CAT app.
/// - `2054` / `2048` / `2040` / `2056` — Thetis / PowerSDR / piHPSDR / SDR Console.
/// - `5` / `2051` — TRX-Manager, SDRuno. These sit in `extended_rig_models`, which
///   `match_rig_model` does not read today. They are listed anyway because a TIER MOVE is
///   exactly how this bug arrived: 2040 was promoted out of the extended tier in the same
///   commit, and `5`'s tokens include the bare words `RIG` and `CONTROL`.
/// - `7` (TCI) is kept in the set below although it is no longer OFFERED anywhere — the
///   bundled Hamlib cannot load it, so `extended_rig_models` dropped it (see there). Membership
///   here only ever withholds a name match, so keeping it costs nothing and covers a settings
///   file written before it was delisted.
///
/// (Hamlib's Dummy/NET/FLRig — models ≤ 4 — are excluded by `match_rig_model` separately;
/// they are not radios at all rather than software-served ones.)
pub fn is_software_cat_profile(model: u32) -> bool {
    matches!(
        model,
        5 | 7 | 2036 | 2040 | 2048 | 2051 | 2054 | 2056 | 23005
    )
}

/// Every catalog model that does **not** need a serial port: the software-CAT profiles above,
/// plus Hamlib's Dummy/NET/FLRig (≤ 4). This is the same rule
/// [`crate::usbrig::probe_usb_rigs`] gates on — `model <= 4 || is_software_cat_profile(model)`,
/// there written as a `continue` because there is no USB device to enumerate.
///
/// It exists as a LIST rather than a predicate because its one other consumer is the settings
/// UI, across the Tauri boundary, and a per-keystroke round trip to ask about one model would
/// be absurd. The UI asks once and holds the set.
///
/// **Why the UI must not keep its own copy.** The membership above is not stable: `2040` was
/// promoted out of the extended tier in the very commit that made these profiles start
/// matching USB hardware, and the doc above keeps `7` against settings files written before it
/// was delisted. A hand-maintained TypeScript duplicate would be correct on the day it was
/// written and wrong at the next tier move — silently, and in the direction that blocks an
/// operator from saving a configuration that is in fact fine.
pub fn portless_rig_models() -> Vec<u32> {
    // 0..=4 is Hamlib's own low range (0 None/VOX, 1 Dummy, 2 NET rigctl, 4 FLRig).
    (0..=4)
        .chain([5, 7, 2036, 2040, 2048, 2051, 2054, 2056, 23005])
        .collect()
}

/// Models where the **CAT CW keyer is unproven and cannot report its own failure** — so the
/// operator is told BEFORE he spends an evening on it, rather than watching a radio not key.
///
/// Today that is the Yaesu FTX-1 (1051) and FT-710 (1049). The evidence behind each, and the sharp
/// limit on what it claims, are written out on
/// `tests::the_ftx1_is_flagged_because_its_cat_keyer_cannot_report_its_own_failure` and
/// `tests::the_ft710_is_flagged_because_its_manual_has_no_trigger_hamlib_sends_it` — read those
/// before adding a model here. The short version: the FTX-1 has its own Beta Hamlib backend that
/// emits a different `send_morse` wire form from the newcat one every other modern Yaesu uses, the
/// FT-710 is sent that newcat form but its manual does not list the trigger, and both return
/// `RPRT 0` whether or not the radio did anything. Nexus has no second source of truth — the CAT
/// keyer sends and the rig keys itself, so there is no PTT of ours to check.
///
/// **This is a NOTICE, never a block.** The keyer stays selectable and keeps working if it works:
/// the flag is unproven, not broken, and an operator whose radio keys fine must not be stopped.
/// A PTT read-back detector was considered and rejected — full break-in has the rig legitimately
/// unkeyed between elements, so it would generate false alarms, and a false "your keyer is dead"
/// is worse than the silence it replaces.
///
/// It crosses the Tauri boundary as a LIST for [`portless_rig_models`]'s reason, and the UI must
/// not keep a copy for that reason too: membership here changes as backends are fixed upstream,
/// and a stale TypeScript duplicate would warn about a radio that had started working.
pub fn cat_cw_unproven_rig_models() -> Vec<u32> {
    vec![1049, 1051]
}

/// Recognise a CAT server that **names itself** in the greeting it sends on connect, and
/// return `(program name, the catalog model written for it)`.
///
/// Thetis's TCP/IP CAT server greets every client with
/// `#Thetis TCP/IP Cat - <window title>#;` — that greeting is what
/// [`crate::rigctld_server::probe_cat_port`] hands us, and it is the only evidence here.
///
/// **What this may and may not conclude.** The program naming itself is a fact we can quote;
/// everything after it is not. The tail of a Thetis banner is a compile-time build label
/// (`TitleBar.BUILD_NAME`) — the field report's `HL2 Beta 2 (MI0BOT)` is a *fork's* label,
/// true for that operator and a lie on any other build of the same fork. So the match is on
/// the program token alone, and **no hardware is ever inferred from a banner**. The greeting
/// is also operator-switchable in Thetis ("Send version on client connect"), so `None` here
/// means "did not name itself", never "not Thetis".
pub fn program_from_banner(banner: &str) -> Option<(&'static str, u32)> {
    let b = banner.to_ascii_lowercase();
    // Thetis first: a Thetis fork's banner can carry PowerSDR lineage words, and Thetis is
    // the more specific claim. Both map to `flex6xxx.c` caps with a real S-meter.
    if b.contains("thetis") {
        Some(("Thetis", 2054))
    } else if b.contains("powersdr") {
        Some(("PowerSDR", 2048))
    } else {
        None
    }
}

/// The kind of NATIVE spectrum stream a radio can provide — the shared capability gate for
/// the per-radio panadapter (Wave 7 Flex + Wave 8 Icom converge here). `None` (from
/// [`native_spectrum_kind`]) means the universal audio-FFT scope is the only option.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpectrumKind {
    /// Icom CI-V spectrum scope (command `0x27`) — requires Nexus to own the serial CI-V
    /// port natively. Carries the rig's default CI-V bus address.
    IcomCiv { civ_addr: u8 },
    /// FlexRadio SmartSDR panadapter over VITA-49 UDP (the `sub pan` / `display pan` stream).
    FlexVita,
}

/// Map a curated Hamlib model number to the Icom rig whose native CI-V scope Nexus supports.
/// Only the 7300-family radios that actually expose the `0x27` scope stream are listed.
pub(crate) fn icom_scope_model(model: u32) -> Option<crate::civ::commands::IcomModel> {
    use crate::civ::commands::IcomModel::*;
    Some(match model {
        3073 => Ic7300,
        3078 => Ic7610,
        3081 => Ic9700,
        3085 => Ic705,
        3090 => Ic905,
        _ => return None,
    })
}

/// Map a curated Hamlib model number to the Icom Nexus drives over the radio's own network
/// connection (the "Icom network" Connection choice): the six Icoms with a network server
/// built in. The IC-7300 has no network port; the IC-7760 and IC-7300MK2 are driven natively
/// here and nowhere else (on USB they still go through Hamlib).
pub fn icom_lan_model(model: u32) -> Option<crate::civ::commands::IcomModel> {
    use crate::civ::commands::IcomModel::*;
    Some(match model {
        3078 => Ic7610,
        3081 => Ic9700,
        3085 => Ic705,
        3090 => Ic905,
        3092 => Ic7760,
        3094 => Ic7300Mk2,
        _ => return None,
    })
}

/// Hamlib **serial** rigs whose CAT backend answers slowly enough that the tight 700 ms
/// serial read deadline can fire before rigctld/Hamlib finishes its own
/// `post_write_delay + timeout × retry` (plus the internal retry-on-timeout) — producing a
/// spurious "rig reply incomplete after 700 ms (got \"\")" even though the rig would have
/// answered. These get the longer (2.5 s) `slow_transport` window that network chains and
/// the native CI-V daemon already use — matching how WSJT-X lets Hamlib's own timeout+retry
/// finish rather than racing an external stopwatch.
///
/// ⚠️ **This set stands on its own and mirrors nothing.** It used to be documented as mirroring
/// `BAUD_BY_MODEL` in SettingsPanel.tsx — a name two renames dead (`RIG_CAT_RATES`, then
/// `RIG_FIXED_BAUD`) — and after the 2026-08-06 deletions the two do not correspond at all: the
/// Xiegus, the vintage Kenwoods and the TS-870S/570D/570S below every one lost their baud row,
/// because those rows were transcribed from manuals and that is what made them wrong. **The
/// function is unaffected: it is about the 700 ms READ DEADLINE, not about baud.** A rig belongs
/// here because its backend answers slowly, which is why it survived a change that was entirely
/// about rates. Do not re-couple the two — that shared premise is what made one wrong table
/// propagate into a second place.
///
/// The slow set, verified against Hamlib riglist.h:
/// - **Xiegu** CI-V family (G90/X6100/X6200/X5105/X108G) — fixed 19200, slow CI-V backend.
/// - **Vintage Kenwood** (IF-232C era, fixed 4800 8N2: TS-50S/140S/440S/450S/690S/790/850/
///   940S/950SDX) and the 9600 TS-870S / TS-570D/S.
///
/// Every modern/fast rig is UNAFFECTED and keeps the 700 ms deadline: Yaesu, Icom via
/// rigctld, modern Kenwood (TS-590/890/990), Flex, Elecraft.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn is_slow_serial_rig(model: u32) -> bool {
    matches!(
        model,
        // Xiegu CI-V (fixed 19200, slow backend)
        3088 | 3087 | 3091 | 3089 | 3076
        // Vintage Kenwood — fixed 4800
        | 2001 | 2002 | 2003 | 2005 | 2007 | 2009 | 2011 | 2013 | 2025
        // 1990s Kenwood — 9600 factory default
        | 2004 | 2010 | 2016
        // PowerSDR (2048) / Thetis (2054) over a VIRTUAL COM pair. Not a slow wire — a slow
        // BACKEND: Hamlib's caps for both declare `.timeout = 800, .retry = 10`
        // (`rigs/kenwood/flex6xxx.c`), so one transaction can legitimately run ~8 s inside
        // Hamlib while the 700 ms deadline out here fires at 0.7 s and reports "reply
        // incomplete" for a program that was going to answer. THE COM0COM ROUTE IS THE ONLY
        // ONE THAT NEEDS THIS — and it is [`is_slow_serial_link`], which is handed the app's
        // one network answer, that holds that line. (It did not, and could not, when this
        // entry was added:
        // the classification was connection-blind, and `service.rs`'s FAST S-METER POLL is
        // gated on it with no `is_network()` in front — so an ANAN on TCP silently dropped to
        // half the S-meter rate.)
        | 2048 | 2054
    )
}

/// The raw CAT string that reads a rig's TRUE current mode straight off the wire, for the
/// models whose CAT is ASCII text and whose query we can name. `None` = **send nothing raw**,
/// which is the answer for every other radio on earth and the default this function exists to
/// restore.
///
/// **Why it is gated at all.** `service::mode_set_note` pushed `MD0;` — a *Yaesu* CAT string —
/// through rigctld's `w` (send_cmd) on **every mode change, to every rig, ungated by make**,
/// and it cost two different radios two different things:
/// - **Icom.** CI-V is a binary bus; `MD0;` is five bytes of ASCII junk on it, and nothing
///   answers. `w` then blocks until our read deadline expires, and `rig::command_with_deadline`
///   drops the rigctld connection on any failure — which is the daemon's disconnect fail-safe
///   unkey, i.e. the trigger the PTT-flicker work was chasing. It also burned the one
///   diagnostic that answers "modes won't switch" for every Icom operator.
/// - **Old Yaesu.** The FT-847/817/857/897/1000MP family does NOT speak this ASCII set; their
///   CAT is fixed 5-byte binary packets. Four stray bytes there do not merely fail — they
///   desynchronise the framing, so the NEXT genuine command is re-read starting from the wrong
///   byte. That is a made-up command sent to a transmitter, and it is why "Yaesu" is not the
///   gate: **the make is not the protocol.**
///
/// **What the gate actually is**, and it is checkable rather than remembered: Hamlib's shared
/// `newcat.c` backend is the modern Yaesu ASCII CAT set, and every rig built on it reports the
/// same backend date. From the bundled 4.7.0 (`rigctl -m <model> --dump-caps`), the whole
/// `20241118.x` family is listed below and everything else is out. Two Yaesus are deliberately
/// excluded despite being modern: nothing is lost by excluding one (the note falls back to
/// `read_mode`), and a wrong include writes bytes to a radio.
/// - **FTX-1 (1051)** — its own backend, `20251224.0`, not newcat's date. Very likely the same
///   command set; "very likely" is not the standard for bytes on a wire.
/// - Anything not in the list at all, including every future model — absent means silent, which
///   is the safe direction.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn raw_mode_query(model: u32) -> Option<&'static str> {
    // Yaesu `newcat.c` (backend version 20241118.x in the bundled Hamlib 4.7.0): FT-450,
    // FT-950, FT-2000, FTDX-9000, FTDX-5000, FTDX-1200, FT-991/991A, FT-891, FTDX-3000,
    // FTDX-101D, FTDX-10, FTDX-101MP, FT-450D, FT-710.
    matches!(
        model,
        1027 | 1028
            | 1029
            | 1030
            | 1032
            | 1034
            | 1035
            | 1036
            | 1037
            | 1040
            | 1042
            | 1044
            | 1046
            | 1049
    )
    // `MD0;` = read the mode of VFO-A. The reply is the rig's own code (`MD02;` = USB,
    // `MD0C;` = DATA-U), which is the ground truth `m` cannot give — Hamlib's `m` can return
    // the mode it BELIEVES it set, from cache, on a rig that never moved.
    .then_some("MD0;")
}

/// The raw CAT read of VFO A's frequency, sent through rigctld's `w` in place of the dial read
/// (`f`) while a split is held with the radio receiving on VFO A. `None` = read the dial with `f`,
/// as every other radio always has.
///
/// ⭐ A FLEX SMARTSDR CAT QUIRK (#608, FLEX-6400 on Hamlib model 2036). Hamlib's `f` there is
/// `kenwood_get_freq` on the current VFO, which it picks from the VFO byte of the `IF` reply
/// (4.7.1 `rigs/kenwood/kenwood.c`). Once split is on (`S 1` is `FR0;FT1;`, and SmartSDR makes a
/// split slice for VFO B), that read was seen answering the TX slice's frequency with the radio
/// not keyed. Read as the dial, the PTT reads around it made it a knob turned onto the TX
/// frequency: VFO A moved there and split went off. `FA;` names VFO A, which on SmartSDR CAT is
/// the slice the CAT port is set to, the receive slice, so the receive dial reads as itself.
/// Inferred from the report and Hamlib's source, not from a CAT trace of the radio: NEEDS-BENCH.
///
/// Only behind Hamlib (the caller checks): Nexus's own Flex client serves the receive slice's
/// frequency for `f` in split already, and is never sent a raw read.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn raw_split_rx_dial_query(model: u32) -> Option<&'static str> {
    // `RIG_MODEL_F6K`, "FlexRadio FLEX-6xxx / 8xxx (SmartSDR CAT)".
    (model == 2036).then_some("FA;")
}

/// Does an app retune that ends a split send the split off BEFORE the dial on this model? Every
/// other radio takes the dial first and the split off after it, in the same radio-loop pass.
///
/// ⭐ THE WRITE HALF OF THE SMARTSDR CAT QUIRK ABOVE (#608). Hamlib's `F` there is
/// `kenwood_set_freq`, which picks its VFO exactly as `kenwood_get_freq` does (4.7.1
/// `rigs/kenwood/kenwood.c`): in split, the TX slice. A retune's dial written with split still
/// on moved the TX slice and left the receive slice where it was. With the split off first, `F`
/// lands on the receive slice. Inferred from Hamlib's source, as the read is: NEEDS-BENCH.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn split_off_before_dial(model: u32) -> bool {
    // `RIG_MODEL_F6K`, "FlexRadio FLEX-6xxx / 8xxx (SmartSDR CAT)".
    model == 2036
}

/// VFO A's frequency (Hz) from the reply to [`raw_split_rx_dial_query`] (`FA00014025000;`), or
/// `None` for anything else: a refusal, an empty reply, or a frequency of zero.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn vfo_a_hz_from_fa(reply: &str) -> Option<u64> {
    let digits = reply.trim().strip_prefix("FA")?.strip_suffix(';')?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok().filter(|hz| *hz > 0)
}

/// The raw CAT strings that stop this radio's CW keyer-memory playback, sent through rigctld's
/// `w` after `\stop_morse` when Stop TX cuts a CW message. Empty for every other model.
///
/// **Why Nexus sends them itself.** The bundled Hamlib (4.7.1) keys a newcat Yaesu's CAT CW by
/// loading the text into a keyer memory and playing it (`KM1<text>;` `KY6;`, `newcat.c`
/// `newcat_send_morse`) and gives newcat no `stop_morse` at all, so `\stop_morse` answers
/// `RPRT -11` without touching the radio (`src/rig.c` `rig_stop_morse`), and the word in the
/// radio played to its end after the operator pressed Esc. The FTX-1's own backend sends `KY0;`
/// (`ftx1_cw.c`), which is not a form its reference lists.
///
/// **What Yaesu documents.** The FT-710 and FTX-1 CAT references define `KY P1 P2;` (CW KEYING
/// / CW KEYING MEMORY PLAY): P1 `0` the CW TEXT memory, `1` the CW MESSAGE memory, P2 `0` the
/// playback STOP (FTX-1 CAT OM 2508-C, "KY CW KEYING MEMORY PLAY"; FT-710 CAT manual, Japanese
/// edition, KY "P2 0: 再生停止"). Both stops go out, so whichever memory is playing ends. The
/// FT-991A and FTDX10 references list only the playback forms of `KY` (P1 `1`–`A`), no stop, so
/// nothing is sent to them: a made-up command is never written to a transmitter, and absent is
/// the safe direction, as for [`raw_mode_query`].
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn cw_playback_stops(model: u32) -> &'static [&'static str] {
    match model {
        1049 | 1051 => &["KY00;", "KY10;"],
        _ => &[],
    }
}

/// Models whose CAT CW no stop is sure to reach: whatever text Nexus has handed the radio's keyer
/// plays out after Stop TX. Nexus therefore paces each word at the speed the radio itself reports
/// (`l KEYSPD`), so the radio holds no more than the word it is keying.
///
/// - **2036**, a Flex over SmartSDR CAT. Hamlib stops it with the Kenwood `KY0;`, which the
///   SmartSDR CAT User Guide does not list, and its `KY;` buffer answer "will always return a 0"
///   (room), so the radio cannot say how much it still holds (§3.4.11). Its `KS` speed is
///   readable (§3.4.10).
/// - The Yaesu newcat radios Hamlib 4.7.1 keys with `newcat_send_morse` (`KM1<text>;` `KY6;`)
///   and gives no `stop_morse`, so `\stop_morse` reaches nothing: FT-450 (1027), FT-950 (1028),
///   FT-2000 (1029), FTDX9000 (1030, 1050), FTDX5000 (1032), FTDX1200 (1034), FT-991 (1035),
///   FT-891 (1036), FTDX3000 (1037), FTDX101D (1040), FTDX10 (1042), FTDX101MP (1044). Not the
///   FT-710 (1049) or the FTX-1 (1051): Nexus sends them their documented playback stop
///   ([`cw_playback_stops`]).
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn cat_cw_has_no_sure_stop(model: u32) -> bool {
    matches!(
        model,
        2036 | 1027
            | 1028
            | 1029
            | 1030
            | 1032
            | 1034
            | 1035
            | 1036
            | 1037
            | 1040
            | 1042
            | 1044
            | 1050
    )
}

/// The raw query that reads this radio's ALC meter on the radio's OWN scale: Yaesu's `RM4;`
/// (READ METER, ALC) for the FT-991/991A (1035), the FT-710 (1049), the FTDX10 (1042), the
/// FT-450/450D (1027, 1046) and the FTX-1 (1051), sent through rigctld's `w`. `None` for every other model, which keeps
/// Hamlib's `l ALC` unchanged.
///
/// The radio is asked nothing new: Hamlib 4.7.1 answers `l ALC` by sending the same `RM4;`
/// (`rigs/yaesu/newcat.c:5285-5299`, `newcat_get_level`). What differs is the scale. None of
/// `ft991.c`, `ft710.c` and `ftdx10.c` gives an `alc_cal`, so newcat falls back to
/// `yaesu_default_alc_cal`, raw 0 = 0.0 and raw 64 = 1.0 (`newcat.c:373-381`, marked "TODO: Provide
/// sane defaults"), and `rig_raw2val_float` clamps past its last point (`src/cal.c`). Yaesu's own CAT
/// manuals give the three radios' ALC as 0 to 255:
///  * FT-991A, `RM` READ METER (printed page 15): read `RM P1;`, answer `RM P1 P2 P2 P2;`, P1 `4`
///    ALC, P2 `0 - 255`;
///  * FT-710 (Japanese edition), `RM` READ METER (printed page 20): answer
///    `RM P1 P2 P2 P2 P3 P3 P3;`, P1 `4` ALC, P2 the meter value 0 to 255, P3 `000` (fixed);
///  * FTDX10, `RM` READ METER: the FT-710's answer, P2 0 to 255 then P3 `000`.
///
/// So the meter showed four times the radio's own reading, and full scale, red, from a quarter
/// of the radio's bar up, with everything above that clamped away before it reached Nexus.
/// [`alc_bar_from_rm4`] puts the answer on the radio's own bar. NEEDS-BENCH: that each radio
/// draws its bar evenly over 0 to 255 is the manuals' range, not a measurement.
///
/// ⭐ THE FT-450 AND FT-450D (#489, "ALC stuck at 100 %"), on Hamlib's own source rather than a
/// manual: 4.7.1's `yaesu.c` builds `ft450d_caps` as a copy of `ft450_caps`, which gives no
/// `alc_cal` (`ft450.c`), so both fall back to the same 0-to-64 default and the same `RM4;`
/// (`newcat.c`: `is_ft450` covers both models). The same `RM` command's other meters are on 0 to
/// 255 in Hamlib's own tables for that radio: `FT450_RFPOWER_METER_CAL` runs to raw 250 and
/// `FT450_STR_CAL` to raw 240 (`ft450.h`), which a 0-to-64 meter could never reach. NEEDS-BENCH:
/// the reporter's own radio, on the air.
///
/// ⭐ THE FTX-1 (1051; #502, "ALC reads 39 %, then jumps to 100 %"). Hamlib 4.7.1 reads it
/// through its own backend, `rigs/yaesu/ftx1/`, not newcat's branch, but to the same end:
/// `ftx1_get_meter` sends `RM4;` and parses one digit then three (`ftx1_audio.c`), and the
/// level goes through `FTX1_ALC_CAL`, raw 0 = 0.0 and raw 64 = 1.0 (`ftx1.h`, "Using Yaesu
/// default values — verify with hardware"). Yaesu's FTX-1 Series CAT Operation Reference
/// Manual, `RM` READ METER (printed page 23): read `RM P1;`, answer `RM P1 P2 P2 P2 P3 P3 P3;`,
/// P1 `4` ALC, P2 `000 - 255`, P3 `000` (fixed): the FT-710's answer. NEEDS-BENCH: the
/// reporter's own radio, on the air.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn raw_alc_query(model: u32) -> Option<&'static str> {
    /// `RIG_MODEL_FT991`, `RIG_MODEL_FT710` and `RIG_MODEL_FTDX10` in Hamlib's
    /// `include/hamlib/riglist.h`.
    const FT991: u32 = 1035;
    const FT710: u32 = 1049;
    const FTDX10: u32 = 1042;
    matches!(model, FT991 | FT710 | FTDX10 | FT450 | FT450D | FTX1).then_some("RM4;")
}

/// Whether the radio brings a band's or a mode's old power and microphone gain back when either
/// changes, and Nexus sends its own again (`crate::level_hold`, #707).
///
/// The FT-991/991A alone (Hamlib 1035), on its operator's report. Other radios keep a power per band
/// too, and on many of them the operator wants it (less drive for the amplifier on 6 m): adding one
/// here makes Nexus's slider win over it, which is the maintainer's decision, model by model.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn puts_old_levels_back(model: u32) -> bool {
    model == 1035
}

/// `RIG_MODEL_FT450` and `RIG_MODEL_FT450D` in Hamlib's `include/hamlib/riglist.h`.
const FT450: u32 = 1027;
const FT450D: u32 = 1046;

/// Where the radio's own ALC zone ends on [`alc_bar_from_rm4`]'s bar, for a radio whose ALC
/// [`raw_alc_query`] reads: half scale. The FT-991A's Operating Manual (p. 61) keeps the ALC meter
/// "within the ALC zone of the meter (up to half scale deflection)", and the FT-710's (p. 40) sets
/// the mic gain so the needle "does not exceed the ALC zone"; the FTDX10 is read the same way
/// (NEEDS-BENCH: its meter's zone, by eye). Not the FT-450/450D or the FTX-1: no source for
/// their zone was to hand, so their bar keeps the default colours. `None` for every other radio, whose reading's 1.0
/// is the top of its zone. Display only: the bar's colours follow it, never the bar.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn alc_zone_top(model: u32) -> Option<f32> {
    raw_alc_query(model)
        .filter(|_| !matches!(model, FT450 | FT450D | FTX1))
        .map(|_| 0.5)
}

/// The ALC bar position, 0.0 (empty) to 1.0 (full), from the radio's answer to
/// [`raw_alc_query`]'s `RM4;`: `RM4` and P2, the meter's 0 to 255 reading in three digits. The
/// FT-710 follows P2 with P3, a fixed `000`, which is not read (Hamlib truncates it the same
/// way). Anything else, `?;` or a number of another length or past 255, is `None`: a missed read,
/// never a guess.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn alc_bar_from_rm4(reply: &str) -> Option<f32> {
    let digits = reply.strip_prefix("RM4")?.strip_suffix(';')?;
    if !matches!(digits.len(), 3 | 6) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let p2: u16 = digits[..3].parse().ok()?;
    if p2 > 255 {
        return None;
    }
    Some(f32::from(p2) / 255.0)
}

/// A **serial** CAT link that needs the LONG (2.5 s) command deadline: a known slow-backend
/// rig ([`is_slow_serial_rig`]) — or ANY rig on a slow configured baud (≤ 19200). At
/// 19200 a multi-frame Hamlib transaction (the Icom DATA-mode set: mode + data-mode
/// frames, each echoed on the CI-V bus, plus per-frame rig processing and Hamlib's own
/// read-back/retries) can legitimately outlast the 700 ms fast deadline — which then
/// reports "rig reply incomplete", and the bounded mode retry misread that as a rig
/// without the mode (the IC-7610 @ 19200 "rig has no PKTUSB mode" report; 19200 is that
/// rig's CI-V default that the "Auto" USB baud tracks). Baud 0 = "backend default" is
/// NOT slow — every affected slow-default model is already in the model list.
///
/// `is_network` is load-bearing, not decoration: **a network link is never a slow serial
/// link**, and neither input the rest of this function reads means anything over TCP — the
/// model may be an SDR program that is only slow through a com0com pair, and `baud` is a
/// stale serial field the network path never uses. Answering that question connection-blind
/// is how the fast S-meter poll (`service.rs`) halved its rate for a TCP Thetis/ANAN: three
/// of the four callers wrote `t.is_network() || is_slow_serial_link(…)` and the fourth had
/// no `t` to ask.
///
/// ⚠️ **IT IS A BOOLEAN, AND IT COMES FROM THE ONE PLACE THAT ANSWERS THAT QUESTION.** This
/// briefly took a `rig_conn: &str` and tested it here
/// (`eq_ignore_ascii_case("network")`) — a second implementation of
/// [`tempo_app::settings::rig_conn_is_network`], whose own doc is headed "THE SINGLE SOURCE
/// OF TRUTH for that question, for the whole app" and lists the three ways a previous copy
/// parted company from it. The string test re-created two: it called a "network" pick with
/// **no address yet** a network link (the SoT requires an address, because rigctld would
/// have nowhere to go — so a Xiegu G90 whose owner had flipped Connection to Network without
/// typing one lost its long deadline while rigctld was still dialling its serial port at
/// 19200), and it accepted mixed case the SoT does not. The only caller is
/// [`crate::service::Transport::is_slow_serial_link`], which feeds this `self.is_network()`
/// — i.e. the SoT — so there is no string left to parse and nothing left to remember.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // caller lives in service.rs (device)
pub(crate) fn is_slow_serial_link(model: u32, baud: u32, is_network: bool) -> bool {
    if is_network {
        return false;
    }
    is_slow_serial_rig(model) || (1..=19_200).contains(&baud)
}

/// Classify what native spectrum stream a radio offers, given its Hamlib model number and
/// its connection kind (`"serial"` / `"network"`). This is the single gate both native
/// panadapter workers consult:
/// - **Flex** (SmartSDR CAT 2036 / native 23005) over a **network** connection → `FlexVita`.
/// - **Icom 7300/7610/9700/705/905** over a **serial** connection → `IcomCiv` (the scope
///   needs the native CI-V serial owner; over network rigctld it isn't reachable).
/// - **The six network Icoms** over the **Icom network** connection (`"icomlan"`) → `IcomCiv`:
///   the same native daemon, carried over the radio's own network session.
/// - Everything else (Xiegu, other Icoms, Yaesu, Kenwood, an Icom behind a rigctld on the
///   network) → `None` (audio-FFT fallback).
pub fn native_spectrum_kind(model: u32, rig_conn: &str) -> Option<SpectrumKind> {
    if tempo_app::settings::rig_conn_is_icom_lan(rig_conn) {
        return icom_lan_model(model).map(|m| SpectrumKind::IcomCiv {
            civ_addr: m.default_civ_addr(),
        });
    }
    let is_network = rig_conn.eq_ignore_ascii_case("network");
    match model {
        2036 | 23005 if is_network => Some(SpectrumKind::FlexVita),
        _ => {
            if !is_network {
                let m = icom_scope_model(model)?;
                Some(SpectrumKind::IcomCiv {
                    civ_addr: m.default_civ_addr(),
                })
            } else {
                None
            }
        }
    }
}

/// Which SmartSDR **slice** a Flex CAT address drives — i.e. the slice Nexus is actually operating.
///
/// SmartSDR CAT serves slice A on its default TCP port **5002**, and the other slices on **60001**
/// (B), **60002** (C), **60003** (D) — the mapping the catalog comment on model 2036 records, and
/// the one `applyDetectedFlex` writes when it fills the field in (`127.0.0.1:5002`).
///
/// ⚠️ WHY THE CAT PORT AND NOT THE `active=1` FLAG (audit #1014/#1025/#1026). Native DAX bound its
/// audio to whatever slice the radio broadcast as active — a per-client focus flag on a
/// multi-client radio — while CAT stayed pinned to whichever slice the operator's address names.
/// Nothing reconciled them, so the decoders could be listening to slice B while the dial, the
/// waterfall and every logged frequency came from slice A, with no indication anywhere. The CAT
/// port is the one thing that says which slice Nexus is *operating*, so it is what the audio
/// follows.
///
/// `None` for a serial CAT link, an empty address, or a port outside that set (a custom SmartSDR
/// CAT port, or CAT over a virtual COM pair) — the caller then falls back to the active slice and
/// says so.
///
/// NEEDS-BENCH: whether the operator's SmartSDR CAT port is itself configured to follow the active
/// slice (SmartSDR CAT can be set up either way) — that is a PC-side configuration this tree
/// cannot read. RECIPE: with two slices open, move focus in SmartSDR and watch whether the dial
/// Nexus reads through CAT changes with it; if it does, this mapping needs a "follows focus" case.
pub fn flex_slice_for_cat_addr(rig_addr: &str) -> Option<u32> {
    let port: u16 = rig_addr.trim().rsplit_once(':')?.1.trim().parse().ok()?;
    match port {
        5002 => Some(0),
        60001 => Some(1),
        60002 => Some(2),
        60003 => Some(3),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// ⭐ THE FIELD REPORT THIS LIST EXISTS FOR (Yaesu FTX-1, 2026-08-28, via KR4FQG): "Try send
    /// a cw, never went to tx." Tune keyed fine, so PTT and the CAT link were both alive; it was
    /// CW keying specifically that did nothing, and NOTHING WAS SHOWN — the operator had no way
    /// to tell a dead backend from a dead radio.
    ///
    /// Measured against the Hamlib this app ships (4.7.1, `src-tauri/resources/hamlib`), driving
    /// each backend against a pseudo-terminal standing in for the rig:
    ///  - the FTX-1 has its OWN backend (`ftx1.c`, version `20251224.0`, status **Beta**), not
    ///    the shared `newcat.c` every other modern Yaesu uses;
    ///  - `send_morse` there emits ONE command, `KY0<TEXT>;`, and stops;
    ///  - the newcat backends that key CW for our other Yaesu owners emit TWO — `KM1<TEXT>;`
    ///    (store into keyer memory 1) then `KY6;` (the trigger). Verified on the wire for the
    ///    FTDX10 (1042) and the FT-991A (1035);
    ///  - and `b <text>` returns `RPRT 0` against a rig that acknowledged nothing, so Hamlib
    ///    reports success unconditionally. Control: `Y 1 0` and `\reset 1` return `RPRT -11` on
    ///    the same socket, so the error path is live and that success is real, not a stub.
    ///
    /// Nexus's only evidence is that return code (`Rig::send_morse` → `Rig::cat`), so a rig that
    /// silently ignores the command is INDISTINGUISHABLE HERE from one that keyed. Hence a
    /// caution the operator can read, not a detector we cannot honestly build.
    ///
    /// ⚠️ WHAT THIS LIST DOES NOT CLAIM. It does not say `KY0…;` is the wrong command — that is
    /// Yaesu's FTX-1 CAT reference to settle and it is not on this machine, and inferring the
    /// radio's protocol from Hamlib is exactly the mistake here, since Hamlib IS the suspect.
    /// It says: on this model the CAT keyer is UNPROVEN and cannot report its own failure.
    #[test]
    fn the_ftx1_is_flagged_because_its_cat_keyer_cannot_report_its_own_failure() {
        let unproven: HashSet<u32> = cat_cw_unproven_rig_models().into_iter().collect();
        assert!(
            unproven.contains(&1051),
            "the FTX-1 (1051) is the model the field report names"
        );

        // NARROW, deliberately. These newcat Yaesus emit the two-command form that works, and
        // flagging a backend that keys fine trains the operator to ignore the notice.
        for (m, who) in [
            (1042u32, "FTDX10"),
            (1035, "FT-991/991A"),
            (1036, "FT-891"),
            (3073, "Icom IC-7300"),
            (2037, "Kenwood TS-590SG"),
        ] {
            assert!(
                !unproven.contains(&m),
                "{who} ({m}) keys CW over CAT — do not cry wolf on it"
            );
        }

        // Every flagged model must be a radio the operator can actually pick, or the notice is
        // attached to nothing.
        let catalog: HashSet<u32> = all_rig_models().into_iter().map(|(m, _)| m).collect();
        for m in &unproven {
            assert!(
                catalog.contains(m),
                "model {m} is flagged but not in the catalog"
            );
        }
    }

    /// The FT-710 is on the shared newcat backend, so its case is not the FTX-1's: Hamlib sends it
    /// the same `KM1<TEXT>;` then `KY6;` as the others. But Yaesu's FT-710 CAT reference (rev
    /// 2306-C, page 14) defines `KY P1 P2;` with P1 `0` or `1` and P2 `0` to `5`, so `KY6;` is not in
    /// its table. Hamlib never reads the answer to `KY`, so `b <text>` returns `RPRT 0` either way,
    /// and two field reports describe an FT-710 that showed sending with nothing on the air.
    ///
    /// ⚠️ NOT PROVEN BROKEN. The firmware might accept an undocumented `KY6;`, and no bench has
    /// settled it, so this is the same claim as the FTX-1's: UNPROVEN, and cannot report its own
    /// failure.
    #[test]
    fn the_ft710_is_flagged_because_its_manual_has_no_trigger_hamlib_sends_it() {
        assert!(cat_cw_unproven_rig_models().contains(&1049));
    }

    /// VFO A is read by name in split on SmartSDR CAT only (#608), and only its own answer is a
    /// frequency.
    #[test]
    fn only_smartsdr_cat_reads_vfo_a_raw_in_split_and_only_an_fa_answer_is_a_dial() {
        assert_eq!(raw_split_rx_dial_query(2036), Some("FA;"));
        assert!(split_off_before_dial(2036));
        for other in [0, 2, 2014, 23005, 1035, 3073] {
            assert_eq!(raw_split_rx_dial_query(other), None, "model {other}");
            assert!(!split_off_before_dial(other), "model {other}");
        }
        assert_eq!(vfo_a_hz_from_fa("FA00018150000;"), Some(18_150_000));
        assert_eq!(vfo_a_hz_from_fa(" FA00014074000; "), Some(14_074_000));
        for junk in [
            "",
            "?;",
            "RPRT -1",
            "FB00018155000;",
            "FA;",
            "FA00000000000;",
            "FA0001815x000;",
        ] {
            assert_eq!(vfo_a_hz_from_fa(junk), None, "{junk:?}");
        }
    }

    /// The CAT port names the slice Nexus operates (audit #1014/#1026).
    #[test]
    fn a_smartsdr_cat_port_maps_to_its_slice() {
        assert_eq!(flex_slice_for_cat_addr("127.0.0.1:5002"), Some(0)); // A
        assert_eq!(flex_slice_for_cat_addr("192.168.1.50:60001"), Some(1)); // B
        assert_eq!(flex_slice_for_cat_addr("127.0.0.1:60002"), Some(2)); // C
        assert_eq!(flex_slice_for_cat_addr("127.0.0.1:60003"), Some(3)); // D

        // Not a slice port / not an address at all → no claim (the caller falls back).
        assert_eq!(flex_slice_for_cat_addr("127.0.0.1:4992"), None);
        assert_eq!(flex_slice_for_cat_addr("COM7"), None);
        assert_eq!(flex_slice_for_cat_addr(""), None);
    }

    /// `portless_rig_models` is a materialised copy of a rule that lives as a predicate, handed
    /// across the Tauri boundary because the UI cannot call the predicate per keystroke. Two
    /// spellings of one rule drift — so this sweeps the whole catalog range and demands they
    /// agree exactly, in BOTH directions: a model added to `is_software_cat_profile` without the
    /// list fails here, and so does a stale entry left in the list after a tier move.
    #[test]
    fn the_portless_list_and_the_portless_rule_are_the_same_set() {
        let listed: HashSet<u32> = portless_rig_models().into_iter().collect();
        for model in 0u32..30_000 {
            let by_rule = model <= 4 || is_software_cat_profile(model);
            assert_eq!(
                listed.contains(&model),
                by_rule,
                "model {model}: list says {}, rule says {by_rule}",
                listed.contains(&model)
            );
        }
        // Positive control: the sweep above passes vacuously if the rule ever answered `false`
        // everywhere, which is exactly the shape a refactor accident takes. Name two members.
        assert!(listed.contains(&2054), "Thetis (2054) must be portless");
        assert!(listed.contains(&4), "FLRig (4) must be portless");
        assert!(!listed.contains(&1042), "a real rig (FTDX10) needs a port");
    }

    /// THE GROUND TRUTH the satellite refusal is worded from, pinned across the
    /// crate boundary.
    ///
    /// `tempo_app::settings::MAIN_SUB_SAT_RIGS` lists the four Icoms whose satellite
    /// mode fixes TX on Sub. Only some of them can reach Nexus's OWN CI-V daemon,
    /// because `native_civ_addr` gates on [`icom_scope_model`] — a table built for
    /// the `0x27` spectrum scope, not for satellites. `NATIVE_CIV_SAT_RIGS` is
    /// tempo-app's copy of that intersection, and `Engine::sat_split_tx_vfo` decides
    /// from it whether "turn on Native CI-V" is a cure that EXISTS for the rig in
    /// front of the operator. If the two tables drift, the refusal starts naming a
    /// switch that cannot help (IC-910/IC-9100) or withholding one that can.
    ///
    /// tempo-audio depends on tempo-app, so the check can only live on this side.
    ///
    /// Iterated over the UNION of the two tables, not over `MAIN_SUB_SAT_RIGS`
    /// alone (round 3, defect 4): membership-agreement over one table cannot
    /// see a model added to `NATIVE_CIV_SAT_RIGS` that is NOT a Main/Sub rig.
    /// Adding the IC-7300 (3073) there would have passed the old check while
    /// making `sat_native_civ_reachable` true for a radio with no Sub band —
    /// so `main_sub_refusal` would tell that operator to switch on Native CI-V
    /// for a mapping their rig cannot express. `NATIVE_CIV_SAT_RIGS` is an
    /// INTERSECTION: every member must be in both parents.
    #[test]
    fn the_native_capable_sat_rig_table_is_the_civ_scope_table() {
        use tempo_app::settings::{MAIN_SUB_SAT_RIGS, NATIVE_CIV_SAT_RIGS};
        let mut union: Vec<u32> = MAIN_SUB_SAT_RIGS.to_vec();
        union.extend(NATIVE_CIV_SAT_RIGS.iter().copied());
        union.sort_unstable();
        union.dedup();
        for m in union {
            assert_eq!(
                NATIVE_CIV_SAT_RIGS.contains(&m),
                MAIN_SUB_SAT_RIGS.contains(&m) && icom_scope_model(m).is_some(),
                "model {m}: NATIVE_CIV_SAT_RIGS is MAIN_SUB_SAT_RIGS ∩ icom_scope_model, \
                 and this model is on the wrong side of that"
            );
        }
        // Spelled out, so a future edit to either table has to face the names:
        // the IC-9700 and IC-905 have a native path; the IC-910 and IC-9100 have
        // none and never will in this build.
        assert!(icom_scope_model(3081).is_some(), "IC-9700");
        assert!(icom_scope_model(3090).is_some(), "IC-905");
        assert!(icom_scope_model(3044).is_none(), "IC-910 — no CI-V scope");
        assert!(icom_scope_model(3068).is_none(), "IC-9100 — no CI-V scope");
    }

    #[test]
    fn the_swr_verified_civ_rigs_are_exactly_the_civ_scope_rigs() {
        // The high-SWR cutoff may only be offered where the raw 0–255 SWR meter is converted
        // by a curve derived for THAT rig, and the only place that happens is the native CI-V
        // daemon — i.e. `icom_scope_model`. `tempo_app` cannot call this function (the crate
        // arrow points the other way), so it carries a copy; this pins the two together.
        use tempo_app::settings::SWR_VERIFIED_CIV_RIGS;
        for m in SWR_VERIFIED_CIV_RIGS {
            assert!(
                icom_scope_model(m).is_some(),
                "model {m} claims a verified SWR scale but the CI-V daemon does not serve it"
            );
        }
        // The other direction, against the whole catalog, so a model ADDED to the daemon
        // cannot silently miss the list — and so this cannot pass by both sides being empty.
        let served: Vec<u32> = rig_models()
            .iter()
            .map(|(m, _)| *m)
            .filter(|m| icom_scope_model(*m).is_some())
            .collect();
        assert!(!served.is_empty(), "control: the daemon serves somebody");
        for m in served {
            assert!(
                SWR_VERIFIED_CIV_RIGS.contains(&m),
                "model {m} is served by the CI-V daemon but is missing from \
                 SWR_VERIFIED_CIV_RIGS — decide deliberately, do not drift"
            );
        }
        // ⭐ THE ONE THAT MATTERS, named rather than implied (#292): a Xiegu speaks CI-V, takes
        // Icom's curve, and reports 6:1 where its own meter reads 1.2:1. It must never be
        // verified, so the cutoff is never offered for it.
        for xiegu in [3076u32, 3087, 3088, 3089, 3091] {
            assert!(
                !SWR_VERIFIED_CIV_RIGS.contains(&xiegu),
                "Xiegu {xiegu} must never count as a verified SWR scale"
            );
        }
    }

    #[test]
    fn the_no_xit_rigs_are_the_civ_models_without_delta_tx() {
        // One fact, two copies: `tempo_app` offers or refuses XIT by Hamlib model number, the
        // CI-V daemon refuses ΔTX by `IcomModel`, and neither can call the other. For every
        // model the daemon serves, the two must give the same answer.
        use tempo_app::settings::rig_has_xit;
        let served: Vec<u32> = rig_models()
            .iter()
            .map(|(m, _)| *m)
            .filter(|m| icom_scope_model(*m).is_some())
            .collect();
        assert!(!served.is_empty(), "control: the daemon serves somebody");
        for m in served {
            let model = icom_scope_model(m).unwrap();
            assert_eq!(
                rig_has_xit(m),
                crate::civ::commands::has_delta_tx(model),
                "model {m} ({model:?}): the engine and the CI-V daemon disagree about XIT"
            );
        }
        // Named, so an edit to either table has to face the radios: the IC-9700 has no ΔTX
        // (A7508-3EX-4), the IC-7610 has it (A7380-7EX-4).
        assert!(!rig_has_xit(3081), "IC-9700");
        assert!(rig_has_xit(3078), "IC-7610");
    }

    #[test]
    fn the_no_xit_rigs_are_the_catalog_models_hamlib_cannot_set_xit_on() {
        // `tempo_app::settings::NO_XIT_RIGS` is not a judgement made here: it is Hamlib's own
        // `Can set XIT:` line, read out of the bundled 4.7.1 by `scripts/gen-hamlib-xit.mjs` for
        // every catalog model. This holds the list to that fixture both ways, so a radio cannot be
        // added or dropped by hand, and holds the fixture to the catalog, so a model added to the
        // picker without regenerating it fails here.
        use std::collections::BTreeSet;
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/hamlib_xit.json"))
                .expect("the fixture parses");
        assert!(
            fixture["hamlib"]
                .as_str()
                .is_some_and(|v| v.starts_with("Hamlib 4.7.1 ")),
            "the fixture comes from the bundled Hamlib 4.7.1: {}",
            fixture["hamlib"]
        );
        let models = |key: &str| -> BTreeSet<u32> {
            fixture[key]
                .as_array()
                .unwrap_or_else(|| panic!("the fixture's {key}"))
                .iter()
                .map(|v| v.as_u64().expect("a model number") as u32)
                .collect()
        };
        let rigs = fixture["rigs"].as_array().expect("the fixture's rigs");
        let model_of = |r: &serde_json::Value| r["model"].as_u64().expect("a model") as u32;
        let dumped: BTreeSet<u32> = rigs.iter().map(model_of).collect();
        let catalog: BTreeSet<u32> = all_rig_models().iter().map(|(m, _)| *m).collect();
        let accounted: BTreeSet<u32> = dumped
            .iter()
            .chain(&models("missing"))
            .chain(&models("needsDaemon"))
            .copied()
            .collect();
        assert_eq!(
            accounted, catalog,
            "the fixture must cover the catalog — run `node scripts/gen-hamlib-xit.mjs`"
        );
        let no_xit: BTreeSet<u32> = rigs
            .iter()
            .filter(|r| r["setXit"] == serde_json::Value::Bool(false))
            .map(model_of)
            .collect();
        let listed: BTreeSet<u32> = tempo_app::settings::NO_XIT_RIGS.iter().copied().collect();
        assert_eq!(
            listed, no_xit,
            "NO_XIT_RIGS must be exactly the catalog models Hamlib 4.7.1 cannot set XIT on"
        );
        assert!(
            no_xit.len() > 1 && dumped.len() > no_xit.len(),
            "control: the fixture holds both answers ({} of {})",
            no_xit.len(),
            dumped.len()
        );
    }

    #[test]
    fn slow_serial_rig_flags_xiegu_and_vintage_kenwood_only() {
        // Xiegu family (slow CI-V backend) → the long deadline.
        for m in [3088u32, 3087, 3091, 3089, 3076] {
            assert!(is_slow_serial_rig(m), "Xiegu model {m} should be slow");
        }
        // Vintage Kenwood (4800/9600 IF-232C-era rigs) → slow. Deliberately NOT cross-checked
        // against any baud table: this is the read-deadline set, and the rate rows those rigs
        // used to carry were deleted for being transcribed guesses (see `is_slow_serial_rig`).
        for m in [
            2001u32, 2002, 2003, 2005, 2007, 2009, 2011, 2013, 2025, 2004, 2010, 2016,
        ] {
            assert!(
                is_slow_serial_rig(m),
                "vintage Kenwood model {m} should be slow"
            );
        }
        // The slow-BACKEND SDR programs on a virtual COM pair (Hamlib caps: timeout 800 ×
        // retry 10) — the com0com half of the Thetis field report.
        for m in [2048u32, 2054] {
            assert!(
                is_slow_serial_rig(m),
                "SDR-program model {m} should be slow"
            );
        }
        // Everything else keeps the fast 700 ms deadline — the working rigs are UNAFFECTED:
        // Icom 7300/9700, a Yaesu serial model (1042), MODERN Kenwood TS-590S (2031),
        // Flex SmartSDR CAT (2036) and native (23005), Elecraft K4 (2047), and "none" (0).
        for m in [3073u32, 3081, 1042, 2031, 2036, 23005, 2047, 0] {
            assert!(
                !is_slow_serial_rig(m),
                "fast/modern model {m} must stay fast"
            );
        }
    }

    /// The connection kind is a BOOLEAN here, and it is the caller's job to source it from
    /// `tempo_app::settings::rig_conn_is_network` (via `Transport::is_slow_serial_link`).
    /// Spelled out so these cases read as "serial"/"network" rather than bare `false`/`true`.
    const SERIAL: bool = false;
    const NETWORK: bool = true;

    #[test]
    fn slow_serial_link_adds_low_baud_on_any_model() {
        // The model-based slow set stays slow at ANY configured baud.
        assert!(
            is_slow_serial_link(3088, 115_200, SERIAL),
            "Xiegu is slow per model"
        );
        // ANY rig at ≤ 19200 baud is a slow link — the IC-7610 case: 19200 is that
        // rig's CI-V default (tracked by the "Auto" USB baud), and Hamlib's multi-frame
        // Icom DATA-mode set outlasts the 700 ms fast deadline there, which the mode
        // retry then misread as "rig has no PKTUSB mode".
        assert!(is_slow_serial_link(3078, 19_200, SERIAL), "IC-7610 @ 19200");
        assert!(
            is_slow_serial_link(1042, 9_600, SERIAL),
            "even a Yaesu on a slow line"
        );
        // Fast rigs on fast serial keep the short deadline — unaffected.
        assert!(
            !is_slow_serial_link(3078, 115_200, SERIAL),
            "IC-7610 @ 115200 is fast"
        );
        assert!(!is_slow_serial_link(1042, 38_400, SERIAL));
        // Baud 0 = "backend default" — not slow (the slow-default models are already
        // in the model list above).
        assert!(!is_slow_serial_link(3078, 0, SERIAL));
    }

    /// A SERIAL question may not be answered about a NETWORK link. The slow-backend entries
    /// for PowerSDR/Thetis were added for the com0com route, and their own comment said TCP
    /// was already covered — but `service.rs`'s FAST S-METER POLL is gated on
    /// `is_slow_serial_link` with no `is_network()` in front of it, so adding 2048/2054 halved
    /// the S-meter rate for an ANAN or a Hermes Lite 2 reached over TCP, which is how most of
    /// them are reached. Same for the `baud <= 19200` arm: `baud` is a serial field the
    /// network path never uses, so a stale 9600 in it must not slow a TCP link either.
    ///
    /// **Which link kind a transport IS, is not decided here** — it arrives as a boolean off
    /// `tempo_app::settings::rig_conn_is_network`. That guard is
    /// `service::tests::the_slow_cat_deadline_reads_the_network_answer_off_the_single_source_of_truth`,
    /// where a `Transport` exists to ask; this one only pins what each answer means.
    #[test]
    fn a_network_cat_link_is_never_a_slow_serial_link() {
        // The route the entries were added FOR: a virtual COM pair. Still slow.
        assert!(
            is_slow_serial_link(2054, 38_400, SERIAL),
            "Thetis over com0com: Hamlib caps are timeout 800 × retry 10"
        );
        assert!(is_slow_serial_link(2048, 38_400, SERIAL), "PowerSDR too");
        // The route most of them actually take. Not a serial link at all.
        assert!(
            !is_slow_serial_link(2054, 38_400, NETWORK),
            "a TCP Thetis keeps the fast S-meter cadence"
        );
        assert!(!is_slow_serial_link(2048, 38_400, NETWORK));
        // …including on a stale low baud left over from a serial config.
        assert!(!is_slow_serial_link(3078, 9_600, NETWORK));
    }

    #[test]
    fn native_spectrum_capability_gate() {
        // Flex over network → VITA panadapter.
        assert_eq!(
            native_spectrum_kind(2036, "network"),
            Some(SpectrumKind::FlexVita)
        );
        assert_eq!(
            native_spectrum_kind(23005, "network"),
            Some(SpectrumKind::FlexVita)
        );
        // IC-9700 on serial → CI-V scope at the 9700's default address 0xA2.
        assert_eq!(
            native_spectrum_kind(3081, "serial"),
            Some(SpectrumKind::IcomCiv { civ_addr: 0xA2 })
        );
        assert_eq!(
            native_spectrum_kind(3073, "serial"),
            Some(SpectrumKind::IcomCiv { civ_addr: 0x94 })
        );
        // A network Icom can't use the native serial CI-V scope → audio-FFT fallback.
        assert_eq!(native_spectrum_kind(3081, "network"), None);
        // The Icom network connection carries the native scope for the six network Icoms, the
        // IC-7760 and IC-7300MK2 included; an IC-7300 has no network port.
        assert_eq!(
            native_spectrum_kind(3092, "icomlan"),
            Some(SpectrumKind::IcomCiv { civ_addr: 0xB2 })
        );
        assert_eq!(
            native_spectrum_kind(3081, "icomlan"),
            Some(SpectrumKind::IcomCiv { civ_addr: 0xA2 })
        );
        assert_eq!(native_spectrum_kind(3073, "icomlan"), None);
        // ⛔ The serial map is unchanged: neither new model gets the native scope over USB.
        assert_eq!(native_spectrum_kind(3092, "serial"), None);
        assert_eq!(native_spectrum_kind(3094, "serial"), None);
        // Yaesu FTDX10 (no native spectrum stream) and an unlisted Icom → None.
        assert_eq!(native_spectrum_kind(1042, "serial"), None);
        assert_eq!(native_spectrum_kind(3013, "serial"), None); // IC-718: no scope
    }

    #[test]
    fn table_is_non_empty_and_has_builtins() {
        let models = rig_models();
        assert!(!models.is_empty());
        // Hamlib Dummy and NET rigctl are always present.
        assert!(models.iter().any(|(m, _)| *m == 1));
        assert!(models.iter().any(|(m, _)| *m == 2));
        // A representative real rig.
        assert!(models.iter().any(|(m, _)| *m == 3073));
    }

    #[test]
    fn name_lookup_resolves_known_and_unknown() {
        assert_eq!(rig_model_name(3073), Some("Icom IC-7300"));
        assert_eq!(rig_model_name(1), Some("Hamlib Dummy"));
        // An out-of-catalog model number has no name.
        assert_eq!(rig_model_name(999_999), None);
        // MODEL 0 IS "NO RIG", AND THE CATALOG MUST NOT NAME IT. `Settings::heal_rig_model_names`
        // repairs a stored `rig_model_name` that disagrees with this lookup, and it is this `None`
        // that keeps the repair away from a station with no rig configured — the shipped spelling
        // there is "None / VOX" (`Settings::default`), which no catalog entry may claim.
        assert_eq!(rig_model_name(0), None);
    }

    #[test]
    fn model_numbers_are_unique() {
        let models = rig_models();
        let mut seen = HashSet::new();
        for (m, _) in models {
            assert!(seen.insert(m), "duplicate model number {m}");
        }
    }

    /// An FT-1000 or FT-1000D owner found neither in the picker, chose the FT-1000MP beside
    /// them, and got CAT that "worked 80%" and would not follow a clicked spot. The MP's
    /// backend is not theirs: it writes the dial with the same 0x0A opcode both radios take, but
    /// it decodes the status record as the MP's four-byte 0.625 Hz count, and the FT-1000D's
    /// record carries a three-byte 10 Hz count there (Hamlib 4.7.1 `ft1000mp.c` and
    /// `ft1000d.c`). Every read-back is garbage, and the loop adopts it as a knob turn. The
    /// rows sit in the DEFAULT tier, beside the MP, because "Show all models" starts off and a
    /// row the operator cannot see sends them to the wrong one. Numbers and names as the
    /// bundled `rigctl -l` lists them: 1002 `FT-1000` (Beta), 1003 `FT-1000D` (Stable).
    #[test]
    fn the_ft1000_and_ft1000d_are_in_the_default_list_under_their_own_backends() {
        let verified = rig_models();
        assert!(verified.contains(&(1002, "Yaesu FT-1000")), "{verified:?}");
        assert!(verified.contains(&(1003, "Yaesu FT-1000D")), "{verified:?}");
        assert_eq!(rig_model_name(1002), Some("Yaesu FT-1000"));
        assert_eq!(rig_model_name(1003), Some("Yaesu FT-1000D"));
        // The neighbour they were driven with is still itself.
        assert_eq!(rig_model_name(1024), Some("Yaesu FT-1000MP"));
    }

    #[test]
    fn full_catalog_supersets_verified_without_collisions() {
        let verified = rig_models();
        let all = all_rig_models();
        // The full catalog is strictly larger (verified + extended entries).
        assert!(all.len() > verified.len());
        assert_eq!(all.len(), verified.len() + extended_rig_models().len());

        // Every verified entry survives verbatim into the full catalog.
        let all_set: HashSet<(u32, &str)> = all.iter().copied().collect();
        for entry in &verified {
            assert!(
                all_set.contains(entry),
                "verified entry {entry:?} missing from full catalog"
            );
        }

        // No model number is duplicated across the whole catalog. This is the
        // load-bearing guard: an accidental collision between the verified and
        // extended tiers would silently mislabel a rig the operator selects.
        let mut seen = HashSet::new();
        for (m, _) in &all {
            assert!(
                seen.insert(*m),
                "duplicate model number {m} in full catalog"
            );
        }
    }

    #[test]
    fn verified_and_extended_tiers_are_disjoint() {
        let verified: HashSet<u32> = rig_models().into_iter().map(|(m, _)| m).collect();
        for (m, name) in extended_rig_models() {
            assert!(
                !verified.contains(&m),
                "extended model {m} ({name}) collides with the verified tier"
            );
        }
    }

    #[test]
    fn extended_only_model_resolves_via_name_lookup() {
        // 3011 (IC-706MKIIG) is only in the extended tier, not the verified one.
        assert!(rig_models().iter().all(|(m, _)| *m != 3011));
        assert_eq!(rig_model_name(3011), Some("Icom IC-706MKIIG"));
        // A representative extended entry from another backend.
        assert_eq!(rig_model_name(2050), Some("Lab599 Discovery TX-500"));
    }

    /// THE FIELD REPORT (2026-08). A Hermes Lite 2 owner running Thetis could not make CAT
    /// work in Nexus while it worked in WSJT-X. The catalog named no program an SDR operator
    /// launches — only hardware — so the hunt for "Hermes Lite 2" found nothing and ended on
    /// the FLEX-6xxx profile, which does connect and then drives Thetis with the FLEX-6000
    /// command set (see `only_a_real_flexradio_gets_the_vita_panadapter` and the message in
    /// `service.rs`). These entries are the route that was missing.
    ///
    /// They are in the **verified** tier deliberately: "Show all models" defaults OFF, so an
    /// entry that lives only in `extended_rig_models` is invisible to exactly the operator
    /// who has this problem.
    /// #412: an IC-7851 owner found no IC-7851 in either list and had to run rigctld by hand. Hamlib
    /// has one model for the IC-7850 and IC-7851 (`RIG_MODEL_IC785x`, 3075, Stable in the bundled
    /// 4.7.1, named "IC-7850/7851" by its `rigctl -l`), and it is in the default list, where an
    /// owner looks first, under the name the radio is sold by.
    #[test]
    fn the_ic_7850_7851_is_in_the_default_list() {
        assert!(
            rig_models().contains(&(3075, "Icom IC-7850/7851")),
            "Hamlib 3075 must be in the default list"
        );
        assert_eq!(rig_model_name(3075), Some("Icom IC-7850/7851"));
    }

    #[test]
    fn the_sdr_program_profiles_are_in_the_default_list() {
        let verified: HashSet<u32> = rig_models().into_iter().map(|(m, _)| m).collect();
        for (m, who) in [
            (2054u32, "Thetis"),
            (2048, "PowerSDR"),
            (2040, "piHPSDR / OpenHPSDR"),
            (2056, "SDR Console"),
        ] {
            assert!(
                verified.contains(&m),
                "{who} ({m}) must be in the DEFAULT dropdown, not behind Show-all"
            );
        }
        let name = |m| rig_model_name(m).unwrap_or("");
        // Named for the PROGRAM the operator launched, and carrying the hardware words an
        // HL2 owner actually types into the box.
        assert!(name(2054).starts_with("Thetis"), "got {:?}", name(2054));
        assert!(name(2054).contains("Hermes Lite 2"), "got {:?}", name(2054));
        assert!(name(2040).contains("Hermes Lite 2"), "got {:?}", name(2040));
        // 2048 is PowerSDR — a program, not a FlexRadio product line. The old
        // "FlexRadio PowerSDR" label is what sent an ANAN/HL2 operator to the Flex profiles.
        assert!(name(2048).starts_with("PowerSDR"), "got {:?}", name(2048));
        // And it does not emulate a TS-2000: Hamlib's powersdr/thetis backends send the
        // ZZ-prefixed extended set (`ZZMD%02d`, `ZZTX1;ZZTX`), not TS-2000 CAT.
        assert!(!name(2048).contains("TS-2000"), "got {:?}", name(2048));
    }

    /// THE FIELD REPORT (2026-09-20): *"The Icom IC-7600 doesn't appear to be supported."*
    /// It always was — `(3063, "Icom IC-7600")` sat in the extended tier, so CAT worked the
    /// moment you found it. The tester never found it, because the wizard shows the verified
    /// tier and "Show all models" defaults OFF. Same shape and same remedy as the SDR-program
    /// report above; this test is here so a future tidy-up cannot quietly demote it again.
    ///
    /// ⚠️ The triage note that prompted this claimed the verified tier "already carries the
    /// 7200, 7410, 7700, 7800 and the whole 756 family". It does not — every one of those is
    /// extended-only, and the real argument is the one asserted below: the curated Icom
    /// lineage jumps IC-756PROIII straight to IC-7610 with the 7600 missing from the middle.
    #[test]
    fn the_ic_7600_is_in_the_default_list() {
        let verified: Vec<u32> = rig_models().into_iter().map(|(m, _)| m).collect();
        assert!(
            verified.contains(&3063),
            "an IC-7600 owner must find their radio in the WIZARD, not only behind Show-all"
        );
        assert_eq!(rig_model_name(3063), Some("Icom IC-7600"));
        // Moving it must not duplicate it: `all_rig_models` chains both tiers.
        assert_eq!(
            all_rig_models().iter().filter(|(m, _)| *m == 3063).count(),
            1,
            "promoted, not copied"
        );
        // The lineage claim in the doc above, asserted rather than left as prose: both
        // neighbours are curated, so the gap was real.
        for (m, who) in [(3057u32, "IC-756PROIII"), (3078, "IC-7610")] {
            assert!(
                verified.contains(&m),
                "{who} ({m}) is curated, which is what made the 7600's absence a hole"
            );
        }
    }

    /// AN 8400/8600 OWNER HAS TO BE ABLE TO FIND THEIR RADIO (2026-08-17 Flex audit,
    /// completeness-critic gap #9). The 8000s are FlexRadio's current flagship line, and every
    /// Flex string in the product said "6xxx" — so the dropdown read as a 6000-only product to
    /// exactly the operator with the newest radio, and nothing said otherwise.
    ///
    /// The fix is the LABEL, and only the label, because there is only one code path: the CAT
    /// dialect belongs to the SmartSDR CAT app (whose own user guide covers 6000, 8000 and
    /// Aurora in one command table, with `ID` values 910/911 for the 8400/8600), and Hamlib
    /// model 2036 was measured serving an ID910 exactly as it serves an ID908. This test exists
    /// so a future tidy-up of the string cannot quietly take the 8000s back out.
    #[test]
    fn the_smartsdr_cat_entry_names_the_8000_series_too() {
        let name = rig_model_name(2036).unwrap_or("");
        assert!(
            name.contains("8"),
            "the 8000 series is invisible again: {name:?}"
        );
        assert!(name.contains("6"), "the 6000 series was dropped: {name:?}");
        assert!(
            name.contains("SmartSDR CAT"),
            "the entry must still name the APP that serves the dialect: {name:?}"
        );
        // The one native-API entry is deliberately NOT widened: it is alpha-grade in Hamlib and
        // failed on real 6000 hardware, so claiming a newer line for it would be worse than
        // silence.
        assert!(
            rig_model_name(23005).unwrap_or("").contains("experimental"),
            "the native model must keep its warning"
        );
    }

    /// THE QA PASS (2026-08) ranked "I can't find my radio in the list" the #1 problem in the
    /// whole rig-setup surface, and these five are the radios it named: current-production sets
    /// whose owners are buying them NOW and finding an empty search. Every number is read off
    /// the bundled Hamlib 4.7.0 `riglist.h` (`model = 1000 * backend + index`) — not guessed:
    /// `RIG_MODEL_IC7300MK2 = RIG_MAKE_MODEL(RIG_ICOM, 94)` → 3094,
    /// `RIG_MODEL_FTX1 = RIG_MAKE_MODEL(RIG_YAESU, 51)` → 1051,
    /// `RIG_MODEL_QRPLABS = RIG_MAKE_MODEL(RIG_KENWOOD, 52)` → 2052,
    /// `RIG_MODEL_FX4 = RIG_MAKE_MODEL(RIG_KENWOOD, 53)` → 2053,
    /// `RIG_MODEL_TRUSDX = RIG_MAKE_MODEL(RIG_KENWOOD, 55)` → 2055.
    /// Cross-checked against the bundled daemon itself (`rigctl -l`), which names them
    /// `IC-7300MK2`, `FTX-1`, `QCX/QDX`, `FX4/C/CR/L` and `(tr)uSDX`.
    ///
    /// **Verified tier, deliberately** — the same reason the SDR-program profiles are there:
    /// "Show all models" defaults OFF, so an entry that lives only in `extended_rig_models` is
    /// invisible to exactly the operator who cannot find his radio. That puts their names into
    /// the USB auto-detect corpus, which is the cost this buys; `no_verified_tier_name_claims_a_
    /// device_that_is_not_that_radio` and `no_extended_tier_rig_resolves_to_a_different_rig` are
    /// what say it was paid.
    #[test]
    fn the_current_production_rigs_the_qa_pass_named_are_in_the_default_list() {
        let verified: HashSet<u32> = rig_models().into_iter().map(|(m, _)| m).collect();
        for (m, who) in [
            (3094u32, "Icom IC-7300MKII"),
            (1051, "Yaesu FTX-1"),
            (2052, "QRP Labs QCX / QDX"),
            (2053, "BG2FX FX-4"),
            (2055, "(tr)uSDX"),
        ] {
            assert!(
                verified.contains(&m),
                "{who} ({m}) must be in the DEFAULT dropdown, not behind Show-all"
            );
        }
        // Named so an operator searching the box finds them by what is printed on the radio.
        let name = |m| rig_model_name(m).unwrap_or("");
        assert!(name(3094).contains("7300"), "got {:?}", name(3094));
        assert!(name(1051).contains("FTX-1"), "got {:?}", name(1051));
        assert!(name(2052).contains("QDX"), "got {:?}", name(2052));
        assert!(name(2052).contains("QCX"), "got {:?}", name(2052));
        assert!(name(2053).contains("FX-4"), "got {:?}", name(2053));
        assert!(name(2055).contains("uSDX"), "got {:?}", name(2055));
    }

    /// None of the SDR-program profiles may light the SmartSDR VITA-49 panadapter: that
    /// stream exists on a FlexRadio 6000 and nowhere else. Starting the worker against a
    /// Hermes Lite 2 is a UDP listener waiting on a radio that cannot answer.
    #[test]
    fn only_a_real_flexradio_gets_the_vita_panadapter() {
        for m in [2054u32, 2048, 2040, 2056] {
            assert_eq!(
                native_spectrum_kind(m, "network"),
                None,
                "model {m} is an SDR program, not a FlexRadio"
            );
        }
        // Unchanged — the ONE verified-good configuration keeps its stream.
        assert_eq!(
            native_spectrum_kind(2036, "network"),
            Some(SpectrumKind::FlexVita)
        );
        assert_eq!(
            native_spectrum_kind(23005, "network"),
            Some(SpectrumKind::FlexVita)
        );
    }

    /// A CAT server that greets us by name gets named back, and mapped to the profile
    /// written for it — never to a Flex profile.
    #[test]
    fn a_cat_server_greeting_names_the_profile_written_for_it() {
        // The exact bytes from the field report (Thetis 2.10.3.13 driving a Hermes Lite 2).
        let thetis = "#Thetis TCP/IP Cat - Thetis v2.10.3.13 x64 (04/01/26) HL2 Beta 2 (MI0BOT)#;";
        assert_eq!(program_from_banner(thetis), Some(("Thetis", 2054)));
        // Upstream's own build label, so the match cannot be keyed on the fork's tail.
        assert_eq!(
            program_from_banner("#Thetis TCP/IP Cat - Thetis v2.10.3.13 x64 (04/01/26) MW0LGE#;"),
            Some(("Thetis", 2054))
        );
        assert_eq!(
            program_from_banner("#PowerSDR TCP/IP Cat - PowerSDR v3.4.9#;"),
            Some(("PowerSDR", 2048))
        );
        // Everything else is unrecognised — we assert a program only when it names itself.
        assert_eq!(program_from_banner(""), None);
        assert_eq!(program_from_banner("CHKVFO 0"), None);
        assert_eq!(program_from_banner("FA00014074000;"), None);
        assert_eq!(program_from_banner("HTTP/1.1 400 Bad Request"), None);
    }

    /// ⭐ WHOSE ATU CAN NEXUS ACTUALLY START (operator ruling, 2026-09-19)? Read out of
    /// Hamlib's source — `icom.c:7085` clamps the status to 0/1, `kenwood.c`'s `"AC1%c0"`
    /// hard-codes the tune-start digit to 0, and `newcat.c` passes the 2 through as `AC002`.
    /// A model nobody has checked answers `true`: the pre-1.14 behaviour, and a button
    /// wrongly disabled is worse than one that was already doing nothing.
    #[test]
    fn only_the_backends_that_carry_a_start_tune_keep_the_atu_button_live() {
        for model in [3073, 3085, 3081, 3090, 3078] {
            let name = rig_model_name(model).unwrap();
            assert!(
                !hamlib_atu_start_tune_reaches(model),
                "{name}: Hamlib's Icom backend clamps TUNER 2 to 1"
            );
        }
        for model in [2031, 2037, 2041, 2039] {
            let name = rig_model_name(model).unwrap();
            assert!(
                !hamlib_atu_start_tune_reaches(model),
                "{name}: Kenwood's AC1x0 has no tune-start digit"
            );
        }
        // The Yaesus the #322 fix was reported and verified on, and a model we don't name.
        for model in [1042, 1049, 1035, 0, 999_999] {
            assert!(
                hamlib_atu_start_tune_reaches(model),
                "model {model} must keep the behaviour it had"
            );
        }

        // ⭐ R4 (transmit review, 2026-09-19) — THE FIVE RIGS A NAME TEST LET THROUGH. Every
        // Xiegu is on the ICOM backend (`rigs/icom/xiegu.c`, `.set_func = icom_set_func`) and
        // all four HF ones carry an internal ATU, so the clamp applies to them exactly as it
        // does to an IC-7300 — while not one of their names begins with "Icom".
        for model in [3088, 3087, 3091, 3089, 3076] {
            let name = rig_model_name(model).unwrap();
            assert!(
                name.starts_with("Xiegu"),
                "{model} is the Xiegu this guards ({name})"
            );
            assert!(
                !hamlib_atu_start_tune_reaches(model),
                "{name} is on the Icom backend, so `icom_set_func` clamps its tune-up"
            );
        }

        // Elecraft rides the Kenwood backend and so answers the same way here. It is moot in
        // practice — `RIG_FUNC_TUNER` is not in `K3_FUNC_ALL`, so `rig_set_func` refuses on
        // the capability mask and the rig reports no tuner — but the answer must not depend
        // on that, and a name test gave the opposite one.
        assert!(rig_model_name(2029).unwrap().starts_with("Elecraft"));
        assert!(!hamlib_atu_start_tune_reaches(2029));

        // The question is WHICH BACKEND COMPOSES THE COMMAND, which is the model number's
        // own arithmetic — not how the catalogue happens to spell the rig.
        for (model, backend) in [(3073, 3), (3088, 3), (2031, 2), (2029, 2), (1042, 1)] {
            assert_eq!(
                model / 1000,
                backend,
                "model {model} decodes to backend {backend}"
            );
        }
    }

    /// #381: the fourteen models whose Hamlib RFPOWER read writes the radio's power, held to the
    /// measurement together with the models the same run found reading it cleanly.
    #[test]
    fn the_radios_whose_power_read_writes_their_power_are_the_measured_fourteen() {
        for m in [
            2001, 2003, 2014, 2021, 2022, 2030, 2031, 2037, 2046, 2051, 2052, 2053, 2055, 2056,
        ] {
            assert!(hamlib_rfpower_read_writes_power(m), "{m}: its read writes");
        }
        // Read with a plain PC; or ZZPC; in the same run.
        for m in [
            2004, 2010, 2016, 2028, 2029, 2036, 2039, 2040, 2041, 2043, 2044, 2045, 2047, 2048,
            2050, 2054,
        ] {
            assert!(!hamlib_rfpower_read_writes_power(m), "{m}: reads cleanly");
        }
        // Not Kenwood-protocol backends at all: the Yaesu FTX-1 of #385 and an IC-7300.
        assert!(!hamlib_rfpower_read_writes_power(1051));
        assert!(!hamlib_rfpower_read_writes_power(3073));
    }

    /// `PTT_MIC_DATA_RIGS` is exactly what the bundled Hamlib reports, generated and not typed:
    /// every model of 4.7.1 read, and the mic/data ones listed.
    #[test]
    fn the_mic_data_ptt_rigs_are_exactly_the_measured_ones() {
        use std::collections::BTreeSet;
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/hamlib_ptt_micdata.json"))
                .expect("the fixture parses");
        assert!(
            fixture["hamlib"]
                .as_str()
                .is_some_and(|v| v.starts_with("Hamlib 4.7.1 ")),
            "the fixture comes from the bundled Hamlib 4.7.1: {}",
            fixture["hamlib"]
        );
        assert!(
            fixture["models"].as_u64().is_some_and(|n| n >= 300),
            "every model was read, not a handful: {}",
            fixture["models"]
        );
        assert_eq!(
            fixture["unread"].as_array().map(Vec::len),
            Some(0),
            "no model went unread"
        );
        let measured: BTreeSet<u32> = fixture["micData"]
            .as_array()
            .expect("the fixture's micData")
            .iter()
            .map(|r| r["model"].as_u64().expect("a model") as u32)
            .collect();
        let listed: BTreeSet<u32> = PTT_MIC_DATA_RIGS.iter().copied().collect();
        let never: BTreeSet<u32> = PTT_DATA_NEVER_KEYS.iter().copied().collect();
        assert!(
            never.is_subset(&measured),
            "an exclusion names a model the fixture does not measure as mic/data: {never:?}"
        );
        assert_eq!(
            listed,
            &measured - &never,
            "PTT_MIC_DATA_RIGS must be the fixture less PTT_DATA_NEVER_KEYS — run \
             `node scripts/gen-hamlib-ptt-micdata.mjs`"
        );
        // The radios of #381 and #385, by name, so a mis-typed number cannot hide in the set.
        assert!(hamlib_ptt_mic_data(2031), "TS-590S");
        assert!(!hamlib_ptt_mic_data(1051), "FTX-1");
        assert!(!hamlib_ptt_mic_data(1042), "FTDX10");
        assert!(
            !hamlib_ptt_mic_data(1033),
            "VX-1700: its DATA key is a stub"
        );
    }

    /// `CAT_CW_NO_MORSE_RIGS` is exactly what the bundled Hamlib reports, generated and not typed:
    /// every model of 4.7.1 read, and the ones whose `-u` says `Can send Morse: N` listed.
    #[test]
    fn the_no_morse_rigs_are_exactly_the_measured_ones() {
        use std::collections::BTreeSet;
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/hamlib_send_morse.json"))
                .expect("the fixture parses");
        assert!(
            fixture["hamlib"]
                .as_str()
                .is_some_and(|v| v.starts_with("Hamlib 4.7.1 ")),
            "the fixture comes from the bundled Hamlib 4.7.1: {}",
            fixture["hamlib"]
        );
        assert!(
            fixture["models"].as_u64().is_some_and(|n| n >= 300),
            "every model was read, not a handful: {}",
            fixture["models"]
        );
        // The only models with no answer: NET rigctl (2), whose `-u` opens the rigctld at the far
        // end and whose `b` is that rigctld's to answer, and three that `-l` lists but Hamlib
        // cannot initialise ("Unknown rig num"). None of them is claimed unable to send.
        let unread: BTreeSet<u64> = fixture["unread"]
            .as_array()
            .expect("the fixture's unread")
            .iter()
            .map(|m| m.as_u64().expect("a model"))
            .collect();
        assert_eq!(unread, BTreeSet::from([2, 15009, 25003, 25007]), "unread");
        let measured: BTreeSet<u32> = fixture["noMorse"]
            .as_array()
            .expect("the fixture's noMorse")
            .iter()
            .map(|r| r["model"].as_u64().expect("a model") as u32)
            .collect();
        let listed: BTreeSet<u32> = CAT_CW_NO_MORSE_RIGS.iter().copied().collect();
        assert_eq!(
            listed, measured,
            "CAT_CW_NO_MORSE_RIGS must be the fixture's noMorse — run \
             `node scripts/gen-hamlib-send-morse.mjs`"
        );
        // By name, so a mis-typed number cannot hide in the set: every Xiegu cannot, and the
        // radios the CAT keyer is known to key can.
        for (m, who) in [
            (3076, "X108G"),
            (3087, "X6100"),
            (3088, "G90"),
            (3089, "X5105"),
            (3091, "X6200"),
        ] {
            assert!(!hamlib_can_send_morse(m), "Xiegu {who} ({m})");
        }
        for (m, who) in [
            (3073, "IC-7300"),
            (1042, "FTDX10"),
            (1035, "FT-991/991A"),
            (2037, "TS-590SG"),
            (2036, "SmartSDR"),
            (2, "NET rigctl"),
        ] {
            assert!(hamlib_can_send_morse(m), "{who} ({m}) keys CW over CAT");
        }
        // The unproven caution and this list never name the same model: one says "may not
        // key", the other "cannot", and a model cannot be both.
        for m in cat_cw_unproven_rig_models() {
            assert!(hamlib_can_send_morse(m), "{m} is unproven, not unable");
        }
    }

    /// The never-send table: the FTX-1's three mis-mapped tokens in both directions, the RF power
    /// READ alone on the fourteen, and nothing for a radio whose driver maps what Nexus sends.
    #[test]
    fn the_never_send_table_is_the_measured_one() {
        use crate::rig::HamlibVerb::{GetFunc, GetLevel, SetFunc, SetLevel};
        let ftx1 = hamlib_never_send(1051);
        for pair in [
            (GetFunc, "MON"),
            (SetFunc, "MON"),
            (GetLevel, "MONITOR_GAIN"),
            (SetLevel, "MONITOR_GAIN"),
            (GetFunc, "TUNER"),
            (SetFunc, "TUNER"),
        ] {
            assert!(ftx1.contains(&pair), "FTX-1: {pair:?}");
        }
        assert_eq!(ftx1.len(), 6, "and nothing else on the FTX-1: {ftx1:?}");
        assert_eq!(hamlib_never_send(2031), &[(GetLevel, "RFPOWER")], "TS-590S");
        assert_eq!(hamlib_never_send(2014), &[(GetLevel, "RFPOWER")], "TS-2000");
        for m in [2028, 2041, 2029, 2036, 1042, 3073] {
            assert!(hamlib_never_send(m).is_empty(), "{m} is sent everything");
        }
    }

    #[test]
    fn every_catalog_number_lands_in_a_known_backend() {
        // Guards against a fat-fingered number that decodes to a nonexistent
        // Hamlib backend (backend = model / 1000). These are the backends we
        // actually draw from; anything else means a typo in a model number.
        let known_backends: HashSet<u32> = [0, 1, 2, 3, 16, 17, 23].into_iter().collect();
        for (m, name) in all_rig_models() {
            let backend = m / 1000;
            assert!(
                known_backends.contains(&backend),
                "model {m} ({name}) decodes to unexpected backend {backend}"
            );
        }
    }

    /// Only the FT-991/991A, the FT-710, the FTDX10, the FT-450/450D and the FTX-1 read their
    /// ALC with Yaesu's own `RM4;`. Every other model keeps Hamlib's `l ALC`: the FTDX101D, which
    /// has a table of its own, an Icom, a Kenwood, and models nobody names.
    #[test]
    fn only_the_ft991a_the_ft710_the_ftdx10_the_ft450s_and_the_ftx1_read_their_alc_raw() {
        assert_eq!(raw_alc_query(1035), Some("RM4;"), "FT-991/991A");
        assert_eq!(raw_alc_query(1049), Some("RM4;"), "FT-710");
        assert_eq!(raw_alc_query(1042), Some("RM4;"), "FTDX10");
        assert_eq!(raw_alc_query(1046), Some("RM4;"), "FT-450D");
        assert_eq!(raw_alc_query(1027), Some("RM4;"), "FT-450");
        assert_eq!(raw_alc_query(1051), Some("RM4;"), "FTX-1 (#502)");
        for model in [1040, 3073, 2031, 0, 999_999] {
            assert_eq!(raw_alc_query(model), None, "model {model} keeps l ALC");
        }
    }

    /// The FT-450/450D's and the FTX-1's ALC is read on the radio's own bar, but no zone is
    /// claimed for it: no source for the zone was to hand, so the bar keeps the default colours
    /// (1.0 the top of the zone).
    #[test]
    fn the_ft450s_and_the_ftx1s_alc_carries_no_zone_of_its_own() {
        assert_eq!(alc_zone_top(1046), None, "FT-450D");
        assert_eq!(alc_zone_top(1027), None, "FT-450");
        assert_eq!(alc_zone_top(1051), None, "FTX-1");
        for model in [1035, 1049, 1042] {
            assert_eq!(
                alc_zone_top(model),
                Some(0.5),
                "model {model} keeps its half-scale zone"
            );
        }
    }

    /// Both radios' answers land on the radio's own bar, raw / 255: the FT-991A's `RM4` + three
    /// digits and the FT-710's three more `000`. Anything that is not that answer is no reading.
    #[test]
    fn an_rm4_answer_is_the_radios_own_bar_position() {
        for (raw, bar) in [
            (0u16, 0.0),
            (64, 64.0 / 255.0),
            (128, 128.0 / 255.0),
            (255, 1.0),
        ] {
            assert_eq!(
                alc_bar_from_rm4(&format!("RM4{raw:03};")),
                Some(bar),
                "FT-991A {raw}"
            );
            assert_eq!(
                alc_bar_from_rm4(&format!("RM4{raw:03}000;")),
                Some(bar),
                "FT-710 {raw}"
            );
        }
        for junk in [
            "?;",
            "",
            "RM4;",
            "RM412;",
            "RM41280;",
            "RM4256;",
            "RM4999000;",
            "RM5128;",
            "RM4 64;",
            "RM4064",
        ] {
            assert_eq!(alc_bar_from_rm4(junk), None, "{junk:?}");
        }
    }
}
