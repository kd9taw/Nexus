//! Phone's and CW's button of the band the radio is on, seen from the radio: what goes over CAT when
//! it is pressed. The radio is a stand-in for rigctld with a dial and a mode of its own, both of
//! which can be turned at it; no real radio and not the real Hamlib.
use super::*;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};

struct Scene {
    engine: Arc<Mutex<Engine>>,
    rig: Rig,
    state: RadioLoop,
    at: u32,
    sent: Arc<Mutex<Vec<String>>>,
    hz: Arc<AtomicU64>,
    mode: Arc<Mutex<String>>,
}

impl Scene {
    /// Nexus started on `section` with the radio already on `hz` in `mode`, as `run` seeds a launch.
    fn launch(class: &str, section: &str, hz: u64, mode: &str) -> Self {
        use std::io::{BufRead, BufReader, Write};
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let sent: Arc<Mutex<Vec<String>>> = Arc::default();
        let dial = Arc::new(AtomicU64::new(hz));
        let word = Arc::new(Mutex::new(mode.to_string()));
        let (log, d, m) = (sent.clone(), dial.clone(), word.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let mut out = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines() {
                    let Ok(line) = line else { break };
                    log.lock().unwrap().push(line.clone());
                    let mut p = line.split_whitespace();
                    let reply = match p.next() {
                        Some("M") => {
                            *m.lock().unwrap() = p.next().unwrap_or("USB").to_string();
                            "RPRT 0\n".to_string()
                        }
                        Some("F") => {
                            let v = p.next().and_then(|s| s.parse::<f64>().ok());
                            d.store(v.unwrap_or(0.0) as u64, SeqCst);
                            "RPRT 0\n".into()
                        }
                        Some("f") => format!("{}\n", d.load(SeqCst)),
                        Some("m") => format!("{}\n2400\n", m.lock().unwrap()),
                        _ => "RPRT 0\n".into(),
                    };
                    if out.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let mut e = Engine::new("W9XYZ", "EN61", 0);
        e.set_license_class(class);
        e.set_operating_mode(section, false);
        e.seed_rig_dial(hz);
        let engine = Arc::new(Mutex::new(e));
        let rig = Rig::rigctld(&addr);
        let mut state = loop_state_for(&engine);
        state.last_dial = hz;
        let mut s = Scene {
            engine,
            rig,
            state,
            at: 0,
            sent,
            hz: dial,
            mode: word,
        };
        s.secs(12);
        assert_eq!(
            s.engine.lock().unwrap().snapshot().radio.cat_ok,
            Some(true),
            "scene: the radio answers"
        );
        s.writes();
        s
    }
    fn secs(&mut self, n: u32) {
        run_loop_secs(&self.engine, &mut self.state, &mut self.rig, self.at, n);
        self.at += n;
    }
    fn knob(&mut self, hz: u64) {
        self.hz.store(hz, SeqCst);
        self.secs(8);
        assert_eq!(self.engine.lock().unwrap().settings().dial_hz(), hz);
    }
    /// Press `band`'s button in `section`: where the radio is after it, and what it was sent.
    fn press(&mut self, band: &str, section: &str) -> (u64, Vec<String>) {
        self.writes();
        self.engine.lock().unwrap().pick_band(band, Some(section));
        self.secs(6);
        (self.hz.load(SeqCst), self.writes())
    }
    /// The commands since the last call that set something at the radio: mode, dial, split, key.
    fn writes(&self) -> Vec<String> {
        let all = std::mem::take(&mut *self.sent.lock().unwrap());
        all.into_iter()
            .filter(|l| l.starts_with(['M', 'F', 'S', 'I', 'V', 'T']))
            .collect()
    }
}

const NOTHING: Vec<String> = Vec::new();

#[test]
fn after_a_start_the_band_in_use_sends_nothing_and_another_band_goes_there() {
    let mut s = Scene::launch("open", "phone", 3_765_000, "LSB");
    assert_eq!(s.press("80m", "phone"), (3_765_000, NOTHING));
    // The control: another band's button does reach the radio.
    let (hz, sent) = s.press("20m", "phone");
    assert_eq!(hz, 14_150_000);
    assert!(sent.iter().any(|l| l == "F 14150000"), "{sent:?}");
}

#[test]
fn on_a_frequency_the_license_class_may_not_use_the_band_in_use_sends_nothing() {
    let mut s = Scene::launch("general", "phone", 3_900_000, "LSB");
    for hz in [3_765_000, 3_720_000] {
        s.knob(hz);
        assert_eq!(s.press("80m", "phone"), (hz, NOTHING));
    }
}

#[test]
fn a_mode_picked_at_the_radio_and_a_split_stand_when_the_band_in_use_is_pressed() {
    let mut s = Scene::launch("open", "phone", 3_765_000, "LSB");
    *s.mode.lock().unwrap() = "AM".into();
    s.engine.lock().unwrap().request_split(Some(3.775));
    s.secs(12);
    assert_eq!(s.press("80m", "phone"), (3_765_000, NOTHING));
    assert_eq!(*s.mode.lock().unwrap(), "AM");
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), Some(3.775));
}

#[test]
fn cw_leaves_the_band_in_use_alone_too() {
    let mut s = Scene::launch("general", "cw", 7_030_000, "CW");
    s.knob(7_012_000);
    assert_eq!(s.press("40m", "cw"), (7_012_000, NOTHING));
}
