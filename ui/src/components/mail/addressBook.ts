// WHO A MESSAGE GOES TO. The To and Cc boxes hold what the operator types: addresses, and the names of
// contacts and groups from the address book (crates/tempo-core/src/winlink/contacts.rs). This turns the
// names into addresses. The composer shows its answer and Queue sends the same one, so what was shown is
// what goes.
import { t } from '../../i18n'
import type { WinlinkBook, WinlinkContact, WinlinkGroup } from '../../types'
import { addresses } from './mailText'

export const EMPTY_BOOK: WinlinkBook = { contacts: [], groups: [], damaged: null }

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** An address as the Winlink header writes it, without the header's prefix. */
export const plainAddress = (address: string) => address.trim().replace(/^smtp:\s*/i, '')

/** One mailbox, however its address is written: `w1aw`, `W1AW@winlink.org` and `SMTP:w1aw@winlink.org`
 *  are the same one, as they are on the wire. */
const mailbox = (address: string) => plainAddress(address).toLowerCase().replace(/@winlink\.org$/, '')

const findGroup = (book: WinlinkBook, name: string) => book.groups.find((g) => sameName(g.name, name))
const findContact = (book: WinlinkBook, name: string) => book.contacts.find((c) => sameName(c.name, name))

export interface Recipients {
  to: string[]
  cc: string[]
  /** Groups that were named and have nobody in them any more. */
  empty: string[]
  /** Words that are no contact and no group and do not look like an address. They go out as typed. */
  loose: string[]
}

/** The addresses the two boxes stand for, each mailbox once: a second one in To, and one in Cc that is
 *  already in To, is left out. */
export function recipients(book: WinlinkBook, draft: { to: string; cc: string }): Recipients {
  const seen = new Set<string>()
  const empty: string[] = []
  const loose: string[] = []
  const reach = (box: string) =>
    addresses(box)
      .flatMap((typed) => {
        const group = findGroup(book, typed)
        if (group?.members.length === 0) empty.push(group.name)
        if (!group && !findContact(book, typed) && !/[@\d]/.test(typed)) loose.push(typed)
        return group ? group.members : [typed]
      })
      .map((name) => findContact(book, name)?.address ?? name)
      .filter((address) => {
        const key = mailbox(address)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
  const to = reach(draft.to)
  return { to, cc: reach(draft.cc), empty, loose }
}

/** The groups a contact is in. */
export const groupsWith = (book: WinlinkBook, contact: WinlinkContact): WinlinkGroup[] =>
  book.groups.filter((g) => g.members.some((m) => sameName(m, contact.name)))

/** One line of the list under a box: what it puts there, and what it stands for. */
export interface Offer {
  text: string
  about: string
}

const MOST_OFFERS = 8

/** What could finish the word being typed: groups, contacts, and the addresses written to before. The word
 *  is what follows the last comma. Those that begin with it come first. */
export function offers(book: WinlinkBook, past: readonly string[], box: string): Offer[] {
  const cut = box.lastIndexOf(',') + 1
  const word = box.slice(cut).trim().toLowerCase()
  if (word === '') return []
  const have = new Set(addresses(box.slice(0, cut)).map((a) => mailbox(findContact(book, a)?.address ?? a)))
  const all: (Offer & { find: string[] })[] = [
    ...book.groups
      .filter((g) => !have.has(mailbox(g.name)))
      .map((g) => ({ text: g.name, about: t('mail.book.people', { count: g.members.length }), find: [g.name] })),
    ...book.contacts
      .filter((c) => !have.has(mailbox(c.address)))
      .map((c) => ({ text: c.name, about: plainAddress(c.address), find: [c.name, plainAddress(c.address)] })),
  ]
  for (const c of book.contacts) have.add(mailbox(c.address))
  for (const address of past.map(plainAddress)) {
    if (have.has(mailbox(address))) continue
    have.add(mailbox(address))
    all.push({ text: address, about: t('mail.book.past'), find: [address] })
  }
  const begins = (o: { find: string[] }) => o.find.some((f) => f.toLowerCase().startsWith(word))
  return all
    .filter((o) => o.text.toLowerCase() !== word && o.find.some((f) => f.toLowerCase().includes(word)))
    .sort((a, b) => Number(begins(b)) - Number(begins(a)))
    .slice(0, MOST_OFFERS)
    .map(({ text, about }) => ({ text, about }))
}

/** The box with the word being typed finished, ready for the next one. */
export function finish(box: string, offer: Offer): string {
  const before = box.slice(0, box.lastIndexOf(',') + 1)
  return `${before}${before && ' '}${offer.text}, `
}
