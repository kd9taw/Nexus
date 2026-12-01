//! ⭐ **QRB — the distance between two locators, as a VHF contest scores it.**
//!
//! The rule is IARU Region 1's, from the *Rules IARU R1 50/70 MHz, 145 MHz and UHF/µW Contests*
//! (GC 2023), §1.10.1 "Scoring":
//!
//! > *"points will be scored based on one point per kilometre, i.e. the calculated distance in
//! > kilometres will be truncated to an integer value and 1 km will be added. The centre of each
//! > locator square is used for distance calculations. In order to make contest scores comparable,
//! > for the conversion from degrees to kilometres a factor of 111.2 should be used when
//! > calculating distances with the aid of the spherical geometry equation."*
//!
//! So: the centre of each six-character square, the spherical law of cosines for the central
//! angle in degrees, × 111.2, truncated, + 1. Two stations in the same square score 1.
//!
//! **A four-character locator** is read with `MM` appended, as §1.9.1 says for a 50 MHz contact
//! from outside Region 1: *"the received locator can be 4 digits and "MM" will be added as 5th and
//! 6th digit."*
//!
//! ⚠️ This is the CW/SSB/FM rule (and the shape of WSJT-X's EU VHF message, which carries a
//! six-character locator). The 50/70 MHz MGM contests score from the centre of the LARGE square
//! with 50 points inside one and a locator multiplier (§1.10.2); that is a different rule and not
//! this one.

/// The IARU Region 1 degrees-to-kilometres factor (§1.10.1).
pub const KM_PER_DEGREE: f64 = 111.2;

/// The centre of a locator square, `(lat, lon)` in degrees. Six characters, or four read as
/// `..MM`; anything else is `None`.
fn centre(locator: &str) -> Option<(f64, f64)> {
    let g = locator.trim().to_ascii_uppercase();
    let b = g.as_bytes();
    let (s1, s2) = match b.len() {
        6 => (b[4], b[5]),
        4 => (b'M', b'M'),
        _ => return None,
    };
    let field = |c: u8| (b'A'..=b'R').contains(&c).then(|| f64::from(c - b'A'));
    let digit = |c: u8| c.is_ascii_digit().then(|| f64::from(c - b'0'));
    let sub = |c: u8| (b'A'..=b'X').contains(&c).then(|| f64::from(c - b'A'));
    let lon =
        -180.0 + field(b[0])? * 20.0 + digit(b[2])? * 2.0 + sub(s1)? * (5.0 / 60.0) + 2.5 / 60.0;
    let lat = -90.0 + field(b[1])? * 10.0 + digit(b[3])? + sub(s2)? * (2.5 / 60.0) + 1.25 / 60.0;
    Some((lat, lon))
}

/// The distance between two locators in kilometres, by §1.10.1's equation, before truncation.
pub fn distance_km(a: &str, b: &str) -> Option<f64> {
    let (lat1, lon1) = centre(a)?;
    let (lat2, lon2) = centre(b)?;
    let (p1, p2) = (lat1.to_radians(), lat2.to_radians());
    let cos_c = p1.sin() * p2.sin() + p1.cos() * p2.cos() * (lon2 - lon1).to_radians().cos();
    // Rounding can carry the cosine a hair past ±1 for the same or antipodal squares.
    Some(cos_c.clamp(-1.0, 1.0).acos().to_degrees() * KM_PER_DEGREE)
}

/// ⭐ **The truncated QRB in kilometres** — what a row carries to the scorer. The contact's points
/// are this + 1 ([`PointsRule::ByDistance`](super::PointsRule::ByDistance)). `None` when either
/// locator cannot be read.
pub fn qrb_km(mine: &str, theirs: &str) -> Option<u32> {
    // Truncation, as the rule says; a distance is never negative.
    distance_km(mine, theirs).map(|km| km as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The reference numbers were computed apart from this file, with the same equation.
    #[test]
    fn known_distances_truncate_as_the_rule_says() {
        assert_eq!(qrb_km("JN18EU", "IO91WM"), Some(345));
        assert_eq!(qrb_km("JN18EU", "JO20DB"), Some(192));
        assert_eq!(qrb_km("JO20DB", "IN55CC"), Some(1188));
        assert_eq!(qrb_km("jn18eu", "jn18ev"), Some(4), "case does not matter");
    }

    #[test]
    fn the_same_square_is_zero_km() {
        assert_eq!(qrb_km("JN18EU", "JN18EU"), Some(0));
    }

    #[test]
    fn a_four_character_locator_is_read_as_its_mm_square() {
        assert_eq!(qrb_km("JN18EU", "JO21"), qrb_km("JN18EU", "JO21MM"));
        assert_eq!(qrb_km("JN18EU", "JO21"), Some(352));
    }

    #[test]
    fn an_unreadable_locator_has_no_distance() {
        for bad in ["", "JN1", "JN18E", "SN18EU", "JN18EZ", "JNX8EU", "JN18EU12"] {
            assert_eq!(qrb_km("JN18EU", bad), None, "{bad:?}");
        }
    }

    /// The law of cosines agrees with an independent haversine on the same sphere.
    #[test]
    fn the_equation_agrees_with_a_haversine() {
        let (a, b) = (
            (48.854_166_7_f64, 2.375_f64),
            (51.520_833_3_f64, -0.125_f64),
        );
        let r = KM_PER_DEGREE * 180.0 / std::f64::consts::PI;
        let (dl, dp) = ((b.1 - a.1).to_radians(), (b.0 - a.0).to_radians());
        let h = (dp / 2.0).sin().powi(2)
            + a.0.to_radians().cos() * b.0.to_radians().cos() * (dl / 2.0).sin().powi(2);
        let hav = 2.0 * r * h.sqrt().asin();
        assert!((distance_km("JN18EU", "IO91WM").unwrap() - hav).abs() < 0.01);
    }
}
