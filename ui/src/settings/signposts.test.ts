// A SIGNPOST MUST NAME A PLACE THAT EXISTS.
//
// #358: the Repeaters screen told operators to add a token in "Settings ▸ Integrations". No such
// place existed; the token lives in Uploads and lookups ▸ Confirmations. Nothing went red, because
// nothing checked an in-app hint against the Settings the app actually has. The registry already
// knows every tab and section (registry.ts), so this does:
//
//   1. PROSE. Every English catalog string that says "Settings ▸ …" must walk to a real place: the
//      first step a current tab or section (by its label, or a section's id), each step after a
//      tab one of that tab's sections (or a keyword of one, e.g. "You ▸ Grid"), anything after
//      a section free (the control's own name). A legacy name the registry keeps only as an alias
//      ("Integrations", "Spot Sources") is NOT a place: an alias exists so an old link still lands
//      somewhere, which is exactly why it must not be written into a new one.
//   2. LINKS. Every literal passed to `openSettingsAt` / `onOpenSettings` in the app must be a
//      section's own id: ids are the stable public names (registry.ts header), and a label or an
//      alias there is a pointer waiting to break on the next rename.
//
// What it cannot see: the four translated catalogs (their tab and section names are translations
// the registry does not hold; they follow English by key), a pointer that names a place with no
// "Settings ▸" in front of it, and a link built from a variable (`blockerTarget` is checked below
// by calling it).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EN } from '../i18n/en'
import {
  SETTINGS_TABS,
  SETTINGS_SECTIONS,
  SECTION_ALIASES,
  TAB_ALIASES,
  resolveTarget,
  sectionSlug,
  sectionsForTab,
  type SettingsTabId,
} from './registry'
import { blockerTarget } from '../features/contestStart'

/** Strings that name ANOTHER program's settings (the OS, a browser, a web service), by key. */
const OTHER_PROGRAMS: Record<string, string> = {
  'remote.stream.mic.denied.system': "the operating system's privacy settings",
  'shell.lane.pcMic.silent': "Windows' microphone privacy settings",
  'remote.lan.firewall.public': "Windows' network settings",
  'gettingStarted.wsjtx.mac': "macOS's keyboard settings",
  'settings.connections.qrz.test.fail': "QRZ.com's account settings",
  'settings.n3fjp.test.refused': "N3FJP's own Settings menu (its TCP API switch)",
}

