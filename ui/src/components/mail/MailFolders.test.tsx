// @vitest-environment jsdom
//
// Folders, Trash, search, sort, multi-select and mark unread on the Mail screen, rendered with a mocked
// `invoke`. What each action does to the mailbox, and what survives a crash, is held in
// crates/tempo-core/src/winlink/folders/ (tests.rs and proptests.rs); this file holds what the screen
// sends, what it asks first, and what it shows.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmHost } from '../../confirm'
import { __resetDurableForTest } from '../../features/durableStore'
import { t } from '../../i18n'
import type { WinlinkFolder, WinlinkRow } from '../../types'
import { MailView } from '../MailView'
import { folderErrorText, sortRows } from './mailText'

const invoked: { cmd: string; args: unknown }[] = []
let answers: Record<string, unknown>

const invoke = async (cmd: string, args?: unknown) => {
  invoked.push({ cmd, args })
  const a = answers[cmd]
  if (a instanceof Error) throw a
  return typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a
}

const IDLE = {
  running: false,
  connected: false,
  loggedIn: false,
  bytesIn: 0,
  bytesOut: 0,
  lastByteUnix: 0,
  received: [],
  sent: 0,
  declined: 0,
  unconfirmed: 0,
  traces: [],
  outcome: null,
  failed: null,
}

const row = (mid: string, over: Partial<WinlinkRow> = {}): WinlinkRow => ({
  mid,
  from: 'W1AW',
  to: ['N0CALL'],
  subject: `Subject ${mid}`,
  date: '2026/12/01 12:00',
  bodyLen: 5,
  attachments: [],
  blobLen: 100,
  parsed: true,
  arrivedUnix: 1,
  unread: false,
  ...over,
})

const FOLDERS: WinlinkFolder[] = [
  { key: 'inbox', name: '', total: 3, unread: 2 },
  { key: 'outbox', name: '', total: 1, unread: 0 },
  { key: 'unconfirmed', name: '', total: 1, unread: 0 },
  { key: 'sent', name: '', total: 0, unread: 0 },
  { key: 'declined', name: '', total: 0, unread: 0 },
  { key: 'trash', name: '', total: 2, unread: 0 },
  { key: 'u-1', name: 'Nets', total: 1, unread: 1 },
]

const INBOX = [row('AAA', { unread: true }), row('BBB', { unread: true }), row('CCC')]
const TRASH = [row('TTT1'), row('TTT2')]

const called = (cmd: string) => invoked.filter((i) => i.cmd === cmd)
const last = <T,>(xs: T[]): T => xs[xs.length - 1]
const button = (key: Parameters<typeof t>[0]) => screen.getByRole('button', { name: t(key) })
const tab = (name: string | RegExp) => screen.getByRole('tab', { name })
const tick = (mid: string) =>
  screen.getByRole('checkbox', { name: t('mail.select.row', { subject: `Subject ${mid}` }) })
const rowButton = (mid: string) => screen.getByRole('button', { name: new RegExp(`Subject ${mid}`) })
const dialog = () => screen.findByRole('dialog')

function mount() {
  return render(
    <>
      <MailView />
      <ConfirmHost />
    </>,
  )
}

beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  invoked.length = 0
  localStorage.clear()
  __resetDurableForTest()
  answers = {
    winlink_mailbox_list: INBOX,
    winlink_folder_list: (a: unknown) => {
      const f = (a as { folder: string }).folder
      if (f === 'trash') return TRASH
      if (f === 'outbox') return [row('OUT1')]
      if (f === 'unconfirmed') return [row('UNC1')]
      if (f === 'u-1') return [row('NNN', { unread: true })]
      return []
    },
    winlink_folders: FOLDERS,
    winlink_session_status: IDLE,
    winlink_mark_read: undefined,
    winlink_mark: 1,
    winlink_move: 1,
    winlink_delete: 1,
    winlink_trash_purge: 1,
    winlink_trash_empty: 2,
    winlink_folder_create: 'u-2',
    winlink_folder_rename: undefined,
    winlink_folder_remove: 1,
    winlink_search: [],
    winlink_message: { mid: 'AAA', headers: [], body: 'inbox text', attachments: [] },
    winlink_folder_message: { mid: 'NNN', headers: [], body: 'folder text', attachments: [] },
    get_credentials_status: [
      { id: 'winlink', connector: 'Winlink', stored: true, identity: 'N0CALL', uploads: false, enabled: true },
    ],
  }
})
afterEach(cleanup)

