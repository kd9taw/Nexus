// @vitest-environment jsdom
//
// Attachments on the Mail screen, rendered with a mocked `invoke`: adding files to a message with their
// size and time per transport, the picture shrink (offered, never applied without the click), the two
// size warnings, Save with its replace question and its program-file line, and Forward carrying the files.
// What the bytes do past the command boundary (the outbox, the save folder, cleaned names) is held in
// src-tauri/src/mail/tests.rs and crates/tempo-core/src/winlink/attachments.rs; the real canvas shrink in
// real Chrome is held by ui/probe/mail-probe.mjs.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmHost } from '../../confirm'
import { __resetDurableForTest } from '../../features/durableStore'
import { t } from '../../i18n'
import type { WinlinkRow } from '../../types'
import { MailView } from '../MailView'
import { bytesToBase64, hasLocation } from './attachFiles'
import { BARE_JPEG, withExif, withXmpPosition } from './gpsJpeg.testkit'
import {
  composeErrorText,
  durationText,
  INTERNET_BYTES_PER_SEC,
  MAX_FILES_BYTES,
  MAX_FILES_MB,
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
        { name: 'report.txt', len: 5, program: false },
        { name: 'setup.exe', len: 2, program: true },
      ],
      attachmentsTotal: 2,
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
  it('picks files with its own button, and keeps the system’s file box and its words off the screen', async () => {
    await compose()
    const box = screen.getByLabelText(t('mail.attach.add'), { selector: 'input' }) as HTMLInputElement
    expect(box.hidden).toBe(true)
    const opened = vi.spyOn(box, 'click')
    fireEvent.click(button('mail.attach.add'))
    expect(opened).toHaveBeenCalledTimes(1)
  })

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

describe('the size of the files', () => {
  /** A file that says it is `size` bytes, and records any attempt to read it. */
  const claims = (size: number, name: string) => {
    const file = zeros(1, name)
    const read = vi.fn(async () => new ArrayBuffer(1))
    Object.defineProperty(file, 'size', { value: size })
    Object.defineProperty(file, 'arrayBuffer', { value: read })
    return { file, read }
  }
  const tooBig = (names: string) => t('mail.attach.tooBig', { names, limit: MAX_FILES_MB })

  it('turns a file over the ceiling away without reading it, and says the ceiling', async () => {
    await compose()
    const video = claims(MAX_FILES_BYTES + 1, 'video.mp4')
    attach(video.file, zeros(5, 'notes.txt'))
    expect(await screen.findByText(tooBig('video.mp4'))).toBeTruthy()
    expect(await screen.findByText(t('mail.attach.row', { name: 'notes.txt', ...costs(5) }))).toBeTruthy()
    expect(video.read).not.toHaveBeenCalled()
    expect(tooBig('video.mp4')).toContain('8')
  })

  it('takes files up to the ceiling together, counting those already attached', async () => {
    await compose()
    const [a, b, c] = [claims(MAX_FILES_BYTES - 10, 'a.bin'), claims(11, 'b.bin'), claims(10, 'c.bin')]
    attach(a.file)
    await screen.findByText(t('mail.attach.row', { name: 'a.bin', ...costs(MAX_FILES_BYTES - 10) }))
    attach(b.file, c.file)
    expect(await screen.findByText(t('mail.attach.row', { name: 'c.bin', ...costs(10) }))).toBeTruthy()
    expect(screen.getByText(tooBig('b.bin'))).toBeTruthy()
    expect(b.read).not.toHaveBeenCalled()
  })

  it('is the ceiling the backend holds a message to', () => {
    const rust = readFileSync(resolve(__dirname, '../../../../crates/tempo-core/src/winlink/compose.rs'), 'utf8')
    const figure = /pub const MAX_FILES_BYTES: usize = ([\d_]+);/.exec(rust)![1]
    expect(Number(figure.replace(/_/g, ''))).toBe(MAX_FILES_BYTES)
    expect(composeErrorText('filesTooLarge')).toBe(t('mail.compose.error.filesTooLarge', { limit: MAX_FILES_MB }))
  })
})

