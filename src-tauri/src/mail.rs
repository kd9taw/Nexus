//! The Mail screen's commands: the Winlink mailbox, the internet session, and the account
//! password's keychain entry. Moved out of `lib.rs` whole and unchanged; the screen's other half is
//! `ui/src/components/MailView.tsx` and its panes.
//!
//! Every command here is registered in `lib.rs`'s `generate_handler!` as `mail::<name>`, and each
//! has its row in `tempo_client::classes`. Nothing here keys a radio, opens an audio device or
//! touches the transmit path (the two banners below say so for each half).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tempo_app::dto::{
    winlink_attachment_list, WinlinkFolder, WinlinkMessage, WinlinkRow, WinlinkSession,
};
use tempo_core::winlink::contacts::{self, Book, Contact, ContactError, Group};
use tempo_core::winlink::drafts::{self, DraftText, MailFile};
use tempo_core::winlink::folders::{self, Folder, FolderError};

use crate::{
    clear_keychain_entry, conn_log, is_real_call, now_unix, shared_data_dir, LOTW_KEYCHAIN_SERVICE,
    WINLINK_KEYCHAIN_USER,
};

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Winlink — the mailbox commands.
//
// The read side of the Winlink internet path. Nothing here keys a radio, opens an audio device
// or touches the transmit path: the transport underneath is TCP to `server.winlink.org:8772`,
// and none of the programme's TX-safety invariants is exercised by any line below.
// ═════════════════════════════════════════════════════════════════════════════════════════════

/// The Winlink mailbox root: `<shared data dir>/winlink`.
///
/// Beside `log.adi` in [`shared_data_dir`] rather than in the per-profile config dir, for the
/// logbook's reason: mail is the operator's data, not this instance's settings, and a second
/// profile must see the same mailbox. `NEXUS_DATA_DIR` therefore relocates it too.
///
/// ⚠️ `mailbox.rs`'s concurrency note applies: its lock is PROCESS-local, so two Nexus instances
/// on one `NEXUS_DATA_DIR` can still lose an index row. That is already true of the logbook and
/// is not this batch's to fix — but nothing here adds a second instance path, and no lock file is
/// taken (a crash leaves one held, which is worse than the race).
fn winlink_dir() -> PathBuf {
    shared_data_dir().join("winlink")
}

/// Validates a MID arriving from the front end and returns its bytes.
///
/// The front end sends a `String`; the store keys on bytes and uses the MID as a **filename**.
/// So this enforces the same alphabet `mailbox::mid_stem` does — ASCII alphanumerics, `-`, `_`,
/// 1..=64 bytes — before any path is built. That makes the String→bytes round trip exact by
/// construction (no lossy conversion can survive it) and it refuses `..` and `/` at the boundary
/// the front end actually reaches, which is the class of check `sstv_delete_image`'s
/// gallery-directory guard exists for.
///
/// The mailbox refuses these too. This is deliberate belt and braces: a later refactor that
/// routed around the mailbox would otherwise hand an unvalidated path fragment to the
/// filesystem.
fn winlink_mid_bytes(mid: &str) -> Result<Vec<u8>, String> {
    let bytes = mid.as_bytes();
    let ok = !bytes.is_empty()
        && bytes.len() <= 64
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_');
    if !ok {
        // The offending MID is NOT echoed: it is remote-influenced input and an error string
        // ends up in logs and toasts. Same rule as `mailbox::mid_stem`.
        return Err("that is not a usable Winlink message id".into());
    }
    Ok(bytes.to_vec())
}

/// Bytes → `String` for display. **Lossy on purpose** — see the DTO section's note in
/// `tempo_app::dto`: this is the display boundary, nothing here goes back toward the wire, and a
/// replacement character in a subject beats refusing to list a message that is on disk.
fn wl_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// Builds the mailbox list from a restored state.
///
/// Sorting, stated once so it is not re-invented per call site: **descending by `arrivedUnix`,
/// with `None` LAST, ties broken by MID ascending.** `None` last because an arrival this station
/// cannot account for is not "oldest" and not "newest" — it is unknown, and putting it at the end
/// says that without inventing a timestamp to say it with.
///
/// The one-line comparison is enough, and that was MEASURED rather than reasoned: `None < Some`
/// in `Option`'s derived order, so reversing the operands to sort descending already sends every
/// `None` to the back. An explicit four-arm `match` was written first, on the assumption that the
/// derived order got this backwards; mutating it away left the test green, which is what showed
/// the assumption false. The test below still pins the behaviour, because a later change to
/// ascending order would silently move the unknowns to the front.
fn winlink_rows_from(state: &tempo_core::winlink::restore::MailboxState) -> Vec<WinlinkRow> {
    let mut rows: Vec<WinlinkRow> = state
        .index
        .entries
        .iter()
        .map(|e| {
            winlink_row(
                e,
                state.arrived.get(&e.mid).copied(),
                state.unread.contains(&e.mid),
                None,
            )
        })
        .collect();
    winlink_sort_rows(&mut rows);
    rows
}

/// The list's order, as [`winlink_rows_from`] states it.
fn winlink_sort_rows(rows: &mut [WinlinkRow]) {
    rows.sort_by(|a, b| {
        b.arrived_unix
            .cmp(&a.arrived_unix)
            .then_with(|| a.mid.cmp(&b.mid))
    });
}

/// One index entry as a row.
fn winlink_row(
    e: &tempo_core::winlink::mailbox::IndexEntry,
    arrived_unix: Option<i64>,
    unread: bool,
    folder: Option<String>,
) -> WinlinkRow {
    WinlinkRow {
        mid: wl_text(&e.mid),
        from: wl_text(&e.from),
        to: e.to.iter().map(|t| wl_text(t)).collect(),
        subject: wl_text(&e.subject),
        date: wl_text(&e.date),
        body_len: e.body_len,
        attachments: e
            .attachments
            .iter()
            .take(tempo_core::winlink::attachments::MAX_ATTACHMENTS)
            .map(|a| wl_text(a))
            .collect(),
        blob_len: e.blob_len,
        parsed: e.parsed,
        arrived_unix,
        unread,
        folder,
    }
}

