// Opening a service's one line in Settings ▸ Services, as an operator does, for the tests of what stands behind it.
import { fireEvent, screen } from '@testing-library/react'

/** Presses the line named `name` ("LoTW", "QRZ"…) unless it is open already. */
export async function openService(name: string): Promise<void> {
  const lines = await screen.findAllByRole('button', { name: (n) => n.startsWith(`${name}: `) })
  const line = lines.find((b) => b.classList.contains('service-line'))
  if (!line) throw new Error(`no service line named ${name}`)
  if (line.getAttribute('aria-expanded') === 'false') fireEvent.click(line)
}
