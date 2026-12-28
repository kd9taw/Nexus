//! Radio selection runs on the active connection owner, before local handoff.
//! The incoming connection stays claimed through preparation and installation;
//! failed preparation returns it to read-only monitoring, never a retune queue.
use super::*;
use crate::rig::remote::{Handoff, HandoffReadback, Position, RepeaterConfig, Retune};
use tempo_app::engine::remote_radio::RadioLevel;
use tempo_app::engine::remote_selection::{Configuration, Readback, Request};
use tempo_app::remote_control::{Reason, WritePermission};

// How many selections THIS thread's worker has refused because the FT8 a7 guard was held
// elsewhere. Tests only. The guard is the process-wide modem mutex, shared with every decode,
// encode and `a7_reset` in the process: 81 other tests in the tempo-audio test binary take it
// (traced 2026-09-17), and so does the `nexus-decode` worker thread, which no test-side lock
// can gate. So a case that means to exercise a SUCCESS cannot assume it wins that race. It
// reads this to tell that refusal from a real one and issues its gesture again, which is what
// an operator does. Per thread because the tests run the worker on their own thread: another
// test's refusal cannot be mistaken for this one's. The refusal itself is the subject of
// `selection_worker_refuses_a_held_modem_and_an_explicit_later_gesture_can_succeed`.
#[cfg(test)]
thread_local! {
    pub(crate) static MODEM_BUSY_REFUSALS: std::cell::Cell<usize> =
        const { std::cell::Cell::new(0) };
}

struct MonitorPause<'a> {
    flag: &'a std::sync::atomic::AtomicBool,
    prior: bool,
}
impl<'a> MonitorPause<'a> {
    fn new(flag: &'a std::sync::atomic::AtomicBool) -> Self {
        Self {
            flag,
            prior: flag.swap(true, std::sync::atomic::Ordering::Relaxed),
        }
    }
}
impl Drop for MonitorPause<'_> {
    fn drop(&mut self) {
        self.flag
            .store(self.prior, std::sync::atomic::Ordering::Relaxed);
    }
}

