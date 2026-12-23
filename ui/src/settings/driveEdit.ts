/** Which Settings form is moving the Drive slider, for the drive command (`setTxLevel`) to say so: the
 *  station has to tell the slider in Settings from a cockpit's, because at the Save it decides whether
 *  the operator lowered the Drive there (`Engine::save_drive_edit`). */
let moving: { form: string; first: boolean } | null = null
const moved = new Set<string>()
let forms = 0
const page = `${Date.now()}-${Math.random()}`

/** A name for a form whose slider has not moved since it loaded or was saved. */
export function newDriveForm(): string {
  return `${page}/${++forms}`
}

/** Run `move`, a drive command the slider of the Settings form `form` sends. Whether it is that form's
 *  first goes with it: a station that restarted since cannot know there was an earlier one. */
export function asDriveForm<T>(form: string, move: () => T): T {
  moving = { form, first: !moved.has(form) }
  moved.add(form)
  try {
    return move()
  } finally {
    moving = null
  }
}

/** The Settings form whose slider is sending a drive command right now and whether it is its first, or null
 *  for any other slider. */
export function driveFormMoving(): { form: string; first: boolean } | null {
  return moving
}