describe('a file still being read', () => {
  /** A file whose read ends when the test says so. */
  const slow = (name: string) => {
    const file = zeros(3, name)
    let end!: (b: ArrayBuffer) => void
    const read = new Promise<ArrayBuffer>((r) => (end = r))
    Object.defineProperty(file, 'arrayBuffer', { value: () => read })
    return { file, end: () => end(new Uint8Array(3).buffer) }
  }
  const settle = () => new Promise((r) => setTimeout(r, 20))

  it('never lands in another message than the one it was picked for', async () => {
    await compose()
    const s = slow('private.bin')
    attach(s.file)
    await screen.findByText(t('mail.attach.reading'))
    fireEvent.click(button('mail.compose.discard'))
    fireEvent.click(button('mail.compose.new'))
    // The new message is not held up by the old one's read.
    expect(screen.queryByText(t('mail.attach.reading'))).toBeNull()
    s.end()
    await settle()
    expect(screen.queryByText(/private\.bin/)).toBeNull()
    expect((button('mail.compose.queue') as HTMLButtonElement).disabled).toBe(false)
  })

  it('holds Queue until it is in the message', async () => {
    await compose()
    const s = slow('late.bin')
    attach(s.file)
    await screen.findByText(t('mail.attach.reading'))
    const queue = button('mail.compose.queue') as HTMLButtonElement
    expect(queue.disabled).toBe(true)
    fireEvent.submit(queue.form!)
    await settle()
    expect(called('winlink_compose')).toHaveLength(0)
    s.end()
    await waitFor(() => expect(queue.disabled).toBe(false))
    fireEvent.click(queue)
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
    expect(composed()?.attachments).toEqual([{ name: 'late.bin', data: 'AAAA' }])
  })

  it('does not hold Queue when the read fails, and says why', async () => {
    await compose()
    const file = zeros(3, 'gone.bin')
    Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.reject(new Error('it moved')) })
    attach(file)
    expect(await screen.findByText(t('mail.attach.readFailed', { name: 'gone.bin', why: 'it moved' }))).toBeTruthy()
    await waitFor(() => expect((button('mail.compose.queue') as HTMLButtonElement).disabled).toBe(false))
  })

  it('cannot be picked while the message is on its way into the Outbox', async () => {
    let queued!: (mid: string) => void
    answers.winlink_compose = () => new Promise<string>((r) => (queued = r))
    await compose()
    fireEvent.click(button('mail.compose.queue'))
    await waitFor(() => expect(called('winlink_compose')).toHaveLength(1))
    expect((button('mail.attach.add') as HTMLButtonElement).disabled).toBe(true)
    expect((button('mail.compose.queue') as HTMLButtonElement).disabled).toBe(true)
    // A message started meanwhile is not closed when the first one lands.
    fireEvent.click(button('mail.compose.new'))
    queued('NEWMID')
    await settle()
    expect(screen.getByLabelText(t('mail.compose.to'))).toBeTruthy()
  })
})