/// The mailbox list, newest arrival first, with unaccountable arrivals last.
///
/// ⚠️ **`(async)` here is correct-for-I/O, NOT gate-enforced, and that was measured.** The
/// `no_engine_locking_command_runs_on_the_ui_thread` scan finds a bare `#[tauri::command]` whose
/// body mentions `State<'_, SharedEngine>` or `engine_lock`; none of the five Winlink mailbox
/// commands touches the engine, so making this one bare leaves that test GREEN — checked. The
/// attribute is still required: every one of them reads a directory and parses JSON, and on
/// Windows a bare command runs on the UI thread, so a slow disk would stall the whole window.
///
/// Runs the full ordered restore on every call rather than caching state in the engine. That is a
/// directory read and a JSON parse over a mailbox measured in hundreds of messages, and it buys
/// the property that matters here: the pane and the session task can never disagree about what is
/// on disk, because neither of them is holding a copy. Revisit only with a measurement.
#[tauri::command(async)]
pub(crate) fn winlink_mailbox_list() -> Result<Vec<WinlinkRow>, String> {
    // Through the folders, as every other folder's list: under their lock, with any action a crash
    // left half done finished first, so a message is never listed in two folders.
    winlink_folder_list_in(&winlink_dir(), "inbox")
}

/// One message, parsed for display. Errors if the MID is not filename-safe or the blob is gone.
#[tauri::command(async)]
pub(crate) fn winlink_message(mid: String) -> Result<WinlinkMessage, String> {
    winlink_read_message(&winlink_dir(), &mid)
}

/// One message from the mailbox rooted at `root`, parsed for display.
fn winlink_read_message(root: &Path, mid: &str) -> Result<WinlinkMessage, String> {
    let mid = winlink_mid_bytes(mid)?;
    let mb = tempo_core::winlink::mailbox::open(root);
    let blob = mb
        .read(&mid)
        .map_err(|e| format!("could not read that message: {e}"))?;
    let msg = tempo_core::winlink::message::parse_b2(&blob)
        .map_err(|e| format!("that message is on disk but is not readable B2: {e:?}"))?;
    Ok(WinlinkMessage {
        mid: wl_text(&msg.mid),
        headers: msg
            .headers
            .iter()
            .map(|(n, v)| (wl_text(n), wl_text(v)))
            .collect(),
        body: wl_text(&msg.body),
        attachments: winlink_attachment_list(&msg),
        attachments_total: msg.attachments.len(),
    })
}

/// The folder a key from the front end names. Anything else is refused before a path is built:
/// `folder` comes from the front end, and it becomes a filesystem path. `folders::Folder::parse`
/// holds a user folder's id to lowercase letters and digits.
fn winlink_folder(folder: &str) -> Result<Folder, String> {
    Folder::parse(folder).ok_or_else(|| "that is not a Winlink folder".to_string())
}

/// The root of any folder: the inbox, the four outbound ones, Trash or one of the operator's own.
fn winlink_folder_root(folder: &str) -> Result<PathBuf, String> {
    Ok(folders::open(&winlink_dir()).root_of(&winlink_folder(folder)?))
}

/// Any folder's list, newest first, in the inbox list's own shape. Nothing in an outbound folder
/// is unread.
#[tauri::command(async)]
pub(crate) fn winlink_folder_list(folder: String) -> Result<Vec<WinlinkRow>, String> {
    winlink_folder_list_in(&winlink_dir(), &folder)
}

fn winlink_folder_list_in(root: &Path, folder: &str) -> Result<Vec<WinlinkRow>, String> {
    let state = folders::open(root)
        .state(&winlink_folder(folder)?)
        .map_err(|e| format!("could not read the Winlink mailbox: {e}"))?;
    Ok(winlink_rows_from(&state))
}

/// One message from any folder.
#[tauri::command(async)]
pub(crate) fn winlink_folder_message(
    folder: String,
    mid: String,
) -> Result<WinlinkMessage, String> {
    winlink_read_message(&winlink_folder_root(&folder)?, &mid)
}

// ── Folders, Trash, search and marks ─────────────────────────────────────────────────────────
//
// Each is `tempo_core::winlink::folders`, which writes every action to its log before doing it, so
// a crash part way is finished on the next call. A refusal comes back as one of
// `folders::FOLDER_ERROR_TOKENS` (or `sessionRunning`), a token the screen turns into a sentence.

/// A folder action's error as the screen gets it: a refusal's token, or the disk's words.
fn winlink_folder_error(e: FolderError) -> String {
    match e {
        FolderError::Refused(token) => token.to_string(),
        FolderError::Io(e) => format!("the Winlink mailbox could not be changed: {e}"),
    }
}

/// MIDs from the front end, each held to the filename alphabet before any path is built.
fn winlink_mids(mids: &[String]) -> Result<Vec<Vec<u8>>, String> {
    mids.iter().map(|m| winlink_mid_bytes(m)).collect()
}

/// Whether a session is running (or being claimed) in this slot.
fn winlink_session_running(slot: &Mutex<Option<WinlinkFeed>>) -> bool {
    slot.lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|f| {
            f.outcome
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_none()
        })
}

/// Every folder with its counts: the built-in ones, then the operator's by name. Also finishes any
/// folder action a crash left half done, so the screen opens on a whole mailbox.
#[tauri::command(async)]
pub(crate) fn winlink_folders() -> Result<Vec<WinlinkFolder>, String> {
    winlink_folders_in(&winlink_dir())
}

fn winlink_folders_in(root: &Path) -> Result<Vec<WinlinkFolder>, String> {
    let list = folders::open(root)
        .list()
        .map_err(|e| format!("could not read the Winlink mailbox: {e}"))?;
    Ok(list
        .into_iter()
        .map(|i| WinlinkFolder {
            key: i.folder.key(),
            name: i.name,
            total: i.total,
            unread: i.unread,
        })
        .collect())
}

