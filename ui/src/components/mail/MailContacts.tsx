// THE ADDRESS BOOK, in the Mail screen's Message pane: the people and the groups, and the form that adds or
// changes one. Its state is MailView's (`useAddressBook`).
//
// FROM THE LOGBOOK. A call is looked up among the contacts logged, and picking one fills in its Winlink
// address. A portable call offers the base call, which is the one an account is under. That there IS an
// account nobody can tell from a log, and the form says so.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { baseCall } from '../../callsign'
import { DEFAULT_LOG_QUERY } from '../../features/logQuery'
import { useLogAnswer } from '../../features/logSource'
import { t } from '../../i18n'
import { AddressBox } from './AddressBox'
import type { AddressBookState, BookForm } from './useAddressBook'

/** The address a call's Winlink account has. */
const winlinkAddress = (call: string) => `${call}@winlink.org`

const LOG_ROWS = 100
const MOST_CALLS = 8
/** Fewer letters than this would offer whoever was worked last. */
const LEAST_LETTERS = 2

function FromLogbook({ typed, onTyped, onPick }: {
  typed: string
  onTyped: (call: string) => void
  onPick: (call: string, name: string) => void
}) {
  const call = typed.trim().toUpperCase()
  // The filter's own `*` and `?` are not the operator's to type here, and a call has neither.
  const asked = call.length >= LEAST_LETTERS && /^[A-Z0-9/]+$/.test(call)
  const page = useLogAnswer(
    asked
      ? { kind: 'page', query: { ...DEFAULT_LOG_QUERY, filter: { call: `*${call}*` } }, offset: 0, limit: LOG_ROWS }
      : null,
    undefined,
  )
  const people = new Map<string, string>()
  for (const q of Array.isArray(page?.rows) ? page.rows : []) {
    const base = baseCall(q.call)
    if (!people.get(base)) people.set(base, q.name?.trim() ?? '')
  }
  const found = [...people].slice(0, MOST_CALLS)
  return (
    <>
      <label>
        {t('mail.book.fromLog')}
        <input className="settings-input" value={typed} onChange={(e) => onTyped(e.target.value)} />
      </label>
      {found.length > 0 && (
        <div className="mail-actions">
          {found.map(([base, name]) => (
            <button key={base} type="button" className="settings-linkbtn" onClick={() => onPick(base, name)}>
              {[winlinkAddress(base), name].filter(Boolean).join(' · ')}
            </button>
          ))}
        </div>
      )}
      {asked && page && found.length === 0 && <p className="mail-note">{t('mail.book.fromLog.none')}</p>}
      <p className="mail-note">{t('mail.book.fromLog.hint')}</p>
    </>
  )
}

const NEW_CONTACT: BookForm = { kind: 'contact', was: null, name: '', address: '', note: '', call: '' }
const NEW_GROUP: BookForm = { kind: 'group', was: null, name: '', members: '' }

export function MailContacts({ state, past, onClose }: {
  state: AddressBookState
  /** Addresses written to before. */
  past: readonly string[]
  onClose: () => void
}) {
  const { book, bookError, form, setForm, openForm, saveForm, removeContact, removeGroup } = state
  const error = bookError && (
    <p className="mail-error" role="alert">
      {bookError}
    </p>
  )

  if (form) {
    return (
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault()
          void saveForm()
        }}
      >
        <h3>
          {form.kind === 'contact'
            ? form.was === null ? t('mail.book.newContact') : t('mail.book.editContact')
            : form.was === null ? t('mail.book.newGroup') : t('mail.book.editGroup')}
        </h3>
        {form.kind === 'contact' && (
          <FromLogbook
            typed={form.call}
            onTyped={(call) => setForm({ ...form, call })}
            onPick={(call, name) =>
              setForm({
                ...form,
                address: winlinkAddress(call),
                // The call too: there is more than one John in most logs.
                name: form.name.trim() || `${name.replace(/,/g, ' ')} ${call}`.trim(),
              })
            }
          />
        )}
        <label>
          {t('mail.book.name')}
          <input className="settings-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        {form.kind === 'contact' ? (
          <>
            <label>
              {t('mail.book.address')}
              <input
                className="settings-input"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </label>
            <label>
              {t('mail.book.note')}
              <input className="settings-input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </label>
          </>
        ) : (
          <>
            <AddressBox
              label={t('mail.book.members')}
              value={form.members}
              onChange={(members) => setForm({ ...form, members })}
              book={book}
              past={past}
            />
            <p className="mail-note">{t('mail.book.members.hint')}</p>
          </>
        )}
        {error}
        <div className="mail-actions">
          <button type="submit" className="settings-test-btn">
            {t('mail.book.save')}
          </button>
          <button type="button" className="settings-linkbtn" onClick={() => openForm(null)}>
            {t('mail.folders.cancel')}
          </button>
        </div>
      </form>
    )
  }

  const entry = (kind: string, name: string, about: string, onEdit: () => void, onDelete: () => void) => (
    <li key={`${kind} ${name}`}>
      <span className="mail-row-subject">{name}</span>
      <span className="mail-row-meta">{about}</span>
      <span className="mail-actions">
        <button type="button" className="settings-linkbtn" aria-label={t('mail.book.editNamed', { name })} onClick={onEdit}>
          {t('mail.book.edit')}
        </button>
        <button type="button" className="settings-linkbtn" aria-label={t('mail.book.deleteNamed', { name })} onClick={onDelete}>
          {t('mail.action.delete')}
        </button>
      </span>
    </li>
  )

  return (
    <div className="mail-form">
      <div className="mail-actions">
        <button type="button" className="settings-test-btn" onClick={() => openForm(NEW_CONTACT)}>
          {t('mail.book.newContact')}
        </button>
        <button type="button" className="settings-test-btn" onClick={() => openForm(NEW_GROUP)}>
          {t('mail.book.newGroup')}
        </button>
        <button type="button" className="settings-linkbtn" onClick={onClose}>
          {t('mail.book.close')}
        </button>
      </div>
      {error}
      {book.contacts.length + book.groups.length === 0 && <p className="mail-note">{t('mail.book.empty')}</p>}
      {book.groups.length > 0 && (
        <>
          <h3>{t('mail.book.groups')}</h3>
          <ul className="mail-book-list">
            {book.groups.map((g) =>
              entry(
                'group',
                g.name,
                g.members.length > 0 ? g.members.join(', ') : t('mail.book.people', { count: 0 }),
                () => openForm({ kind: 'group', was: g.name, name: g.name, members: g.members.join(', ') }),
                () => removeGroup(g),
              ),
            )}
          </ul>
        </>
      )}
      {book.contacts.length > 0 && (
        <>
          <h3>{t('mail.book.contacts')}</h3>
          <ul className="mail-book-list">
            {book.contacts.map((c) =>
              entry(
                'contact',
                c.name,
                [c.address, c.note].filter(Boolean).join(' · '),
                () => openForm({ kind: 'contact', was: c.name, name: c.name, address: c.address, note: c.note, call: '' }),
                () => removeContact(c),
              ),
            )}
          </ul>
        </>
      )}
    </div>
  )
}