describe('the folder list', () => {
  it('has Trash and the operator’s own folders, each with its unread count', async () => {
    mount()
    expect(await screen.findByRole('tab', { name: /Nets/ })).toBeTruthy()
    expect(tab(new RegExp(t('mail.folder.trash')))).toBeTruthy()
    expect(tab(new RegExp(t('mail.folder.inbox'))).textContent).toContain('2')
    expect(tab(/Nets/).textContent).toContain('1')
    // A folder with nothing unread shows no count.
    expect(tab(new RegExp(t('mail.folder.trash'))).textContent).toBe(t('mail.folder.trash'))
  })

  it('still shows the built-in folders when the counts cannot be read', async () => {
    answers.winlink_folders = new Error('disk')
    mount()
    await screen.findByText('Subject AAA')
    for (const k of ['inbox', 'outbox', 'unconfirmed', 'sent', 'declined', 'trash'] as const) {
      expect(tab(t(`mail.folder.${k}`))).toBeTruthy()
    }
  })

  it('makes, renames and removes a folder, and says why a name is refused', async () => {
    mount()
    await screen.findByRole('tab', { name: /Nets/ })
    fireEvent.click(button('mail.folders.new'))
    fireEvent.change(screen.getByLabelText(t('mail.folders.name')), { target: { value: 'Traffic' } })
    answers.winlink_folder_create = new Error('folderNameTaken')
    fireEvent.click(button('mail.folders.create'))
    expect(await screen.findByText(t('mail.error.folderNameTaken'))).toBeTruthy()
    answers.winlink_folder_create = 'u-2'
    fireEvent.click(button('mail.folders.create'))
    await waitFor(() => expect(called('winlink_folder_create')).toHaveLength(2))
    expect(called('winlink_folder_create')[1].args).toEqual({ name: 'Traffic' })

    fireEvent.click(tab(/Nets/))
    await screen.findByText('Subject NNN')
    fireEvent.click(button('mail.folders.rename'))
    const name = screen.getByLabelText(t('mail.folders.name')) as HTMLInputElement
    expect(name.value).toBe('Nets')
    fireEvent.change(name, { target: { value: 'Weekly nets' } })
    fireEvent.click(button('mail.folders.saveName'))
    await waitFor(() => expect(called('winlink_folder_rename')).toHaveLength(1))
    expect(called('winlink_folder_rename')[0].args).toEqual({ folder: 'u-1', name: 'Weekly nets' })

    fireEvent.click(button('mail.folders.remove'))
    const ask = await dialog()
    expect(ask.textContent).toContain(t('mail.folders.removeConfirm.body', { count: 1 }))
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.folders.removeConfirm.yes') }))
    await waitFor(() => expect(called('winlink_folder_remove')).toHaveLength(1))
    expect(called('winlink_folder_remove')[0].args).toEqual({ folder: 'u-1' })
    await waitFor(() => expect(tab(new RegExp(t('mail.folder.inbox'))).getAttribute('aria-selected')).toBe('true'))
  })

  it('says why a folder could not be removed, and stays in it', async () => {
    const why = 'the Winlink mailbox could not be changed: Access is denied.'
    answers.winlink_folder_remove = new Error(why)
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: /Nets/ }))
    await screen.findByText('Subject NNN')
    fireEvent.click(button('mail.folders.remove'))
    const ask = await dialog()
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.folders.removeConfirm.yes') }))
    await waitFor(() => expect(called('winlink_folder_remove')).toHaveLength(1))
    expect((await screen.findByRole('alert')).textContent).toBe(t('mail.action.failed', { why }))
    expect(tab(/Nets/).getAttribute('aria-selected')).toBe('true')
  })

  it('offers rename and remove only on the operator’s own folders', async () => {
    mount()
    await screen.findByText('Subject AAA')
    expect(screen.queryByRole('button', { name: t('mail.folders.rename') })).toBeNull()
    expect(screen.queryByRole('button', { name: t('mail.folders.remove') })).toBeNull()
  })

  it('has a sentence for every refusal the folders can give', () => {
    const rust = readFileSync(resolve(__dirname, '../../../../crates/tempo-core/src/winlink/folders.rs'), 'utf8')
    const list = /FOLDER_ERROR_TOKENS: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)![1]
    const tokens = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1])
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of [...tokens, 'sessionRunning']) {
      expect(folderErrorText(token), token).not.toBe(t('mail.action.failed', { why: token }))
    }
    expect(folderErrorText('the disk said no')).toBe(t('mail.action.failed', { why: 'the disk said no' }))
  })
})

