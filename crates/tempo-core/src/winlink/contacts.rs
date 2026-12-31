//! The address book: the people and the groups the operator writes to.
//!
//! One file at the mailbox root, so it moves with the data folder like the mail:
//!
//! ```text
//! <root>/contacts.json  {"contacts":[{name,address,note}],"groups":[{name,members}]}
//! ```
//!
//! A contact is a name for an address. A group is a name for several people, and each member is a
//! contact's name or an address of its own: the group follows a contact whose address changes, and
//! the operator reads names in it. No two entries share a name, whatever the case of its letters,
//! because the name is what is typed in a message's To box.
//!
//! A group never holds a group. Nesting would make "who gets this?" a question with a long answer,
//! and a ring of groups one with none. It is refused with a word of its own, so the screen can say
//! so.
//!
//! Turning a name in the To box into addresses is the screen's (`mail/addressBook.ts`): it shows
//! the operator who a message goes to, and queues exactly that list.
//!
//! [`super::json_file`] says what holds for a crash in the middle of a write and for a file that
//! cannot be read. A second Nexus process on the same mailbox is not covered, as in
//! [`super::mailbox`].

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::{compose, json_file};

/// The address book, under the mailbox root.
pub const CONTACTS_FILE: &str = "contacts.json";

/// Every change reads the file, changes it and writes it, on threads of their own.
static CONTACTS_LOCK: Mutex<()> = Mutex::new(());

/// Every [`ContactError::Refused`] token, so the UI's sentences can be checked against them.
pub const CONTACT_ERROR_TOKENS: [&str; 7] = [
    "contactNameEmpty",
    "contactNameComma",
    "contactNameTaken",
    "contactAddress",
    "groupEmpty",
    "groupInGroup",
    "noSuchContact",
];

/// Why the address book was not changed.
#[derive(Debug)]
pub enum ContactError {
    /// Refused before anything was written, with one of [`CONTACT_ERROR_TOKENS`].
    Refused(&'static str),
    /// The disk refused.
    Io(io::Error),
}

impl From<io::Error> for ContactError {
    fn from(e: io::Error) -> Self {
        ContactError::Io(e)
    }
}

/// One person.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Contact {
    /// What the operator calls them.
    pub name: String,
    /// A callsign or an internet address, as typed.
    pub address: String,
    /// Anything the operator wants to remember.
    pub note: String,
}

/// Several people under one name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Group {
    /// What the operator calls them.
    pub name: String,
    /// Each a contact's name, or an address.
    pub members: Vec<String>,
}

/// The file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct File {
    contacts: Vec<Contact>,
    groups: Vec<Group>,
}

/// The address book as it now stands, in the order of the names.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Book {
    /// The people.
    pub contacts: Vec<Contact>,
    /// The groups.
    pub groups: Vec<Group>,
    /// The name a file that could not be understood was set aside under, the one time it is found.
    pub damaged: Option<String>,
}

/// The address book of the mailbox rooted at a directory. Holds only a path.
#[derive(Debug, Clone)]
pub struct Contacts {
    path: PathBuf,
}

/// Names the address book of the mailbox rooted at `root`. Creates nothing.
pub fn open(root: &Path) -> Contacts {
    Contacts {
        path: root.join(CONTACTS_FILE),
    }
}

/// Two names, or two addresses, that are the same one.
fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// A name as it is kept, if it can be one. A comma is what separates two addresses in the To box,
/// so a name with one could never be typed there.
fn name_ok(typed: &str) -> Result<String, ContactError> {
    let name = typed.trim();
    if name.is_empty() {
        return Err(ContactError::Refused("contactNameEmpty"));
    }
    if name.contains(',') {
        return Err(ContactError::Refused("contactNameComma"));
    }
    Ok(name.to_string())
}

impl File {
    /// Whether an entry other than the one being changed has this name.
    fn taken(&self, name: &str, but_contact: Option<&str>, but_group: Option<&str>) -> bool {
        let clash = |other: &str, but: Option<&str>| {
            same(other, name) && !but.is_some_and(|but| same(other, but))
        };
        self.contacts.iter().any(|c| clash(&c.name, but_contact))
            || self.groups.iter().any(|g| clash(&g.name, but_group))
    }