/// Moves messages into the inbox or one of the operator's folders. Returns how many moved.
#[tauri::command(async)]
pub(crate) fn winlink_move(from: String, to: String, mids: Vec<String>) -> Result<usize, String> {
    winlink_move_in(&winlink_dir(), &from, &to, &mids, now_unix())
}

fn winlink_move_in(
    root: &Path,
    from: &str,
    to: &str,
    mids: &[String],
    now: i64,
) -> Result<usize, String> {
    let (from, to, mids) = (
        winlink_folder(from)?,
        winlink_folder(to)?,
        winlink_mids(mids)?,
    );
    folders::open(root)
        .move_to(&from, &to, &mids, now)
        .map_err(winlink_folder_error)
}

/// Deletes messages to Trash. Returns how many went.
///
/// ⚠️ **From Unconfirmed it is refused with `sessionRunning` while a session runs**, for
/// [`winlink_outbox_cancel`]'s reason: the session read Unconfirmed when it started, offers what it
/// read, and files each by the server's answer, so a message deleted under it would be filed from a
/// folder it is no longer in. The screen warns before deleting Unconfirmed mail at all (it may have
/// been delivered); this refusal is the guard a remote client meets too.
#[tauri::command(async)]
pub(crate) fn winlink_delete(from: String, mids: Vec<String>) -> Result<usize, String> {
    winlink_delete_in(&WINLINK_SESSION, &winlink_dir(), &from, &mids, now_unix())
}

fn winlink_delete_in(
    slot: &Mutex<Option<WinlinkFeed>>,
    root: &Path,
    from: &str,
    mids: &[String],
    now: i64,
) -> Result<usize, String> {
    let (from, mids) = (winlink_folder(from)?, winlink_mids(mids)?);
    if from == Folder::Unconfirmed && winlink_session_running(slot) {
        return Err("sessionRunning".into());
    }
    folders::open(root)
        .delete(&from, &mids, now)
        .map_err(winlink_folder_error)
}

/// Deletes messages from Trash for good. The screen asks first, with the count.
#[tauri::command(async)]
pub(crate) fn winlink_trash_purge(mids: Vec<String>) -> Result<usize, String> {
    let mids = winlink_mids(&mids)?;
    folders::open(&winlink_dir())
        .purge(&mids)
        .map_err(winlink_folder_error)
}

/// Empties Trash for good. The screen asks first, with the count.
#[tauri::command(async)]
pub(crate) fn winlink_trash_empty() -> Result<usize, String> {
    folders::open(&winlink_dir())
        .empty_trash()
        .map_err(winlink_folder_error)
}

/// Marks messages read or unread. Returns how many the folder held.
#[tauri::command(async)]
pub(crate) fn winlink_mark(folder: String, mids: Vec<String>, read: bool) -> Result<usize, String> {
    winlink_mark_in(&winlink_dir(), &folder, &mids, read, now_unix())
}

fn winlink_mark_in(
    root: &Path,
    folder: &str,
    mids: &[String],
    read: bool,
    now: i64,
) -> Result<usize, String> {
    let (folder, mids) = (winlink_folder(folder)?, winlink_mids(mids)?);
    folders::open(root)
        .mark(&folder, &mids, read, now)
        .map_err(winlink_folder_error)
}

/// Makes a folder of the operator's own and returns its key.
#[tauri::command(async)]
pub(crate) fn winlink_folder_create(name: String) -> Result<String, String> {
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    folders::open(&winlink_dir())
        .create(&name, seed)
        .map(|f| f.key())
        .map_err(winlink_folder_error)
}

/// Renames one of the operator's folders.
#[tauri::command(async)]
pub(crate) fn winlink_folder_rename(folder: String, name: String) -> Result<(), String> {
    folders::open(&winlink_dir())
        .rename(&winlink_folder(&folder)?, &name)
        .map_err(winlink_folder_error)
}

/// Removes one of the operator's folders; its mail goes to Trash. Returns how many messages went.
#[tauri::command(async)]
pub(crate) fn winlink_folder_remove(folder: String) -> Result<usize, String> {
    folders::open(&winlink_dir())
        .remove(&winlink_folder(&folder)?, now_unix())
        .map_err(winlink_folder_error)
}

/// Messages whose sender, recipients, subject or body contain `query`, in one folder or (with no
/// folder) every one. Each row names its folder. Newest first.
#[tauri::command(async)]
pub(crate) fn winlink_search(
    query: String,
    folder: Option<String>,
) -> Result<Vec<WinlinkRow>, String> {
    winlink_search_in(&winlink_dir(), &query, folder.as_deref())
}

fn winlink_search_in(
    root: &Path,
    query: &str,
    folder: Option<&str>,
) -> Result<Vec<WinlinkRow>, String> {
    let scope = folder.map(winlink_folder).transpose()?;
    let found = folders::open(root)
        .search(query, scope.as_ref())
        .map_err(|e| format!("could not search the Winlink mailbox: {e}"))?;
    let mut rows: Vec<WinlinkRow> = found
        .iter()
        .map(|h| winlink_row(&h.entry, h.arrived, h.unread, Some(h.folder.key())))
        .collect();
    winlink_sort_rows(&mut rows);
    Ok(rows)
}

/// Queues a composed message in the outbox and returns its MID. Nothing crosses the network here:
/// the message goes when the operator next connects.
///
/// An `Err` that is one of `tempo_core::winlink::compose::COMPOSE_ERROR_TOKENS` is a token the UI
/// turns into a sentence; `outboxWrite` is a disk that refused it.
///
/// `attachments` are the picked files as names and base64 bytes; a client that sends none (an older
/// Remote page) queues plain text as before.
#[tauri::command(async)]
pub(crate) fn winlink_compose(
    callsign: String,
    to: Vec<String>,
    cc: Vec<String>,
    subject: String,
    body: String,
    attachments: Option<Vec<MailFile>>,
) -> Result<String, String> {
    winlink_compose_at(
        &winlink_dir(),
        tempo_core::winlink::compose::Draft {
            from: callsign,
            to,
            cc,
            subject,
            body,
            attachments: winlink_attachments_from(attachments.unwrap_or_default())?,
        },
        now_unix(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos()),
    )
}