describe('selecting', () => {
  it('ticks, ctrl-clicks and shift-clicks a selection, and moves it in one action', async () => {
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.click(tick('AAA'))
    fireEvent.click(rowButton('CCC'), { shiftKey: true })
    expect(screen.getByText(t('mail.select.count', { count: 3 }))).toBeTruthy()
    fireEvent.click(rowButton('BBB'), { ctrlKey: true })
    expect(screen.getByText(t('mail.select.count', { count: 2 }))).toBeTruthy()
    // Ctrl and shift select; neither opens a message.
    expect(called('winlink_message')).toHaveLength(0)
    fireEvent.change(screen.getByLabelText(t('mail.action.moveTo')), { target: { value: 'u-1' } })
    fireEvent.click(button('mail.action.move'))
    await waitFor(() => expect(called('winlink_move')).toHaveLength(1))
    expect(called('winlink_move')[0].args).toEqual({ from: 'inbox', to: 'u-1', mids: ['AAA', 'CCC'] })
    await waitFor(() => expect(called('winlink_folders').length).toBeGreaterThan(1))
  })

  it('select all takes every row shown, and a plain click opens one message and clears the ticks', async () => {
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.click(screen.getByRole('checkbox', { name: t('mail.select.all') }))
    expect(screen.getByText(t('mail.select.count', { count: 3 }))).toBeTruthy()
    fireEvent.click(rowButton('BBB'))
    await screen.findByText('inbox text')
    expect(screen.queryByRole('toolbar', { name: t('mail.select.aria') })).toBeNull()
  })

  it('marks a selection unread and read', async () => {
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.click(tick('CCC'))
    fireEvent.click(button('mail.action.markUnread'))
    await waitFor(() => expect(called('winlink_mark')).toHaveLength(1))
    expect(called('winlink_mark')[0].args).toEqual({ folder: 'inbox', mids: ['CCC'], read: false })
    fireEvent.click(tick('AAA'))
    fireEvent.click(button('mail.action.markRead'))
    await waitFor(() => expect(called('winlink_mark')).toHaveLength(2))
    expect(called('winlink_mark')[1].args).toEqual({ folder: 'inbox', mids: ['AAA'], read: true })
  })
})

