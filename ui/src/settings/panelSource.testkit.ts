// THE SETTINGS PANEL'S SOURCE, FOR THE GUARDS THAT READ IT AS TEXT. The panel is drawn by SettingsPanel.tsx and the
// section files it imports, so a guard that read SettingsPanel.tsx alone would go quiet about every section that moved
// out: it would find nothing wrong there because it looked at nothing. Every such guard reads the panel through here.
//
// A section file is found by the panel's own import of it (`./SettingsStation` or `./Settings…Tab`), never from a
// list, so the next one is read from the day it is drawn. One that is imported and not drawn exactly once throws.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const components = resolve(dirname(fileURLToPath(import.meta.url)), '../components')
const read = (name: string) => readFileSync(resolve(components, name), 'utf8')

const PANEL = read('SettingsPanel.tsx')

/** Each section file the panel draws, with the components it takes from it. */
const SECTIONS = [...PANEL.matchAll(/^import \{([^}]*)\} from '\.\/(SettingsStation|Settings\w+Tab)'$/gm)].map((m) => ({
  file: `${m[2]}.tsx`,
  // A component's name has a capital; a function a section also exports is not drawn.
  names: m[1].split(',').map((n) => n.trim()).filter((n) => /^[A-Z]/.test(n)),
}))

/** The files with no section of their own that hold the panel's shared constants and controls. */
const SHARED = [...PANEL.matchAll(/from '\.\/(settingsPanelShared)'/g)].map((m) => `${m[1]}.ts`)

/** Every source file of the panel, by its path under `src/`. */
export const PANEL_FILES: string[] = ['SettingsPanel.tsx', ...SECTIONS.map((s) => s.file), ...SHARED].map(
  (f) => `components/${f}`,
)

/** All of them, one after the other: for a guard that asks whether something is there at all. */
export const PANEL_TEXT: string = PANEL_FILES.map((f) => read(f.slice('components/'.length))).join('\n')

/** The panel with each section put where it is drawn: for a guard that reads the order on the page. */
export const PANEL_IN_ORDER: string = SECTIONS.reduce((panel, { file, names }) => {
  const source = read(file)
  return names.reduce((text, name) => {
    const calls = [...text.matchAll(new RegExp(`<${name}\\b[\\s\\S]*?/>`, 'g'))]
    if (calls.length !== 1) throw new Error(`Expected exactly one ${name} render site, found ${calls.length}`)
    const start = source.indexOf(`export function ${name}(`)
    const end = source.indexOf('\n}\n', start)
    if (start < 0 || end < 0) throw new Error(`${file} does not declare ${name}`)
    return text.replace(calls[0][0], () => source.slice(start, end))
  }, panel)
}, PANEL)
