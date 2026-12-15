// @vitest-environment jsdom
//
// The Mail screen, rendered: its layout contract, what it may and may not do by itself, and the
// compose and session flows. A mocked `invoke` stands in for the backend. Real sessions run in
// crates/tempo-app/tests/winlink_mock_cms.rs.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { __resetDurableForTest } from '../features/durableStore'
import { t } from '../i18n'
import { composeErrorText, MailView } from './MailView'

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

const ROW = {
  mid: 'ABCDEF123456',
  from: 'W1AW',
  to: ['N0CALL'],
  subject: 'Radiogram',
  date: '2026/11/06 12:00',
  bodyLen: 5,
  attachments: [],
  blobLen: 100,
  parsed: true,
  arrivedUnix: 1,
  unread: true,
}

const called = (cmd: string) => invoked.filter((i) => i.cmd === cmd)
const button = (key: Parameters<typeof t>[0]) => screen.getByRole('button', { name: t(key) })

beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  invoked.length = 0
  localStorage.clear()
  __resetDurableForTest()
  answers = {
    winlink_mailbox_list: [],
    winlink_folder_list: [],
    winlink_session_status: IDLE,
    get_credentials_status: [
      { id: 'winlink', connector: 'Winlink', stored: true, identity: 'N0CALL', uploads: false, enabled: true },
    ],
  }
})
afterEach(cleanup)

describe('the layout contract', () => {
  it('is one region of frames with the roles the content can use, and no TX of any kind', async () => {
    const { container } = render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    const main = container.querySelector('main')!
    expect(main.classList.contains('mail-view')).toBe(true)
    expect([...main.children].map((c) => c.className)).toEqual(['mail-head', 'cockpit-panes'])
    const frames = [...container.querySelectorAll<HTMLElement>('.cockpit-col > .pane-frame')]
    expect(frames.map((f) => f.dataset.pane).sort()).toEqual(['account', 'folders', 'message', 'session'])
    const role = (id: string) => frames.find((f) => f.dataset.pane === id)!.style.flex
    expect(role('account'), 'a form cannot use surplus height').toBe('0 0 auto')
    for (const id of ['folders', 'message', 'session']) {
      expect(role(id), `${id} is a feed and takes the room`).not.toBe('0 0 auto')
    }
    expect(container.querySelector('.cockpit-txdock')).toBeNull()
  })

  it('auto-follows the session log with usePinnedScroll, never a bare scrollTop', () => {
    const source = readFileSync(resolve(__dirname, 'MailView.tsx'), 'utf8')
    expect(source).toContain('usePinnedScroll')
    expect(source).not.toContain('scrollTop')
  })
})

describe('what is always on screen', () => {
  it('says it is not affiliated, not tested live, and internet only', async () => {
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    expect(screen.getByText(t('mail.note.untested'))).toBeTruthy()
    const text = document.body.textContent!
    expect(text).toContain(t('mail.note.unaffiliated'))
    expect(text).toContain(t('mail.note.internet'))
    expect(text).toContain(t('mail.account.newAccount'))
  })
})