/** The "Settings ▸ a ▸ b" paths in a catalog string, each as its steps. */
export function settingsPaths(text: string): string[][] {
  // "(Settings ▸ Station in Nexus 1.26 and older)" names a place of that version (pageNames.test.ts holds it).
  const plain = text.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\([^()]*1\.26[^()]*\)/g, '')
  const out: string[][] = []
  // A path in brackets ends at its closing bracket; a name may have brackets of its own.
  for (const m of plain.matchAll(/Settings((?:\s*▸\s*(?:[^▸.;:!?,"“”\n()]|\([^()\n]*\)?)+)+)/g)) {
    out.push(m[1].split('▸').map((x) => x.trim()).filter(Boolean))
  }
  return out
}

interface Place {
  tab: SettingsTabId
  section?: string
}

const slug = (s: string) => sectionSlug(s.replace(/[()]/g, ' '))

/** One step, by its exact words: a tab or a section first, then a section of that tab. */
function step(words: string, at?: Place): Place | null {
  if (!at) {
    const tab = SETTINGS_TABS.find((t) => slug(t.label) === slug(words))
    if (tab) return { tab: tab.id }
    const sec = SETTINGS_SECTIONS.find((s) => slug(s.label) === slug(words) || s.id === slug(words))
    return sec ? { tab: sec.tab, section: sec.id } : null
  }
  if (at.section) return at // below a section: the control's own name
  const secs = sectionsForTab(at.tab)
  const sec =
    secs.find((s) => slug(s.label) === slug(words) || s.id === slug(words)) ??
    secs.find((s) => s.keywords.some((k) => slug(k) === slug(words)))
  if (sec) return { tab: at.tab, section: sec.id }
  // A tab whose one section shares its name (JS8, SSTV, APRS, CW): the step names a control of
  // that section ("Settings ▸ JS8 ▸ Sounds").
  const label = SETTINGS_TABS.find((t) => t.id === at.tab)?.label ?? ''
  const namesake = secs.find((s) => slug(s.label) === slug(label))
  return namesake ? { tab: at.tab, section: namesake.id } : null
}

/** Walk a path. The LAST step runs on into the sentence ("Station to download around…"), so it
 *  is matched by its longest leading words that name a place. */
export function walkSettingsPath(steps: string[]): Place | null {
  let at: Place | undefined
  for (let i = 0; i < steps.length; i++) {
    const words = steps[i].split(/\s+/)
    const shortest = i === steps.length - 1 ? 1 : words.length
    let got: Place | null = null
    for (let n = words.length; n >= shortest && !got; n--) got = step(words.slice(0, n).join(' '), at)
    if (!got) return null
    at = got
  }
  return at ?? null
}

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Every literal handed to a Settings deep link in the app's own modules: `[file, literal]`. */
export function deepLinkLiterals(files: { rel: string; text: string }[]): [string, string][] {
  const out: [string, string][] = []
  for (const { rel, text } of files) {
    for (const m of text.matchAll(/\b(?:openSettingsAt|onOpenSettings)\??\.?\(\s*(['"`])([^'"`]*)\1\s*\)/g)) {
      out.push([rel, m[2]])
    }
  }
  return out
}
const isSectionId = (id: string) => SETTINGS_SECTIONS.some((s) => s.id === id)

function appModules(): { rel: string; text: string }[] {
  return (readdirSync(src, { recursive: true }) as string[])
    .filter((rel) => /\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel) && !rel.split(sep).includes('__fixtures__'))
    .map((rel) => ({ rel: rel.split(sep).join('/'), text: readFileSync(resolve(src, rel), 'utf8') }))
}

describe('every "Settings ▸" in the English catalog names a place that exists', () => {
  it('walks every path to a current tab or section', () => {
    const dead: string[] = []
    let seen = 0
    for (const [key, value] of Object.entries(EN)) {
      if (typeof value !== 'string' || key in OTHER_PROGRAMS) continue
      for (const path of settingsPaths(value)) {
        seen++
        if (!walkSettingsPath(path)) dead.push(`${key}: Settings ▸ ${path.join(' ▸ ')}`)
      }
    }
    // The parser found the catalog's pointers at all (81 when this was written).
    expect(seen).toBeGreaterThan(60)
    expect(dead).toEqual([])
  })

  it('every exemption is still a string that names another program (no stale exemptions)', () => {
    for (const key of Object.keys(OTHER_PROGRAMS)) {
      const value = (EN as Record<string, unknown>)[key]
      expect(typeof value, key).toBe('string')
      expect(settingsPaths(value as string).length, key).toBeGreaterThan(0)
    }
  })

  it('CONTROL: the #358 pointer and an alias-only name fail; real ones pass', () => {
    const walk = (s: string) => settingsPaths(s).map(walkSettingsPath)
    expect(walk('Add a token in Settings ▸ Integrations.')).toEqual([null])
    expect(walk('Set a cluster in Settings ▸ Integrations & Feeds.')).toEqual([null])
    expect(walk('in Settings ▸ Uploads and lookups ▸ Integrations.')).toEqual([null])
    expect(walk('in Settings ▸ Uploads and lookups ▸ Confirmations fills the gap.')).toEqual([
      { tab: 'uploads', section: 'confirmations' },
    ])
    // A tab the regroup removed is an alias now, not a place, so a hint still naming it fails.
    expect(walk('in Settings ▸ Logging & Connectors ▸ Confirmations fills the gap.')).toEqual([null])
    expect(walk('in Settings ▸ Config ▸ Backup & reset.')).toEqual([null])
    expect(walk('in Settings ▸ Services ▸ Confirmations.')).toEqual([null])
    expect(walk('in Settings ▸ Appearance ▸ Theme.')).toEqual([null])
    expect(walk('your grid (Settings ▸ You ▸ Grid) to know when')).toEqual([
      { tab: 'station', section: 'operator-radio' },
    ])
    expect(walk('Settings ▸ Beacons (WSPR & FST4W)')).toEqual([{ tab: 'weaksignal', section: 'beacons-wspr-fst4w' }])
    // The Digital tab split into six: its name is an alias now, not a place.
    expect(walk('Choose another output in Settings ▸ Digital ▸ JS8 ▸ Sounds.')).toEqual([null])
    expect(walk('Choose another output in Settings ▸ JS8 ▸ Sounds.')).toEqual([{ tab: 'js8', section: 'js8' }])
    expect(walk('the Standard decoder (Settings ▸ FT8 and FT4) is lighter')).toEqual([{ tab: 'ft' }])
    expect(walk('in Settings ▸ RTTY and PSK ▸ PSK')).toEqual([{ tab: 'keyboard', section: 'psk' }])
    // A tab with no namesake section still holds the step to its own sections.
    expect(walk('in Settings ▸ RTTY and PSK ▸ Sounds')).toEqual([null])
  })
})

describe('the backend\'s own "Settings ▸" sentences name no tab the registry declares gone', () => {
  // Rust writes some of the sentences an operator reads (a refusal, a frequency list's note) and they
  // are outside the catalog, so the walk above never sees them. Only a DEAD name is flagged here, as
  // the docs guard does: the backend also names other programs' settings (WSJT-X's), which the
  // registry has never heard of and must not be flagged.
  const repoRoot = resolve(src, '..', '..')
  // The tracked Rust sources only (git's own list): a recursive walk also read every build tree a
  // worktree holds, and under a loaded suite that took past the test's budget. Of those, only the
  // ones holding a "▸" at all (git grep's list): a path is "Settings" then "▸", and no rewrite in
  // `deadSteps` adds a "▸", so a file without one can name nothing. That is 70 of 1,250 files; the
  // rewrites over all 49 MB were what still ran out the budget on a starved core.
  const rustFiles = (dir: string) =>
    execFileSync('git', ['grep', '-l', '-F', '▸', '--', `${dir}/*.rs`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 })
      .split('\n')
      .filter(Boolean)
      .map((rel) => ({ rel, text: readFileSync(resolve(repoRoot, rel), 'utf8') }))
  /** The dead first steps of the "Settings ▸" paths in `text` (a comment's `//` between lines is
   *  skipped). "WSJT-X Settings ▸ Frequencies" and "JS8Call 3.0.3's Settings ▸ Frequencies" are
   *  another program's menu: a program name or a possessive right before "Settings" leaves it out. */
  const deadSteps = (text: string) =>
    settingsPaths(
      text
        // A Rust string's line continuation (backslash, newline, the next line's indent) is nothing.
        .replace(/\\\n\s*/g, '')
        .replace(/\n\s*\/\/[/!]?/g, ' ')
        .replace(/(?:WSJT-X|JS8Call|JTDX|N1MM\+?|[\w.-]{1,40}'s)\s+Settings\b/g, 'its settings'),
    )
      .filter((path) => path.length > 0)
      .flatMap((path) => {
        // Every step, as the docs guard walks a pointer: through a live tab, to a live section (past
        // which is a control's own name), and a dead name at ANY step before that fires. A name the
        // registry has never heard of ends the walk quietly (another program's menu).
        let at: Place | undefined
        for (const stepText of path) {
          // "Rig & CAT's Find TCI server": a possessive ends the name.
          const words = stepText.replace(/['’]s\b/g, '').split(/\s+/)
          let moved = false
          for (let n = words.length; n >= 1 && !moved; n--) {
            const name = words.slice(0, n).join(' ')
            const got = step(name, at)
            if (got) {
              at = got
              moved = true
            } else if (name.toLowerCase() in TAB_ALIASES || sectionSlug(name) in SECTION_ALIASES) return [name]
          }
          if (!moved || at?.section) return []
        }
        return []
      })

  it('CONTROL: an old tab name fires, a live one and another program\'s menu do not', () => {
    expect(deadSteps('"Your own JS8 frequency (Settings ▸ Digital ▸ JS8)"')).toEqual(['Digital'])
    expect(deadSteps('// (Settings ▸\n    // Digital ▸ JS8)')).toEqual(['Digital'])
    expect(deadSteps('"Your own JS8 frequency (Settings ▸ JS8)"')).toEqual([])
    // A dead name under a live tab fires too: the whole path is walked.
    expect(deadSteps('/// Settings ▸ Uploads and lookups ▸ Spot Sources')).toEqual(['Spot Sources'])
    expect(deadSteps('/// Settings ▸ Radio ▸ Rig & CAT ▸ CAT Broker')).toEqual([])
    expect(deadSteps('"in Settings ▸ Radio ▸ Rig & \\\n          CAT matches"')).toEqual([])
    expect(deadSteps('/// Settings ▸ Frequencies overrides')).toEqual(['Frequencies'])
    expect(deadSteps('/// WSJT-X Settings ▸ Frequencies tab')).toEqual([])
    expect(deadSteps("// (JS8Call\n    // 3.0.3's Settings ▸ Frequencies)")).toEqual([])
  })

  it('holds for every Rust source in crates/ and src-tauri/', () => {
    const files = [...rustFiles('crates'), ...rustFiles('src-tauri/src')]
    expect(files.length).toBeGreaterThan(20)
    const dead = files.flatMap(({ rel, text }) => deadSteps(text).map((n) => `${rel}: Settings ▸ ${n}`))
    expect(dead).toEqual([])
    // 17.5 MB of Rust through four regexes: 0.36 s on one core, 15-21 s on a 1/41 share of one.
  }, 30_000)
})

describe('every Settings deep link in the app is a section id', () => {
  it('names a section of the registry by its id', () => {
    const links = deepLinkLiterals(appModules())
    expect(links.length).toBeGreaterThan(5)
    expect(links.filter(([, id]) => !isSectionId(id))).toEqual([])
  })

  it('lands every one on its section, on the tab the registry names, after the Digital split', () => {
    const links = deepLinkLiterals(appModules())
    const lands = new Map(links.map(([, id]) => [id, resolveTarget(id)]))
    for (const [file, id] of links) {
      expect(lands.get(id), `${file}: ${id}`).toEqual({ tab: SETTINGS_SECTIONS.find((s) => s.id === id)!.tab, section: id })
    }
    // The two links that moved with the split: JS8's saved messages and the APRS screen.
    expect(lands.get('js8')).toEqual({ tab: 'js8', section: 'js8' })
    expect(lands.get('aprs')).toEqual({ tab: 'aprs', section: 'aprs' })
    // The rest land where they did.
    expect(lands.get('rig-advanced')).toEqual({ tab: 'radio', section: 'rig-advanced' })
    expect(lands.get('confirmations')).toEqual({ tab: 'uploads', section: 'confirmations' })
  })

  it('the contest blockers open a section that exists', () => {
    expect(isSectionId(blockerTarget({ fields: ['class'] } as never))).toBe(true)
    expect(isSectionId(blockerTarget({} as never))).toBe(true)
  })

  it('CONTROL: a planted link to a tab, a label or an alias is caught', () => {
    const planted = deepLinkLiterals([
      { rel: 'x.tsx', text: "onOpenSettings('integrations'); openSettingsAt(\"Confirmations\"); onOpenSettings?.('radios')" },
    ])
    expect(planted.map(([, id]) => id)).toEqual(['integrations', 'Confirmations', 'radios'])
    expect(planted.filter(([, id]) => !isSectionId(id)).map(([, id]) => id)).toEqual(['integrations', 'Confirmations'])
  })
})
