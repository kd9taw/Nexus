// THE UTC DATE BOX of the log forms (#766): typed and shown in the order chosen in Settings (Date
// format), while the form behind it holds ISO.
//
// What it guarantees:
//   · `value` is an ISO day (YYYY-MM-DD) or the text as typed, which `parseUtcDate` refuses; and
//     `onChange` hands back the same. So a form checks, saves and exports what it holds without
//     knowing the order;
//   · a date is read by the chosen order only (`readUtcDate`). Text that is not a date stays in the
//     box as typed, for the form to mark and refuse;
//   · when the order changes under the box, a whole date is shown in the new one and stays its day.
//     One begun day first (or month first) and not finished is finished in the order it was begun
//     in: read in the new one, its day and month would change places without a word.
import { useEffect, useRef } from 'react'
import { useDateFormat, type DateFormat } from '../features/dateFormat'
import { readUtcDate, showUtcDate, utcDatePattern } from '../features/utcLog'

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string
  onChange: (held: string) => void
}

export function UtcDateInput({ value, onChange, ...rest }: Props) {
  const fmt = useDateFormat()
  const last = useRef(fmt)
  /** Text begun in an order that is no longer the chosen one, and that order. */
  const begun = useRef<{ text: string; fmt: DateFormat } | null>(null)
  const begunIn = (text: string) => (begun.current && text.startsWith(begun.current.text) ? begun.current : null)
  useEffect(() => {
    const was = last.current
    last.current = fmt
    const day = readUtcDate(value, fmt)
    if (day !== null) {
      if (day !== value) onChange(day)
    } else if (value !== '' && was !== fmt && (was === 'dmy' || was === 'mdy')) {
      begun.current = begunIn(value) ?? { text: value, fmt: was }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on the order's change only: typing is read as it is typed
  }, [fmt])
  return (
    <input
      placeholder={utcDatePattern(fmt)}
      maxLength={10}
      spellCheck={false}
      autoComplete="off"
      {...rest}
      value={showUtcDate(value, fmt)}
      onChange={(e) => {
        const text = e.target.value
        begun.current = begunIn(text)
        onChange(readUtcDate(text, begun.current?.fmt ?? fmt) ?? text)
      }}
    />
  )
}
