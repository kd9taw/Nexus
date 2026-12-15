# A Winlink mailbox written by Nexus 1.26.1

`mailbox/` was written by the mailbox, journal and outbox code of the `v1.26.1` tag, byte for byte:
`generate.rs.txt` is the program, compiled against `crates/tempo-core/src/winlink/{mailbox,journal,
restore,outbox,message}.rs` taken from that tag with `git show v1.26.1:<path>` and nothing else. No file
here was written by hand.

What it holds, so a later build can be held to opening it with nothing lost:

| Folder | Message | State |
|---|---|---|
| Inbox | `INBOXREAD001` | received, then read |
| Inbox | `INBOXNEW0002` | received, unread, one attachment |
| Inbox | `INBOXNEW0003` | received, unread |
| Inbox | `NOJOURNAL004` | a blob with no journal row: arrival unknown, not unread |
| Inbox | `UNREADABLE05` | a file that is not a message: still listed |
| Outbox | `OUTQUEUED006` | queued |
| Unconfirmed | `OUTUNCONF007` | started crossing |
| Sent | `OUTSENT00008` | delivered, one attachment |
| Declined | `OUTDECL00009` | refused |

The outbox's journal keeps rows for the three messages that left it, as 1.26.1 leaves them.

To regenerate: copy those five files from the tag into `src/winlink/` of an empty crate with `serde`
(derive) and `serde_json`, put `generate.rs.txt` in as `src/main.rs`, and run it with an output folder.
