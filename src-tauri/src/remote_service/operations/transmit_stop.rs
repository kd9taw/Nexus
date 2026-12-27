//! Stop admission stays independent of Engine, file writes and ordinary commands.
//! The mirror is updated only under Core; its own lock never contains I/O or
//! acquires Core/Engine. An admitted Stop retires the current transmit generation at once.
//!
//! STOP ANYTHING (operator decision 2026-09-14). Any browser holding station control may stop, and an
//! admitted Stop stops every transmission at the station, however it started (`stop_station`). A
//! browser without station control is refused and changes nothing.
//!
//! NEVER REFUSED FOR ITS AGE (operator ruling 2026-10-03: "Stop TX always stops whatever is
//! transmitting, even if it was pressed before the last halt"). The stop token is checked for its
//! shape, never against the current generation; see `stop_transmit`.
use super::*;

pub(super) struct Owner {
    boot: String,
    lease: String,
    session: String,
    device: String,
    until: Instant,
    epoch: u64,
    connection: u64,
    lease_epoch: u64,
    /// The LAN connection the lease was taken on, or `None` for the relay's.
    lan: Option<u64>,
}

impl Owner {
    /// This browser's lease RAN OUT, and everything else it was issued under still stands: the same
    /// station boot, connection, permission epoch and lease epoch, with the operator's station
    /// control grant still given to its device. Only then does it keep the stop token.
    ///
    /// A lease that was RELEASED, replaced by another browser, revoked or invalidated has not run
    /// out — `now` is still inside it, or one of the identities above has moved — so the owner is
    /// dropped exactly as before and the refusals for those cases are unchanged.
    fn outlived_its_lease(&self, c: &Core, now: Instant, lan_open: bool) -> bool {
        c.lease.is_none()
            && now >= self.until
            && c.boot.as_deref() == Some(self.boot.as_str())
            && c.control_grants.contains(&self.device)
            && self.epoch == c.epoch
            && match self.lan {
                None => self.connection == c.connection && self.lease_epoch == c.lease_epoch,
                // A LAN controller's connection is all of its road there is.
                Some(_) => lan_open,
            }
    }
}