describe('deleting', () => {
  it('deletes to Trash without asking, and refreshes the list and the counts', async () => {
    mount()
    await screen.findByText('Subject AAA')
    const before = called('winlink_folders').length
    fireEvent.click(tick('BBB'))
    fireEvent.click(button('mail.action.delete'))
    await waitFor(() => expect(called('winlink_delete')).toHaveLength(1))
    expect(called('winlink_delete')[0].args).toEqual({ from: 'inbox', mids: ['BBB'] })
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(called('winlink_folders').length).toBeGreaterThan(before))
  })

  it('deletes from Sent like anywhere else', async () => {
    answers.winlink_folder_list = (a: unknown) => ((a as { folder: string }).folder === 'sent' ? [row('SENT1')] : [])
    mount()
    fireEvent.click(tab(t('mail.folder.sent')))
    await screen.findByText('Subject SENT1')
    fireEvent.click(tick('SENT1'))
    fireEvent.click(button('mail.action.delete'))
    await waitFor(() => expect(called('winlink_delete')).toHaveLength(1))
    expect(called('winlink_delete')[0].args).toEqual({ from: 'sent', mids: ['SENT1'] })
  })

  it('in Trash deletes for good only after a confirm that says how many', async () => {
    mount()
    fireEvent.click(tab(new RegExp(t('mail.folder.trash'))))
    await screen.findByText('Subject TTT1')
    expect(screen.getByText(t('mail.folder.trashHint'))).toBeTruthy()
    fireEvent.click(tick('TTT1'))
    fireEvent.click(tick('TTT2'))
    expect(screen.queryByRole('button', { name: t('mail.action.delete') })).toBeNull()
    fireEvent.click(button('mail.action.deleteForever'))
    let ask = await dialog()
    expect(ask.textContent).toContain(t('mail.confirm.purge.body', { count: 2 }))
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.confirm.keep') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(called('winlink_trash_purge')).toHaveLength(0)

    fireEvent.click(button('mail.action.deleteForever'))
    ask = await dialog()
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.action.deleteForever') }))
    await waitFor(() => expect(called('winlink_trash_purge')).toHaveLength(1))
    expect(called('winlink_trash_purge')[0].args).toEqual({ mids: ['TTT1', 'TTT2'] })
  })

  it('empties Trash only after a confirm with the count', async () => {
    mount()
    fireEvent.click(tab(new RegExp(t('mail.folder.trash'))))
    await screen.findByText('Subject TTT1')
    fireEvent.click(button('mail.action.emptyTrash'))
    const ask = await dialog()
    expect(ask.textContent).toContain(t('mail.confirm.empty.body', { count: 2 }))
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.action.emptyTrash') }))
    await waitFor(() => expect(called('winlink_trash_empty')).toHaveLength(1))
  })

  it('says so when Empty Trash is refused on a computer driving the station', async () => {
    // Emptying a whole folder for good stays at the station's own screen, as a log purge does: the
    // client-mode bridge refuses it with `nexusClient:shackOnly`, and the screen must say that.
    answers.winlink_trash_empty = () => {
      throw 'nexusClient:shackOnly'
    }
    mount()
    fireEvent.click(tab(new RegExp(t('mail.folder.trash'))))
    await screen.findByText('Subject TTT1')
    fireEvent.click(button('mail.action.emptyTrash'))
    const ask = await dialog()
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.action.emptyTrash') }))
    await waitFor(() => expect(called('winlink_trash_empty')).toHaveLength(1))
    const why = t('client.refused.shackOnly')
    expect((await screen.findByRole('alert')).textContent).toBe(t('mail.action.failed', { why }))
    expect(screen.getByText('Subject TTT1')).toBeTruthy()
  })

  it('takes back from the Outbox, and offers neither Delete nor Move there', async () => {
    answers.winlink_outbox_cancel = undefined
    mount()
    fireEvent.click(tab(t('mail.folder.outbox')))
    await screen.findByText('Subject OUT1')
    fireEvent.click(tick('OUT1'))
    expect(screen.queryByRole('button', { name: t('mail.action.delete') })).toBeNull()
    expect(screen.queryByRole('button', { name: t('mail.action.move') })).toBeNull()
    const bar = screen.getByRole('toolbar', { name: t('mail.select.aria') })
    fireEvent.click(within(bar).getByRole('button', { name: t('mail.reader.cancel') }))
    await waitFor(() => expect(called('winlink_outbox_cancel')).toHaveLength(1))
    expect(called('winlink_outbox_cancel')[0].args).toEqual({ mid: 'OUT1' })
    expect(called('winlink_delete')).toHaveLength(0)
  })

  it('warns before deleting Unconfirmed mail, because it may have been delivered', async () => {
    mount()
    fireEvent.click(tab(t('mail.folder.unconfirmed')))
    await screen.findByText('Subject UNC1')
    fireEvent.click(tick('UNC1'))
    expect(screen.queryByRole('button', { name: t('mail.action.move') })).toBeNull()
    fireEvent.click(button('mail.action.delete'))
    let ask = await dialog()
    expect(ask.textContent).toContain(t('mail.confirm.unconfirmed.body', { count: 1 }))
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.confirm.keep') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(called('winlink_delete')).toHaveLength(0)
    fireEvent.click(button('mail.action.delete'))
    ask = await dialog()
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.confirm.unconfirmed.yes') }))
    await waitFor(() => expect(called('winlink_delete')).toHaveLength(1))
    expect(called('winlink_delete')[0].args).toEqual({ from: 'unconfirmed', mids: ['UNC1'] })
  })

  it('turns a refusal into the sentence for it', async () => {
    answers.winlink_delete = new Error('sessionRunning')
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.click(tick('AAA'))
    fireEvent.click(button('mail.action.delete'))
    expect(await screen.findByText(t('mail.error.sessionRunning'))).toBeTruthy()
  })
})

