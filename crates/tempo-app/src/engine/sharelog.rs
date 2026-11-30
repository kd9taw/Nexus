//! The engine's part in a shared station log ([`crate::sharelog`]): what Home does with a contact
//! a Client logged once it is in the log, and the contest switch a Client's changes carry.

use super::{upload_legs, Engine, PendingUpload, UploadOrigin};
use tempo_core::logbook::QsoRecord;

impl Engine {
    /// Whether this computer uploads to the services ([`crate::station::StationCore::uploads_here`]):
    /// not while it logs to another computer's log.
    pub fn uploads_here(&self) -> bool {
        self.station.uploads_here()
    }

    /// The operator's contest switch.
    pub(crate) fn contest_switch(&self) -> bool {
        self.settings.fd_active
    }

    /// On a Client of a shared station log, the contest switch its changes carry follows the
    /// operator's ([`crate::sharelog::Role::Client`]). Called with every settings change; no I/O.
    pub(crate) fn follow_contest_switch(&mut self) {
        if let crate::sharelog::Role::Client { contest } = &mut self.station.share {
            *contest = self.settings.fd_active;
        }
    }

    /// A contact a Client logged, now in Home's log: queued for Home's service uploads as Home's own
    /// contacts are. ⛔ Never for Home's local loggers (DXKeeper, N3FJP): those are the computer's
    /// that made the contact, which feeds its own, and a contact sent to Home's as well would be
    /// logged there twice.
    ///
    /// Held while `contest` — the Client's contest switch when it made the contact — was on, for
    /// THAT Client (`client`): released when it says its switch went off, never by Home's own
    /// switch. With Home's own switch on, held as Home's own contacts are, released by Home's.
    pub(crate) fn queue_peer_upload(&mut self, rec: QsoRecord, contest: bool, client: &str) {
        let owed = upload_legs::ALL & !(upload_legs::DXKEEPER | upload_legs::N3FJP);
        if contest {
            self.hold_upload_for(rec, owed, Some(client.to_string()));
            return;
        }
        if self.settings.fd_active {
            self.hold_upload_for(rec, owed, None);
            return;
        }
        self.station.enqueue_upload(PendingUpload {
            rec,
            origin: UploadOrigin::Live,
            legs: owed,
            attempts: 0,
            retry_after_unix: 0,
            corrected: false,
        });
    }
}