describe('connecting', () => {
  it('opens no session by itself, on mount or after an hour of nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<MailView />)
      await screen.findByDisplayValue('N0CALL')
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(called('winlink_connect')).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('connects once per click, with the saved password rather than a typed one', async () => {
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    answers.winlink_connect = undefined
    fireEvent.click(button('mail.session.connect'))
    await waitFor(() => expect(called('winlink_connect')).toHaveLength(1))
    expect(called('winlink_connect')[0].args).toEqual({ callsign: 'N0CALL', password: '' })
  })

  it('will not connect without a saved password', async () => {
    answers.get_credentials_status = [{ id: 'winlink', stored: false, identity: 'N0CALL' }]
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    expect((button('mail.session.connect') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(t('mail.account.notSaved'))).toBeTruthy()
  })

  it('a locked keyring is not "no password saved", and Connect stays open to say why', async () => {
    answers.get_credentials_status = [
      { id: 'winlink', stored: false, keyringUnavailable: true, identity: 'N0CALL' },
    ]
    render(<MailView />)
    await screen.findByText(t('mail.account.keyringLocked'))
    expect(screen.queryByText(t('mail.account.notSaved'))).toBeNull()
    const connect = button('mail.session.connect') as HTMLButtonElement
    expect(connect.disabled).toBe(false)
    // The backend reads the keyring at Connect and says why it could not; that reaches the screen.
    answers.winlink_connect = new Error('the keyring could not be read (planted)')
    fireEvent.click(connect)
    await waitFor(() => expect(called('winlink_connect')).toHaveLength(1))
    expect(await screen.findByText(/the keyring could not be read \(planted\)/)).toBeTruthy()
  })

  it('stops reading the status when the session ends, and reloads the folder', async () => {
    let status: typeof IDLE = { ...IDLE, running: true, connected: true, loggedIn: true }
    answers.winlink_session_status = () => status
    render(<MailView />)
    await screen.findByText(t('mail.session.loggedIn'))
    expect(button('mail.session.disconnect')).toBeTruthy()
    const lists = called('winlink_mailbox_list').length
    status = { ...IDLE, outcome: 'complete' as never, sent: 2, traces: ['session complete'] as never }
    await screen.findByText(t('mail.session.outcome.complete'), {}, { timeout: 3000 })
    expect(called('winlink_mailbox_list').length).toBeGreaterThan(lists)
    expect(document.querySelector('.mail-log')!.textContent).toContain('session complete')
    const reads = called('winlink_session_status').length
    await new Promise((r) => setTimeout(r, 1200))
    expect(called('winlink_session_status').length).toBe(reads)
  })

  it('reports each way a session can end in words of its own', async () => {
    for (const [outcome, key] of [
      ['peerClosed', 'mail.session.outcome.peerClosed'],
      ['io', 'mail.session.outcome.io'],
      ['stopped', 'mail.session.outcome.stopped'],
    ] as const) {
      answers.winlink_session_status = { ...IDLE, outcome }
      render(<MailView />)
      await screen.findByText(t(key))
      cleanup()
    }
  })

  it('never shows the password again and clears the box once saved', async () => {
    answers.set_winlink_password = undefined
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    const box = screen.getByLabelText(t('mail.account.password')) as HTMLInputElement
    expect(box.type).toBe('password')
    expect(box.value).toBe('')
    fireEvent.change(box, { target: { value: 'secret' } })
    fireEvent.click(button('mail.account.savePassword'))
    await waitFor(() => expect(called('set_winlink_password')).toHaveLength(1))
    expect(called('set_winlink_password')[0].args).toEqual({ password: 'secret' })
    await waitFor(() => expect(box.value).toBe(''))
  })
})

describe('the account callsign', () => {
  const box = () => screen.getByLabelText(t('mail.account.callsign')) as HTMLInputElement

  it('is still there after a restart, and wins over the station callsign', async () => {
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    fireEvent.change(box(), { target: { value: 'w1aw' } })
    expect(box().value).toBe('W1AW')
    cleanup()
    render(<MailView />)
    await screen.findByDisplayValue('W1AW')
    await new Promise((r) => setTimeout(r, 20))
    expect(box().value, 'the station callsign must not overwrite the saved one').toBe('W1AW')
  })

  it('is what a session logs in with', async () => {
    localStorage.setItem('nexus.mail.callsign', 'W1AW')
    answers.winlink_connect = undefined
    render(<MailView />)
    await screen.findByDisplayValue('W1AW')
    fireEvent.click(button('mail.session.connect'))
    await waitFor(() => expect(called('winlink_connect')).toHaveLength(1))
    expect(called('winlink_connect')[0].args).toEqual({ callsign: 'W1AW', password: '' })
  })

  it('falls back to the station callsign once it is cleared', async () => {
    localStorage.setItem('nexus.mail.callsign', 'W1AW')
    render(<MailView />)
    await screen.findByDisplayValue('W1AW')
    fireEvent.change(box(), { target: { value: '' } })
    cleanup()
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
  })

  it('still works where the browser refuses to store anything', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is off')
    })
    const refuseSet = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage is off')
    })
    try {
      render(<MailView />)
      await screen.findByDisplayValue('N0CALL')
      fireEvent.change(box(), { target: { value: 'w1aw' } })
      expect(box().value).toBe('W1AW')
    } finally {
      refuse.mockRestore()
      refuseSet.mockRestore()
    }
  })
})