impl Authority {
    /// A station-control revoke (#318). `reconcile` removes the grant, and ends the device's
    /// lease if it holds one, before any later request consumes Core.
    pub(super) fn revoke_grant_device(&self, device: &str) -> Result<(), &'static str> {
        {
            let mut pending = self
                .grant_revocations
                .lock()
                .map_err(|_| "authorityUnavailable")?;
            // This local-only queue is bounded independently of a blocked file.
            if pending.len() >= 64 && !pending.contains(device) {
                return Err("remoteBusy");
            }
            pending.insert(device.to_owned());
        }
        let owner = self.stop_owner.lock().map_err(|_| "authorityUnavailable")?;
        if owner.as_ref().is_some_and(|o| o.device == device) {
            // The controller's in-flight transmit permits end at once, as they do
            // when Core is free; the lease itself goes at the next reconcile.
            self.revoke_execution();
        }
        Ok(())
    }

    /// The browser that may stop right now, recomputed under Core.
    ///
    /// ⚠️ AN EXPIRED LEASE KEEPS ITS STOP TOKEN (operator ruling, 2026-09-15). `reconcile` drops the
    /// lease the moment it runs out, so without this the ruling below would be inert: the owner
    /// would be gone and the Stop refused `localPermissionRequired` instead of `leaseExpired`. The
    /// worst this allows is an unnecessary unkey of a station that was already transmitting, and
    /// that is a smaller harm than a keyed rig with a Stop button that reported a refusal. It
    /// keeps nothing else alive: presence is minted only under the LIVE lease (`presence_until`).
    pub(super) fn sync_stop_owner(&self, c: &Core, now: Instant) {
        // The lease's road, for the relay's departures, which cannot wait for Core.
        self.lan_lease.store(
            c.lease.as_ref().and_then(|l| l.lan).unwrap_or(0),
            Ordering::SeqCst,
        );
        let owner = c
            .lease
            .as_ref()
            // Station control alone: stopping is always the safe direction.
            .filter(|l| c.control_grants.contains(&l.device))
            .and_then(|l| {
                c.boot.as_ref().map(|boot| Owner {
                    boot: boot.clone(),
                    lease: l.id.clone(),
                    session: l.session.clone(),
                    device: l.device.clone(),
                    until: l.until,
                    epoch: c.epoch,
                    connection: c.connection,
                    lease_epoch: c.lease_epoch,
                    lan: l.lan,
                })
            });
        // No path holding this mutex waits for Core, Engine or an external resource.
        if let Ok(mut current) = self.stop_owner.lock() {
            if owner.is_none()
                && current.as_ref().is_some_and(|o| {
                    let open = o.lan.is_some_and(|id| self.lan_open(id));
                    o.outlived_its_lease(c, now, open)
                })
            {
                return;
            }
            *current = owner;
        }
    }

    /// Does this browser hold the station's stop token right now?
    ///
    /// `state` hands it the transmit epoch on the strength of this, a controller and an expired
    /// controller alike: the page sends a Stop only with a token the station issued it. The
    /// token's age is no reason to refuse that Stop (operator ruling, 2026-10-03; `stop_transmit`).
    pub(super) fn holds_stop_token(&self, session: &str, device: &str) -> bool {
        self.stop_owner.lock().is_ok_and(|o| {
            o.as_ref()
                .is_some_and(|o| o.session == session && o.device == device)
        })
    }

    pub fn stop_transmit(
        &self,
        connection: u64,
        session: &str,
        device: &str,
        request: &Request,
        // Deliberately unread: no clock gates a Stop any more (see the ruling below).
        _now: Instant,
    ) -> Result<(), &'static str> {
        let Request::StopTransmit {
            request_id,
            station_boot_id,
            lease_id,
            transmit_epoch,
        } = request
        else {
            return Err("invalidRequest");
        };
        if ![
            request_id.as_str(),
            station_boot_id,
            lease_id,
            session,
            device,
        ]
        .into_iter()
        .all(identifier)
            || transmit_epoch.len() != 16
            || !transmit_epoch
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("invalidRequest");
        }
        let owner = self.stop_owner.lock().map_err(|_| "authorityUnavailable")?;
        let owner = owner.as_ref().ok_or("localPermissionRequired")?;
        let current = match owner.lan {
            None => {
                owner.connection == connection
                    && connection == self.connection.load(Ordering::SeqCst)
                    && owner.lease_epoch == self.lease_epoch.load(Ordering::SeqCst)
            }
            // A LAN controller stops on its own connection, by either of its roads, while that
            // connection is open; nothing on the relay's road moves it.
            Some(lan) => lan == connection && self.lan_open(lan),
        };
        if !current || owner.epoch != self.epoch.load(Ordering::SeqCst) {
            return Err("staleConnection");
        }
        if owner.boot != *station_boot_id {
            return Err("staleStation");
        }
        if owner.session != session || owner.device != device || owner.lease != *lease_id {
            return Err("notController");
        }
        // ⛔ No lease-expiry check, and that is the point (operator ruling, 2026-09-15). A browser
        // that held station control still stops after its lease runs out: an unnecessary unkey is a
        // smaller harm than a keyed rig and a button that reported a refusal. It cannot start
        // anything — every arming path needs the live lease this browser no longer has.
        //
        // ⛔ AND NO CHECK ON THE TOKEN'S AGE (operator ruling, 2026-10-03). The token is the
        // transmit generation this browser was last shown, and every halt at the station moves
        // it (`Engine::halt_tx` retires remote transmit too): an Esc over the picture, a band
        // change, the SWR cutoff, a Stop or a logger's HaltTx at the shack. Refusing an older one
        // (`staleContext`, the 2026-09-15 rule) refused a fresh Stop for something the operator
        // never did, and a transmission started in the second before the page re-read its token
        // survived the press. So the age is never a reason to refuse: a late Stop from this
        // browser, a duplicated frame included, stops whatever is on the air when it lands, the
        // smaller harm again. WHO may stop is everything above, unchanged.
        //
        // It still retires the CURRENT generation, here, before the engine is free, so an arming
        // gesture held under it dies with the Stop: arming needs the generation shown next.
        self.transmit.revoke();
        // This accepts the Stop, not a claim that RF has stopped: `stop_station` raises the
        // engine's stop, and the native radio loop performs the already-tested flush/unkey.
        Ok(())
    }
}