/// [`winlink_compose`] with its folder and clock in hand, so a test uses neither the operator's
/// mailbox nor the time.
fn winlink_compose_at(
    root: &Path,
    draft: tempo_core::winlink::compose::Draft,
    now: i64,
    nanos: u128,
) -> Result<String, String> {
    use tempo_core::winlink::compose;
    let outbox = tempo_core::winlink::outbox::open(root);
    // A collision needs two 48-bit hashes to meet; a handful of tries is more than it can ask for.
    let mid = (0..8)
        .map(|attempt| compose::new_mid(draft.from.trim(), nanos, attempt))
        .find(|mid| !outbox.knows(mid))
        .ok_or("outboxWrite")?;
    let msg = compose::build(&draft, mid, now).map_err(|e| e.token().to_string())?;
    outbox.queue(&msg, now).map_err(|_| "outboxWrite")?;
    Ok(wl_text(&msg.mid))
}

// ── The message being written ───────────────────────────────────────────────────────────────
//
// One, in the mailbox folder (`tempo_core::winlink::drafts`), so it outlives the Mail screen and the
// app. The screen saves it while the operator types and removes it once it is queued or discarded.
// Queueing itself does not touch it: a message that could not be queued is still the draft.

/// The message being written, if there is one, and the names of files set aside as damaged.
#[tauri::command(async)]
pub(crate) fn winlink_draft() -> Result<drafts::Loaded, String> {
    drafts::open(&winlink_dir())
        .load()
        .map_err(|e| format!("could not read the draft: {e}"))
}

/// Keeps the message being written. `files` only when they changed; without them they stay as kept.
#[tauri::command(async)]
pub(crate) fn winlink_draft_save(
    draft: DraftText,
    files: Option<Vec<MailFile>>,
) -> Result<(), String> {
    drafts::open(&winlink_dir())
        .keep(&draft, files.as_deref())
        .map_err(|e| e.to_string())
}

/// Removes the message being written: it was queued, or the operator discarded it.
#[tauri::command(async)]
pub(crate) fn winlink_draft_remove() -> Result<(), String> {
    drafts::open(&winlink_dir())
        .remove()
        .map_err(|e| e.to_string())
}

// ── The address book ────────────────────────────────────────────────────────────────────────
//
// `tempo_core::winlink::contacts`, in the mailbox folder. Every change answers with the book as it now
// stands. A refusal comes back as one of `contacts::CONTACT_ERROR_TOKENS`, a token the screen turns
// into a sentence.

fn winlink_book() -> contacts::Contacts {
    contacts::open(&winlink_dir())
}

fn winlink_contact_error(e: ContactError) -> String {
    match e {
        ContactError::Refused(token) => token.to_string(),
        ContactError::Io(e) => format!("the address book could not be changed: {e}"),
    }
}

/// The address book, and the name a damaged one was set aside under.
#[tauri::command(async)]
pub(crate) fn winlink_contacts() -> Result<Book, String> {
    winlink_book().load().map_err(|e| e.to_string())
}

/// Adds a contact, or changes the one named `was`.
#[tauri::command(async)]
pub(crate) fn winlink_contact_save(was: Option<String>, contact: Contact) -> Result<Book, String> {
    winlink_book()
        .save_contact(was.as_deref(), &contact)
        .map_err(winlink_contact_error)
}

/// Deletes a contact and takes it out of its groups.
#[tauri::command(async)]
pub(crate) fn winlink_contact_remove(name: String) -> Result<Book, String> {
    winlink_book()
        .remove_contact(&name)
        .map_err(winlink_contact_error)
}

/// Adds a group, or changes the one named `was`.
#[tauri::command(async)]
pub(crate) fn winlink_group_save(was: Option<String>, group: Group) -> Result<Book, String> {
    winlink_book()
        .save_group(was.as_deref(), &group)
        .map_err(winlink_contact_error)
}

/// Deletes a group. Its people stay in the book.
#[tauri::command(async)]
pub(crate) fn winlink_group_remove(name: String) -> Result<Book, String> {
    winlink_book()
        .remove_group(&name)
        .map_err(winlink_contact_error)
}

// ── Attachments ─────────────────────────────────────────────────────────────────────────────
//
// Out: the screen reads each picked file and sends its bytes with the draft, and they go into the
// message blob itself, so taking a queued message back removes them with it. In: a received
// attachment is only ever the bytes that arrived in its message, read from the mailbox here and
// written where the operator picked. Nothing here opens, runs or fetches anything.

/// The files from the screen as the message's attachments.
fn winlink_attachments_from(
    files: Vec<MailFile>,
) -> Result<Vec<tempo_core::winlink::message::Attachment>, String> {
    files
        .into_iter()
        .map(|f| {
            Ok(tempo_core::winlink::message::Attachment {
                data: crate::b64_decode(&f.data)
                    .map_err(|e| format!("attachment {:?} did not arrive whole: {e}", f.name))?,
                name: f.name.into_bytes(),
            })
        })
        .collect()
}

/// A message's attachments from the mailbox at `root`, under the names the reader shows and a save
/// writes: the first `MAX_ATTACHMENTS` of them, as the reader lists.
fn winlink_message_files(root: &Path, mid: &str) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mid = winlink_mid_bytes(mid)?;
    let blob = tempo_core::winlink::mailbox::open(root)
        .read(&mid)
        .map_err(|e| format!("could not read that message: {e}"))?;
    let msg = tempo_core::winlink::message::parse_b2(&blob)
        .map_err(|e| format!("that message is on disk but is not readable B2: {e:?}"))?;
    let raw: Vec<&[u8]> = msg.attachments.iter().map(|a| &a.name[..]).collect();
    let names = tempo_core::winlink::attachments::save_names(&raw);
    Ok(names
        .into_iter()
        .zip(msg.attachments)
        .map(|(n, a)| (n.name, a.data))
        .collect())
}