describe('mail whose fate is unknown', () => {
  it('has a folder of its own that says not to write it again, and cannot be taken back', async () => {
    answers.winlink_folder_list = (a: unknown) =>
      (a as { folder: string }).folder === 'unconfirmed' ? [{ ...ROW, unread: false }] : []
    answers.winlink_folder_message = { mid: ROW.mid, headers: [], body: 'crossing', attachments: [] }
    render(<MailView />)
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.unconfirmed') }))
    expect(await screen.findByText(t('mail.folder.unconfirmedHint'))).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /Radiogram/ }))
    await screen.findByText('crossing')
    expect(screen.queryByRole('button', { name: t('mail.reader.cancel') })).toBeNull()
    expect(called('winlink_folder_list').some((c) => (c.args as { folder: string }).folder === 'unconfirmed')).toBe(true)
  })

  it('is called out when a session ends with mail unconfirmed, and not otherwise', async () => {
    answers.winlink_session_status = { ...IDLE, outcome: 'peerClosed', unconfirmed: 1 }
    render(<MailView />)
    expect(await screen.findByText(t('mail.session.unconfirmedNote'))).toBeTruthy()
    cleanup()
    answers.winlink_session_status = { ...IDLE, outcome: 'complete', unconfirmed: 0 }
    render(<MailView />)
    await screen.findByText(t('mail.session.outcome.complete'))
    expect(screen.queryByText(t('mail.session.unconfirmedNote'))).toBeNull()
  })
})

describe('reading', () => {
  it('opens a message, marks it read once, and offers a reply to its sender', async () => {
    answers.winlink_mailbox_list = [ROW]
    answers.winlink_message = {
      mid: ROW.mid,
      headers: [
        ['From', 'W1AW'],
        ['Subject', 'Radiogram'],
      ],
      body: 'Hello there',
      attachments: [{ name: 'a.txt', len: 3 }],
    }
    answers.winlink_mark_read = undefined
    render(<MailView />)
    fireEvent.click(await screen.findByRole('button', { name: /Radiogram/ }))
    await screen.findByText('Hello there')
    await waitFor(() => expect(called('winlink_mark_read')).toHaveLength(1))
    expect(document.body.textContent).toContain('a.txt')
    fireEvent.click(button('mail.reader.reply'))
    expect((screen.getByLabelText(t('mail.compose.to')) as HTMLInputElement).value).toBe('W1AW')
    expect((screen.getByLabelText(t('mail.compose.subject')) as HTMLInputElement).value).toBe('Re: Radiogram')
  })

  it('forgets the Outbox note once the operator has moved on', async () => {
    answers.winlink_compose = 'ABCDEF123456'
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    fireEvent.click(button('mail.compose.new'))
    fireEvent.change(screen.getByLabelText(t('mail.compose.to')), { target: { value: 'W1AW' } })
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.sent') }))
    expect(screen.queryByText(t('mail.compose.queued'))).toBeNull()
  })

  it('still lists a file it cannot read, and says so', async () => {
    answers.winlink_mailbox_list = [{ ...ROW, parsed: false, subject: '' }]
    render(<MailView />)
    expect(await screen.findByText(t('mail.row.unreadable'))).toBeTruthy()
  })

  it('takes back a message only from the outbox', async () => {
    answers.winlink_folder_list = (a: unknown) =>
      (a as { folder: string }).folder === 'outbox' ? [{ ...ROW, unread: false }] : []
    answers.winlink_folder_message = { mid: ROW.mid, headers: [], body: 'queued', attachments: [] }
    answers.winlink_outbox_cancel = undefined
    render(<MailView />)
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.outbox') }))
    fireEvent.click(await screen.findByRole('button', { name: /Radiogram/ }))
    await screen.findByText('queued')
    fireEvent.click(button('mail.reader.cancel'))
    await waitFor(() => expect(called('winlink_outbox_cancel')).toHaveLength(1))
    expect(called('winlink_outbox_cancel')[0].args).toEqual({ mid: ROW.mid })

    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.sent') }))
    expect(screen.queryByRole('button', { name: t('mail.reader.cancel') })).toBeNull()
  })

  // A running session read the outbox when it started and sends what it read, so a message taken
  // back mid-session still crosses, and then lands in no folder.
  it('withholds Take back while a session runs, and says why', async () => {
    answers.winlink_folder_list = (a: unknown) =>
      (a as { folder: string }).folder === 'outbox' ? [{ ...ROW, unread: false }] : []
    answers.winlink_folder_message = { mid: ROW.mid, headers: [], body: 'queued', attachments: [] }
    answers.winlink_session_status = { ...IDLE, running: true, connected: true, loggedIn: true }
    render(<MailView />)
    await screen.findByText(t('mail.session.loggedIn'))
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.outbox') }))
    fireEvent.click(await screen.findByRole('button', { name: /Radiogram/ }))
    await screen.findByText('queued')
    expect((button('mail.reader.cancel') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(t('mail.reader.cancelWhileSession'))).toBeTruthy()
    fireEvent.click(button('mail.reader.cancel'))
    expect(called('winlink_outbox_cancel')).toHaveLength(0)
  })

  it('turns a refusal from a session it had not seen into the same reason', async () => {
    answers.winlink_folder_list = (a: unknown) =>
      (a as { folder: string }).folder === 'outbox' ? [{ ...ROW, unread: false }] : []
    answers.winlink_folder_message = { mid: ROW.mid, headers: [], body: 'queued', attachments: [] }
    answers.winlink_outbox_cancel = new Error('sessionRunning')
    render(<MailView />)
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.outbox') }))
    fireEvent.click(await screen.findByRole('button', { name: /Radiogram/ }))
    await screen.findByText('queued')
    answers.winlink_session_status = { ...IDLE, running: true, connected: true }
    fireEvent.click(button('mail.reader.cancel'))
    expect(await screen.findByText(t('mail.reader.cancelWhileSession'))).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('queued')).toBeTruthy()
  })

  it('explains the declined folder, because the wire cannot', async () => {
    render(<MailView />)
    fireEvent.click(screen.getByRole('tab', { name: t('mail.folder.declined') }))
    expect(await screen.findByText(t('mail.folder.declinedHint'))).toBeTruthy()
  })
})