/// Stop anything (operator decision 2026-09-14): what an admitted browser Stop does at the station.
///
/// It runs every stop verb the desktop's own stop controls run, under one Engine lock:
///   · Operate and JS8 Stop TX, and the Phone and SSTV header Stop TX → `halt_tx`
///   · CW Stop TX (and Esc) → `stop_cw` + `halt_tx`
///   · RTTY Stop TX → `rtty_stop` + `halt_tx`; PSK Stop TX → `psk_stop` + `halt_tx`
///   · JTTY's dock Esc/Stop → `jtty_stop`; its Stop TX → `halt_tx`
///   · SSTV's send-bar Stop → `sstv_stop`; the Phone voice keyer's ■ Stop → `stop_voice`
///
/// The station does not know which cockpit the browser is showing, so it runs the union, `halt_tx`
/// last as every combined local stop does. Each verb only clears queues and raises one-shot aborts
/// the radio loop turns into a flush and an unkey; none arms, keys or re-enables anything, and
/// `halt_tx` leaves the TX-enable latch off exactly as a local Stop TX does. The shack's own Stop
/// controls are untouched.
///
/// ⭐ **AND IT ENDS AN ACTIVE SATELLITE TRACK** (`disarm_track` — the rail Stop's own
/// verb: disarm, hand the dial back, halt the mast). This is the ONE place the browser's Stop does
/// more than the desktop's Stop TX does, and it is deliberate. At the shack those are two
/// controls, a metre apart, and the operator picks; a browser has one Stop, and a satellite track
/// is the app's only standing instruction to keep MOVING the radio and the mast by itself. A Stop
/// that left it running would leave the station steering after the operator said stop, which is
/// the failure the rule against moving the radio unattended exists to prevent. Ending it is also
/// the safe direction in the sense every other verb here is: it releases the dial, it commands no
/// new position, and it arms nothing.
///
/// It ends ANY live track, not only one this browser armed. A browser holding station control is
/// the operator, and a Stop that silently declined to stop what is in front of them — because the
/// pass happened to be armed at the shack — would be the worse surprise of the two.
///
/// The acceptance never waits for Engine. When Engine is held (a radio-loop tick, another command),
/// the stop runs on its own thread as soon as Engine is free: the same wait a Stop TX press at the
/// shack has. A poisoned Engine is still stopped.
///
/// ⚠️ **ONE ENGINE ACQUISITION, NOT TWO.** The satellite disarm briefly ran on a thread of its own,
/// which made the Stop contend with itself: the disarm's blocking lock and the ordinary-command
/// path's `try_lock` raced, and the browser's very next request after pressing Stop was refused
/// `stationBusy` by the Stop that preceded it (four times in five, measured). A Stop is never
/// refused that way — its admission touches no Engine — but the request behind it was. Every verb
/// therefore rides the single guard below, and only the mast halt (a blocking socket write, with no
/// Engine in it) is allowed a thread.
pub(super) fn stop_station(engine: &crate::SharedEngine) {
    // ⛔ COUNTED BEFORE THE ENGINE IS ASKED FOR, as the desktop's Stop TX is: the radio loop holds
    // the engine through an over's key-time split writes and reads this count between them and
    // just before the key, so the Stop keys nothing instead of waiting out the writes
    // (`tempo_app::engine::StopTx`).
    tempo_app::engine::press_station_stop_tx();
    match tempo_app::engine::engine_try_lock(engine) {
        Ok(mut e) => {
            let halt = stop_pressed(&mut e);
            drop(e);
            halt_off_thread(halt);
        }
        Err(std::sync::TryLockError::Poisoned(poisoned)) => {
            let mut e = poisoned.into_inner();
            let halt = stop_pressed(&mut e);
            drop(e);
            halt_off_thread(halt);
        }
        Err(std::sync::TryLockError::WouldBlock) => {
            let theirs = engine.clone();
            let waits = std::thread::Builder::new()
                .name("remote-stop".into())
                .spawn(move || {
                    let halt = stop_once_free(&theirs);
                    // Already off the accepting thread; the mast halt needs no second one.
                    #[cfg(feature = "radio")]
                    if let Some(mast) = halt {
                        halt_mast(mast);
                    }
                    #[cfg(not(feature = "radio"))]
                    let _ = halt;
                });
            // ⛔ The Stop is counted, and a counted stop keeps every key off until its halt has run:
            // with no thread to wait on, this one waits.
            if waits.is_err() {
                halt_off_thread(stop_once_free(engine));
            }
        }
    }
}

/// [`stop_pressed`] as soon as the Engine is free, a poisoned one included.
fn stop_once_free(engine: &crate::SharedEngine) -> Option<MastHalt> {
    stop_pressed(
        &mut tempo_app::engine::engine_lock_result(engine)
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    )
}

/// [`stop`] for a Stop somebody pressed, on either road: that one also unkeys a radio Nexus did not
/// key (`Engine::note_stop_tx_pressed`).
fn stop_pressed(e: &mut tempo_app::engine::Engine) -> Option<MastHalt> {
    let halt = stop(e);
    e.note_stop_tx_pressed();
    halt
}

