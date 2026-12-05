// The local echo drawn beside a UTC time box: "= 20:00 local, Mon". See `features/localEcho.ts`.
//
// The box points at it with `aria-describedby={id}`, so a screen reader reads the echo as the
// box's description when the box is focused — not as a live region that chatters on every
// keystroke. The span is always rendered (a description id must resolve) and is empty while the
// box holds no whole, valid time.
import { localEchoText } from '../features/localEcho'

export function LocalEcho({ id, unix }: { id: string; unix: number | null }) {
  return (
    <span id={id} className="local-echo mono">
      {unix === null ? '' : localEchoText(unix)}
    </span>
  )
}