/// A message's attachments, for Forward: each one's name and bytes, from the copy on disk.
#[tauri::command(async)]
pub(crate) fn winlink_attachments(folder: String, mid: String) -> Result<Vec<MailFile>, String> {
    winlink_attachments_in(&winlink_folder_root(&folder)?, &mid)
}

fn winlink_attachments_in(root: &Path, mid: &str) -> Result<Vec<MailFile>, String> {
    Ok(winlink_message_files(root, mid)?
        .into_iter()
        .map(|(name, data)| MailFile {
            name,
            data: crate::b64_encode(&data),
        })
        .collect())
}

/// What a save did: the folder, the names written, the names already there and left alone, and the
/// names that could not be written with the reason for the first.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WinlinkSaved {
    pub dir: String,
    pub saved: Vec<String>,
    pub exists: Vec<String>,
    pub failed: Vec<String>,
    pub why: Option<String>,
}

/// The attachments a save writes, under the names it writes them as: one (`index`) or all.
fn winlink_save_files(
    root: &Path,
    mid: &str,
    index: Option<usize>,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut files = winlink_message_files(root, mid)?;
    match index {
        None => Ok(files),
        Some(i) if i < files.len() => Ok(vec![files.swap_remove(i)]),
        Some(_) => Err("that message has no such attachment".into()),
    }
}

/// The folder the last save went to, and the message it was for. A replace writes only there, so a
/// path never comes back from the screen.
static WINLINK_SAVE_DIR: Mutex<Option<(String, PathBuf)>> = Mutex::new(None);

/// Saves one attachment (`index`) or all of a message's into a folder the operator picks in the
/// system's folder dialog. `None` when the dialog is cancelled, which writes nothing. A name already
/// in that folder is not written: it comes back in `exists`, and the screen asks before
/// [`winlink_attachment_replace`]. The callback form of the dialog, for the reason
/// `pick_data_folder` gives; driven from Rust, so the webview needs no dialog permission.
#[tauri::command(async)]
pub(crate) async fn winlink_attachment_save(
    app: tauri::AppHandle,
    folder: String,
    mid: String,
    index: Option<usize>,
) -> Result<Option<WinlinkSaved>, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let files = winlink_save_files(&winlink_folder_root(&folder)?, &mid, index)?;
    let mut dialog = app.dialog().file();
    if let Ok(dir) = app.path().download_dir().or_else(|_| app.path().home_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let Some(dir) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    *WINLINK_SAVE_DIR.lock().unwrap_or_else(|e| e.into_inner()) = Some((mid, dir.clone()));
    winlink_save_into(&dir, &files, None).map(Some)
}

/// Replaces the named files in the folder the last save of this message went to, after the
/// operator said yes. Only names that save reported are written.
#[tauri::command(async)]
pub(crate) fn winlink_attachment_replace(
    folder: String,
    mid: String,
    names: Vec<String>,
) -> Result<WinlinkSaved, String> {
    let dir = match &*WINLINK_SAVE_DIR.lock().unwrap_or_else(|e| e.into_inner()) {
        Some((saved_mid, dir)) if *saved_mid == mid => dir.clone(),
        _ => return Err("pick a folder first".into()),
    };
    let files = winlink_save_files(&winlink_folder_root(&folder)?, &mid, None)?;
    winlink_save_into(&dir, &files, Some(&names))
}

/// Writes `files` into `dir`: every one not already there, or with `replace`, exactly those named.
fn winlink_save_into(
    dir: &Path,
    files: &[(String, Vec<u8>)],
    replace: Option<&[String]>,
) -> Result<WinlinkSaved, String> {
    let pick: Vec<(String, &[u8])> = files
        .iter()
        .filter(|(n, _)| replace.is_none_or(|names| names.contains(n)))
        .map(|(n, d)| (n.clone(), &d[..]))
        .collect();
    let done = tempo_core::winlink::attachments::save_into(dir, &pick, replace.is_some())
        .map_err(|e| format!("could not save into {}: {e}", dir.display()))?;
    Ok(WinlinkSaved {
        dir: dir.display().to_string(),
        saved: done.saved,
        exists: done.exists,
        failed: done.failed,
        why: done.why,
    })
}

/// Takes a message back out of the outbox before it has gone.
///
/// ⚠️ **Refused with the token `sessionRunning` while a session runs.** The session read the
/// outbox when it started and offers what it read, so a message taken back mid-session still
/// crosses, and then lands in no folder, because the blob its bookkeeping would move is gone. The
/// UI also withholds the button while a session runs, but this refusal is the real guard: a remote
/// client reaches this command without that button.
#[tauri::command(async)]
pub(crate) fn winlink_outbox_cancel(mid: String) -> Result<(), String> {
    winlink_outbox_cancel_in(&WINLINK_SESSION, &winlink_dir(), &mid)
}

/// [`winlink_outbox_cancel`] with its session slot and folder in hand, so a test uses neither the
/// process-global slot nor the operator's mailbox.
///
/// The slot stays locked across the check and the removal, for the reason [`winlink_claim`] gives:
/// a connect that claimed the slot between the two would read the outbox with the message still in
/// it. Held this way, a connect waits until the message is gone, and its session never sees it.
fn winlink_outbox_cancel_in(
    slot: &Mutex<Option<WinlinkFeed>>,
    root: &Path,
    mid: &str,
) -> Result<(), String> {
    let mid = winlink_mid_bytes(mid)?;
    let slot = slot.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(f) = slot.as_ref() {
        if f.outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_none()
        {
            return Err("sessionRunning".into());
        }
    }
    tempo_core::winlink::outbox::open(root)
        .cancel(&mid)
        .map_err(|e| format!("could not take that message back: {e}"))
}

/// Re-derives `index.json` from the blobs and returns the fresh list. The recovery path the
/// mailbox module is designed around, surfaced as a button.
#[tauri::command(async)]
pub(crate) fn winlink_mailbox_rebuild() -> Result<Vec<WinlinkRow>, String> {
    let root = winlink_dir();
    tempo_core::winlink::mailbox::open(&root)
        .rebuild_index()
        .map_err(|e| format!("could not rebuild the Winlink index: {e}"))?;
    let state = tempo_core::winlink::restore::restore(&root)
        .map_err(|e| format!("could not read the Winlink mailbox: {e}"))?;
    Ok(winlink_rows_from(&state))
}