/// Every stop verb under the one guard, returning the mast halt the caller runs once the guard is
/// gone. The satellite disarm goes first so `halt_tx` stays last, as it is in every combined local
/// stop.
pub(super) fn stop(e: &mut tempo_app::engine::Engine) -> Option<MastHalt> {
    halting(e, verbs)
}

/// `verbs`, then `halt_tx`. ⛔ A VERB THAT PANICS NEVER KEEPS THE HALT FROM RUNNING: the Stop was
/// counted before it asked for the Engine, and until its halt has run it keeps every key off
/// (`tempo_app::engine::StopTx`), so a halt never reached left the over on the air and refused each
/// press after it with nothing said.
fn halting(e: &mut tempo_app::engine::Engine, verbs: Verbs) -> Option<MastHalt> {
    tempo_core::applog::info(
        "tx",
        "remote Stop TX: stopping every transmission at the station",
    );
    let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| verbs(e)));
    e.halt_tx();
    ran.unwrap_or_else(|_| {
        tempo_core::applog::warn(
            "remote",
            "a stop verb panicked in a remote Stop TX; transmit was halted all the same",
        );
        None
    })
}

/// A mast to be halted: the rotctld's address, and the External rotctld address in Settings, empty
/// with Nexus's own. The second only words the message when nobody answers (`crate::rotator_error`).
pub(super) type MastHalt = (String, String);

/// What a Stop runs ahead of `halt_tx`, returning the mast halt.
type Verbs = fn(&mut tempo_app::engine::Engine) -> Option<MastHalt>;

/// Every stop verb but `halt_tx`, which [`halting`] runs last.
fn verbs(e: &mut tempo_app::engine::Engine) -> Option<MastHalt> {
    #[cfg(feature = "radio")]
    let halt = disarm_track(e);
    #[cfg(not(feature = "radio"))]
    let halt = None;
    e.stop_cw();
    e.rtty_stop();
    e.psk_stop();
    e.jtty_stop();
    e.sstv_stop();
    e.stop_voice();
    halt
}

/// Disarm the desktop's satellite track under the guard Stop already holds, returning the mast halt
/// for the caller to run once it has let the lock go.
#[cfg(feature = "radio")]
fn disarm_track(eng: &mut tempo_app::engine::Engine) -> Option<MastHalt> {
    let addr = crate::disarm_sat_track_locked(eng)?;
    Some((addr, eng.settings().rotator_host.clone()))
}

/// The mast halt on its own: a blocking socket write, with nothing of Engine left in it.
///
/// ⭐ The browser had its acceptance before this ran, so a halt the rotator did not take is said on
/// the station's own screen, which is what the browser sees, in the Connections log, and on a
/// second computer. The antenna may still be turning, and nobody there would know.
#[cfg(feature = "radio")]
fn halt_mast((addr, external): MastHalt) {
    if let Err(e) = tempo_audio::rotator::stop(&addr) {
        let why = crate::rotator_error(e, &external);
        crate::conn_log(
            "Rotator",
            "error",
            format!("a stop from Nexus Remote did not reach the rotator: {why}"),
        );
        crate::alert::raise("rotatorStop", serde_json::json!({ "why": why }));
    }
}

/// A blocking socket write, so the thread that owes the browser its acceptance never runs it. A
/// thread that cannot be spawned runs it here instead — a Stop that quietly declined to halt the
/// mast is not an option.
pub(super) fn halt_off_thread(mast: Option<MastHalt>) {
    #[cfg(feature = "radio")]
    if let Some(mast) = mast {
        let owned = mast.clone();
        if std::thread::Builder::new()
            .name("remote-stop-rotator".into())
            .spawn(move || halt_mast(owned))
            .is_err()
        {
            halt_mast(mast);
        }
    }
    #[cfg(not(feature = "radio"))]
    let _ = mast;
}

/// What a Stop on Stop's second road does at the station (`lan::stop_road`): exactly what an
/// admitted browser Stop does, without the road's thread waiting for anything or naming the
/// Engine. Its admission is the road's (a datagram that verified, from a computer still paired),
/// and it asks nothing here.
///
/// - **At once, on the road's thread:** the current transmit generation is retired, as
///   [`Authority::stop_transmit`] retires it, so an arming gesture held under it dies with the Stop.
///   An atomic step: no lock. Then the Stop is counted on the lock-free Stop TX, as
///   [`stop_station`] counts it: an over whose key-time writes hold the Engine keys nothing. The
///   count's own lock is never the Engine's and is held only to clone a handle.
/// - **As soon as the Engine is free, on a thread of its own:** every stop verb
///   ([`stop_station`]'s), under one guard. The road's thread only raises a flag and wakes it, so a
///   radio loop or a command holding the Engine never holds the road; the wait is the one a Stop TX
///   press at the shack has.
///
/// Stops that land while that thread waits for the Engine are one stop, run once it is free, after
/// all of them have landed: it stops whatever is on the air then, as each of them would. One that
/// lands while it runs is run again after. However many datagrams a computer sends, there is one
/// thread, never one per Stop. A verb that panics ends neither the thread nor the Stops after it:
/// each later Stop is acknowledged, so each still runs every verb.
pub(crate) struct RoadStop {
    authority: std::sync::Arc<Authority>,
    signal: std::sync::Arc<RoadSignal>,
    stopper: std::thread::Thread,
}

