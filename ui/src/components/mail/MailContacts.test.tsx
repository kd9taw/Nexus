// @vitest-environment jsdom
//
// The address book, and what it does for To and Cc: names become addresses, shown before Queue and sent as
// shown. The backend's book is a stand-in that answers what it is told to; its own rules (names, damage,
// a group in a group) are held in crates/tempo-core/src/winlink/contacts.rs.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmHost } from '../../confirm'
import { __resetDurableForTest } from '../../features/durableStore'
import { t } from '../../i18n'
import type { WinlinkBook, WinlinkRow } from '../../types'
import { MailView } from '../MailView'
import { finish, offers, recipients } from './addressBook'
import { contactErrorText } from './mailText'

const BOOK: WinlinkBook = {
  contacts: [
    { name: 'Alan', address: 'W1AW@winlink.org', note: 'net control' },
    { name: 'Zoe', address: 'zoe@example.org', note: '' },
  ],
  groups: [
    { name: 'Net', members: ['Alan', 'Zoe', 'K1ABC'] },
    { name: 'Quiet', members: [] },
  ],
  damaged: null,
}

const invoked: { cmd: string; args: unknown }[] = []
const called = (cmd: string) => invoked.filter((i) => i.cmd === cmd).map((i) => i.args)
let answers: Record<string, unknown>
const invoke = async (cmd: string, args?: unknown) => {
  invoked.push({ cmd, args })
  const a = answers[cmd]
  if (a instanceof Error) throw a
  return typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a
}

const row = (mid: string, to: string[]): WinlinkRow => ({
  mid, from: 'N0CALL', to, subject: `Subject ${mid}`, date: '2026/12/01 12:00', bodyLen: 5, attachments: [], blobLen: 100,
  parsed: true, arrivedUnix: 1, unread: false,
})

type Key = Parameters<typeof t>[0]
const button = (key: Key, vals?: Record<string, string | number>) => screen.getByRole('button', { name: t(key, vals) })
const box = (key: Key) => screen.getByLabelText<HTMLInputElement>(t(key), { selector: 'input,textarea' })
const type = (key: Key, value: string) => fireEvent.change(box(key), { target: { value } })
// The list under a box; the sort menu of the folder list has options of its own.
const offered = () => [...document.querySelectorAll<HTMLElement>('.mail-offers [role="option"]')]
const goesTo = (addresses: string) => t('mail.book.goesTo', { addresses })
const loose = (names: string) => t('mail.book.loose', { names })

async function openMail() {
  render(
    <>
      <MailView />
      <ConfirmHost />
    </>,
  )
  await screen.findByText('Subject AAA')
}
async function compose() {
  await openMail()
  fireEvent.click(button('mail.compose.new'))
  type('mail.compose.subject', 'Net')
  type('mail.compose.body', 'Eight tonight')
}
async function openBook() {
  await openMail()
  fireEvent.click(button('mail.book.open'))
}

beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  invoked.length = 0
  localStorage.clear()
  __resetDurableForTest()
  answers = {
    winlink_mailbox_list: [row('AAA', ['N0CALL'])],
    winlink_folder_list: ({ folder }: { folder: string }) =>
      folder === 'sent' ? [row('S1', ['SMTP:ann@example.org', 'W1AW']), row('S2', ['KE7G', 'SMTP:ann@example.org'])] : [],
    winlink_folders: [],
    winlink_session_status: null,
    winlink_compose: 'NEWMID',
    winlink_draft: { draft: null, files: [], damaged: [] },
    winlink_contacts: BOOK,
    winlink_contact_save: BOOK,
    winlink_contact_remove: BOOK,
    winlink_group_save: BOOK,
    winlink_group_remove: BOOK,
    get_credentials_status: [{ id: 'winlink', stored: true, identity: 'N0CALL' }],
  }
})
afterEach(cleanup)