/// Records that the operator has read this message. Appends one journal row; idempotent in
/// effect (a second row supersedes the first, and compaction keeps the last).
#[tauri::command(async)]
pub(crate) fn winlink_mark_read(mid: String) -> Result<(), String> {
    let mid = winlink_mid_bytes(&mid)?;
    tempo_core::winlink::journal::open(&winlink_dir())
        .append(&tempo_core::winlink::journal::Event::Read {
            mid,
            at: now_unix(),
        })
        .map_err(|e| format!("could not record that as read: {e}"))
}

/// The mailbox folder, for a Settings "Reveal" button. Matches `all_txt_location`'s shape.
#[tauri::command(async)]
pub(crate) fn winlink_mailbox_location() -> Result<String, String> {
    Ok(winlink_dir().to_string_lossy().into_owned())
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Winlink — the session, and the account credential.
//
// Still the internet path: TCP to `server.winlink.org:8772`. Nothing below keys a radio, opens
// an audio device, or touches the transmit path, and `winlink_disconnect` is a CLEAN TEARDOWN,
// not a stop control — there is no transmitter here to stop. It must never be added to any
// cockpit's `stopControls`.
// ═════════════════════════════════════════════════════════════════════════════════════════════

/// The running Winlink session, if any.
///
/// One at a time, and a second `winlink_connect` **refuses rather than replaces**. That is the
/// opposite of `APRS_IS_FEED`, correctly: replacing a telemetry feed costs a few seconds of
/// spots, while replacing a mail session drops a socket mid-transfer with mail still outstanding
/// on the CMS. The operator disconnects first.
struct WinlinkFeed {
    /// Set to end the session. The pump observes it within one read timeout (2 s) even on a
    /// silent socket, which is what `the_stop_flag_ends_a_session_parked_in_read` proves.
    stop: Arc<std::sync::atomic::AtomicBool>,
    /// Live byte counters and connection flags, written by the socket thread.
    state: Arc<tempo_net::wl2k::SessionState>,
    /// Mirrored out of the driver after every chunk, so the status pane sees traces while the
    /// session runs rather than only when it ends.
    log: Arc<Mutex<tempo_app::winlink::SessionLog>>,
    /// How it ended, as one of `dto::WINLINK_OUTCOMES`. `None` while it is still running.
    outcome: Arc<Mutex<Option<String>>>,
}

static WINLINK_SESSION: Mutex<Option<WinlinkFeed>> = Mutex::new(None);

/// The Winlink account password's keychain entry.
///
/// Same service as every other connector, its own user slug — the pattern LoTW, QRZ, eQSL,
/// ClubLog, HRDLog, Cloudlog, WRL and RepeaterBook already ship. Write-only from the UI's point
/// of view: [`set_winlink_password`] stores it, [`winlink_connect`] reads it, and nothing ever
/// hands it back to the front end.
fn winlink_keychain() -> Result<keyring::Entry, String> {
    keyring::Entry::new(LOTW_KEYCHAIN_SERVICE, WINLINK_KEYCHAIN_USER)
        .map_err(|e| format!("keychain unavailable: {e}"))
}

/// The saved Winlink password from `entry`, for a connect that spends it. Read as every other
/// connector's key is ([`crate::stored_secret`]): only the keychain's genuine "no entry" is "no
/// password saved", and a locked or absent keyring says so instead, so the operator is told to
/// unlock it rather than to save a password that is already there.
fn stored_winlink_password(entry: &keyring::Entry) -> Result<String, String> {
    crate::stored_secret(
        entry,
        "no Winlink password is saved — enter one in Settings, or type it to connect once",
    )
}

/// Store (or, if `password` is empty, clear) the Winlink account password in the OS keychain.
/// Write-only: the password is never read back to the UI.
#[tauri::command(async)]
pub(crate) fn set_winlink_password(password: String) -> Result<(), String> {
    let entry = winlink_keychain()?;
    if password.is_empty() {
        clear_keychain_entry(&entry)?;
        conn_log("Winlink", "info", "password cleared from the OS keychain");
        return Ok(());
    }
    entry
        .set_password(&password)
        .map_err(|e| format!("couldn't save to the system keychain: {e}"))?;
    conn_log("Winlink", "ok", "password saved to the OS keychain");
    Ok(())
}

/// Remove the stored Winlink password from the OS keychain (idempotent).
#[tauri::command(async)]
pub(crate) fn clear_winlink_password() -> Result<(), String> {
    let r = clear_keychain_entry(&winlink_keychain()?);
    if r.is_ok() {
        conn_log("Winlink", "info", "password cleared from the OS keychain");
    }
    r
}

/// Mirrors the driver's log into a shared slot after every chunk.
///
/// The driver owns its [`tempo_app::winlink::SessionLog`] by value and lives on the socket
/// thread, so without this the status pane would see nothing until the session ended — which is
/// precisely when an operator has stopped needing to watch it.
///
/// ⚠️ **The mirror appends; it must never assign.** This runs once per chunk off the socket, so
/// `*slot = log.clone()` is O(n²) in the number of chunks — measured at 63 s of CPU for 16 MiB of
/// banner text a CMS is allowed to send, which is a denial of service in the status pane's own
/// bookkeeping. `mirror_into` copies the delta and carries the measurements; see its doc for why
/// the destination's own length is a sound cursor.
struct LiveDriver {
    /// The real driver: owns the B2F session and the mailbox.
    inner: tempo_app::winlink::Driver,
    /// Where the status command reads from.
    log: Arc<Mutex<tempo_app::winlink::SessionLog>>,
}

impl tempo_net::wl2k::ByteSession for LiveDriver {
    fn feed(&mut self, chunk: &[u8]) -> Vec<Vec<u8>> {
        let out = self.inner.feed(chunk);
        self.inner
            .log()
            .mirror_into(&mut self.log.lock().unwrap_or_else(|e| e.into_inner()));
        out
    }
    fn wants_close(&self) -> bool {
        self.inner.wants_close()
    }
}

/// Renders an [`tempo_net::wl2k::Outcome`] as one of `dto::WINLINK_OUTCOMES`.
///
/// A token the UI switches on, never prose to render — `AMP_REASONS`' rule. ⚠️ The `Io` variant's
/// own string is deliberately **dropped** here rather than concatenated into the token: it is an
/// `io::Error` rendering and belongs in the traces, not in a value a `switch` compares.
fn winlink_outcome_token(o: &tempo_net::wl2k::Outcome) -> &'static str {
    match o {
        tempo_net::wl2k::Outcome::Complete => "complete",
        tempo_net::wl2k::Outcome::Stopped => "stopped",
        tempo_net::wl2k::Outcome::PeerClosed => "peerClosed",
        tempo_net::wl2k::Outcome::Io(_) => "io",
    }
}

