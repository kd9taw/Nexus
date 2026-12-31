// A page's row in Settings' list, as the operator reaches it: a page in a shut fold is not in reach until the fold is
// pressed, so this presses it.
import { fireEvent, screen } from '@testing-library/react'

export function pageRow(name: string): HTMLElement {
  const shut = screen.getByRole('tab', { name, hidden: true }).closest('.settings-tabrows')
  if (shut?.hasAttribute('hidden')) fireEvent.click(shut.parentElement!.querySelector('.settings-tabfold')!)
  return screen.getByRole('tab', { name })
}

/** The same, once Settings is drawn. */
export async function findPageRow(name: string): Promise<HTMLElement> {
  await screen.findByRole('tab', { name, hidden: true })
  return pageRow(name)
}
