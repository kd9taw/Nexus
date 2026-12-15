// @vitest-environment jsdom
//
// Attachments on the Mail screen, rendered with a mocked `invoke`: adding files to a message with their
// size and time per transport, the picture shrink (offered, never applied without the click), the two
// size warnings, Save with its replace question and its program-file line, and Forward carrying the files.
// What the bytes do past the command boundary (the outbox, the save folder, cleaned names) is held in
// src-tauri/src/mail/tests.rs and crates/tempo-core/src/winlink/attachments.rs; the real canvas shrink in
// real Chrome is held by ui/probe/mail-probe.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmHost } from '../../confirm'
import { __resetDurableForTest } from '../../features/durableStore'
import { t } from '../../i18n'
import type { WinlinkRow } from '../../types'
import { MailView } from '../MailView'
import {
  composeErrorText,
  durationText,
  INTERNET_BYTES_PER_SEC,
  isProgramFile,
  RADIO_BYTES_PER_SEC,
  RADIO_WARN_KB,
  REPORTED_SERVER_LIMIT,
  sizeText,
} from './mailText'

const offers = vi.hoisted(() => ({ list: [] as { side: number; data: string; size: number }[] }))
vi.mock('./attachFiles', async (real) => ({
  ...(await real<typeof import('./attachFiles')>()),
  shrinkOffers: vi.fn(async () => offers.list),
}))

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

const row = (mid: string): WinlinkRow => ({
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
})

const called = (cmd: string) => invoked.filter((i) => i.cmd === cmd)
const button = (key: Parameters<typeof t>[0], vals?: Record<string, string | number>) =>
  screen.getByRole('button', { name: t(key, vals) })
const dialog = () => screen.findByRole('dialog')

/** What `winlink_compose` was last sent. */
const composed = () =>
  called('winlink_compose').slice(-1)[0]?.args as { attachments?: { name: string; data: string }[] } | undefined

function mount() {
  return render(
    <>
      <MailView />
      <ConfirmHost />
    </>,
  )
}

/** Opens a new message and fills what the backend needs. */
async function compose() {
  mount()
  await screen.findByText('Subject AAA')
  fireEvent.click(button('mail.compose.new'))
  fireEvent.change(screen.getByLabelText(t('mail.compose.to')), { target: { value: 'W1AW' } })
  fireEvent.change(screen.getByLabelText(t('mail.compose.subject')), { target: { value: 'Pictures' } })
  fireEvent.change(screen.getByLabelText(t('mail.compose.body'), { selector: 'textarea' }), { target: { value: 'See attached' } })
}

function attach(...files: File[]) {
  fireEvent.change(screen.getByLabelText(t('mail.attach.add')), { target: { files } })
}

const zeros = (n: number, name: string, type = 'application/octet-stream') =>
  new File([new Uint8Array(n)], name, { type })

/** The size and both times, as each attachment and the total state them. */
const costs = (bytes: number) => ({
  size: sizeText(bytes),
  radio: durationText(bytes, RADIO_BYTES_PER_SEC),
  internet: durationText(bytes, INTERNET_BYTES_PER_SEC),
})

beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  invoked.length = 0
  offers.list = []
  localStorage.clear()
  __resetDurableForTest()
  answers = {
    winlink_mailbox_list: [row('AAA')],
    winlink_folder_list: [],
    winlink_folders: [],
    winlink_session_status: IDLE,
    winlink_mark_read: undefined,
    winlink_search: [],
    winlink_compose: 'NEWMID',
    winlink_message: {
      mid: 'AAA',
      headers: [
        ['From', 'W1AW'],
        ['Subject', 'Field report'],
      ],
      body: 'All well here.',
      attachments: [
        { name: 'report.txt', len: 5 },
        { name: 'setup.exe', len: 2 },
      ],
    },
    winlink_attachments: [
      { name: 'report.txt', data: 'aGVsbG8=' },
      { name: 'setup.exe', data: 'TVo=' },
    ],
    get_credentials_status: [
      { id: 'winlink', connector: 'Winlink', stored: true, identity: 'N0CALL', uploads: false, enabled: true },
    ],
  }
})
afterEach(cleanup)