describe('who a message goes to', () => {
  it('a group goes to its members, shown first and sent as shown', async () => {
    await compose()
    type('mail.compose.to', 'net')
    type('mail.compose.cc', 'KE7G')
    await screen.findByText(goesTo('W1AW@winlink.org, zoe@example.org, K1ABC'))
    expect(called('winlink_compose')).toEqual([])
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
    expect(called('winlink_compose')[0]).toMatchObject({
      to: ['W1AW@winlink.org', 'zoe@example.org', 'K1ABC'], cc: ['KE7G'],
    })
  })

  it('the same address from a group and by hand goes once, however it is written', () => {
    expect(recipients(BOOK, { to: 'w1aw, Net, ZOE@example.org', cc: 'k1abc, Alan, KE7G' })).toEqual({
      to: ['w1aw', 'zoe@example.org', 'K1ABC'], cc: ['KE7G'], empty: [], loose: [],
    })
    expect(recipients(BOOK, { to: 'SMTP:zoe@example.org, Zoe', cc: '' }).to).toEqual(['SMTP:zoe@example.org'])
  })

  it('says nothing under a box that is only addresses', async () => {
    await compose()
    type('mail.compose.to', 'W1AW, K1ABC')
    expect(screen.queryByText(/W1AW, K1ABC/)).toBeNull()
  })

  it('a group nobody is left in is not queued', async () => {
    await compose()
    type('mail.compose.to', 'W1AW, Quiet')
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.error.groupEmpty'))
    expect(called('winlink_compose')).toEqual([])
  })

  it('Queue pressed before the book has been read waits for it', async () => {
    let answer = () => {}
    answers.winlink_contacts = () => new Promise((r) => { answer = () => r(BOOK) })
    await compose()
    type('mail.compose.to', 'Zoe')
    fireEvent.click(button('mail.compose.queue'))
    expect(called('winlink_compose')).toEqual([])
    answer()
    await waitFor(() => expect(called('winlink_compose')[0]).toMatchObject({ to: ['zoe@example.org'] }))
  })

  it('a word that is no contact, no group and no address is pointed out, not refused', async () => {
    expect(recipients(BOOK, { to: 'Zoey, zoe, NET, W1AW-7', cc: 'ann@example.org, RELIEF' }).loose).toEqual(['Zoey', 'RELIEF'])
    await compose()
    type('mail.compose.to', 'Zoe, K1ABC')
    type('mail.compose.cc', 'Alan')
    expect(document.querySelector('.mail-compose > .mail-note-warn')).toBeNull()
    type('mail.compose.to', 'Zoey, K1ABC')
    expect(document.querySelector('.mail-compose > .mail-note-warn')?.textContent).toBe(loose('Zoey'))
    // Tactical addresses made of letters are real ones.
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
    expect(called('winlink_compose')[0]).toMatchObject({ to: ['Zoey', 'K1ABC'] })
  })

  it('a contact renamed while a message names it is pointed out', async () => {
    answers.winlink_contact_save = { ...BOOK, contacts: [BOOK.contacts[0], { ...BOOK.contacts[1], name: 'Zoe Smith' }] }
    await compose()
    type('mail.compose.to', 'Zoe')
    await screen.findByText(goesTo('zoe@example.org'))
    fireEvent.click(button('mail.book.open'))
    fireEvent.click(button('mail.book.editNamed', { name: 'Zoe' }))
    type('mail.book.name', 'Zoe Smith')
    fireEvent.click(button('mail.book.save'))
    await screen.findByRole('button', { name: t('mail.book.editNamed', { name: 'Zoe Smith' }) })
    fireEvent.click(button('mail.draft.continue'))
    screen.getByText(loose('Zoe'))
  })

  for (const [what, answer, note] of [
    ['could not be read', new Error('link lost'), t('mail.book.loadFailed', { why: 'link lost' })],
    ['was damaged', { contacts: [], groups: [], damaged: 'contacts-damaged.json' }, t('mail.file.damaged', { names: 'contacts-damaged.json' })],
  ] as const) {
    it(`an address book that ${what}: a contact named in To is pointed out`, async () => {
      answers.winlink_contacts = answer
      await compose()
      await screen.findByText(note)
      type('mail.compose.to', 'Zoe')
      screen.getByText(loose('Zoe'))
    })
  }
})

