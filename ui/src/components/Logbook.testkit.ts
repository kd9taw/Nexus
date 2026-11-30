// THE LOGBOOK LIST'S LAST TIMER, for the suites that scroll it: `afterAll(waitOutTheListsScrollTimer)`.
//
// The list's end-of-scroll report comes 150 ms after the last scroll event, from a timer the list
// does not clear when it unmounts. Let the last test's land while the test file's window still
// exists (after it, React has no `window` to read, and the run fails on an error in no test).

/** Resolves once the list's end-of-scroll timer has had time to fire. */
export function waitOutTheListsScrollTimer(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 200))
}

/** THE TOOLBAR'S GROUPS: the Logbook keeps most of its header's buttons in four groups (Import, Export,
 *  Sync, Tools), each a tray its button opens. Opens `name`'s tray, once the toolbar is drawn, so the
 *  buttons it holds are on screen (a tray already open is left open). */
export async function openLogGroup(name: 'Import' | 'Export' | 'Sync' | 'Tools'): Promise<void> {
  const { fireEvent, screen } = await import('@testing-library/react')
  const b = await screen.findByRole('button', { name })
  if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b)
}