describe('attaching files to a message', () => {
  it('shows each file’s size and time by radio and by internet, and the whole message’s', async () => {
    await compose()
    attach(zeros(200_000, 'log.bin'), zeros(5, 'notes.txt', 'text/plain'))
    expect(await screen.findByText(t('mail.attach.row', { name: 'log.bin', ...costs(200_000) }))).toBeTruthy()
    expect(screen.getByText(t('mail.attach.row', { name: 'notes.txt', ...costs(5) }))).toBeTruthy()
    // The body is 12 bytes ("See attached").
    expect(screen.getByText(t('mail.attach.total', costs(200_000 + 5 + 12)))).toBeTruthy()
    // The figures are typical ones, and the screen says so.
    expect(
      screen.getByText(t('mail.attach.typical', { radio: RADIO_BYTES_PER_SEC, internet: INTERNET_BYTES_PER_SEC })),
    ).toBeTruthy()
  })

  it('puts the files in the Outbox with the message, byte for byte, and a removed one does not go', async () => {
    await compose()
    attach(new File(['hello'], 'notes.txt', { type: 'text/plain' }), zeros(3, 'drop.bin'))
    await screen.findByText(t('mail.attach.row', { name: 'drop.bin', ...costs(3) }))
    fireEvent.click(button('mail.attach.remove', { name: 'drop.bin' }))
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
    expect(composed()?.attachments).toEqual([{ name: 'notes.txt', data: 'aGVsbG8=' }])
  })

  it('says why the backend refused an attachment’s name or the message’s size', () => {
    expect(composeErrorText('attachmentName')).toBe(t('mail.compose.error.attachmentName'))
    expect(composeErrorText('tooLarge')).toBe(t('mail.compose.error.tooLarge'))
  })
})

describe('the picture shrink', () => {
  it('offers each smaller size with its new size, and changes nothing until one is clicked', async () => {
    offers.list = [
      { side: 1024, data: 'QUJDRA==', size: 48_000 },
      { side: 640, data: 'RUZHSA==', size: 20_000 },
    ]
    await compose()
    attach(zeros(300_000, 'shack.png', 'image/png'))
    await screen.findByRole('button', { name: t('mail.attach.shrinkTo', { side: 640, size: sizeText(20_000) }) })
    expect(button('mail.attach.shrinkTo', { side: 1024, size: sizeText(48_000) })).toBeTruthy()

    // Queued without the click: the picture as it was picked.
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
    const original = composed()!.attachments![0]
    expect(original.name).toBe('shack.png')
    expect(atob(original.data).length).toBe(300_000)

    // Queued after it: the shrunk JPEG, at the size the offer stated.
    cleanup()
    await compose()
    attach(zeros(300_000, 'shack.png', 'image/png'))
    fireEvent.click(
      await screen.findByRole('button', { name: t('mail.attach.shrinkTo', { side: 640, size: sizeText(20_000) }) }),
    )
    expect(await screen.findByText(t('mail.attach.row', { name: 'shack.jpg', ...costs(20_000) }))).toBeTruthy()
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(2))
    expect(composed()?.attachments).toEqual([{ name: 'shack.jpg', data: 'RUZHSA==' }])
  })

  it('offers nothing for a file that is not a picture', async () => {
    offers.list = [{ side: 640, data: 'QQ==', size: 1 }]
    await compose()
    attach(zeros(300_000, 'big.bin'))
    await screen.findByText(t('mail.attach.row', { name: 'big.bin', ...costs(300_000) }))
    expect(screen.queryByText(t('mail.attach.shrinkOffer'))).toBeNull()
  })
})

describe('the size warnings', () => {
  it('warns above the reported server limit, and still queues, because the limit is unmeasured', async () => {
    await compose()
    attach(zeros(REPORTED_SERVER_LIMIT - 1_000, 'under.bin'))
    await screen.findByText(t('mail.attach.row', { name: 'under.bin', ...costs(REPORTED_SERVER_LIMIT - 1_000) }))
    expect(screen.queryByText(t('mail.attach.overReported', { limit: REPORTED_SERVER_LIMIT }))).toBeNull()
    attach(zeros(2_000, 'over.bin'))
    expect(await screen.findByText(t('mail.attach.overReported', { limit: REPORTED_SERVER_LIMIT }))).toBeTruthy()
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
  })

  it('warns above the operator’s radio figure, which they can change and which is kept', async () => {
    await compose()
    const radioWarning = (kb: number, bytes: number) =>
      t('mail.attach.overRadio', { kb, time: durationText(bytes, RADIO_BYTES_PER_SEC) })
    const total = 20_000 + 12
    attach(zeros(20_000, 'pic.bin'))
    await screen.findByText(t('mail.attach.row', { name: 'pic.bin', ...costs(20_000) }))
    expect(screen.queryByText(radioWarning(RADIO_WARN_KB, total))).toBeNull()
    const figure = screen.getByLabelText(t('mail.attach.radioWarnLabel')) as HTMLInputElement
    expect(figure.value).toBe(String(RADIO_WARN_KB))
    fireEvent.change(figure, { target: { value: '10' } })
    expect(await screen.findByText(radioWarning(10, total))).toBeTruthy()

    cleanup()
    await compose()
    expect((screen.getByLabelText(t('mail.attach.radioWarnLabel')) as HTMLInputElement).value).toBe('10')
  })
})

