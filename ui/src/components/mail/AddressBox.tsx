// A BOX OF ADDRESSES that offers to finish the word being typed, from the address book and the addresses
// written to before (`offers` in addressBook.ts). Nothing is picked until the operator picks it: with no
// line marked, Enter does what it does in any other box.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { useId, useState, type ReactNode } from 'react'
import type { WinlinkBook } from '../../types'
import { finish, offers, type Offer } from './addressBook'

export function AddressBox({
  label,
  value,
  onChange,
  book,
  past,
  children,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  book: WinlinkBook
  past: readonly string[]
  /** A line about what is in the box. It stands between the box and the list, which covers what is below. */
  children?: ReactNode
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [marked, setMarked] = useState(-1)
  const list = open ? offers(book, past, value) : []
  const take = (offer: Offer) => {
    onChange(finish(value, offer))
    setMarked(-1)
  }
  return (
    <div className="mail-address">
      <label>
        {label}
        <input
          className="settings-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={list.length > 0}
          aria-controls={listId}
          aria-activedescendant={list[marked] ? `${listId}-${marked}` : undefined}
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setOpen(true)
            setMarked(-1)
            onChange(e.target.value)
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (list.length === 0) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const step = e.key === 'ArrowDown' ? 1 : -1
              setMarked((now) => (now < 0 && step < 0 ? list.length - 1 : (now + step + list.length) % list.length))
            } else if (e.key === 'Enter' && list[marked]) {
              e.preventDefault()
              take(list[marked])
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
        />
      </label>
      {children}
      {list.length > 0 && (
        <ul className="mail-offers" id={listId} role="listbox" aria-label={label}>
          {list.map((offer, i) => (
            <li
              key={offer.text}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === marked}
              // The box keeps the keyboard, so its blur does not close the list under the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => take(offer)}
            >
              {offer.text} <span className="mail-note">{offer.about}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