impl RadioLoop {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn apply_remote_selection<B: AudioBackend>(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        pool: &MonitorPool,
        rig: &mut Rig,
        backend: &mut B,
        last_active: &mut u32,
        pending: &std::sync::atomic::AtomicBool,
        mut open: impl FnMut(&Transport) -> (Rig, Option<CatDaemon>, Option<bool>),
        notify_host: impl FnOnce(),
    ) {
        let (request, configuration, serving) = {
            let mut eng = engine_lock(engine);
            let Some(request) = eng.take_remote_radio_selection() else {
                return;
            };
            let ready = request.configuration(&eng).and_then(|configuration| {
                let mut want = Transport::from_station(eng.settings(), eng.cat_share_port());
                self.apply_port_alias(&mut want);
                let now = now_unix_ms();
                if SHUTDOWN.load(std::sync::atomic::Ordering::Relaxed)
                    || self.tx_until_ms.is_some()
                    || self.tuning_keyed
                    || self.manual_ptt_applied
                    || rig.keyed
                    || self.cw_busy_until > now
                    || self.rtty_busy_until > now
                    || self.psk_busy_until > now
                {
                    return Err(Reason::StationBusy);
                }
                if self.handoff_deferred
                    || self.cat_hold_active
                    || want != self.applied
                    || self.remote_radio_id != Some(*last_active)
                    || eng.settings().active_radio != *last_active
                    || self
                        .remote_connection
                        .as_ref()
                        .and_then(|connection| eng.remote_radio_read(connection, Instant::now()))
                        .is_none()
                {
                    return Err(Reason::ContextChanged);
                }
                Ok(configuration)
            });
            match ready {
                // With where the CAT broker is serving, read under this lock, so the transports
                // below are built as the loop's own (#165).
                Ok(configuration) => (request, configuration, eng.cat_share_port()),
                Err(reason) => {
                    request.refuse(reason);
                    return;
                }
            }
        };
        let _pause = MonitorPause::new(pending);
        if request.retains_connection() {
            self.apply_remote_selection_return(
                engine,
                rig,
                backend,
                request,
                configuration,
                serving,
                notify_host,
            );
            return;
        }
        let want = Transport::from_station(request.settings(), serving);
        let target =
            match Position::new(request.settings().dial_hz(), &request.settings().rig_mode()) {
                Ok(position) => position,
                Err(reason) => {
                    request.refuse(reason);
                    return;
                }
            };
        let fm = matches!(target.mode(), "FM" | "PKTFM").then(|| {
            (
                request.settings().rptr_shift.clone(),
                request.settings().rptr_offset_hz(),
                request.settings().ctcss_tone_hz,
            )
        });
        let prepared = (|| {
            let (hz, mode) = request.expected();
            let outgoing = Position::new(hz, mode)?;
            self.selection_outgoing_read(engine, rig, &request, &outgoing)?;
            // With the broker's port, as the pool's own connections carry it (`monitor_want`), so
            // the opener never takes Nexus itself for the incoming radio.
            let monitor_transport = want.clone();
            let mut incoming = selection_connection::SelectionConnection::acquire(
                pool,
                engine,
                request.settings().active_radio,
                monitor_transport,
                request.permission(),
                &mut open,
            )?;
            let current = incoming.rig().remote_idle_position(request.permission())?;
            let mut retune = Retune::new(current.position().clone(), target.clone());
            if let Some(limit) = configuration.power_limit {
                retune = retune.with_power_limit(limit)?;
            }
            let repeater = fm
                .as_ref()
                .map(|(shift, offset, tone)| RepeaterConfig::new(shift, *offset, *tone))
                .transpose()?;
            let handoff = Handoff::new(
                retune,
                configuration.levels.clone(),
                configuration.agc,
                repeater,
            )?;
            // Revalidate native intent before physical cleanup. The native
            // owner handles VOX by flushing audio as well as releasing PTT.
            request.validate(&engine_lock(engine))?;
            request.permission().check(Instant::now())?;
            backend.flush_output();
            rig.remote_unkey_idle(outgoing.clone(), request.permission())?;
            self.selection_clear_keyers(rig, request.permission())?;
            // A selection is a switch: after it every stop Nexus has reaches the incoming radio,
            // so the radio being left is told to stop a voice memory it may be playing. After
            // its unkey and its CW flush, best-effort, like that flush.
            let _ = rig.remote_stop_voice_mem(request.permission());
            // Unkeyed, and it keys nothing more here: the outgoing radio lets go of its keying
            // port BEFORE the incoming radio's unkey opens one. They can be the same port (SO2R:
            // RTS for one radio, DTR for the other), and a port opens exclusively. If this
            // selection is refused, the outgoing radio's next key reopens its port.
            rig.release_ptt_port();
            incoming.rig().set_ptt_mode(ptt_mode_for(&want));
            incoming
                .rig()
                .remote_unkey_idle(current.position().clone(), request.permission())?;
            let readback = incoming
                .rig()
                .remote_handoff(handoff, request.permission())?;
            // Cold open and configuration may outlive the prior outgoing
            // sample. Refresh on its original token, never the incoming id.
            self.selection_outgoing_read(engine, rig, &request, &outgoing)?;
            Ok::<_, Reason>((incoming, readback))
        })();
        let (incoming, readback) = match prepared {
            Ok(prepared) => prepared,
            Err(reason) => {
                request.refuse(reason);
                return;
            }
        };
        // Keep the unadopted lease outside the closure. If commit refuses,
        // drop it only AFTER releasing the pool mutex it returns into.
        let mut incoming = Some(incoming);
        let mut connections = match pool.try_lock() {
            Ok(guard) => guard,
            Err(std::sync::TryLockError::Poisoned(error)) => error.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                request.refuse(Reason::StationBusy);
                return;
            }
        };
        let mut eng = engine_lock(engine);
        let Some(decoder) = tempo_app::engine::remote_selection::Ft8A7ResetGuard::try_acquire()
        else {
            #[cfg(test)]
            MODEM_BUSY_REFUSALS.with(|n| n.set(n.get() + 1));
            request.refuse(Reason::StationBusy);
            return;
        };
        let radio = request.settings().active_radio;
        let adopted = request.commit_with_install(
            &mut eng,
            Readback {
                radio,
                dial_hz: readback.radio().position().dial_hz(),
                mode: readback.radio().position().mode(),
                sampled_at: readback.radio().sampled_at(),
            },
            decoder,
            |eng| {
                self.rx_tap.retire_receive_audio();
                let (connection, claim) = incoming.take().expect("prepared connection").adopt();
                // An unkey episode is the outgoing radio's, and goes with it.
                self.let_go_of_unkey_episode(eng, rig, *last_active);
                connections.push(self.install_handoff_connection(
                    rig,
                    connection,
                    &want,
                    *last_active,
                ));
                *last_active = radio;
                // Handed over here, not by this tick's handoff: `step()` must not read the
                // settings' new radio as a switch the handoff has not seen.
                self.handed_over = Some(radio);
                self.adopt_selection_readback(eng, &configuration, &readback, fm);
                // Physical cleanup above already serviced these native handoff
                // aborts. Do not send another keyer flush on the incoming radio.
                let _ = eng.take_cw_abort();
                let _ = eng.take_rtty_abort();
                let _ = eng.take_psk_abort();
                let _ = eng.take_sstv_abort();
                // …and the outgoing radio was told to stop a voice memory above, which spends a
                // Stop TX's stop still pending: left, the end of the tick sends it to this radio.
                let _ = eng.take_voice_mem_halt();
                // The incoming radio's port is this loop's now and the outgoing connection is
                // in the pool: the lease's claim becomes the loop's, and the outgoing one goes.
                self.keep_port_claim(claim);
                self.release_port_claims_except(radio);
            },
        );
        drop(eng);
        drop(connections);
        drop(incoming);
        if adopted {
            notify_host();
        }
        // The normal next tick creates the incoming observation token BEFORE
        // its next read. Preparation readings are transaction evidence; they
        // must not be re-stamped as a newly started live-stream measurement.
    }

    /// Complete logical profile hops on the current physical owner. Only the
    /// final native target reaches CAT; intermediate profiles are banked by the
    /// shared Engine commit. Keep the actual capture and daemon resources alive.
    #[allow(clippy::too_many_arguments)]
    fn apply_remote_selection_return<B: AudioBackend>(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        backend: &mut B,
        request: Request,
        configuration: Configuration,
        serving: Option<u16>,
        notify_host: impl FnOnce(),
    ) {
        let prepared = (|| {
            let mut want = Transport::from_station(request.settings(), serving);
            self.apply_port_alias(&mut want);
            if want != self.applied {
                return Err(Reason::ContextChanged);
            }
            let (hz, mode) = request.expected();
            let outgoing = Position::new(hz, mode)?;
            self.selection_outgoing_read(engine, rig, &request, &outgoing)?;
            let target =
                Position::new(request.settings().dial_hz(), &request.settings().rig_mode())?;
            let mut retune = Retune::new(outgoing.clone(), target);
            if let Some(limit) = configuration.power_limit {
                retune = retune.with_power_limit(limit)?;
            }
            let handoff = Handoff::new(
                retune,
                configuration.levels.clone(),
                configuration.agc,
                None,
            )?;
            request.permission().check(Instant::now())?;
            backend.flush_output();
            rig.remote_unkey_idle(outgoing, request.permission())?;
            self.selection_clear_keyers(rig, request.permission())?;
            rig.remote_handoff(handoff, request.permission())
        })();
        let readback = match prepared {
            Ok(readback) => readback,
            Err(reason) => {
                request.refuse(reason);
                if request.uncertain() {
                    self.remote_retune_uncertain = true;
                }
                return;
            }
        };
        let mut eng = engine_lock(engine);
        // Refresh the original connection's idle evidence after I/O. Native
        // settings still describe the old workspace until commit succeeds.
        let read = self.remote_connection.as_ref().and_then(|connection| {
            eng.remote_radio_read(connection, readback.radio().sampled_at())
        });
        eng.remote_observe_cat(read.as_ref(), Some(true));
        eng.remote_observe_dial(read.as_ref(), Some(readback.radio().position().dial_hz()));
        eng.remote_observe_mode(read.as_ref(), Some(readback.radio().position().mode()));
        eng.remote_observe_ptt(read.as_ref(), Some(false));
        let Some(decoder) = tempo_app::engine::remote_selection::Ft8A7ResetGuard::try_acquire()
        else {
            #[cfg(test)]
            MODEM_BUSY_REFUSALS.with(|n| n.set(n.get() + 1));
            request.refuse(Reason::StationBusy);
            self.remote_retune_uncertain = true;
            return;
        };
        let radio = request.settings().active_radio;
        let adopted = request.commit_with_install(
            &mut eng,
            Readback {
                radio,
                dial_hz: readback.radio().position().dial_hz(),
                mode: readback.radio().position().mode(),
                sampled_at: readback.radio().sampled_at(),
            },
            decoder,
            |eng| {
                self.adopt_selection_readback(eng, &configuration, &readback, None);
                self.remote_connection = None;
                self.mode_giveup = None;
                self.mode_fail_count = 0;
                self.mode_saw_reject = false;
                self.dial_giveup = None;
                self.dial_fail_count = 0;
                self.last_rig_poll = now_unix_ms();
                self.last_freq_poll = self.last_rig_poll;
                let _ = eng.take_cw_abort();
                let _ = eng.take_rtty_abort();
                let _ = eng.take_psk_abort();
                let _ = eng.take_sstv_abort();
            },
        );
        self.remote_retune_uncertain = !adopted;
        drop(eng);
        if adopted {
            notify_host();
        }
    }

    fn selection_outgoing_read(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        request: &Request,
        expected: &Position,
    ) -> Result<(), Reason> {
        let read = self.remote_read(engine).ok_or(Reason::ContextChanged)?;
        let actual = rig.remote_idle_position_as(expected.mode(), request.permission())?;
        let mut eng = engine_lock(engine);
        eng.remote_observe_cat(Some(&read), Some(true));
        eng.remote_observe_dial(Some(&read), Some(actual.position().dial_hz()));
        eng.remote_observe_mode(Some(&read), Some(actual.position().mode()));
        eng.remote_observe_ptt(Some(&read), Some(false));
        if actual.position() != expected {
            return Err(Reason::ContextChanged);
        }
        request.validate(&eng)
    }

    fn selection_clear_keyers(
        &mut self,
        rig: &mut Rig,
        permission: &WritePermission,
    ) -> Result<(), Reason> {
        // Preserve native best-effort CAT Morse flushing: not every backend
        // implements it. Final idle readback is required independently.
        let _ = rig.remote_stop_morse(permission);
        permission.check(Instant::now())?;
        #[cfg(feature = "serial")]
        {
            if let Some((_, keyer)) = self.winkeyer.as_mut() {
                // The already-open keyer writes one Clear Buffer byte; there
                // is no intervening open/connect operation after this check.
                permission.begin_write(Instant::now())?;
                keyer.clear().map_err(|_| Reason::HardwareUnconfirmed)?;
            }
            permission.check(Instant::now())?;
            if let Some((_, _, keyer)) = self.serial_keyer.as_ref() {
                keyer.clear();
            }
            if let Some((_, _, keyer)) = self.rtty_keyer.as_ref() {
                keyer.clear();
            }
        }
        Ok(())
    }

    fn adopt_selection_readback(
        &mut self,
        engine: &mut Engine,
        configuration: &Configuration,
        readback: &HandoffReadback,
        fm: Option<(String, i64, f32)>,
    ) {
        self.last_dial = readback.radio().position().dial_hz();
        self.last_mode = readback.radio().position().mode().into();
        self.rig_asserted = true;
        self.remote_retune_uncertain = false;
        self.cat_ok = Some(true);
        self.last_fm = fm;
        for &(level, desired) in &configuration.levels {
            match level {
                RadioLevel::Power => {
                    self.last_rf_power = Some(desired);
                    engine.set_rf_power(desired);
                }
                RadioLevel::MicGain => self.last_mic_gain = Some(desired),
                RadioLevel::NoiseReduction => self.last_nr_level = Some(desired),
                RadioLevel::Compression => self.last_comp_level = Some(desired),
                RadioLevel::NotchFrequency => self.last_notch_freq_hz = Some(desired),
                RadioLevel::AfGain => self.last_af_gain = Some(desired),
                RadioLevel::RfGain => self.last_rf_gain = Some(desired),
                RadioLevel::Squelch => self.last_squelch = Some(desired),
            }
        }
        for &(level, actual) in readback.levels() {
            match level {
                RadioLevel::Power => engine.observe_rig_power(actual),
                RadioLevel::MicGain => engine.observe_rig_mic_gain(actual),
                RadioLevel::NoiseReduction => engine.observe_rig_nr_level(actual),
                RadioLevel::Compression => engine.observe_rig_comp_level(actual),
                RadioLevel::NotchFrequency => engine.observe_rig_notch_freq_hz(actual),
                RadioLevel::AfGain => engine.observe_rig_af_gain(actual),
                RadioLevel::RfGain => engine.observe_rig_rf_gain(actual),
                RadioLevel::Squelch => engine.observe_rig_squelch(actual),
            }
        }
        if let Some(power) = readback.radio().power() {
            if configuration.adopt_limited_power {
                self.last_rf_power = Some(power);
                engine.set_rf_power(power);
            }
            engine.observe_rig_power(power);
        }
        if let Some(agc) = configuration.agc {
            self.last_agc = Some(agc.name().into());
            let _ = engine.agc_to_command();
            engine.observe_rig_agc(agc.name().into());
        }
        engine.observe_rig_mode(self.last_mode.clone());
        engine.observe_rig_ptt(false);
    }
}
