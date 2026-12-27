//! The moment of a press that moves or stops the rotator, taken when the press ARRIVES.
//!
//! ⭐ **THE STATION SETS THE MOMENT, ONCE, BEFORE ANYTHING WAITS.** A STOP ends every move asked for
//! before it (`tempo_audio::rotator::AskedAt`), so the presses must be numbered in the order they
//! came. A command cannot do that itself, not even on its first line: an async command is a task,
//! and a busy computer starts it late (44 ms, measured with a thread per press at load 48). A STOP
//! pressed 27 ms after a move then started first, the move got the later number, and the mast
//! turned after the STOP.
//!
//! Tauri hands every command to the app's handler on the thread it arrives on, in order, from any
//! window. [`numbered`] takes the [`Press`] there; the command gets it as an argument, whenever its
//! task starts. A second computer's command waits for a thread before it gets that far (up to 51 ms,
//! measured on a loaded computer), so its press is taken as its message is read ([`arriving`]) and
//! handed on ([`arrived_at`]).

use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::ipc::{CommandArg, CommandItem, Invoke, InvokeError, InvokeMessage};
use tauri::Runtime;

/// The commands that take a [`Press`]. A test holds this list to their signatures.
const PRESSES: [&str; 7] = [
    "point_rotator",
    "point_rotator_at_call",
    "point_rotator_elevation",
    "start_moon_track",
    "start_sat_track",
    "stop_rotator",
    "stop_sat_track",
];

/// One press: its moment, which everything it does carries (every move of a tracker it starts
/// included). A tracker is not started once a Stop, or a newer tracker, came after the press
/// (`Press::claim`).
#[derive(Clone, Copy)]
pub(crate) struct Press {
    pub(crate) asked: tempo_audio::rotator::AskedAt,
}

impl Press {
    pub(crate) fn now() -> Self {
        Press {
            asked: tempo_audio::rotator::asked_now(),
        }
    }
}

/// The press of a second computer's command `cmd`, taken as its message is read; `None` for a
/// command that takes none.
pub(crate) fn arriving(cmd: &str) -> Option<Press> {
    PRESSES.contains(&cmd).then(Press::now)
}

thread_local! {
    /// The press [`arrived_at`] hands to the command that `run` starts on this thread.
    static HANDED_ON: std::cell::Cell<Option<Press>> = const { std::cell::Cell::new(None) };
}

/// Run a command that arrived earlier, at `press`, on this thread.
pub(crate) fn arrived_at<T>(press: Option<Press>, run: impl FnOnce() -> T) -> T {
    HANDED_ON.set(press);
    let ran = run();
    HANDED_ON.set(None);
    ran
}

/// The press of a command reaching the app's handler: its own, or the one it was handed on with.
pub(crate) fn here() -> Press {
    HANDED_ON.take().unwrap_or_else(Press::now)
}

/// The presses whose command has not started yet, by [`key`].
static ARRIVED: Mutex<BTreeMap<usize, Press>> = Mutex::new(BTreeMap::new());

/// Which message this is: where the text of its command name lies. Tauri moves the message into the
/// command's task, which leaves the text in place, and no two messages that exist have it in the
/// same place. Every message looked up was entered on its own arrival, so an entry a failed command
/// left behind is overwritten before its key can be asked for again.
fn key<R: Runtime>(message: &InvokeMessage<R>) -> usize {
    message.command().as_ptr() as usize
}

fn arrived() -> std::sync::MutexGuard<'static, BTreeMap<usize, Press>> {
    ARRIVED.lock().unwrap_or_else(|e| e.into_inner())
}

/// The app's handler `commands`, with the [`Press`] of each of [`PRESSES`] taken as it arrives.
pub(crate) fn numbered<R: Runtime>(
    commands: Box<dyn Fn(Invoke<R>) -> bool + Send + Sync>,
) -> Box<dyn Fn(Invoke<R>) -> bool + Send + Sync> {
    Box::new(move |invoke: Invoke<R>| {
        if PRESSES.contains(&invoke.message.command()) {
            arrived().insert(key(&invoke.message), here());
        }
        commands(invoke)
    })
}