/// The name of [`RoadStop`]'s thread.
const STOPPER_THREAD: &str = "nexus-remote-road-stopper";

/// Whether this thread is [`RoadStop`]'s, the one that runs every later Stop's verbs on Stop's
/// second road. TX SAFETY: the panic hook must not hold it on anything slow, such as waiting for a
/// log to reach the disk (`a_panic_here_may_wait_for_the_disk`).
pub(crate) fn on_the_road_stopper() -> bool {
    std::thread::current().name() == Some(STOPPER_THREAD)
}

#[derive(Default)]
struct RoadSignal {
    wanted: std::sync::atomic::AtomicBool,
    gone: std::sync::atomic::AtomicBool,
}

impl RoadStop {
    /// The Stop path for `engine`, with its thread. `None` if the thread would not start: the road
    /// then runs without a Stop of its own, and Stop has the command link alone.
    pub(crate) fn new(
        authority: std::sync::Arc<Authority>,
        engine: crate::SharedEngine,
    ) -> Option<Self> {
        Self::running(authority, engine, verbs)
    }

    /// [`RoadStop::new`], with `verbs` run in place of the stop verbs, ahead of `halt_tx`: a test's
    /// stand-in for a verb that fails.
    #[cfg(test)]
    pub(crate) fn with_verbs(
        authority: std::sync::Arc<Authority>,
        engine: crate::SharedEngine,
        verbs: Verbs,
    ) -> Option<Self> {
        Self::running(authority, engine, verbs)
    }

    fn running(
        authority: std::sync::Arc<Authority>,
        engine: crate::SharedEngine,
        verbs: Verbs,
    ) -> Option<Self> {
        let signal = std::sync::Arc::new(RoadSignal::default());
        let theirs = signal.clone();
        let stopper = std::thread::Builder::new()
            .name(STOPPER_THREAD.into())
            .spawn(move || {
                loop {
                    // ⛔ Asked before `wanted`, and heeded only once nothing is wanted: a Stop raised
                    // just before the road closed is counted, so it is carried out. None can be
                    // raised once the road is gone.
                    let gone = theirs.gone.load(Ordering::SeqCst);
                    if theirs.wanted.swap(false, Ordering::SeqCst) {
                        // ⛔ Caught, as the command link's runner catches a command's: the thread
                        // lives on, and the Engine's guard goes before the mast is halted.
                        let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            let mut e = tempo_app::engine::engine_lock_result(&engine)
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            let halt = halting(&mut e, verbs);
                            e.note_stop_tx_pressed();
                            halt
                        }));
                        match ran {
                            Ok(halt) => halt_off_thread(halt),
                            Err(_) => tempo_core::applog::warn(
                                "remote",
                                "the halt panicked on Stop's second road; the next Stop runs it \
                                 again",
                            ),
                        }
                        continue;
                    }
                    if gone {
                        break;
                    }
                    std::thread::park();
                }
            })
            .ok()?;
        Some(Self {
            authority,
            signal,
            stopper: stopper.thread().clone(),
        })
    }

    /// Stop everything at the station: the generation and the Stop TX count now, the verbs as soon
    /// as the Engine is free. Returns at once.
    pub(crate) fn stop(&self) {
        self.authority.transmit.revoke();
        // ⛔ COUNTED BEFORE THE ENGINE IS ASKED FOR, as in `stop_station`: the radio loop may hold
        // it through an over's key-time writes, and reads this count between them and just before
        // the key.
        tempo_app::engine::press_station_stop_tx();
        self.signal.wanted.store(true, Ordering::SeqCst);
        self.stopper.unpark();
    }
}

impl Drop for RoadStop {
    fn drop(&mut self) {
        self.signal.gone.store(true, Ordering::SeqCst);
        self.stopper.unpark();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize};
    use std::time::{Duration, Instant};

