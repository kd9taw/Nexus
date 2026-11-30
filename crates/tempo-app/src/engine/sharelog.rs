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

    /// A contact a Client logged, now in Home's log: queued for Home's service uploads as Home's own
    /// contacts are, and held while `contest` — the Client's contest switch — was on, as Home holds
    /// its own. ⛔ Never for Home's local loggers (DXKeeper, N3FJP): those are the computer's that
    /// made the contact, which feeds its own, and a contact sent to Home's as well would be logged
    /// there twice.
    pub(crate) fn queue_peer_upload(&mut self, rec: QsoRecord, contest: bool) {
        if contest || self.settings.fd_active {
            self.hold_contest_upload(rec);
            return;
        }
        self.station.enqueue_upload(PendingUpload {
            rec,
            origin: UploadOrigin::Live,
            legs: upload_legs::ALL & !(upload_legs::DXKEEPER | upload_legs::N3FJP),
            attempts: 0,
            retry_after_unix: 0,
            corrected: false,
        });
    }
}
