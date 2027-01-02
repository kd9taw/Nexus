//! What the log services are told Nexus is, read off the wire from the shipped functions.
//!
//! These clients speak HTTPS only, so a plain stand-in server cannot read their requests. A proxy
//! can read the name: an HTTPS client asks it for a tunnel first, in the clear, with its own
//! User-Agent. The stand-in proxy here notes that and hangs up, so nothing leaves this computer
//! (and every address ends in `.invalid`, which no name server knows).
//!
//! ⚠️ One test in this file: it sets the proxy for the whole process.
#![cfg(feature = "live")]

use propagation::live::{clublog, eqsl, hamqth, lotw, set_app_version, wrl};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::mpsc;
use std::time::Duration;

#[test]
fn every_request_to_a_log_service_names_nexus_once() {
    let proxy = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = format!("http://{}", proxy.local_addr().expect("addr"));
    for name in ["HTTPS_PROXY", "https_proxy"] {
        std::env::set_var(name, &address);
    }
    for name in ["NO_PROXY", "no_proxy"] {
        std::env::remove_var(name);
    }
    let (tell, heard) = mpsc::channel::<Vec<String>>();
    std::thread::spawn(move || {
        for stream in proxy.incoming() {
            let lines = BufReader::new(stream.expect("stream")).lines();
            let head = lines.map_while(Result::ok).take_while(|l| !l.is_empty());
            if tell.send(head.collect()).is_err() {
                return;
            }
        }
    });

    set_app_version("9.9.9-beta.1");
    let form = || "a=b".to_string();
    type Ask<'a> = (&'a str, Box<dyn Fn(&str) -> bool + 'a>);
    let asks: [Ask; 9] = [
        ("lotw-report", Box::new(|u| lotw::fetch_report(u).is_err())),
        ("eqsl-inbox", Box::new(|u| eqsl::fetch_inbox(u).is_err())),
        (
            "eqsl-login",
            Box::new(|u| eqsl::fetch_login_page(u).is_err()),
        ),
        (
            "eqsl-upload",
            Box::new(|u| eqsl::post_form(u, form()).is_err()),
        ),
        (
            "clublog-upload",
            Box::new(|u| clublog::push_realtime(u, form()).is_err()),
        ),
        (
            "clublog-login",
            Box::new(|u| clublog::get_status(u).is_err()),
        ),
        ("hamqth", Box::new(|u| hamqth::fetch(u).is_err())),
        (
            "wrl-contact",
            Box::new(|u| wrl::post_contact(u, "KEY", form()).is_err()),
        ),
        (
            "wrl-account",
            Box::new(|u| wrl::get_json(u, "KEY").is_err()),
        ),
    ];

    let mut wrong = Vec::new();
    for (host, ask) in asks {
        assert!(ask(&format!("https://{host}.invalid/")), "{host} answered?");
        let head = heard
            .recv_timeout(Duration::from_secs(10))
            .unwrap_or_else(|_| panic!("{host}: the stand-in was not asked"));
        assert_eq!(head[0], format!("CONNECT {host}.invalid:443 HTTP/1.1"));
        let names: Vec<_> = head
            .iter()
            .filter(|l| l.to_ascii_lowercase().starts_with("user-agent:"))
            .filter_map(|l| l.split_once(": ").map(|(_, name)| name))
            .collect();
        if names != ["Nexus/9.9.9-beta.1 (+https://hamradiotools.io)"] {
            wrong.push(format!("{host}: {names:?}"));
        }
    }
    assert!(wrong.is_empty(), "not the one name:\n{}", wrong.join("\n"));
}
