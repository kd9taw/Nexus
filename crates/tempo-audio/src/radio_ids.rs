//! What each radio shows of itself: the one table detection reads.
//!
//! One row per radio in [`RADIOS`]: what its USB socket reports, which of its ports is which, and
//! what it answers when it is asked what it is (kept for a later step; nothing here opens a port
//! or sends anything). **To add a radio: one row here, and one case in
//! `tests/fixtures/usb-lists.json`.** The rules that read the table are in [`crate::usbrig`].
//!
//! Three rules keep the table honest:
//! * a fact carries where it is from and how sure it is ([`Sure`]). An [`Sure::Assumed`] USB sign
//!   never names a model;
//! * a sign without a text of its own (a bare bridge chip) is shared by many radios, so it never
//!   names a model either. At most it says whose radio it looks like;
//! * two radios that show the same are both named, and neither is picked.

/// Where a fact is from, best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sure {
    /// The maker's own manual or reference.
    Maker,
    /// The maker's driver, or a public list of USB ids.
    List,
    /// A listing from a real radio, or a rule or note written for one, that somebody published or
    /// that reached this project.
    Seen,
    /// Nobody has shown it. Never names a model.
    Assumed,
}

/// The ports of a radio's USB socket, in the order of their USB interface numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ports {
    /// One port, for CAT.
    One,
    /// CAT first, then a port whose lines key the transmitter (PTT, CW, FSK).
    CatThenKeying,
    /// CAT first, then a port that never answers CAT.
    CatThenOther,
    /// Two or more ports, and which one is CAT is not known from their numbers.
    Unordered,
}

/// What a radio's USB socket shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UsbSign {
    pub vid: u16,
    pub pid: u16,
    /// A word of the USB product text that names the radio; `""` when it names only the chip.
    pub product: &'static str,
    /// The first word of the USB serial number, where that is the radio's name; `""` otherwise.
    pub serial: &'static str,
    pub ports: Ports,
    pub sure: Sure,
    pub source: &'static str,
}

/// How a radio says what it is when it is asked over CAT.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CatId {
    /// Not known, or it has no such question.
    None,
    /// The answer to `ID;`, without the final semicolon.
    Id(&'static str),
    /// The CI-V address it ships with, which is also its model code.
    Civ(u8),
}

/// One radio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RadioId {
    pub maker: &'static str,
    pub model: &'static str,
    /// Its number in [`crate::rigmodels::all_rig_models`]; 0 when that list does not have it.
    pub hamlib: u32,
    pub usb: &'static [UsbSign],
    /// Why it has no USB sign; `""` when it has one.
    pub no_usb: &'static str,
    /// The USB sound device it carries, by name; `""` when it has none or it is not known.
    pub sound: &'static str,
    pub cat: CatId,
    pub cat_source: &'static str,
}

/// The two-port Silicon Labs bridge in Yaesu's radios with a USB socket. It shows no model. The
/// number is never from a Yaesu manual: those give only what the two ports do.
const fn yaesu_pair(sure: Sure, source: &'static str) -> UsbSign {
    UsbSign {
        vid: 0x10C4,
        pid: 0xEA70,
        product: "",
        serial: "",
        ports: Ports::CatThenKeying,
        sure,
        source,
    }
}

/// Xiegu's two-port WCH bridge. Its driver's names say which port is CAT, its numbers do not.
const XIEGU_PAIR: &[UsbSign] = &[UsbSign {
    vid: 0x1A86,
    pid: 0x55D2,
    product: "",
    serial: "",
    ports: Ports::Unordered,
    sure: Sure::Seen,
    source: "the number: a public code repository; CAT on the -B port: Xiegu's CI-V paper for the \
             X6200, and an X6100 on Windows",
}];

/// An Icom behind a Silicon Labs bridge that carries the radio's name in its serial number. The
/// ones with two ports have two of these, `… A` for CAT and `… B`.
const fn icom_bridge(name: &'static str, sure: Sure, source: &'static str) -> UsbSign {
    UsbSign {
        vid: 0x10C4,
        pid: 0xEA60,
        product: "",
        serial: name,
        ports: Ports::One,
        sure,
        source,
    }
}

/// It has no USB socket for CAT, so what a computer sees is the cable's or the interface's.
const NO_SOCKET: &str = "no USB socket for CAT: a cable or an interface is in between";
/// The same, but its maker sells an interface that looks like the maker's later radios.
const BOX: &str =
    "no USB socket for CAT; Yaesu's SCU-17 box is assumed to show the bridge of its later radios";
