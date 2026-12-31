// The address book's state, held by MailView like the rest of the screen's: a tier flip remounts the panes,
// and a half-filled form must not go with them.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  winlinkContactRemove,
  winlinkContactSave,
  winlinkContacts,
  winlinkGroupRemove,
  winlinkGroupSave,
} from '../../api'
import { confirmDialog } from '../../confirm'
import { t } from '../../i18n'
import type { WinlinkBook, WinlinkContact, WinlinkGroup } from '../../types'
import { EMPTY_BOOK, groupsWith } from './addressBook'
import { addresses, contactErrorText, errorText } from './mailText'

/** The entry being added or changed, as typed. */
export type BookForm =
  | { kind: 'contact'; was: string | null; name: string; address: string; note: string; call: string }
  | { kind: 'group'; was: string | null; name: string; members: string }

export function useAddressBook() {
  const [book, setBook] = useState<WinlinkBook>(EMPTY_BOOK)
  const [bookNote, setBookNote] = useState<string | null>(null)
  const [form, setForm] = useState<BookForm | null>(null)
  const [bookError, setBookError] = useState<string | null>(null)
  const now = useRef(book)

  const take = useCallback((next: WinlinkBook) => {
    now.current = next?.contacts ? next : EMPTY_BOOK
    setBook(now.current)
    if (next?.damaged) setBookNote(t('mail.file.damaged', { names: next.damaged }))
  }, [])

  const firstRead = useRef<Promise<void>>(undefined)
  useEffect(() => {
    let live = true
    firstRead.current = winlinkContacts().then(
      (next) => {
        if (live) take(next)
      },
      (e) => {
        if (live) setBookNote(t('mail.book.loadFailed', { why: errorText(e) }))
      },
    )
    return () => {
      live = false
    }
  }, [take])

  /** The book, once it has been read. */
  const whenRead = async () => {
    await firstRead.current
    return now.current
  }

  /** Makes one change and shows the book it gave, or says why not. */
  const change = async (work: () => Promise<WinlinkBook>) => {
    setBookError(null)
    try {
      take(await work())
      return true
    } catch (e) {
      setBookError(contactErrorText(errorText(e)))
      return false
    }
  }

  const openForm = (next: BookForm | null) => {
    setBookError(null)
    setForm(next)
  }

  const saveForm = async () => {
    if (!form) return
    const { was, name } = form
    const done = await change(() =>
      form.kind === 'contact'
        ? winlinkContactSave(was, { name, address: form.address, note: form.note })
        : winlinkGroupSave(was, { name, members: addresses(form.members) }),
    )
    if (done) setForm((open) => (open === form ? null : open))
  }

  const remove = async (name: string, body: string, work: () => Promise<WinlinkBook>) => {
    const yes = await confirmDialog({
      title: t('mail.book.delete.title', { name }),
      body,
      confirmLabel: t('mail.action.delete'),
      cancelLabel: t('mail.confirm.keep'),
      danger: true,
    })
    if (yes) await change(work)
  }

  const removeContact = (c: WinlinkContact) => {
    const names = groupsWith(book, c).map((g) => g.name)
    void remove(
      c.name,
      names.length > 0
        ? t('mail.book.delete.contactInGroups', { names: names.join(', ') })
        : t('mail.book.delete.contact'),
      () => winlinkContactRemove(c.name),
    )
  }

  const removeGroup = (g: WinlinkGroup) =>
    void remove(g.name, t('mail.book.delete.group'), () => winlinkGroupRemove(g.name))

  return { book, bookNote, bookError, form, setForm, openForm, saveForm, removeContact, removeGroup, whenRead }
}

export type AddressBookState = ReturnType<typeof useAddressBook>