/// Normalises and checks the callsign a session will identify with.
///
/// Split out of [`winlink_connect`] so it can be tested without calling that command — which, on
/// a machine that HAS a stored Winlink password, would get past the check and open a real socket
/// to the public CMS. A unit test must never be able to do that, and the only reliable way to
/// guarantee it is to give the test something else to call.
///
/// Upper-cased because that is what goes into `;FW:`, the SID and the identity line, and the CMS
/// refuses an unknown callsign.
fn winlink_callsign(raw: &str) -> Result<String, String> {
    let call = raw.trim().to_ascii_uppercase();
    if !is_real_call(&call) {
        return Err("enter your callsign before connecting to Winlink".into());
    }
    Ok(call)
}

/// Takes the one session slot, or reports that a session is already running.
///
/// ⚠️ **The check and the claim are one critical section, and that is the whole point of this
/// function existing.** Testing the slot, dropping the lock, and filling it in later is a
/// check-then-act race whose effect is *remote*: two `winlink_connect` calls both find the slot
/// free, both open a socket to Winlink's own public CMS under one callsign, and the loser's stop
/// `Arc` is overwritten — so [`winlink_disconnect`] cannot stop the session it can no longer
/// name, and the operator has no control that reaches it. That is not a local bookkeeping bug and
/// no amount of "the UI only has one button" makes it one: a Tauri command is reachable from any
/// front-end code path, and `(async)` puts every call on its own thread.
///
/// The feed is built by the caller *before* this is called, so nothing fallible and nothing slow
/// happens under the lock — the keychain read and the socket come after the claim, and a caller
/// that fails there must [`winlink_release`] what it took.
fn winlink_claim(feed: WinlinkFeed) -> Result<(), String> {
    let mut slot = WINLINK_SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(f) = slot.as_ref() {
        // A finished session leaves its feed in place so the status pane keeps its last outcome;
        // only an unfinished one is a session still running.
        if f.outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_none()
        {
            return Err("a Winlink session is already running — disconnect it first".into());
        }
    }
    *slot = Some(feed);
    Ok(())
}

/// Gives the session slot back after a claim that never became a session.
///
/// Safe to clear outright rather than checking whose claim it is: while our claim sits there with
/// no outcome, [`winlink_claim`] refuses everyone, so the slot cannot have become someone else's.
fn winlink_release() {
    *WINLINK_SESSION.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Open one Winlink session to the CMS over telnet.
///
/// `password` is the operator's Winlink account password. An **empty** string means "use the one
/// in the OS keychain" (see [`set_winlink_password`]); anything else is used for this session
/// only and is not stored. Either way the value is moved into a `ClientConfig` — which derives
/// neither `Debug` nor `Serialize`, both pinned by tests in `tempo_core::winlink` — and is used
/// exactly once, by `secure::pr_response`, to answer the CMS's `;PQ:` challenge.
///
/// ⚠️ **The password hygiene rules, and they are rules:** it never crosses the telnet pre-login
/// (that prompt takes a fixed public doorway token, not this); it never reaches `conn_log`,
/// `applog`, an `eprintln!` or an error string; the capture tap starts recording only after the
/// pre-login and redacts the `;PR:` digest by default; and [`WinlinkSession`] has no field it
/// could travel in, pinned by `the_session_dto_cannot_carry_a_password`. **No error message in
/// this function may echo an argument** — an `io::Error` cannot contain the password, and nothing
/// here may add a `format!` that could.
#[tauri::command(async)]
pub(crate) fn winlink_connect(callsign: String, password: String) -> Result<(), String> {
    let call = winlink_callsign(&callsign)?;

    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let state = Arc::new(tempo_net::wl2k::SessionState::default());
    let log = Arc::new(Mutex::new(tempo_app::winlink::SessionLog::default()));
    let outcome: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    // CLAIM FIRST, and everything that can fail after it. The slot is what makes this station one
    // Winlink client rather than several, so it is taken before the keychain read, the mailbox
    // restore and the socket — see `winlink_claim` for what two concurrent callers cost when the
    // check and the claim are separate. Every `?` below this line must give the claim back.
    winlink_claim(WinlinkFeed {
        stop: stop.clone(),
        state: state.clone(),
        log: log.clone(),
        outcome: outcome.clone(),
    })?;
    let started = winlink_start(&call, password, &stop, &state, &log, &outcome);
    if let Err(e) = started {
        winlink_release();
        return Err(e);
    }
    conn_log("Winlink", "info", "connecting to the CMS over telnet");
    Ok(())
}

/// Reads the credential, opens the mailbox and puts the session on its own thread.
///
/// Split out of [`winlink_connect`] so the claim it runs under has exactly one release path: this
/// returns `Err` and the caller gives the slot back, rather than four early returns each having
/// to remember to.
///
/// ⚠️ The password hygiene rules are [`winlink_connect`]'s and they apply here — this is where the
/// value actually lives. **No error message in this function may echo an argument.**
fn winlink_start(
    call: &str,
    password: String,
    stop: &Arc<std::sync::atomic::AtomicBool>,
    state: &Arc<tempo_net::wl2k::SessionState>,
    log: &Arc<Mutex<tempo_app::winlink::SessionLog>>,
    outcome: &Arc<Mutex<Option<String>>>,
) -> Result<(), String> {
    // Empty means "the stored one". The keychain error is reported without ever rendering what it
    // was looking for.
    let password = if password.is_empty() {
        stored_winlink_password(&winlink_keychain()?)?
    } else {
        password
    };

    let cfg = tempo_core::winlink::ClientConfig {
        callsign: call.to_string(),
        // MOVED, never cloned, and this is its last mention by name.
        password,
    };
    let driver = tempo_app::winlink::Driver::new(&cfg, &winlink_dir(), now_unix)
        .map_err(|e| format!("could not open the Winlink mailbox: {e}"))?;

    let (t_stop, t_state, t_log, t_outcome) =
        (stop.clone(), state.clone(), log.clone(), outcome.clone());
    std::thread::Builder::new()
        .name("winlink".into())
        .spawn(move || {
            let mut sess = LiveDriver {
                inner: driver,
                log: t_log.clone(),
            };
            let mut capture = winlink_capture_tap(std::env::var_os(WINLINK_CAPTURE_ENV));
            let result = tempo_net::wl2k::run(
                tempo_net::wl2k::CMS_HOST,
                tempo_net::wl2k::CMS_PORT,
                tempo_net::wl2k::Login::new(&cfg.callsign, tempo_net::wl2k::CMS_TELNET_PASSWORD),
                &mut sess,
                &t_stop,
                &t_state,
                // No capture tap by default: a capture is a diagnostic an operator asks for, and
                // writing session bytes to disk unasked is the wrong default.
                capture.as_mut().map(|t| t as &mut dyn tempo_net::wl2k::Tap),
            );
            sess.inner
                .log()
                .mirror_into(&mut t_log.lock().unwrap_or_else(|e| e.into_inner()));
            let token = winlink_outcome_token(&result);
            if let tempo_net::wl2k::Outcome::Io(why) = &result {
                // The socket's own words go in the traces, where prose belongs.
                t_log
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .trace(format!("connection ended: {why}"));
            }
            conn_log("Winlink", if token == "io" { "err" } else { "ok" }, {
                // `stored()`, not `received().len()`: the MID list is bounded and the count is
                // not, so this stays true about mail on disk even for a session whose log filled.
                let stored = t_log.lock().unwrap_or_else(|e| e.into_inner()).stored();
                let log = t_log.lock().unwrap_or_else(|e| e.into_inner());
                format!(
                    "session ended ({token}); {stored} message(s) stored, {} sent, {} declined, \
                     {} unconfirmed",
                    log.sent(),
                    log.declined(),
                    log.unconfirmed()
                )
            });
            *t_outcome.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.to_string());
        })
        .map_err(|e| format!("could not start the Winlink session thread: {e}"))?;
    Ok(())
}