describe('saving what arrived', () => {
  async function read() {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Subject AAA/ }))
    await screen.findByText('All well here.')
  }

  it('saves one or all into a folder the operator picks, and opens nothing', async () => {
    answers.winlink_attachment_save = { dir: '/home/op/Downloads', saved: ['report.txt'], exists: [] }
    await read()
    fireEvent.click(button('mail.reader.saveOne', { name: 'report.txt' }))
    await waitFor(() => expect(called('winlink_attachment_save')).toHaveLength(1))
    expect(called('winlink_attachment_save')[0].args).toEqual({ folder: 'inbox', mid: 'AAA', index: 0 })
    expect(await screen.findByText(t('mail.reader.saved', { count: 1, dir: '/home/op/Downloads' }))).toBeTruthy()

    answers.winlink_attachment_save = {
      dir: '/home/op/Downloads',
      saved: ['report.txt', 'setup.exe'],
      exists: [],
    }
    fireEvent.click(button('mail.reader.saveAll'))
    await waitFor(() => expect(called('winlink_attachment_save')).toHaveLength(2))
    expect(called('winlink_attachment_save')[1].args).toEqual({ folder: 'inbox', mid: 'AAA', index: null })
    expect(await screen.findByText(t('mail.reader.saved', { count: 2, dir: '/home/op/Downloads' }))).toBeTruthy()

    // Saving is the only thing those clicks did: no opener, no shell, no reveal.
    const reached = new Set(invoked.map((i) => i.cmd))
    for (const cmd of reached) expect(cmd, cmd).not.toMatch(/open|reveal|shell|exec|spawn|launch/i)
  })

  it('writes nothing when the folder dialog is cancelled', async () => {
    answers.winlink_attachment_save = null
    await read()
    fireEvent.click(button('mail.reader.saveAll'))
    await waitFor(() => expect(called('winlink_attachment_save')).toHaveLength(1))
    expect(called('winlink_attachment_replace')).toHaveLength(0)
    expect(screen.queryByText(/Downloads/)).toBeNull()
  })

  it('asks before replacing a file already in the folder, and replaces only on yes', async () => {
    answers.winlink_attachment_save = { dir: '/d', saved: ['report.txt'], exists: ['setup.exe'] }
    answers.winlink_attachment_replace = { dir: '/d', saved: ['setup.exe'], exists: [] }
    await read()

    fireEvent.click(button('mail.reader.saveAll'))
    let ask = await dialog()
    expect(ask.textContent).toContain(t('mail.confirm.replace.body', { count: 1, names: 'setup.exe' }))
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.confirm.keep') }))
    expect(await screen.findByText(t('mail.reader.kept', { count: 1 }), { exact: false })).toBeTruthy()
    expect(called('winlink_attachment_replace')).toHaveLength(0)

    fireEvent.click(button('mail.reader.saveAll'))
    ask = await dialog()
    fireEvent.click(within(ask).getByRole('button', { name: t('mail.confirm.replace.yes') }))
    await waitFor(() => expect(called('winlink_attachment_replace')).toHaveLength(1))
    expect(called('winlink_attachment_replace')[0].args).toEqual({ folder: 'inbox', mid: 'AAA', names: ['setup.exe'] })
    expect(await screen.findByText(t('mail.reader.saved', { count: 2, dir: '/d' }))).toBeTruthy()
  })

  it('puts a warning line under a program file and none under a plain one', async () => {
    await read()
    expect(screen.getByText(t('mail.reader.programWarning', { name: 'setup.exe' }))).toBeTruthy()
    expect(screen.queryByText(t('mail.reader.programWarning', { name: 'report.txt' }))).toBeNull()
  })

  it('knows a program file by its type, in any case', () => {
    for (const name of ['a.exe', 'B.BAT', 'x.cmd', 'y.msi', 'z.ps1', 'run.sh', 'm.jar', 'v.vbs', 's.scr', 'k.lnk'])
      expect(isProgramFile(name), name).toBe(true)
    for (const name of ['a.txt', 'b.jpg', 'c.pdf', 'exe', 'notes.exe.txt', 'form.xml'])
      expect(isProgramFile(name), name).toBe(false)
  })
})

describe('Forward', () => {
  it('starts a new message that carries the attachments', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Subject AAA/ }))
    await screen.findByText('All well here.')
    fireEvent.click(button('mail.reader.forward'))
    await waitFor(() => expect(called('winlink_attachments')).toHaveLength(1))
    expect(called('winlink_attachments')[0].args).toEqual({ folder: 'inbox', mid: 'AAA' })
    expect(await screen.findByText(t('mail.attach.row', { name: 'report.txt', ...costs(5) }))).toBeTruthy()
    expect((screen.getByLabelText(t('mail.compose.subject')) as HTMLInputElement).value).toBe('Fw: Field report')
    fireEvent.change(screen.getByLabelText(t('mail.compose.to')), { target: { value: 'W1AW' } })
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
    expect(composed()?.attachments).toEqual([
      { name: 'report.txt', data: 'aGVsbG8=' },
      { name: 'setup.exe', data: 'TVo=' },
    ])
  })
})