impl<'de, R: Runtime> CommandArg<'de, R> for Press {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        let noted = arrived().remove(&key(command.message));
        // A STOP never fails for want of its number: a later one ends more, never less. A move
        // with a later number could follow a STOP, so it is refused.
        let stop = command.message.command().starts_with("stop_");
        noted
            .or_else(|| stop.then(Press::now))
            .ok_or_else(|| InvokeError::from("this command's arrival was not noted"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::test::{mock_builder, mock_context, noop_assets, INVOKE_KEY};

    /// Every command that takes a `Press` is numbered on arrival, and no other name is on the list.
    #[test]
    fn the_list_is_every_command_that_takes_a_press() {
        let src = include_str!("lib.rs");
        let mut takes: Vec<&str> = src
            .split("#[tauri::command")
            .skip(1)
            .filter_map(|after| {
                let (head, _) = after.split_once('{')?;
                let (name, args) = head.split_once("fn ")?.1.split_once('(')?;
                args.contains("press: Press").then_some(name)
            })
            .collect();
        takes.sort_unstable();
        assert_eq!(takes, PRESSES);
        // …and what they do carries it: a moment read inside a command would be a later one.
        assert!(!src.contains("let asked = tempo_audio::rotator::asked_now()"));
        // …and the app's own handler is the one that numbers them.
        let app = src.split_once("fn app_commands()").expect("app_commands").1;
        let app = app.split_once("\n}\n").expect("its end").0;
        assert!(app.contains("let commands = rotor_press::numbered(commands);"));
    }

    /// Holds a command's task back until the test lets it go: a busy computer.
    static LATE: Mutex<Option<mpsc::Receiver<()>>> = Mutex::new(None);
    /// Whether the press was older than the moment the test gave.
    static OLDER: Mutex<Option<mpsc::Sender<Press>>> = Mutex::new(None);
    struct Late;
    impl<'de, R: Runtime> CommandArg<'de, R> for Late {
        fn from_command(_: CommandItem<'de, R>) -> Result<Self, InvokeError> {
            let held = LATE.lock().unwrap().take();
            if let Some(go) = held {
                let _ = go.recv_timeout(Duration::from_secs(10));
            }
            Ok(Late)
        }
    }

    #[tauri::command(async)]
    fn stop_rotator(late: Late, press: Press) {
        let Late = late;
        if let Some(tell) = OLDER.lock().unwrap().as_ref() {
            let _ = tell.send(press);
        }
    }

    #[tauri::command(async)]
    fn point_rotator(press: Press) {
        let _ = press;
    }

    /// Without its number a STOP still runs, and a move does not.
    #[test]
    fn a_stop_never_fails_for_want_of_its_number() {
        #[tauri::command(async)]
        fn stop_sat_track(press: Press) {
            let _ = press;
        }
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![stop_sat_track, point_rotator])
            .build(mock_context(noop_assets()))
            .expect("a mock app");
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a mock window");
        for (cmd, runs) in [("stop_sat_track", true), ("point_rotator", false)] {
            let answer = tauri::test::get_ipc_response(&window, request(cmd));
            assert_eq!(answer.is_ok(), runs, "{cmd}: {answer:?}");
        }
    }

    fn request(cmd: &str) -> tauri::webview::InvokeRequest {
        tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().expect("the local origin"),
            body: tauri::ipc::InvokeBody::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        }
    }

    /// A second computer's press keeps the moment its message was read, for one command only.
    #[test]
    fn a_press_handed_on_is_the_one_the_handler_takes() {
        assert!(arriving("halt_tx").is_none());
        let read = arriving("point_rotator").expect("a press");
        let stop = Press::now();
        arrived_at(Some(read), || {
            assert!(here().asked.is_before(stop.asked), "taken when it was read");
            assert!(stop.asked.is_before(here().asked), "and once");
        });
        arrived_at(Some(read), || ());
        assert!(stop.asked.is_before(here().asked), "nothing is left behind");
    }

    /// Through Tauri itself: the press has the moment it arrived at, however late its task starts.
    #[test]
    fn a_press_is_numbered_when_it_arrives_not_when_its_command_starts() {
        let app = mock_builder()
            .invoke_handler(numbered(Box::new(tauri::generate_handler![stop_rotator])))
            .build(mock_context(noop_assets()))
            .expect("a mock app");
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a mock window");
        let (go, late) = mpsc::channel();
        let (tell, told) = mpsc::channel();
        *LATE.lock().unwrap() = Some(late);
        *OLDER.lock().unwrap() = Some(tell);
        let before = tempo_audio::rotator::asked_now();
        window
            .as_ref()
            .clone()
            .on_message(request("stop_rotator"), Box::new(|_, _, _, _, _| {}));
        let after = tempo_audio::rotator::asked_now();
        go.send(()).expect("the command waits");
        let press = told
            .recv_timeout(Duration::from_secs(10))
            .expect("the command ran");
        assert!(before.is_before(press.asked) && press.asked.is_before(after));
    }
}