/// The same, but it is a guess.
const NO_SOCKET_ASSUMED: &str = "assumed to have no USB socket for CAT: no source says so";
const NO_NUMBER: &str = "it has a USB socket for CAT, and nobody has shown its USB number";
const NOT_USB: &str = "a program or a network radio, not a USB device";
const NOTHING_FOUND: &str = "looked for, and no source found";

const MANUAL: &str = "the maker's manual";
const HAMLIB: &str = "Hamlib";
const ELECRAFT: &str = "the maker's manual; every Elecraft answers this, and OM; tells which";

const fn radio(
    maker: &'static str,
    model: &'static str,
    hamlib: u32,
    cat: CatId,
    cat_source: &'static str,
) -> RadioId {
    RadioId {
        maker,
        model,
        hamlib,
        usb: &[],
        no_usb: "",
        sound: "",
        cat,
        cat_source,
    }
}

/// Every radio in our list, and what is known of it. One without a USB sign says why.
pub const RADIOS: &[RadioId] = &[
    RadioId {
        usb: &[icom_bridge(
            "IC-7300",
            Sure::Seen,
            "the chip: Icom's service manual; the name: posts on a mailing list, 2017 and 2022",
        )],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-7300", 3073, CatId::Civ(0x94), MANUAL)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0C26,
            pid: 0x0052,
            product: "IC-7300MK2",
            serial: "",
            ports: Ports::CatThenOther,
            sure: Sure::Seen,
            source: "the number: a device profile in a public code repository; the two ports: \
                     Icom's CI-V guide",
        }],
        ..radio("Icom", "IC-7300MK2", 3094, CatId::Civ(0xB6), MANUAL)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0C26,
            pid: 0x0036,
            product: "IC-705",
            serial: "",
            ports: Ports::CatThenOther,
            sure: Sure::Seen,
            source: "the number: a device log in a public code repository and a driver site's \
                     listing; the two ports: Icom's advanced manual",
        }],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-705", 3085, CatId::Civ(0xA4), MANUAL)
    },
    RadioId {
        usb: &[icom_bridge(
            "IC-7610",
            Sure::Seen,
            "a test listing in a public code repository",
        )],
        ..radio("Icom", "IC-7610", 3078, CatId::Civ(0x98), MANUAL)
    },
    RadioId {
        usb: &[icom_bridge(
            "IC-9700",
            Sure::Seen,
            "the chips: Icom's service manual; the name: a test listing in a public \
             code repository",
        )],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-9700", 3081, CatId::Civ(0xA2), MANUAL)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Icom", "IC-7760", 3092, CatId::Civ(0xB2), HAMLIB)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Icom", "IC-905", 3090, CatId::Civ(0xAC), MANUAL)
    },
    RadioId {
        usb: &[icom_bridge(
            "IC-7100",
            Sure::Seen,
            "the chips: Icom's service manual; the name: udev rules in a public code repository",
        )],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-7100", 3070, CatId::Civ(0x88), MANUAL)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-718", 3013, CatId::Civ(0x5E), MANUAL)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Icom", "IC-7850 or IC-7851", 3075, CatId::Civ(0x8E), MANUAL)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Icom", "IC-7600", 3063, CatId::Civ(0x7A), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::List,
            "the number: lists of USB ids, for the chip; the ports: Yaesu's operation \
             manual",
        )],
        ..radio("Yaesu", "FTDX10", 1042, CatId::Id("ID0761"), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::List,
            "the chip: Yaesu's service manual; its number: lists of USB ids; the \
             ports: the operation manual",
        )],
        ..radio("Yaesu", "FTDX101D", 1040, CatId::Id("ID0681"), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::List,
            "the chip: Yaesu's service manual; its number: lists of USB ids; the \
             ports: the operation manual",
        )],
        ..radio("Yaesu", "FTDX101MP", 1044, CatId::Id("ID0682"), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::Seen,
            "the number: measured on one, in a public code repository; the ports: \
             Yaesu's operation manual",
        )],
        sound: "USB Audio Device",
        ..radio("Yaesu", "FT-710", 1049, CatId::Id("ID0800"), HAMLIB)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::Seen,
            "the number and the ports: a bench record in a public code repository",
        )],
        ..radio("Yaesu", "FTX-1", 1051, CatId::Id("ID0840"), HAMLIB)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::Seen,
            "the number: a listing somebody posted, our notes do not say where; the \
             ports: Yaesu's manual",
        )],
        sound: "USB Audio CODEC",
        ..radio("Yaesu", "FT-991A", 1035, CatId::Id("ID0670"), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(Sure::Assumed, "as on the FT-991A")],
        ..radio("Yaesu", "FT-991", 1035, CatId::Id("ID0570"), MANUAL)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::Seen,
            "the number: udev rules in a public code repository; the ports: Yaesu's \
             advance manual",
        )],
        ..radio(
            "Yaesu",
            "FT-891",
            1036,
            CatId::Id("ID0650"),
            "the maker's manual; Hamlib has another number",
        )
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-818/818ND", 1041, CatId::None, "")
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x10C4,
            pid: 0xEA60,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "a udev note on an amateur's web page",
        }],
        sound: "USB Audio CODEC",
        ..radio("Kenwood", "TS-590SG", 2037, CatId::Id("ID023"), MANUAL)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x10C4,
            pid: 0xEA60,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Assumed,
            source: "Kenwood names the chip maker, not the number",
        }],
        ..radio("Kenwood", "TS-590S", 2031, CatId::Id("ID021"), MANUAL)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x10C4,
            pid: 0xEA60,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Assumed,
            source: "the chips: Kenwood's schematic, which does not give the number. It has \
                     two of them, and unlike a Yaesu's, Standard is CAT and Enhanced keys the \
                     transmitter (Kenwood's manual)",
        }],
        ..radio("Kenwood", "TS-890S", 2041, CatId::Id("ID024"), MANUAL)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Kenwood", "TS-990S", 2039, CatId::Id("ID022"), MANUAL)
    },
    RadioId {
        no_usb: NO_NUMBER,
        ..radio("Elecraft", "K4", 2047, CatId::Id("ID017"), ELECRAFT)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0403,
            pid: 0x6001,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "a listing somebody posted, our notes do not say where",
        }],
        ..radio("Elecraft", "K3S", 2043, CatId::Id("ID017"), ELECRAFT)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Elecraft", "K3", 2029, CatId::Id("ID017"), ELECRAFT)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0403,
            pid: 0x6001,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "a listing somebody posted, our notes do not say where; of its cable",
        }],
        ..radio("Elecraft", "KX3", 2045, CatId::Id("ID017"), ELECRAFT)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0403,
            pid: 0x6001,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "a listing somebody posted, our notes do not say where; of its cable",
        }],
        ..radio("Elecraft", "KX2", 2044, CatId::Id("ID017"), ELECRAFT)
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio(
            "Flex",
            "SmartSDR CAT (Flex-6000/8000)",
            2036,
            CatId::Id("ID909"),
            "Hamlib; ID904 to ID909, by model",
        )
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Flex", "native SmartSDR", 23005, CatId::None, "")
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "Thetis", 2054, CatId::Id("ID019"), HAMLIB)
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "PowerSDR", 2048, CatId::Id("ID900"), HAMLIB)
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "piHPSDR", 2040, CatId::Id("ID019"), HAMLIB)
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "SDR Console", 2056, CatId::Id("ID019"), HAMLIB)
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "SDRuno", 2051, CatId::None, "")
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "Hamlib Dummy", 1, CatId::None, "")
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "NET rigctl", 2, CatId::None, "")
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "FLRig", 4, CatId::None, "")
    },
    RadioId {
        no_usb: NOT_USB,
        ..radio("Software", "TRX-Manager", 5, CatId::None, "")
    },
    RadioId {
        usb: XIEGU_PAIR,
        ..radio(
            "Xiegu",
            "X6100",
            3087,
            CatId::None,
            "not settled: A4 in one list, 70 in another",
        )
    },
    RadioId {
        usb: XIEGU_PAIR,
        ..radio("Xiegu", "X6200", 3091, CatId::Civ(0xA4), MANUAL)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio(
            "Xiegu",
            "G90",
            3088,
            CatId::None,
            "not settled: 70 in its manual, A4 in Hamlib",
        )
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Xiegu", "X5105", 3089, CatId::Civ(0x70), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Xiegu", "X108G", 3076, CatId::Civ(0x70), HAMLIB)
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0483,
            pid: 0xA34C,
            product: "QMX",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "udev rules in a public code repository",
        }],
        ..radio("QRP Labs", "QMX", 2057, CatId::None, "")
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x0483,
            pid: 0xA34C,
            product: "QDX",
            serial: "",
            ports: Ports::One,
            sure: Sure::Assumed,
            source: "a public code repository has a QDX; a QCX has no USB",
        }],
        ..radio("QRP Labs", "QCX or QDX", 2052, CatId::None, "")
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x1A86,
            pid: 0x7523,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "notes in a public code repository",
        }],
        ..radio("BG2FX", "FX-4 (C/CR/L)", 2053, CatId::None, "")
    },
    RadioId {
        usb: &[UsbSign {
            vid: 0x1A86,
            pid: 0x7523,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Seen,
            source: "public notes, our own do not say where",
        }],
        ..radio("(tr)uSDX", "(tr)uSDX", 2055, CatId::Id("ID020"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Lab599", "TX-500", 2050, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio(
            "Malachite",
            "Malachite DSP",
            2049,
            CatId::Id("ID020"),
            HAMLIB,
        )
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Eagle", 16013, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Orion", 16008, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Omni VII", 16011, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Pegasus", 16001, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Jupiter", 16002, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Argonaut V", 16007, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Ten-Tec", "Paragon", 16009, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Alinco", "DX-SR8", 17002, CatId::None, "")
    },
    RadioId {
        no_usb: NOTHING_FOUND,
        ..radio("Alinco", "DX-77", 17001, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-725", 3014, CatId::Civ(0x28), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-726", 3015, CatId::Civ(0x30), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-728", 3016, CatId::Civ(0x38), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-729", 3017, CatId::Civ(0x3A), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-7000", 3060, CatId::Civ(0x70), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-746", 3023, CatId::Civ(0x56), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-746PRO", 3046, CatId::Civ(0x66), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-756PROIII", 3057, CatId::Civ(0x6E), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-910", 3044, CatId::Civ(0x60), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-706MKIIG", 3011, CatId::Civ(0x58), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-706MKII", 3010, CatId::Civ(0x4E), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-706", 3009, CatId::Civ(0x48), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-703", 3055, CatId::Civ(0x68), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-756", 3026, CatId::Civ(0x50), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-756PRO", 3027, CatId::Civ(0x5C), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-756PROII", 3047, CatId::Civ(0x64), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-735", 3019, CatId::Civ(0x04), HAMLIB)
    },
    RadioId {
        usb: &[icom_bridge(
            "IC-7200",
            Sure::Seen,
            "a listing somebody posted, our notes do not say where",
        )],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-7200", 3061, CatId::Civ(0x76), MANUAL)
    },
    RadioId {
        usb: &[icom_bridge("IC-7410", Sure::Assumed, "as on the IC-7200")],
        ..radio("Icom", "IC-7410", 3067, CatId::Civ(0x80), MANUAL)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Icom", "IC-7700", 3062, CatId::Civ(0x74), MANUAL)
    },
    RadioId {
        no_usb: NO_SOCKET_ASSUMED,
        ..radio("Icom", "IC-7800", 3056, CatId::Civ(0x6A), HAMLIB)
    },
    RadioId {
        usb: &[icom_bridge(
            "IC-9100",
            Sure::Assumed,
            "the chips from the service manual, the name as on the IC-7100",
        )],
        sound: "USB Audio CODEC",
        ..radio("Icom", "IC-9100", 3068, CatId::Civ(0x7C), MANUAL)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-857/857D", 1022, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-897D", 1043, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-897", 1023, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-817/817ND", 1020, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-847", 1001, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-1000MP", 1024, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-1000", 1002, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-1000D", 1003, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-1000MP Mark-V", 1004, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-736R", 1010, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-100/100D", 1021, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-920", 1014, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-890", 1015, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-990", 1016, CatId::None, "")
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-450D", 1046, CatId::Id("ID0244"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Yaesu", "FT-450", 1027, CatId::Id("ID0241"), HAMLIB)
    },
    RadioId {
        no_usb: BOX,
        ..radio("Yaesu", "FT-950", 1028, CatId::Id("ID0310"), HAMLIB)
    },
    RadioId {
        no_usb: BOX,
        ..radio(
            "Yaesu",
            "FT-2000/2000D",
            1029,
            CatId::Id("ID0251"),
            "the maker's manual; the FT-2000D answers ID0252",
        )
    },
    RadioId {
        no_usb: NO_SOCKET_ASSUMED,
        ..radio("Yaesu", "FTDX5000", 1032, CatId::Id("ID0362"), MANUAL)
    },
    RadioId {
        no_usb: BOX,
        ..radio("Yaesu", "FTDX1200", 1034, CatId::Id("ID0583"), HAMLIB)
    },
    RadioId {
        usb: &[yaesu_pair(
            Sure::Seen,
            "the number: a listing somebody posted, our notes do not say where; the \
             ports: Yaesu's manual",
        )],
        ..radio(
            "Yaesu",
            "FTDX3000",
            1037,
            CatId::Id("ID0462"),
            "the maker's manual; Hamlib has another number",
        )
    },
    RadioId {
        no_usb: NO_SOCKET_ASSUMED,
        ..radio(
            "Yaesu",
            "FTDX9000 (D/Contest/MP)",
            1030,
            CatId::Id("ID0101"),
            "Hamlib; the Contest answers ID0102, the MP ID0103",
        )
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-480", 2028, CatId::Id("ID020"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-2000", 2014, CatId::Id("ID019"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-870S", 2010, CatId::Id("ID015"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-850", 2009, CatId::Id("ID009"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-50S", 2001, CatId::Id("ID013"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-440S", 2002, CatId::Id("ID004"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-450S", 2003, CatId::Id("ID010"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-570D", 2004, CatId::Id("ID017"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-570S", 2016, CatId::Id("ID018"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-690S", 2005, CatId::Id("ID011"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-790", 2007, CatId::Id("ID007"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-940S", 2011, CatId::Id("ID001"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-950SDX", 2013, CatId::Id("ID012"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Kenwood", "TS-140S", 2025, CatId::Id("ID006"), HAMLIB)
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio(
            "Kenwood",
            "TM-D710",
            2034,
            CatId::None,
            "it answers ID and a return with its name, not a number",
        )
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio(
            "Kenwood",
            "TM-V71",
            2035,
            CatId::None,
            "it answers ID and a return with its name, not a number",
        )
    },
    RadioId {
        no_usb: NO_SOCKET,
        ..radio("Elecraft", "K2", 2021, CatId::Id("ID017"), HAMLIB)
    },
    // Not in our list of radios, so it is named and no model is filled in.
    RadioId {
        usb: &[UsbSign {
            vid: 0x0C26,
            pid: 0x003A,
            product: "ID-52",
            serial: "",
            ports: Ports::One,
            sure: Sure::List,
            source: "a driver site's listing of Icom's driver",
        }],
        ..radio(
            "Icom",
            "ID-52",
            0,
            CatId::Civ(0xA6),
            "a public list of CI-V addresses",
        )
    },
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rigmodels::all_rig_models;

    /// A radio in our list with no row would be met by nobody until an operator had one, so each
    /// has a row, and each row has either a USB sign or the reason there is none.
    #[test]
    fn every_radio_in_our_list_has_a_usb_sign_or_a_reason() {
        let models = all_rig_models();
        assert!(models.len() > 100, "the list was read: {}", models.len());
        let missing: Vec<_> = models
            .iter()
            .filter(|(n, _)| !RADIOS.iter().any(|r| r.hamlib == *n))
            .collect();
        assert!(missing.is_empty(), "no row in RADIOS: {missing:?}");
        for r in RADIOS {
            assert_ne!(r.usb.is_empty(), r.no_usb.is_empty(), "{}", r.model);
            assert!(
                r.hamlib == 0 || models.iter().any(|(n, _)| *n == r.hamlib),
                "{}: {} is not in our list",
                r.model,
                r.hamlib
            );
        }
    }

    #[test]
    fn every_fact_says_where_it_is_from() {
        for r in RADIOS {
            assert!(r.usb.iter().all(|s| !s.source.is_empty()), "{}", r.model);
            assert!(
                r.cat == CatId::None || !r.cat_source.is_empty(),
                "{}",
                r.model
            );
        }
    }

    /// The row and our own list call a number by the same name, so a typing slip in the number
    /// cannot name one radio and fill in another.
    #[test]
    fn a_rows_number_is_that_radios_number() {
        let plain = |s: &str| -> String {
            s.chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>()
                .to_ascii_uppercase()
                .replace("MKII", "MK2")
        };
        for r in RADIOS.iter().filter(|r| !r.usb.is_empty() && r.hamlib != 0) {
            let ours = crate::rigmodels::rig_model_name(r.hamlib).unwrap();
            let word = r.model.split(' ').next().unwrap();
            assert!(
                plain(ours).contains(&plain(word)),
                "{} is {ours} in our list",
                r.model
            );
        }
    }
}
