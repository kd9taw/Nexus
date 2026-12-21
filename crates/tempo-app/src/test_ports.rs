//! Port numbers for tests, this crate's and (through the `test-util` feature, which only a
//! dev-dependency turns on) the crates above it. Never in a shipped build.
//!
//! ⚠️ **A port a `:0` bind took and let go is anyone's.** The next `:0` bind or outgoing connection
//! on this computer can be given it: another test's fake server then answers where nobody was meant
//! to, or a daemon told to listen there finds it in use. So a test never uses such a number:
//! * for a port a later bind names (a daemon's, a server started again), [`launch_port`];
//! * for an address where nobody may answer, a socket bound and never listened on, held for as long
//!   as the test needs it.

/// A free loopback port BELOW the kernel's ephemeral range, for a port a later bind names: below the
/// range only a bind that names the port can land. Drawn at random, so tests in this process and in
/// others running beside it do not meet, and free for TCP and UDP when it is returned.
pub fn launch_port() -> u16 {
    use std::hash::BuildHasher;
    let low = std::fs::read_to_string("/proc/sys/net/ipv4/ip_local_port_range")
        .ok()
        .and_then(|range| range.split_whitespace().next()?.parse().ok())
        .unwrap_or(32_768u16);
    let (floor, ceiling) = (20_000u16, low.min(32_768));
    assert!(ceiling > floor, "the ephemeral range starts at {low}");
    (0..64u8)
        .map(|attempt| {
            let r = std::hash::RandomState::new().hash_one(attempt);
            floor + (r % u64::from(ceiling - floor)) as u16
        })
        .find(|&port| {
            std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
                && std::net::UdpSocket::bind(("127.0.0.1", port)).is_ok()
        })
        .expect("a free port below the ephemeral range")
}

/// A loopback UDP socket on a [`launch_port`], for a listener a test asserts hears NOTHING. Any
/// datagram fails such a test, and a `:0` port lies in the ephemeral range, where a sender anywhere
/// on this computer may still be aiming at a port its last owner let go; below the range only a bind
/// that names the port can land. Drawn again if another socket takes the drawn port first.
pub fn launch_udp() -> std::net::UdpSocket {
    (0..50)
        .find_map(|_| std::net::UdpSocket::bind(("127.0.0.1", launch_port())).ok())
        .expect("a free port below the ephemeral range")
}