describe('finishing an address', () => {
  it('offers groups, contacts and past recipients, and none twice', () => {
    const past = ['SMTP:ann@example.org', 'W1AW', 'KE7G', 'SMTP:ann@example.org']
    const text = (b: string) => offers(BOOK, past, b).map((o) => o.text)
    expect(text('n')).toEqual(['Net', 'Alan', 'ann@example.org'])
    expect(text('w1')).toEqual(['Alan'])
    expect(text('KE7G, an')).toEqual(['ann@example.org', 'Alan'])
    expect(text('Alan, al'), 'one already there').toEqual([])
    expect(text('w1aw, al'), 'by address as well').toEqual([])
    expect(text('ke7g'), 'nothing left to finish').toEqual([])
    expect(text('KE7G, ')).toEqual([])
    expect(finish('KE7G, an', { text: 'ann@example.org', about: '' })).toBe('KE7G, ann@example.org, ')
    expect(finish('n', { text: 'Net', about: '' })).toBe('Net, ')
  })

  for (const key of ['mail.compose.to', 'mail.compose.cc'] as const) {
    it(`${key}: by the keyboard and by a click`, async () => {
      await compose()
      type(key, 'n')
      await waitFor(() => expect(offered()).toHaveLength(3))
      fireEvent.keyDown(box(key), { key: 'ArrowDown' })
      expect(offered()[0].getAttribute('aria-selected')).toBe('true')
      expect(box(key).getAttribute('aria-activedescendant')).toBe(offered()[0].id)
      fireEvent.keyDown(box(key), { key: 'Enter' })
      expect(box(key).value).toBe('Net, ')
      type(key, 'Net, ke')
      expect(offered().map((o) => o.textContent)).toEqual([expect.stringContaining('KE7G')])
      fireEvent.click(offered()[0])
      expect(box(key).value).toBe('Net, KE7G, ')
      expect(offered()).toEqual([])
      type(key, 'Net, KE7G, ann')
      expect(offered()).toHaveLength(1)
      fireEvent.keyDown(box(key), { key: 'Escape' })
      expect(offered()).toEqual([])
      expect(called('winlink_compose')).toEqual([])
    })
  }
})

