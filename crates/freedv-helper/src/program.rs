//! The working thread: greet, then answer frames in order until the program ends.

use crate::callsign::Callsign;
use crate::inbox::{Inbox, Message, Next};
use crate::modem::{self, Modem};
use crate::protocol::*;
use std::io::Write;
use std::process::exit;

/// Stdout is gone: nobody is left to work for.
const UNHEARD: i32 = 1;
/// After a [`FATAL`], or an unknown argument.
const BROKEN: i32 = 2;

pub fn run() {
    let mut args = std::env::args_os().skip(1);
    match args.next() {
        None => {}
        Some(a) if a == "--version" && args.next().is_none() => {
            let (major, minor) = modem::library_version();
            let has = if Callsign::BUILT_IN { "" } else { "no " };
            println!(
                "nexus-freedv {}, protocol {VERSION}, RADE V2 (rade_c {major}.{minor}), {has}callsign",
                env!("CARGO_PKG_VERSION")
            );
            return;
        }
        Some(_) => {
            eprintln!("nexus-freedv is started by Nexus and takes no argument but --version");
            exit(BROKEN);
        }
    }

    // A panic in either thread ends the program. With one thread gone the other would wait for
    // ever, and Nexus would see a program that lives and says nothing.
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        report(info);
        exit(101);
    }));

    let inbox = Inbox::start();
    let problem = match greeting(&inbox).and_then(|(hello, modem)| work(&inbox, hello, modem)) {
        Err(problem) => problem,
        Ok(never) => match never {},
    };
    say(FATAL, 0, problem.as_bytes());
    exit(BROKEN);
}

/// Write one frame. The end of the program if nobody can read it.
fn say(kind: u8, sequence: u32, payload: &[u8]) {
    let mut out = std::io::stdout().lock();
    if out
        .write_all(&frame(kind, sequence, payload))
        .and_then(|()| out.flush())
        .is_err()
    {
        exit(UNHEARD);
    }
}

/// Wait for the HELLO and get everything ready that it asks for. Its sequence number, and the modem.
fn greeting(inbox: &Inbox) -> Result<(u32, Modem), String> {
    match inbox.next() {
        Next::Message(sequence, Message::Hello { protocol, widening }) => {
            if protocol != VERSION {
                return Err(format!(
                    "protocol version {protocol} asked for, this is {VERSION}"
                ));
            }
            let widening = match widening {
                0 => false,
                1 => true,
                n => return Err(format!("widening is {n}, not 0 or 1")),
            };
            Ok((sequence, Modem::open(widening)?))
        }
        Next::Message(..) => Err("the first frame was not a HELLO".into()),
        Next::Broken(problem) => Err(problem),
    }
}

enum Never {}

/// Answer frames until one ends the program.
fn work(inbox: &Inbox, hello: u32, mut modem: Modem) -> Result<Never, String> {
    let ready = Ready {
        protocol: VERSION,
        library: modem::library_version(),
        callsign: Callsign::BUILT_IN,
        speech_rate: modem.speech_rate(),
        program: env!("CARGO_PKG_VERSION").into(),
    };
    say(READY, hello, &ready.encode());

    let mut on_air = false;
    loop {
        let (sequence, message) = match inbox.next() {
            Next::Message(sequence, message) => (sequence, message),
            Next::Broken(problem) => return Err(problem),
        };
        let refuse = |why| say(REFUSED, sequence, &[why]);
        match message {
            Message::Hello { .. } => return Err("a second HELLO".into()),
            // Nexus hears its own over at most, and the receiver was made new when it began.
            Message::RxAudio(_) | Message::RxReset if on_air => {}
            Message::RxAudio(audio) => {
                let (status, heard) = modem.receive(&audio, |speech| {
                    say(RX_SPEECH, sequence, &to_bytes(speech));
                });
                if let Some(text) = heard {
                    say(RX_HEARD, sequence, &text);
                }
                say(RX_STATUS, sequence, &status.encode());
            }
            Message::RxReset => modem.start_again()?,
            Message::TxBegin(_) if on_air => refuse(OVER_RUNNING),
            Message::TxBegin(call) if can_be_carried(&call) => {
                modem.start_again()?;
                modem.set_call(&call);
                on_air = true;
            }
            Message::TxBegin(_) => refuse(BAD_CALL),
            Message::TxSpeech(_) | Message::TxEnd if !on_air => refuse(NO_OVER),
            Message::TxSpeech(speech) => {
                say(TX_MODEM, sequence, &to_bytes(modem.transmit(&speech)));
            }
            Message::TxEnd => {
                say(TX_EOO, sequence, &to_bytes(modem.end_over()));
                on_air = false;
            }
            Message::Ping => {
                let lost = inbox.lost().map(u32::to_le_bytes);
                say(PONG, sequence, lost.as_flattened());
            }
        }
    }
}