    /// ⛔ A REMOTE STOP IS COUNTED BEFORE IT WAITS FOR THE ENGINE. The radio loop holds the engine
    /// through an over's key-time split writes, seconds on a slow radio, and reads the lock-free
    /// Stop TX count between them and just before the key (`tempo_app::engine::StopTx`). A Remote
    /// Stop that only waited for the lock landed after the key. Here the engine is held, as by
    /// that tick, and the Stop is accepted: the count has moved before the lock is free.
    #[test]
    fn a_remote_stop_counts_on_the_lock_free_stop_before_it_waits_for_the_engine() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
            tempo_app::engine::Engine::new("KD9TAW", "EN52", 0),
        ));
        let stop = tempo_app::engine::engine_lock(&engine).stop_tx_handle();
        tempo_app::engine::register_station_stop_tx(stop.clone());
        let before = stop.presses();
        let held = tempo_app::engine::engine_lock(&engine); // the radio loop's tick
        stop_station(&engine);
        assert!(
            stop.presses() > before,
            "the Remote Stop waited for the engine before the radio loop could see it"
        );
        drop(held);
        // Its verbs run on a thread of their own: not past this test, onto another one's track.
        let waiting = Instant::now();
        while !tempo_app::engine::engine_lock(&engine).take_stop_tx_pressed() {
            assert!(waiting.elapsed() < LOST, "the Stop never ran");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Remote's Stop is a press of Stop TX on both roads, so it also unkeys a radio Nexus did not
    /// key. The same verbs run when another computer takes the station over, which nobody pressed.
    #[test]
    fn a_remote_stop_is_a_press_on_both_roads_and_a_takeover_is_none() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
            tempo_app::engine::Engine::new("W9XYZ", "EN52", 0),
        ));
        let pressed = || tempo_app::engine::engine_lock(&engine).take_stop_tx_pressed();
        let _ = stop(&mut tempo_app::engine::engine_lock(&engine));
        assert!(!pressed(), "a takeover");
        stop_station(&engine);
        assert!(pressed(), "the command link");
        let road =
            RoadStop::new(std::sync::Arc::new(Authority::default()), engine.clone()).unwrap();
        road.stop();
        let waiting = Instant::now();
        while !pressed() {
            assert!(waiting.elapsed() < LOST, "the second road");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Remote's Stop TX halts the mast, and ends a hand move somebody at the station has just asked
    /// for: the mast does not start once the browser was told that everything is stopped.
    #[cfg(feature = "radio")]
    #[test]
    fn a_remote_stop_ends_a_hand_move_that_waits_for_the_rotator() {
        use crate::hand_move_stop_tests::{mast, turn};
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        for during in ["S", "\\dump_state", "p"] {
            for busy in [false, true] {
                let m = mast(during, move |engine| {
                    // The radio loop has the Engine: the Stop waits for it on its own thread.
                    let held = busy.then(|| tempo_app::engine::engine_lock(engine));
                    stop_station(engine);
                    drop(held);
                    // Its halt is on a thread of its own. The question is answered after it.
                    std::thread::sleep(Duration::from_millis(300));
                });
                let e = turn(&m.engine, "bearing").expect_err("stopped");
                assert!(e.contains("was stopped"), "{e}");
                assert!(!m.turned(), "during {during}: {:?}", m.sent());
                // CONTROL: the next press goes.
                turn(&m.engine, "bearing").expect("RPRT 0");
                assert!(m.turned());
            }
        }
    }

    /// ⭐ A Stop TX on Nexus Remote whose halt the rotator did not take is said, on both roads and
    /// with the Engine busy. The Stop itself waits for none of it.
    #[cfg(feature = "radio")]
    #[test]
    fn a_remote_stop_the_rotator_did_not_take_is_said() {
        static SAID: std::sync::Mutex<Vec<(&str, String)>> = std::sync::Mutex::new(Vec::new());
        crate::alert::set_teller(|raised| {
            SAID.lock()
                .unwrap()
                .push((raised.kind, raised.alert["why"].to_string()));
        });
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        for road in ["link", "link, busy", "second road"] {
            // A rotctld whose rotator refuses the STOP, with a code no other test's gives.
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = l.local_addr().unwrap().to_string();
            std::thread::spawn(move || {
                use std::io::{BufRead, Write};
                for s in l.incoming() {
                    let mut s = s.unwrap();
                    let _ = std::io::BufReader::new(&s).read_line(&mut String::new());
                    let _ = s.write_all(b"RPRT -77\n");
                }
            });
            let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
                tempo_app::engine::Engine::with_settings(tempo_app::settings::Settings {
                    rotator_host: addr.clone(),
                    ..Default::default()
                }),
            ));
            let before = SAID.lock().unwrap().len();
            if road == "second road" {
                RoadStop::new(std::sync::Arc::new(Authority::default()), engine.clone())
                    .unwrap()
                    .stop();
            } else {
                let held = (road == "link, busy").then(|| tempo_app::engine::engine_lock(&engine));
                stop_station(&engine);
                drop(held);
            }
            let waiting = Instant::now();
            loop {
                let said = SAID.lock().unwrap()[before..].to_vec();
                if let Some((kind, _)) = said.iter().find(|(_, why)| why.contains("RPRT -77")) {
                    assert_eq!(*kind, "rotatorStop", "{road}");
                    break;
                }
                assert!(waiting.elapsed() < LOST, "{road}: nothing was said");
                std::thread::sleep(Duration::from_millis(5));
            }
        }

        // Away for a moment: the error, and then that the rotator has taken the STOP after all.
        crate::alert::tell_late_rotator_stops();
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            use std::io::{BufRead, Write};
            for (nth, s) in l.incoming().enumerate() {
                let mut s = s.unwrap();
                let _ = std::io::BufReader::new(&s).read_line(&mut String::new());
                // A dropped connection is made once more, so the first S is two of them.
                if nth >= 2 {
                    let _ = s.write_all(b"RPRT 0\n");
                }
            }
        });
        let before = SAID.lock().unwrap().len();
        halt_mast((addr.clone(), addr));
        let waiting = Instant::now();
        loop {
            let said: Vec<_> = SAID.lock().unwrap()[before..]
                .iter()
                .map(|(kind, _)| *kind)
                .collect();
            if said.contains(&"rotatorStopped") {
                assert_eq!(said[0], "rotatorStop", "first that it was not taken");
                break;
            }
            assert!(waiting.elapsed() < LOST, "the error stays the last word");
            std::thread::sleep(Duration::from_millis(5));
        }

        // Nexus's own rotctld, away: said as the shack's own STOP says it, by the controller and
        // not by an address nobody typed.
        let port = crate::hand_move_stop_tests::nobodys_port();
        let own = tempo_app::settings::Settings {
            rotator_model: 603,
            radios: vec![tempo_app::settings::RadioProfile {
                rotctld_port: port,
                ..Default::default()
            }],
            ..Default::default()
        };
        let addr = crate::effective_rotator_addr(&own).unwrap();
        assert_eq!(addr, format!("127.0.0.1:{port}"));
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
            tempo_app::engine::Engine::with_settings(own),
        ));
        let before = SAID.lock().unwrap().len();
        stop_station(&engine);
        let waiting = Instant::now();
        loop {
            let said = SAID.lock().unwrap()[before..].to_vec();
            assert!(!said.iter().any(|(_, why)| why.contains(&addr)), "{said:?}");
            if said.iter().any(|(_, why)| why.contains("isn't answering")) {
                break;
            }
            assert!(
                waiting.elapsed() < LOST,
                "its own rotctld: nothing was said"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Remote's Stop that finds the Engine busy and waits for it is a press as well.
    #[test]
    fn a_remote_stop_that_waits_for_the_engine_is_a_press_too() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
            tempo_app::engine::Engine::new("W9XYZ", "EN52", 0),
        ));
        let held = tempo_app::engine::engine_lock(&engine);
        stop_station(&engine);
        drop(held);
        let waiting = Instant::now();
        while !tempo_app::engine::engine_lock(&engine).take_stop_tx_pressed() {
            assert!(waiting.elapsed() < LOST, "no press");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// How many times [`fails_first`] ran.
    static RAN: AtomicUsize = AtomicUsize::new(0);
    /// The test has pressed its second Stop. The first run waits for it before it panics, so that
    /// Stop lands while the verbs it follows are still running.
    static SECOND_PRESSED: AtomicBool = AtomicBool::new(false);

    /// How long a Stop may take to run its verbs before this test calls it lost. It tells a lost
    /// Stop, which never runs, from a late one; it times nothing. A panic's unwind reads pages of
    /// this large debug binary that nothing else touched (3 to 4 major faults on the stopper,
    /// measured), so on a box short of page cache and disk the stopper waits for the disk: it was
    /// more than 2 s late twice beside the whole suite on a loaded box, and was never lost. How
    /// fast a Stop unkeys is the road's own tests' to prove (`lan/tests/stop_road/unkey.rs`).
    const LOST: Duration = Duration::from_secs(60);

    /// The stop verbs as this test stands them in: the first run panics, as a verb that met
    /// something it could not handle would, and every run is counted.
    fn fails_first(_: &mut tempo_app::engine::Engine) -> Option<MastHalt> {
        if RAN.fetch_add(1, Ordering::SeqCst) == 0 {
            let waiting = Instant::now();
            while !SECOND_PRESSED.load(Ordering::SeqCst) && waiting.elapsed() < LOST {
                std::thread::sleep(Duration::from_millis(1));
            }
            panic!("a stop verb that fails");
        }
        None
    }

    /// How long the verbs took to have run `runs` times, or `None` if they had not within [`LOST`].
    fn ran(runs: usize) -> Option<Duration> {
        let waiting = Instant::now();
        while waiting.elapsed() < LOST {
            if RAN.load(Ordering::SeqCst) >= runs {
                return Some(waiting.elapsed());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        None
    }

    /// ⛔ A stop verb that panics never ends the road's stopper, and loses no Stop: every later Stop
    /// on the road still runs the verbs. The first Stop's verbs panic (the test's stand-in). The
    /// second Stop lands while those verbs are still running, before they panic, and runs them
    /// again after. The third, a moment later, lands on a stopper that went back to waiting, and
    /// runs them too. CONTROL: the first Stop's verbs ran, and each Stop retired the transmit
    /// generation at once, whatever its verbs then did.
    #[test]
    fn a_stop_verb_that_panics_never_ends_the_roads_stopper() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        let authority = std::sync::Arc::new(Authority::default());
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
            tempo_app::engine::Engine::new("W9XYZ", "EN52", 0),
        ));
        let road = RoadStop::with_verbs(authority.clone(), engine, fails_first).unwrap();
        let before = authority.transmit_revocation().generation();
        road.stop();
        assert!(ran(1).is_some(), "CONTROL: the first Stop's verbs ran");
        road.stop();
        SECOND_PRESSED.store(true, Ordering::SeqCst);
        let second = ran(2);
        std::thread::sleep(Duration::from_millis(50));
        road.stop();
        let third = ran(3);
        eprintln!(
            "measured: the verbs ran {second:?} after the second Stop, {third:?} after the third"
        );
        assert_eq!(
            authority.transmit_revocation().generation(),
            before + 3,
            "CONTROL: each Stop retired the generation"
        );
        let runs = RAN.load(Ordering::SeqCst);
        assert!(
            second.is_some(),
            "the Stop that landed while a verb panicked ran no verb in {LOST:?}: {runs} runs"
        );
        assert!(
            third.is_some(),
            "the Stop after the panic ran no verb in {LOST:?}: {runs} runs"
        );
    }

    /// An engine with transmit armed, and a way to see that a stop's halt has run: TX is off.
    fn armed() -> crate::SharedEngine {
        let mut e = tempo_app::engine::Engine::new("W9XYZ", "EN52", 0);
        e.set_tx_enabled(true);
        assert!(e.tx_enabled(), "premise: armed");
        std::sync::Arc::new(std::sync::Mutex::new(e))
    }

    /// Whether the halt ran within `within`.
    fn halted(engine: &crate::SharedEngine, within: Duration) -> bool {
        let waiting = Instant::now();
        while waiting.elapsed() < within {
            if !tempo_app::engine::engine_lock(engine).tx_enabled() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        false
    }

    /// ⛔ A STOP RAISED JUST BEFORE THE ROAD CLOSES IS STILL CARRIED OUT. It is counted at once, and
    /// a counted stop keeps every key off until its halt has run, so one that never ran refused
    /// each press after it with nothing said. The Remote listener closes right behind the Stop.
    #[test]
    fn a_stop_raised_just_before_the_road_closes_still_halts() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        for round in 0..200 {
            let engine = armed();
            let road = RoadStop::new(std::sync::Arc::default(), engine.clone()).unwrap();
            road.stop();
            drop(road);
            assert!(halted(&engine, LOST), "round {round}: the Stop was lost");
        }
        // CONTROL: closing the road is no Stop.
        let engine = armed();
        drop(RoadStop::new(std::sync::Arc::default(), engine.clone()).unwrap());
        assert!(!halted(&engine, Duration::from_millis(200)));
    }

    /// ⛔ A VERB THAT PANICS NEVER KEEPS THE HALT FROM RUNNING: one Stop, whose verbs all panic,
    /// still halts.
    #[test]
    fn a_stop_verb_that_panics_still_halts() {
        let _alone = crate::sat_track_alone(); // a Stop disarms the satellite track
        let engine = armed();
        let road = RoadStop::with_verbs(std::sync::Arc::default(), engine.clone(), |_| {
            panic!("a stop verb that fails")
        })
        .unwrap();
        road.stop();
        assert!(halted(&engine, LOST), "the Stop never halted");
    }
}