describe('searching', () => {
  it('searches the open folder, or every folder with the tick, and opens a hit where it is', async () => {
    answers.winlink_search = (a: unknown) =>
      (a as { folder: string | null }).folder === null ? [row('NNN', { folder: 'u-1', unread: true })] : [row('AAA')]
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.change(screen.getByLabelText(t('mail.search.label')), { target: { value: 'net' } })
    await waitFor(() => expect(called('winlink_search').length).toBeGreaterThan(0))
    expect(last(called('winlink_search')).args).toEqual({ query: 'net', folder: 'inbox' })
    await waitFor(() => expect(screen.queryByText('Subject BBB')).toBeNull())

    fireEvent.click(screen.getByRole('checkbox', { name: t('mail.search.allFolders') }))
    await waitFor(() => expect(last(called('winlink_search')).args).toEqual({ query: 'net', folder: null }))
    expect(await screen.findByText('Subject NNN')).toBeTruthy()
    expect(screen.getByText(new RegExp(t('mail.row.inFolder', { folder: 'Nets' })))).toBeTruthy()
    fireEvent.click(rowButton('NNN'))
    await screen.findByText('folder text')
    expect(last(called('winlink_folder_message')).args).toEqual({ folder: 'u-1', mid: 'NNN' })
    // Unread in a folder of the operator's: marked read where it is.
    await waitFor(() => expect(called('winlink_mark')).toHaveLength(1))
    expect(called('winlink_mark')[0].args).toEqual({ folder: 'u-1', mids: ['NNN'], read: true })
  })

  it('says so when nothing matches', async () => {
    mount()
    await screen.findByText('Subject AAA')
    fireEvent.change(screen.getByLabelText(t('mail.search.label')), { target: { value: 'zzz' } })
    expect(await screen.findByText(t('mail.search.none'))).toBeTruthy()
  })
})