describe('composing', () => {
  const fill = () => {
    fireEvent.click(button('mail.compose.new'))
    fireEvent.change(screen.getByLabelText(t('mail.compose.to')), { target: { value: 'W1AW, a@example.com' } })
    fireEvent.change(screen.getByLabelText(t('mail.compose.subject')), { target: { value: 'Hi' } })
    fireEvent.change(screen.getByLabelText(t('mail.compose.body'), { selector: 'textarea' }), { target: { value: 'Body' } })
  }

  it('queues the message, says when it goes, and sends nothing itself', async () => {
    answers.winlink_compose = 'ABCDEF123456'
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    fill()
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.queued'))
    expect(called('winlink_compose')[0].args).toEqual({
      callsign: 'N0CALL',
      to: ['W1AW', 'a@example.com'],
      cc: [],
      subject: 'Hi',
      body: 'Body',
    })
    expect(called('winlink_connect')).toEqual([])
  })

  it('keeps what was typed and says why when the draft is refused', async () => {
    answers.winlink_compose = new Error('bodyNotAscii')
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    fill()
    fireEvent.click(button('mail.compose.queue'))
    await screen.findByText(t('mail.compose.error.bodyNotAscii'))
    expect((screen.getByLabelText(t('mail.compose.body'), { selector: 'textarea' }) as HTMLTextAreaElement).value).toBe('Body')
  })

  it('has a sentence for every refusal the backend can give', () => {
    const rust = readFileSync(resolve(__dirname, '../../../crates/tempo-core/src/winlink/compose.rs'), 'utf8')
    const list = /COMPOSE_ERROR_TOKENS: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)![1]
    const tokens = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1])
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of [...tokens, 'outboxWrite']) {
      expect(composeErrorText(token), token).not.toBe(t('mail.compose.error.other', { why: token }))
    }
    expect(composeErrorText('something else')).toBe(t('mail.compose.error.other', { why: 'something else' }))
  })
})