    /// The members as they are kept: contacts by the contact's own name, addresses as typed, each
    /// person once.
    fn members(&self, group: &str, typed: &[String]) -> Result<Vec<String>, ContactError> {
        let mut out: Vec<String> = Vec::new();
        let mut seen: Vec<String> = Vec::new();
        for one in typed.iter().map(|m| m.trim()).filter(|m| !m.is_empty()) {
            if same(one, group) || self.groups.iter().any(|g| same(&g.name, one)) {
                return Err(ContactError::Refused("groupInGroup"));
            }
            let (kept, address) = match self.contacts.iter().find(|c| same(&c.name, one)) {
                Some(c) => (c.name.as_str(), c.address.as_str()),
                None => (one, one),
            };
            let person = compose::wire_address(address)
                .map_err(|_| ContactError::Refused("contactAddress"))?
                .to_lowercase();
            if !seen.contains(&person) {
                seen.push(person);
                out.push(kept.to_string());
            }
        }
        if out.is_empty() {
            return Err(ContactError::Refused("groupEmpty"));
        }
        Ok(out)
    }
}

impl Contacts {
    fn read(&self) -> io::Result<(File, Option<String>)> {
        let read = json_file::read::<File>(&self.path)?;
        Ok((read.value.unwrap_or_default(), read.set_aside))
    }

    /// Reads the book, changes it and writes it, all under the lock. A refusal writes nothing.
    fn change(
        &self,
        what: impl FnOnce(&mut File) -> Result<(), ContactError>,
    ) -> Result<Book, ContactError> {
        let _g = CONTACTS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (mut file, damaged) = self.read()?;
        what(&mut file)?;
        file.contacts.sort_by_cached_key(|c| c.name.to_lowercase());
        file.groups.sort_by_cached_key(|g| g.name.to_lowercase());
        json_file::write(&self.path, &file)?;
        Ok(Book {
            contacts: file.contacts,
            groups: file.groups,
            damaged,
        })
    }

    /// The address book. Writes nothing, except to set a damaged file aside.
    pub fn load(&self) -> io::Result<Book> {
        let _g = CONTACTS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (file, damaged) = self.read()?;
        Ok(Book {
            contacts: file.contacts,
            groups: file.groups,
            damaged,
        })
    }

    /// Adds a contact, or with `was` changes the one of that name. The groups it is in follow a new
    /// name.
    pub fn save_contact(&self, was: Option<&str>, new: &Contact) -> Result<Book, ContactError> {
        let contact = Contact {
            name: name_ok(&new.name)?,
            address: new.address.trim().to_string(),
            note: new.note.trim().to_string(),
        };
        compose::wire_address(&contact.address)
            .map_err(|_| ContactError::Refused("contactAddress"))?;
        self.change(|file| {
            if file.taken(&contact.name, was, None) {
                return Err(ContactError::Refused("contactNameTaken"));
            }
            let Some(was) = was else {
                file.contacts.push(contact);
                return Ok(());
            };
            let old = file
                .contacts
                .iter_mut()
                .find(|c| same(&c.name, was))
                .ok_or(ContactError::Refused("noSuchContact"))?;
            let members = file.groups.iter_mut().flat_map(|g| g.members.iter_mut());
            for m in members.filter(|m| same(m, was)) {
                m.clone_from(&contact.name);
            }
            *old = contact;
            Ok(())
        })
    }

    /// Deletes a contact, and takes it out of every group it is in.
    pub fn remove_contact(&self, name: &str) -> Result<Book, ContactError> {
        self.change(|file| {
            let before = file.contacts.len();
            file.contacts.retain(|c| !same(&c.name, name));
            if file.contacts.len() == before {
                return Err(ContactError::Refused("noSuchContact"));
            }
            for g in &mut file.groups {
                g.members.retain(|m| !same(m, name));
            }
            Ok(())
        })
    }

