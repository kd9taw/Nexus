/** Which Settings form is moving the Drive slider, for the drive command (`setTxLevel`) to say so: the
 *  station has to tell the slider in Settings from a cockpit's, because at the Save it decides whether
 *  the operator lowered the Drive there (`Engine::save_drive_edit`). */
let moving: string | null = null
let forms = 0
const page = `${Date.now()}-${Math.random()}`

/** A name for a form whose slider has not moved since it loaded or was saved. */
export function newDriveForm(): string {
  return `${page}/${++forms}`
}

/** Run `move`, a drive command the slider of the Settings form `form` sends. */
export function asDriveForm<T>(form: string, move: () => T): T {
  moving = form
  try {
    return move()
  } finally {
    moving = null
  }
}

/** The Settings form whose slider is sending a drive command right now, or null for any other slider. */
export function driveFormMoving(): string | null {
  return moving
}
