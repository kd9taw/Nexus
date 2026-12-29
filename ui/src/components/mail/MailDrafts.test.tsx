// @vitest-environment jsdom
//
// The message being written outlives the Mail screen: kept while it is typed and when Mail is left, back
// with its files after a restart, gone once queued or discarded, and never replaced without a question.
// The backend's draft is a stand-in that keeps what it is given and answers late when told to; what the
// files on disk do is held in crates/tempo-core/src/winlink/drafts.rs. Leaving through the real App is
// held in App.mailDraft.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmHost } from '../../confirm'
import { __resetDurableForTest } from '../../features/durableStore'
import { t } from '../../i18n'
import type { WinlinkRow } from '../../types'
import { MailView } from '../MailView'
import { bytesToBase64 } from './attachFiles'

interface Kept {
  draft: { to: string; cc: string; subject: string; body: string }
  files: { name: string; data: string }[]
}
let disk: Kept | null
let damaged: string[]
/** How long the next save takes to reach the disk. */
let slowSave: number

const invoked: { cmd: string; args: unknown }[] = []
const called = (cmd: string) => invoked.filter((i) => i.cmd === cmd)
let answers: Record<string, unknown>

const invoke = async (cmd: string, args?: unknown) => {
  invoked.push({ cmd, args })
  const a = answers[cmd]
  if (a instanceof Error) throw a
  return typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a
}

const row: WinlinkRow = {
  mid: 'AAA', from: 'W1AW', to: ['N0CALL'], subject: 'Net tonight', date: '2026/12/01 12:00', bodyLen: 5, attachments: [],
  blobLen: 100, parsed: true, arrivedUnix: 1, unread: false,
}

const button = (key: Parameters<typeof t>[0], vals?: Record<string, string | number>) =>
  screen.getByRole('button', { name: t(key, vals) })
const box = (key: Parameters<typeof t>[0]) => screen.getByLabelText<HTMLInputElement>(t(key), { selector: 'input,textarea' })
const type = (key: Parameters<typeof t>[0], value: string) => fireEvent.change(box(key), { target: { value } })
const body = () => screen.queryByLabelText<HTMLTextAreaElement>(t('mail.compose.body'), { selector: 'textarea' })

async function openMail() {
  const view = render(
    <>
      <MailView />
      <ConfirmHost />
    </>,
  )
  await screen.findByText('Net tonight')
  return view
}
/** Mail with a message half written in it. */
async function halfWritten(text = 'The bridge is out and') {
  const view = await openMail()
  fireEvent.click(button('mail.compose.new'))
  type('mail.compose.to', 'W1AW')
  type('mail.compose.subject', 'Bridge')
  type('mail.compose.body', text)
  return view
}
const attach = (...files: File[]) => fireEvent.change(screen.getByLabelText(t('mail.attach.add')), { target: { files } })
const question = () => screen.findByRole('dialog')
const kept = (text: string) => waitFor(() => expect(disk?.draft.body).toBe(text))

beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  invoked.length = 0
  disk = null
  damaged = []
  slowSave = 0
  localStorage.clear()
  __resetDurableForTest()
  answers = {
    winlink_mailbox_list: [row],
    winlink_folder_list: [],
    winlink_folders: [],
    winlink_session_status: null,
    winlink_message: {
      mid: 'AAA', headers: [['From', 'W1AW'], ['Subject', 'Net tonight']], body: 'Eight local', attachments: [], attachmentsTotal: 0,
    },
    winlink_attachments: [],
    winlink_compose: 'NEWMID',
    get_credentials_status: [{ id: 'winlink', stored: true, identity: 'N0CALL' }],
    winlink_draft: () => ({ draft: disk?.draft ?? null, files: disk?.files ?? [], damaged: damaged.splice(0) }),
    winlink_draft_save: async ({ draft, files }: { draft: Kept['draft']; files?: Kept['files'] }) => {
      if (slowSave > 0) await new Promise((r) => setTimeout(r, slowSave))
      disk = { draft, files: files ?? disk?.files ?? [] }
    },
    winlink_draft_remove: () => {
      disk = null
    },
  }
})
afterEach(cleanup)

