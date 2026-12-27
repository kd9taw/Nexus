//! Where the FreeDV library is not built, neither is the program: what stands in its place says so.

#[cfg(all(
    target_os = "linux",
    target_arch = "x86_64",
    target_env = "gnu",
    not(freedv_built)
))]
compile_error!("the program was left out where it must be built, so nothing here tests it");

#[cfg(not(freedv_built))]
#[test]
fn the_stand_in_says_so_and_ends() {
    let program = env!("CARGO_BIN_EXE_nexus-freedv");
    let out = std::process::Command::new(program).output().unwrap();
    assert_eq!((out.status.code(), out.stdout.len()), (Some(2), 0));
    let said = String::from_utf8(out.stderr).unwrap();
    assert!(said.contains("without the FreeDV library"), "{said}");
}