describe('the address book', () => {
  it('lists people and groups, and adds, changes and deletes them', async () => {
    await openBook()
    await screen.findByText('W1AW@winlink.org · net control')
    screen.getByText('Alan, Zoe, K1ABC')

    fireEvent.click(button('mail.book.newContact'))
    type('mail.book.name', 'Bob')
    type('mail.book.address', 'bob@example.org')
    type('mail.book.note', 'relay')
    answers.winlink_contact_save = { ...BOOK, contacts: [...BOOK.contacts, { name: 'Bob', address: 'bob@example.org', note: 'relay' }] }
    fireEvent.click(button('mail.book.save'))
    await screen.findByText('bob@example.org · relay')
    expect(called('winlink_contact_save')).toEqual([
      { was: null, contact: { name: 'Bob', address: 'bob@example.org', note: 'relay' } },
    ])

    fireEvent.click(button('mail.book.editNamed', { name: 'Alan' }))
    expect(box('mail.book.note').value).toBe('net control')
    type('mail.book.name', 'Alan B')
    fireEvent.click(button('mail.book.save'))
    await waitFor(() => expect(called('winlink_contact_save')[1]).toEqual({
      was: 'Alan', contact: { name: 'Alan B', address: 'W1AW@winlink.org', note: 'net control' },
    }))

    fireEvent.click(await screen.findByRole('button', { name: t('mail.book.editNamed', { name: 'Net' }) }))
    type('mail.book.members', 'Alan, K1ABC, ')
    fireEvent.click(button('mail.book.save'))
    await waitFor(() => expect(called('winlink_group_save')).toEqual([
      { was: 'Net', group: { name: 'Net', members: ['Alan', 'K1ABC'] } },
    ]))

    fireEvent.click(await screen.findByRole('button', { name: t('mail.book.deleteNamed', { name: 'Net' }) }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('mail.action.delete') }))
    await waitFor(() => expect(called('winlink_group_remove')).toEqual([{ name: 'Net' }]))
  })

  it('deleting somebody says which groups lose them, and Keep keeps them', async () => {
    await openBook()
    fireEvent.click(await screen.findByRole('button', { name: t('mail.book.deleteNamed', { name: 'Zoe' }) }))
    const ask = within(await screen.findByRole('dialog'))
    ask.getByText(t('mail.book.delete.contactInGroups', { names: 'Net' }))
    fireEvent.click(ask.getByRole('button', { name: t('mail.confirm.keep') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(called('winlink_contact_remove')).toEqual([])
    fireEvent.click(button('mail.book.deleteNamed', { name: 'Zoe' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('mail.action.delete') }))
    await waitFor(() => expect(called('winlink_contact_remove')).toEqual([{ name: 'Zoe' }]))
  })

  it('a refusal says why and leaves the form as typed', async () => {
    answers.winlink_group_save = new Error('groupInGroup')
    await openBook()
    fireEvent.click(button('mail.book.newGroup'))
    type('mail.book.name', 'Everybody')
    type('mail.book.members', 'Net, KE7G')
    fireEvent.click(button('mail.book.save'))
    await screen.findByText(t('mail.error.groupInGroup'))
    expect(box('mail.book.members').value).toBe('Net, KE7G')
  })

  it('has a sentence for every refusal the address book can give', () => {
    const rust = readFileSync(resolve(__dirname, '../../../../crates/tempo-core/src/winlink/contacts.rs'), 'utf8')
    const list = /CONTACT_ERROR_TOKENS: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)![1]
    const tokens = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1])
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of tokens) expect(contactErrorText(token), token).not.toBe(t('mail.action.failed', { why: token }))
    expect(contactErrorText('disk full')).toBe(t('mail.action.failed', { why: 'disk full' }))
  })

  it('from the logbook: the Winlink address of the base call, each station once', async () => {
    const logged = (call: string, name: string | null) => ({ call, name, band: '20m', mode: 'SSB' })
    answers.ask_log = ({ q }: { q: { kind: string; query: unknown } }) =>
      q.kind === 'page'
        ? { query: q.query, revision: 1, orderRev: 1, contentRev: 1, total: 4, logSize: 9, offset: 0, keys: [], editKeys: [],
            rows: [logged('KE7G/P', null), logged('VE7/KE7G', 'Sam'), logged('KE7GX', 'Lee, Jr'), logged('KE7G', 'Sam')] }
        : null
    await openBook()
    fireEvent.click(button('mail.book.newContact'))
    type('mail.book.fromLog', 'k')
    expect(called('ask_log')).toEqual([])
    type('mail.book.fromLog', 'ke7g')
    fireEvent.click(await screen.findByRole('button', { name: 'KE7G@winlink.org · Sam' }))
    expect(screen.getAllByRole('button', { name: /@winlink\.org/ })).toHaveLength(2)
    expect(called('ask_log')[0]).toMatchObject({ q: { query: { filter: { call: '*KE7G*' } } } })
    expect(box('mail.book.address').value).toBe('KE7G@winlink.org')
    expect(box('mail.book.name').value).toBe('Sam KE7G')
    // A name already typed is the operator's.
    fireEvent.click(screen.getByRole('button', { name: /KE7GX/ }))
    expect(box('mail.book.address').value).toBe('KE7GX@winlink.org')
    expect(box('mail.book.name').value).toBe('Sam KE7G')
  })

  it('a damaged book is named and mail still works', async () => {
    answers.winlink_contacts = { contacts: [], groups: [], damaged: 'contacts-damaged.json' }
    await compose()
    await screen.findByText(t('mail.file.damaged', { names: 'contacts-damaged.json' }))
    type('mail.compose.to', 'W1AW')
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
  })

  it('opened over a half-written message, the message is one button away', async () => {
    await compose()
    fireEvent.click(button('mail.book.open'))
    await screen.findByText('W1AW@winlink.org · net control')
    fireEvent.click(button('mail.draft.continue'))
    expect(box('mail.compose.body').value).toBe('Eight tonight')
    // And a message opened to read takes the book's place.
    fireEvent.click(button('mail.book.open'))
    fireEvent.click(screen.getByText('Subject AAA'))
    await waitFor(() => expect(screen.queryByText('W1AW@winlink.org · net control')).toBeNull())
  })
})