describe('the message being written', () => {
  it('comes back after a restart with its files, and goes out as it was', async () => {
    const first = await halfWritten()
    type('mail.compose.cc', 'K1ABC')
    attach(new File([new Uint8Array([1, 2, 3])], 'plan.bin'))
    await screen.findByText(/^plan\.bin: /)
    first.unmount()

    const second = await openMail()
    expect(await waitFor(() => { expect(body()).not.toBeNull(); return body()!.value })).toBe('The bridge is out and')
    expect(box('mail.compose.to').value).toBe('W1AW')
    expect(box('mail.compose.cc').value).toBe('K1ABC')
    expect(box('mail.compose.subject').value).toBe('Bridge')
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
    expect(called('winlink_compose')[0].args).toMatchObject({
      to: ['W1AW'], cc: ['K1ABC'], subject: 'Bridge', body: 'The bridge is out and',
      attachments: [{ name: 'plan.bin', data: bytesToBase64(new Uint8Array([1, 2, 3])) }],
    })
    // Queued: the next launch finds no message being written.
    second.unmount()
    await openMail()
    expect(disk).toBeNull()
    expect(body()).toBeNull()
  })

  it('is kept while it is typed, without leaving, and the files are written only when they change', async () => {
    await halfWritten()
    await kept('The bridge is out and')
    attach(new File([new Uint8Array([7])], 'a.bin'))
    await waitFor(() => expect(disk?.files.map((f) => f.name)).toEqual(['a.bin']))
    const before = called('winlink_draft_save').length
    type('mail.compose.body', 'The bridge is out and the road is')
    await kept('The bridge is out and the road is')
    const later = called('winlink_draft_save').slice(before).map((c) => (c.args as { files?: unknown }).files)
    expect(later).toEqual([undefined])
    fireEvent.click(button('mail.attach.remove', { name: 'a.bin' }))
    await waitFor(() => expect(disk?.files).toEqual([]))
  })

  it('steady typing does not put the save off', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await halfWritten('0')
      for (let i = 1; i <= 8; i++) {
        type('mail.compose.body', `${i}`)
        await act(() => vi.advanceTimersByTimeAsync(200))
      }
      expect(Number(disk?.draft.body), 'at most a moment behind').toBeGreaterThanOrEqual(5)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a save still under way when Mail is left is what Mail opens with', async () => {
    slowSave = 150
    const first = await halfWritten('the newest words')
    first.unmount()
    await openMail()
    await waitFor(() => expect(body()?.value).toBe('the newest words'))
  })

  it('a refused Outbox keeps it, and Discard removes it', async () => {
    answers.winlink_compose = new Error('bodyNotAscii')
    const first = await halfWritten('Brücke')
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.error.bodyNotAscii'))
    first.unmount()
    await openMail()
    await waitFor(() => expect(body()?.value).toBe('Brücke'))
    fireEvent.click(button('mail.compose.discard'))
    await waitFor(() => expect(disk).toBeNull())
    expect(body()).toBeNull()
    expect(screen.queryByRole('button', { name: t('mail.draft.continue') })).toBeNull()
  })

  it('a message erased again is not kept, and one only opened is not a draft', async () => {
    await halfWritten()
    await kept('The bridge is out and')
    for (const key of ['mail.compose.to', 'mail.compose.subject', 'mail.compose.body'] as const) type(key, '')
    await waitFor(() => expect(disk).toBeNull())
    // A reply nobody typed in: reading on and starting another asks nothing.
    fireEvent.click(screen.getByText('Net tonight'))
    await screen.findByText('Eight local')
    fireEvent.click(button('mail.reader.reply'))
    expect(box('mail.compose.to').value).toBe('W1AW')
    fireEvent.click(button('mail.compose.new'))
    expect(box('mail.compose.to').value).toBe('')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('starting another message', () => {
  const starts = [
    ['New message', async () => fireEvent.click(button('mail.compose.new')), ''],
    ['Reply', async () => fireEvent.click(button('mail.reader.reply')), 'Re: Net tonight'],
    ['Forward', async () => fireEvent.click(button('mail.reader.forward')), 'Fw: Net tonight'],
  ] as const

  for (const [name, start, subject] of starts) {
    it(`${name}: asks first; Continue goes back to the text, Discard starts the new one`, async () => {
      await halfWritten()
      // Reading a message does not end the one being written: a button goes back to it.
      fireEvent.click(screen.getByText('Net tonight'))
      await screen.findByText('Eight local')
      expect(body()).toBeNull()
      fireEvent.click(button('mail.draft.continue'))
      expect(body()?.value).toBe('The bridge is out and')
      fireEvent.click(screen.getByText('Net tonight'))
      await screen.findByText('Eight local')

      await start()
      fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.continue') }))
      await waitFor(() => expect(body()?.value).toBe('The bridge is out and'))
      expect(box('mail.compose.subject').value).toBe('Bridge')

      fireEvent.click(screen.getByText('Net tonight'))
      await screen.findByText('Eight local')
      await start()
      fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.discard') }))
      await waitFor(() => expect(body()).not.toBeNull())
      expect(box('mail.compose.subject').value).toBe(subject)
      expect(body()!.value).not.toContain('The bridge')
      await waitFor(() => expect(disk).toBeNull())
    })
  }

  it('Esc on the question loses nothing', async () => {
    await halfWritten()
    fireEvent.click(button('mail.compose.new'))
    fireEvent.keyDown(await question(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(body()?.value).toBe('The bridge is out and')
    await kept('The bridge is out and')
  })

  it('pressed before the kept message has been read, it still asks', async () => {
    disk = { draft: { to: '', cc: '', subject: '', body: 'from the last launch' }, files: [] }
    let answer = () => {}
    const stored = answers.winlink_draft as () => unknown
    answers.winlink_draft = () => new Promise((r) => { answer = () => r(stored()) })
    await openMail()
    fireEvent.click(button('mail.compose.new'))
    expect(body()).toBeNull()
    await act(async () => answer())
    fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.continue') }))
    await waitFor(() => expect(body()?.value).toBe('from the last launch'))
  })

  it('erased and New pressed at once: the erased text does not come back', async () => {
    const first = await halfWritten('never mind')
    await kept('never mind')
    for (const key of ['mail.compose.to', 'mail.compose.subject', 'mail.compose.body'] as const) type(key, '')
    fireEvent.click(button('mail.compose.new'))
    first.unmount()
    await waitFor(() => expect(disk).toBeNull())
    await openMail()
    expect(body()).toBeNull()
  })

  describe('when the kept message could not be read', () => {
    const old = { to: 'W1AW', cc: '', subject: 'Bridge', body: 'an hour of typing' }
    const unread = t('mail.draft.loadFailed', { why: 'link lost' })
    /** Mail opened while the read fails; gives back the way to mend it. */
    async function openUnread() {
      disk = { draft: old, files: [] }
      const read = answers.winlink_draft
      answers.winlink_draft = new Error('link lost')
      await openMail()
      await screen.findByText(unread)
      return () => { answers.winlink_draft = read }
    }

    for (const [name, start] of starts) {
      it(`${name}: reads it again, and asks`, async () => {
        const mend = await openUnread()
        fireEvent.click(screen.getByText('Net tonight'))
        await screen.findByText('Eight local')
        mend()
        await start()
        fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.continue') }))
        await waitFor(() => expect(body()?.value).toBe(old.body))
        expect(screen.queryByText(unread)).toBeNull()
        expect(disk?.draft).toEqual(old)
      })
    }

    it('still no answer: it asks; Continue leaves it where it is, Discard starts the new one', async () => {
      await openUnread()
      fireEvent.click(button('mail.compose.new'))
      fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.continue') }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      // There is nothing to show, and an empty composer would be written over it.
      expect(body()).toBeNull()
      expect(disk?.draft).toEqual(old)

      fireEvent.click(button('mail.compose.new'))
      fireEvent.click(within(await question()).getByRole('button', { name: t('mail.draft.ask.discard') }))
      await waitFor(() => expect(body()?.value).toBe(''))
      type('mail.compose.body', 'the new one')
      await kept('the new one')
    })

    it('nothing was kept: read again, New message asks nothing', async () => {
      const mend = await openUnread()
      disk = null
      mend()
      fireEvent.click(button('mail.compose.new'))
      await waitFor(() => expect(body()?.value).toBe(''))
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('when the disk is the trouble', () => {
  it('a damaged file is named and mail still opens', async () => {
    damaged = ['draft-damaged.json']
    await openMail()
    await screen.findByText(t('mail.file.damaged', { names: 'draft-damaged.json' }))
    fireEvent.click(button('mail.compose.new'))
    expect(body()).not.toBeNull()
  })

  it('a save that fails says so, and the next one carries the files again', async () => {
    const save = answers.winlink_draft_save
    answers.winlink_draft_save = new Error('disk full')
    await halfWritten()
    attach(new File([new Uint8Array([7])], 'a.bin'))
    await screen.findByText(t('mail.draft.diskFailed', { why: 'a.bin: disk full' }))
    answers.winlink_draft_save = save
    type('mail.compose.body', 'more')
    await kept('more')
    expect(disk!.files.map((f) => f.name)).toEqual(['a.bin'])
    await waitFor(() => expect(screen.queryByText(t('mail.draft.diskFailed', { why: 'a.bin: disk full' }))).toBeNull())
  })

  it('a file that was not saved stays named until it is, though the text after it is saved', async () => {
    const save = answers.winlink_draft_save as (a: unknown) => unknown
    let fail = () => {}
    const failing = new Promise((_, no) => { fail = () => no(new Error('disk full')) })
    failing.catch(() => {})
    let first = true
    answers.winlink_draft_save = (a: { files?: Kept['files'] }) => {
      if (!first || !a.files?.length) return save(a)
      first = false
      return failing
    }
    const view = await openMail()
    fireEvent.click(button('mail.compose.new'))
    attach(new File([new Uint8Array([7])], 'a.bin'))
    await waitFor(() => expect(first).toBe(false))
    // The next words wait behind the file.
    type('mail.compose.body', 'and the last words')
    await act(() => new Promise((r) => setTimeout(r, 700)))
    fail()
    await kept('and the last words')
    expect(disk!.files).toEqual([])
    const named = t('mail.draft.diskFailed', { why: 'a.bin: disk full' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.queryByText(named)).not.toBeNull()
    // The next edit takes the file along, and leaving would have.
    type('mail.compose.subject', 'Bridge')
    await waitFor(() => expect(disk!.files.map((f) => f.name)).toEqual(['a.bin']))
    await waitFor(() => expect(screen.queryByText(named)).toBeNull())
    view.unmount()
  })

  it('a file saved by the very next save is not named as missing', async () => {
    const save = answers.winlink_draft_save as (a: unknown) => unknown
    let fail = () => {}
    const failing = new Promise((_, no) => { fail = () => no(new Error('disk full')) })
    failing.catch(() => {})
    let saves = 0
    answers.winlink_draft_save = (a: unknown) => (++saves === 1 ? failing : save(a))
    await openMail()
    fireEvent.click(button('mail.compose.new'))
    attach(new File([new Uint8Array([7])], 'a.bin'))
    await waitFor(() => expect(saves).toBe(1))
    attach(new File([new Uint8Array([8])], 'b.bin'))
    await screen.findByText(/^b\.bin: /)
    await act(() => new Promise((r) => setTimeout(r, 700)))
    fail()
    await waitFor(() => expect(disk?.files.map((f) => f.name)).toEqual(['a.bin', 'b.bin']))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.queryByText(t('mail.draft.diskFailed', { why: 'a.bin: disk full' }))).toBeNull()
  })

  it('leaving Mail saves a file that was not saved', async () => {
    const save = answers.winlink_draft_save as (a: unknown) => unknown
    answers.winlink_draft_save = new Error('disk full')
    const view = await openMail()
    fireEvent.click(button('mail.compose.new'))
    attach(new File([new Uint8Array([7])], 'a.bin'))
    await screen.findByText(t('mail.draft.diskFailed', { why: 'a.bin: disk full' }))
    answers.winlink_draft_save = save
    view.unmount()
    await waitFor(() => expect(disk?.files.map((f) => f.name)).toEqual(['a.bin']))
  })
})