/// Names the file one session's bytes are captured to. Unset, nothing is written.
///
/// An environment variable and not a setting: a capture is something an operator does on purpose to
/// settle a wire question, and it holds their mail. `TraceTap` records only from the B2F handover
/// and redacts the `;PR:` response, and those two rules are what make the file possible to share.
const WINLINK_CAPTURE_ENV: &str = "NEXUS_WINLINK_CAPTURE";

/// The capture tap the operator asked for, if any. A capture that cannot be opened is reported and
/// the session goes on: the session is their mail, the capture a diagnostic.
fn winlink_capture_tap(path: Option<std::ffi::OsString>) -> Option<tempo_net::wl2k::TraceTap> {
    let path = PathBuf::from(path?);
    let header = format!(
        "# Nexus Winlink capture, B2F implementation {}. ;PR: is redacted. Holds message text.\n",
        String::from_utf8_lossy(tempo_core::winlink::b2f::SID_VERSION)
    );
    match tempo_net::wl2k::TraceTap::create(&path, &header) {
        Ok(tap) => Some(tap),
        Err(e) => {
            conn_log(
                "Winlink",
                "err",
                format!("could not open the capture file: {e}"),
            );
            None
        }
    }
}

/// Live state of the running session, or the last one's outcome.
#[tauri::command(async)]
pub(crate) fn winlink_session_status() -> Result<WinlinkSession, String> {
    let slot = WINLINK_SESSION.lock().unwrap_or_else(|e| e.into_inner());
    let Some(f) = slot.as_ref() else {
        return Ok(WinlinkSession::default());
    };
    let log = f.log.lock().unwrap_or_else(|e| e.into_inner());
    let outcome = f.outcome.lock().unwrap_or_else(|e| e.into_inner()).clone();
    Ok(WinlinkSession {
        running: outcome.is_none(),
        connected: f.state.connected.load(std::sync::atomic::Ordering::Relaxed),
        logged_in: f.state.logged_in.load(std::sync::atomic::Ordering::Relaxed),
        bytes_in: f.state.bytes_in.load(std::sync::atomic::Ordering::Relaxed),
        bytes_out: f.state.bytes_out.load(std::sync::atomic::Ordering::Relaxed),
        last_byte_unix: f
            .state
            .last_byte_unix
            .load(std::sync::atomic::Ordering::Relaxed),
        received: log
            .received()
            .iter()
            .map(|m| String::from_utf8_lossy(m).into_owned())
            .collect(),
        sent: log.sent(),
        declined: log.declined(),
        unconfirmed: log.unconfirmed(),
        traces: log.traces().to_vec(),
        outcome,
        failed: log.failed().map(str::to_owned),
    })
}

/// End the session cleanly. Sets the stop flag and returns; the pump observes it within one read
/// timeout.
///
/// ⚠️ It does **not** join the thread: a Tauri command that blocks for two seconds is a frozen
/// button. And it is **a clean teardown, NOT a stop control** — there is no transmitter here.
#[tauri::command(async)]
pub(crate) fn winlink_disconnect() -> Result<(), String> {
    let slot = WINLINK_SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(f) = slot.as_ref() {
        f.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        conn_log("Winlink", "info", "disconnecting");
    }
    Ok(())
}

#[cfg(test)]
mod tests;