    /// Adds a group, or with `was` changes the one of that name.
    pub fn save_group(&self, was: Option<&str>, new: &Group) -> Result<Book, ContactError> {
        let name = name_ok(&new.name)?;
        self.change(|file| {
            if file.taken(&name, None, was) {
                return Err(ContactError::Refused("contactNameTaken"));
            }
            let members = file.members(&name, &new.members)?;
            let group = Group { name, members };
            match was {
                None => file.groups.push(group),
                Some(was) => {
                    *file
                        .groups
                        .iter_mut()
                        .find(|g| same(&g.name, was))
                        .ok_or(ContactError::Refused("noSuchContact"))? = group;
                }
            }
            Ok(())
        })
    }

    /// Deletes a group. The people in it stay.
    pub fn remove_group(&self, name: &str) -> Result<Book, ContactError> {
        self.change(|file| {
            let before = file.groups.len();
            file.groups.retain(|g| !same(&g.name, name));
            if file.groups.len() == before {
                return Err(ContactError::Refused("noSuchContact"));
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("wl-contacts-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        root
    }

    fn contact(name: &str, address: &str) -> Contact {
        Contact {
            name: name.into(),
            address: address.into(),
            note: String::new(),
        }
    }

    fn group(name: &str, members: &[&str]) -> Group {
        Group {
            name: name.into(),
            members: members.iter().map(|m| m.to_string()).collect(),
        }
    }

    fn refusal(r: Result<Book, ContactError>) -> &'static str {
        match r {
            Err(ContactError::Refused(token)) => {
                assert!(CONTACT_ERROR_TOKENS.contains(&token), "{token}");
                token
            }
            other => panic!("not a refusal: {other:?}"),
        }
    }

    fn names(book: &Book) -> Vec<&str> {
        book.contacts.iter().map(|c| c.name.as_str()).collect()
    }

    #[test]
    fn people_and_groups_are_added_changed_and_deleted() {
        let root = tmp("edit");
        let c = open(&root);
        assert_eq!(c.load().unwrap(), Book::default());
        assert!(!root.exists(), "looking makes nothing");
        c.save_contact(None, &contact("  Zoe ", " K1ABC@winlink.org "))
            .unwrap();
        let with_note = Contact {
            note: "net control".into(),
            ..contact("alan", "alan@example.org")
        };
        let book = c.save_contact(None, &with_note).unwrap();
        assert_eq!(names(&book), ["alan", "Zoe"], "by name, whatever its case");
        assert_eq!(book.contacts[0], with_note);
        assert_eq!(book.contacts[1], contact("Zoe", "K1ABC@winlink.org"));
        c.save_group(None, &group("Net", &["zoe", "W1AW", ""]))
            .unwrap();

        // Another handle, as another launch has. A new name and address reach the group.
        let c = open(&root);
        assert_eq!(c.load().unwrap().groups, [group("Net", &["Zoe", "W1AW"])]);
        let book = c
            .save_contact(Some("Zoe"), &contact("Zoë", "K1XYZ"))
            .unwrap();
        assert_eq!(names(&book), ["alan", "Zoë"]);
        assert_eq!(book.groups, [group("Net", &["Zoë", "W1AW"])]);
        let book = c
            .save_group(Some("Net"), &group("Sunday net", &["alan", "Zoë"]))
            .unwrap();
        assert_eq!(book.groups, [group("Sunday net", &["alan", "Zoë"])]);

        // A deleted contact is in no group either; a deleted group leaves its people.
        let book = c.remove_contact("zoë").unwrap();
        assert_eq!(book.groups, [group("Sunday net", &["alan"])]);
        let book = c.remove_group("Sunday net").unwrap();
        assert!(book.groups.is_empty());
        assert_eq!(names(&book), ["alan"]);
        assert_eq!(c.load().unwrap(), book);
        assert_eq!(refusal(c.remove_contact("Zoë")), "noSuchContact");
        assert_eq!(refusal(c.remove_group("Net")), "noSuchContact");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_name_or_an_address_that_cannot_work_is_refused_and_nothing_is_written() {
        let root = tmp("refuse");
        let c = open(&root);
        c.save_contact(None, &contact("Alan", "W1AW")).unwrap();
        c.save_group(None, &group("Net", &["Alan"])).unwrap();
        let before = std::fs::read(root.join(CONTACTS_FILE)).unwrap();
        for (new, token) in [
            (contact(" ", "W1AW"), "contactNameEmpty"),
            (contact("Smith, Bob", "W1AW"), "contactNameComma"),
            (contact("ALAN", "K1ABC"), "contactNameTaken"),
            (contact("net", "K1ABC"), "contactNameTaken"),
            (contact("Bob", ""), "contactAddress"),
            (contact("Bob", "bob@nowhere"), "contactAddress"),
        ] {
            assert_eq!(refusal(c.save_contact(None, &new)), token, "{new:?}");
        }
        for (new, token) in [
            (group("", &["Alan"]), "contactNameEmpty"),
            (group("alan", &["W1AW"]), "contactNameTaken"),
            (group("Empty", &["", " "]), "groupEmpty"),
            (group("Odd", &["not an address"]), "contactAddress"),
        ] {
            assert_eq!(refusal(c.save_group(None, &new)), token, "{new:?}");
        }
        // Changing an entry that another window deleted does not bring it back.
        let gone = c.save_contact(Some("Bob"), &contact("Bob", "K1ABC"));
        assert_eq!(refusal(gone), "noSuchContact");
        assert_eq!(std::fs::read(root.join(CONTACTS_FILE)).unwrap(), before);
        // Its own name is not taken by itself.
        c.save_contact(Some("Alan"), &contact("ALAN", "W1AW"))
            .unwrap();
        c.save_group(Some("Net"), &group("NET", &["Alan"])).unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_group_in_a_group_is_refused() {
        let root = tmp("nested");
        let c = open(&root);
        c.save_group(None, &group("Net", &["W1AW"])).unwrap();
        for new in [group("All", &["K1ABC", "net"]), group("All", &["all"])] {
            assert_eq!(refusal(c.save_group(None, &new)), "groupInGroup");
        }
        // A changed group is held to it too, its own old name included.
        for new in [group("Net", &["NET"]), group("Net 2", &["Net"])] {
            assert_eq!(refusal(c.save_group(Some("Net"), &new)), "groupInGroup");
        }
        assert_eq!(c.load().unwrap().groups, [group("Net", &["W1AW"])]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_person_is_in_a_group_once() {
        let root = tmp("once");
        let c = open(&root);
        c.save_contact(None, &contact("Alan", "W1AW")).unwrap();
        let book = c
            .save_group(
                None,
                &group("Net", &["Alan", "w1aw@winlink.org", "K1ABC", "k1abc"]),
            )
            .unwrap();
        assert_eq!(book.groups, [group("Net", &["Alan", "K1ABC"])]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_write_that_cannot_finish_leaves_the_old_book_whole() {
        let root = tmp("crash");
        let c = open(&root);
        let old = c.save_contact(None, &contact("Alan", "W1AW")).unwrap();
        // The scratch file cannot be made, which stops the write before the rename, as a crash does.
        let scratch = root.join(format!("contacts.tmp.{}", std::process::id()));
        std::fs::create_dir(&scratch).unwrap();
        assert!(matches!(
            c.save_contact(None, &contact("Bob", "K1ABC")),
            Err(ContactError::Io(_))
        ));
        assert_eq!(c.load().unwrap(), old);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_damaged_book_is_set_aside_and_named_and_the_next_one_starts_clean() {
        let root = tmp("damaged");
        std::fs::create_dir_all(&root).unwrap();
        let c = open(&root);
        let damage = b"{\"contacts\":[{\"name\":\"Al";
        std::fs::write(root.join(CONTACTS_FILE), damage).unwrap();
        let book = c.load().unwrap();
        assert_eq!(book.damaged.as_deref(), Some("contacts-damaged.json"));
        assert!(book.contacts.is_empty());
        // Found by a change instead of a look: named all the same, and not written over.
        std::fs::write(root.join(CONTACTS_FILE), damage).unwrap();
        let book = c.save_contact(None, &contact("Bob", "K1ABC")).unwrap();
        assert_eq!(book.damaged.as_deref(), Some("contacts-damaged-2.json"));
        assert_eq!(names(&book), ["Bob"]);
        for name in ["contacts-damaged.json", "contacts-damaged-2.json"] {
            assert_eq!(std::fs::read(root.join(name)).unwrap(), damage);
        }
        assert_eq!(c.load().unwrap().damaged, None, "said once");
        let _ = std::fs::remove_dir_all(&root);
    }
}
