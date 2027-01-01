//! Stands in for `callsign.rs` when `vendor/freedv-backend/` is not in the tree: nothing is sent
//! under the signal and nothing is heard.

pub struct Callsign;

impl Callsign {
    pub const BUILT_IN: bool = false;

    pub fn open() -> Result<Self, String> {
        Ok(Self)
    }

    pub fn send(&mut self, _call: &[u8]) {}

    pub fn next_bit(&mut self) -> Option<f32> {
        None
    }

    pub fn hear(&mut self, _symbol: f32) -> Option<Vec<u8>> {
        None
    }

    pub fn forget_heard(&mut self) {}
}