describe('where a photo was taken', () => {
  const photo = (bytes: Uint8Array<ArrayBuffer>, name = 'shack.jpg') => new File([bytes], name, { type: 'image/jpeg' })

  it('is found in the EXIF block or the XMP text, in either byte order, and nowhere else', () => {
    expect(hasLocation(withExif(BARE_JPEG, 'position', true))).toBe(true)
    expect(hasLocation(withExif(BARE_JPEG, 'position', false))).toBe(true)
    expect(hasLocation(withXmpPosition(BARE_JPEG))).toBe(true)
    expect(hasLocation(withExif(BARE_JPEG, 'empty'))).toBe(false)
    expect(hasLocation(withExif(BARE_JPEG, 'none'))).toBe(false)
    expect(hasLocation(BARE_JPEG)).toBe(false)
    expect(hasLocation(new TextEncoder().encode('GPSLatitude in a text file'))).toBe(false)
    // Cut anywhere, it is an answer and never an error.
    const whole = withExif(BARE_JPEG, 'position')
    for (let n = 0; n < whole.length; n++) expect(typeof hasLocation(whole.subarray(0, n)), String(n)).toBe('boolean')
  })

  it('is said under the original, and no longer once a smaller size replaces it', async () => {
    offers.list = [{ side: 640, data: 'RUZHSA==', size: 4 }]
    await compose()
    attach(photo(withExif(BARE_JPEG, 'position')))
    expect(await screen.findByText(t('mail.attach.location'))).toBeTruthy()
    fireEvent.click(button('mail.attach.shrinkTo', { side: 640, size: sizeText(4) }))
    await waitFor(() => expect(screen.queryByText(t('mail.attach.location'))).toBeNull())
    expect(screen.queryByText(t('mail.attach.locationOnly'))).toBeNull()
  })

  it('is not said of a photo without it, and offers no smaller size where there is none', async () => {
    await compose()
    attach(photo(withExif(BARE_JPEG, 'none'), 'plain.jpg'))
    await screen.findByText(/plain\.jpg/)
    expect(screen.queryByText(t('mail.attach.locationOnly'))).toBeNull()
    expect(screen.queryByText(t('mail.attach.location'))).toBeNull()
    attach(photo(withExif(BARE_JPEG, 'position'), 'small.jpg'))
    expect(await screen.findByText(t('mail.attach.locationOnly'))).toBeTruthy()
    expect(screen.queryByText(t('mail.attach.location'))).toBeNull()
  })

  it('is said of a photo being forwarded', async () => {
    const bytes = withExif(BARE_JPEG, 'position')
    answers.winlink_attachments = [{ name: 'shack.jpg', data: bytesToBase64(bytes) }]
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Subject AAA/ }))
    await screen.findByText('All well here.')
    fireEvent.click(button('mail.reader.forward'))
    expect(await screen.findByText(t('mail.attach.locationOnly'))).toBeTruthy()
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
    answers.winlink_attachment_save = { dir: '/home/op/Downloads', saved: ['report.txt'], exists: [], failed: [], why: null }
    await read()
    fireEvent.click(button('mail.reader.saveOne', { name: 'report.txt' }))
    await waitFor(() => expect(called('winlink_attachment_save')).toHaveLength(1))
    expect(called('winlink_attachment_save')[0].args).toEqual({ folder: 'inbox', mid: 'AAA', index: 0 })
    expect(await screen.findByText(t('mail.reader.saved', { count: 1, dir: '/home/op/Downloads' }))).toBeTruthy()

    answers.winlink_attachment_save = {
      dir: '/home/op/Downloads',
      saved: ['report.txt', 'setup.exe'],
      exists: [],
      failed: [],
      why: null,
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
    answers.winlink_attachment_save = { dir: '/d', saved: ['report.txt'], exists: ['setup.exe'], failed: [], why: null }
    answers.winlink_attachment_replace = { dir: '/d', saved: ['setup.exe'], exists: [], failed: [], why: null }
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

  it('says which files were saved and which were not, when some could not be written', async () => {
    answers.winlink_attachment_save = {
      dir: '/d', saved: ['a.txt', 'c.txt'], exists: ['e.txt'], failed: ['b.txt'], why: 'the disk is full',
    }
    answers.winlink_attachment_replace = new Error('the disk went away')
    await read()
    fireEvent.click(button('mail.reader.saveAll'))
    fireEvent.click(within(await dialog()).getByRole('button', { name: t('mail.confirm.replace.yes') }))
    expect(await screen.findByText(t('mail.reader.savedNames', { names: 'a.txt, c.txt', dir: '/d' }))).toBeTruthy()
    expect(
      screen.getByText(t('mail.reader.notSaved', { names: 'b.txt, e.txt', why: 'the disk is full' })),
    ).toBeTruthy()
  })

  it('says so when the message holds more attachments than are listed, and again when it is forwarded', async () => {
    const message = answers.winlink_message as Record<string, unknown>
    answers.winlink_message = { ...message, attachmentsTotal: 600_000 }
    await read()
    const line = t('mail.reader.tooMany', { total: 600_000, shown: 2 })
    expect(screen.getByText(line)).toBeTruthy()
    fireEvent.click(button('mail.reader.forward'))
    await screen.findByLabelText(t('mail.compose.to'))
    expect(screen.getByText(line)).toBeTruthy()

    cleanup()
    answers.winlink_message = message
    await read()
    expect(screen.queryByText(t('mail.reader.tooMany', { total: 2, shown: 2 }))).toBeNull()
  })

  it('puts a warning line under a program file and none under a plain one', async () => {
    await read()
    expect(screen.getByText(t('mail.reader.programWarning', { name: 'setup.exe' }))).toBeTruthy()
    expect(screen.queryByText(t('mail.reader.programWarning', { name: 'report.txt' }))).toBeNull()
  })

  it('takes the backend’s word for what is a program, whatever the name looks like', async () => {
    answers.winlink_message = {
      ...(answers.winlink_message as object),
      attachments: [{ name: 'odd.txt', len: 1, program: true }],
      attachmentsTotal: 1,
    }
    await read()
    expect(screen.getByText(t('mail.reader.programWarning', { name: 'odd.txt' }))).toBeTruthy()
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
