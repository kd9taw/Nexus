//! Tempo chat between real engines over simulated audio, nothing lost: each line stands whole in
//! the chat of the station that sent it, whoever else is on the air. The radio's own timing is
//! kept: an over sent in one slot is decoded after the next slot's over was decided, and a
//! station hears nothing while it sends.

use tempo_app::dto::Tier;
use tempo_app::engine::{Engine, TxWaveform};
use tempo_app::settings::Settings;
use tempo_core::channel::{snr_to_scale, Awgn};

/// K2DEF, whose screen these tests read.
const ME: usize = 0;

struct Station {
    call: &'static str,
    engine: Engine,
    /// The over sent in the slot before this one.
    out: Option<Vec<f32>>,
    sent: Vec<String>,
}

struct Air {
    stations: Vec<Station>,
    slot: u64,
    noise: Awgn,
}

impl Air {
    /// K2DEF on the odd period; the others, each at a tone of its own, on the even one. Everybody
    /// has heard everybody.
    fn new(others: &[(&'static str, &str, f32)]) -> Self {
        let me = [("K2DEF", "FN31", 2300.0)];
        let stations = me.iter().chain(others).map(|&(call, grid, tone)| {
            let mut engine = Engine::with_settings(Settings {
                mycall: call.into(),
                mygrid: grid.into(),
                ..Settings::default()
            });
            engine.set_area("msg");
            engine.set_tier(Tier::TempoFast);
            engine.set_tx_offset(tone);
            Station {
                call,
                engine,
                out: None,
                sent: Vec::new(),
            }
        });
        let mut air = Air {
            stations: stations.collect(),
            slot: 1000,
            noise: Awgn::new(7),
        };
        for i in 0..air.stations.len() {
            let _ = air.stations[i].engine.call_cq(None);
            air.run(3);
        }
        air.run(2);
        for (i, s) in air.stations.iter_mut().enumerate() {
            s.engine.set_tx_even(i != ME);
            s.sent.clear();
        }
        air
    }

    fn run(&mut self, slots: u64) {
        for _ in 0..slots {
            let slot = self.slot;
            let mut now = Vec::new();
            for s in &mut self.stations {
                now.push(s.engine.plan_tx(slot).and_then(|plan| {
                    if let TxWaveform::Fast { text, .. } = &plan.waveform {
                        s.sent.push(text.clone());
                    }
                    let wave = plan.waveform.build();
                    s.engine.commit_tx(&plan, wave, slot).into_iter().next()
                }));
            }
            for i in 0..self.stations.len() {
                let n = self.stations[i].engine.active_capture_samples();
                let mut heard: Vec<f32> = (0..n).map(|_| self.noise.sample()).collect();
                if self.stations[i].out.is_none() {
                    for wave in self.stations.iter().filter_map(|s| s.out.as_ref()) {
                        for (h, w) in heard.iter_mut().zip(wave) {
                            *h += snr_to_scale(10.0, 12_000.0) * w;
                        }
                    }
                }
                for h in &mut heard {
                    *h *= 100.0 / 32767.0;
                }
                self.stations[i].engine.ingest(&heard, slot);
            }
            for (s, out) in self.stations.iter_mut().zip(now) {
                s.out = out;
            }
            self.slot += 1;
        }
    }

    fn engine(&mut self, call: &str) -> &mut Engine {
        let s = self.stations.iter_mut().find(|s| s.call == call);
        &mut s.expect("a station of this test").engine
    }

    /// What K2DEF reads: the chat it stands in, and the line.
    fn read(&self) -> Vec<(String, String)> {
        let mut lines: Vec<_> = self.stations[ME]
            .engine
            .snapshot()
            .conversations
            .iter()
            .flat_map(|c| {
                let inbound = c.messages.iter().filter(|m| !m.outbound);
                inbound.map(|m| (c.peer.clone(), m.text.clone()))
            })
            .collect();
        lines.sort();
        lines
    }

    /// The stations K2DEF answered. Of two lines that end together the second "got it" waits its
    /// turn, and may cost that station one repeat and one more answer.
    fn got_its(&self) -> Vec<&str> {
        let sent = self.stations[ME].sent.iter().map(String::as_str);
        let mut acks: Vec<&str> = sent.filter(|t| t.ends_with(" RR73")).collect();
        acks.sort_unstable();
        acks.dedup();
        acks
    }
}

fn line(chat: &str, text: &str) -> (String, String) {
    (chat.into(), text.into())
}

#[test]
fn a_line_that_crosses_ours_stands_in_the_chat() {
    let mut air = Air::new(&[("W9XYZ", "EN37", 1200.0)]);
    air.engine("W9XYZ")
        .send_message("K2DEF", "THE ANTENNA IS UP AND WORKING WELL");
    air.engine("K2DEF")
        .send_message("W9XYZ", "GOOD MORNING ALEX");
    air.run(50);
    assert_eq!(
        air.read(),
        [line("W9XYZ", "THE ANTENNA IS UP AND WORKING WELL")]
    );
    assert_eq!(air.got_its(), ["W9XYZ K2DEF RR73"]);
}

#[test]
fn a_third_stations_cq_leaves_the_line_where_it_belongs() {
    let mut air = Air::new(&[("W9XYZ", "EN37", 1000.0), ("N5ABC", "EM12", 1700.0)]);
    air.engine("W9XYZ")
        .send_message("K2DEF", "MY NEW ANTENNA WORKS WELL TODAY");
    let _ = air.engine("N5ABC").set_chat_cq(true);
    air.run(50);
    assert_eq!(
        air.read(),
        [line("W9XYZ", "MY NEW ANTENNA WORKS WELL TODAY")]
    );
    assert_eq!(air.got_its(), ["W9XYZ K2DEF RR73"]);
}

#[test]
fn two_stations_writing_at_once_are_read_apart() {
    let mut air = Air::new(&[("W9XYZ", "EN37", 1000.0), ("N5ABC", "EM12", 1700.0)]);
    // Each one's first line: both carry the letter A.
    air.engine("W9XYZ")
        .send_message("K2DEF", "SELL THE OLD RADIO TODAY");
    air.engine("N5ABC")
        .send_message("K2DEF", "KEEP THAT NEW TOWER THERE");
    air.run(50);
    assert_eq!(
        air.read(),
        [
            line("N5ABC", "KEEP THAT NEW TOWER THERE"),
            line("W9XYZ", "SELL THE OLD RADIO TODAY"),
        ]
    );
    assert_eq!(air.got_its(), ["N5ABC K2DEF RR73", "W9XYZ K2DEF RR73"]);
}

#[test]
fn the_same_short_answer_twice_is_two_lines() {
    let mut air = Air::new(&[("W9XYZ", "EN37", 1200.0)]);
    air.engine("W9XYZ").send_message("K2DEF", "OK");
    air.run(12);
    air.engine("W9XYZ").send_message("K2DEF", "OK");
    air.run(20);
    assert_eq!(air.read(), [line("W9XYZ", "OK"), line("W9XYZ", "OK")]);
    assert_eq!(air.stations[ME].sent, ["W9XYZ K2DEF RR73"; 2]);
}