describe('sorting', () => {
  const rows = [
    row('M1', { subject: 'bravo', from: 'K2', blobLen: 300, arrivedUnix: 30 }),
    row('M2', { subject: 'alpha', from: 'W1', blobLen: 100, arrivedUnix: null }),
    row('M3', { subject: 'Bravo', from: 'a9', blobLen: 300, arrivedUnix: 10 }),
    row('M4', { subject: 'charlie', from: 'K2', blobLen: 200, arrivedUnix: 20 }),
  ]
  const mids = (r: WinlinkRow[]) => r.map((x) => x.mid)
  const outbound = () => false

  it('sorts by each of four columns, both ways, and keeps ties in the order they came', () => {
    expect(mids(sortRows(rows, 'date', true, outbound))).toEqual(['M1', 'M4', 'M3', 'M2'])
    expect(mids(sortRows(rows, 'date', false, outbound))).toEqual(['M3', 'M4', 'M1', 'M2'])
    expect(mids(sortRows(rows, 'subject', false, outbound))).toEqual(['M2', 'M1', 'M3', 'M4'])
    expect(mids(sortRows(rows, 'subject', true, outbound))).toEqual(['M4', 'M1', 'M3', 'M2'])
    expect(mids(sortRows(rows, 'party', false, outbound))).toEqual(['M3', 'M1', 'M4', 'M2'])
    expect(mids(sortRows(rows, 'party', true, outbound))).toEqual(['M2', 'M1', 'M4', 'M3'])
    expect(mids(sortRows(rows, 'size', false, outbound))).toEqual(['M2', 'M4', 'M1', 'M3'])
    expect(mids(sortRows(rows, 'size', true, outbound))).toEqual(['M1', 'M3', 'M4', 'M2'])
    // An arrival that cannot be accounted for is last both ways: it is unknown, not oldest.
    expect(last(sortRows(rows, 'date', false, outbound)).mid).toBe('M2')
  })

  it('sorts outbound mail by its recipient', () => {
    const out = [row('O1', { to: ['ZZ9'], from: 'N0CALL' }), row('O2', { to: ['AA1'], from: 'N0CALL' })]
    expect(mids(sortRows(out, 'party', false, () => true))).toEqual(['O2', 'O1'])
  })

  it('is a choice on screen, and the list follows it', async () => {
    answers.winlink_mailbox_list = rows
    mount()
    await screen.findByText('alpha')
    fireEvent.change(screen.getByLabelText(t('mail.sort.label')), { target: { value: 'subject' } })
    fireEvent.click(button('mail.sort.descending'))
    const shown = [...document.querySelectorAll('.mail-row-subject')].map((e) => e.textContent)
    expect(shown).toEqual(['alpha', 'bravo', 'Bravo', 'charlie'])
  })
})

describe('a long folder', () => {
  // Promise: the list stays usable at 2,000 messages. jsdom does no layout, so this measures React's
  // work only; the real browser's time is measured by the mail probe.
  it('renders 2,000 messages, re-sorts and selects them all in reasonable time', async () => {
    answers.winlink_mailbox_list = Array.from({ length: 2000 }, (_, i) =>
      row(`M${String(i).padStart(6, '0')}`, { arrivedUnix: 2000 - i }),
    )
    const t0 = performance.now()
    mount()
    await screen.findByText('Subject M000000')
    const shown = performance.now() - t0
    // Found before the clock starts: a by-label or by-role query over 2,000 rows takes seconds in
    // jsdom on its own, and would be measured instead of the screen.
    const sort = document.querySelector('.mail-listbar select') as HTMLSelectElement
    const all = document.querySelector('.mail-listbar input[type=checkbox][aria-label]') as HTMLInputElement
    expect(sort.getAttribute('aria-label')).toBe(t('mail.sort.label'))
    expect(all.getAttribute('aria-label')).toBe(t('mail.select.all'))
    const t1 = performance.now()
    fireEvent.change(sort, { target: { value: 'subject' } })
    const sorted = performance.now() - t1
    const t2 = performance.now()
    fireEvent.click(all)
    const selected = performance.now() - t2
    expect(screen.getByText(t('mail.select.count', { count: 2000 }))).toBeTruthy()
    console.info(`2,000 messages in jsdom: shown ${shown.toFixed(0)} ms, sorted ${sorted.toFixed(0)} ms, all selected ${selected.toFixed(0)} ms`)
    expect(document.querySelectorAll('.mail-row')).toHaveLength(2000)
    expect(sorted).toBeLessThan(5000)
    expect(selected).toBeLessThan(5000)
  }, 30_000)
})
