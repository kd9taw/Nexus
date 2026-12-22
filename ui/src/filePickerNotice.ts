// A word on screen when a file button may do nothing: Nexus running as administrator on Windows (#678).
//
// An operator's Import ADIF did nothing at all while Nexus ran as administrator, and worked when it was
// started normally. Why is SUSPECTED, not proven: Windows seems not to open the web view's file window for a
// program running as administrator. A page is not told whether a file window opened, so this never says one
// failed: it says what to do if none did, and lets the press through.
//
// Every web file button in the app is an `<input type="file">` in the page, most of them hidden and pressed by
// a button, and each press is a click on the input itself. One listener on the document therefore covers them
// all: Import ADIF, the setup wizard, memories, settings restore, the voice keyer, SSTV.

/** Install the app-wide listener. `elevated` asks whether Nexus runs as administrator (the api command in the
 * app) and is asked only when a file button is pressed; `say` shows the message. Returns the uninstall. */
export function installFilePickerNotice(
  elevated: () => Promise<boolean>,
  say: () => void,
  doc: Document = document,
): () => void {
  const onClick = (e: MouseEvent) => {
    if (!(e.target instanceof HTMLInputElement) || e.target.type !== 'file') return
    elevated().then(
      (yes) => {
        if (yes) say()
      },
      () => {}, // Not known: nothing to say, and the press itself has gone through.
    )
  }
  // On the way down, so a component that stops its own click cannot silence it.
  doc.addEventListener('click', onClick, true)
  return () => doc.removeEventListener('click', onClick, true)
}
