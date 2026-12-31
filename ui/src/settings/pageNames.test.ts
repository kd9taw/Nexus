// A MESSAGE THAT NAMES A SETTINGS PAGE NAMES ONE THAT EXISTS, however it spells the pointer and in whatever
// language. signposts.test.ts walks the English catalog's "Settings ▸ a ▸ b" to its section; it reads one language
// and one arrow. When the eighteen tabs became pages, messages that wrote "Settings → Station", "Settings ›
// Contesting", "the Contesting tab in Settings" or "Settings, Connections" kept the old name in nine languages
// and in the backend, and nothing went red. This reads all of those forms:
//
//   1. PATH. Settings, an arrow (▸ → › > »), then a page: the first step is a PAGE's name, never a section's.
//   2. ASIDE. Settings, a comma or a bracket quote, then a name ("Settings, Connections", 設定の「接続」).
//   3. OLD PAGE ▸. A name no page has any more, before an arrow, with no "Settings" in front of it.
//   4. OLD PAGE TAB. "the Contesting tab", "der Reiter Contest", "вкладка «Станция»".
//   5. OLD PAGE SETTINGS. "your Station settings".
//
// The texts: the nine catalogs, every string of the backend's own Rust outside its tests, the club scoreboard page,
// and the guide (form 1 only, for names that are Nexus's own: the guide also describes other programs' menus).
//
// What it cannot see: an old name standing alone in a sentence (Station, Contest and App are ordinary words), an
// inflected Russian name, and whether the page named is the one the setting is on. The last is for a reader.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { SETTINGS_SECTIONS, SETTINGS_TABS } from './registry'

type Catalog = Readonly<Record<string, unknown>>
interface Language {
  catalog: Catalog
  /** The Settings window as the sentences of this language write it. */
  root: string[]
  /** The words for a tab or a page of it. */
  tab: string
  /** "The X settings", around a name. */
  settings: (name: string) => string
  /** What the tabs were called up to Nexus 1.26 and no page is called now. */
  gone: string[]
}

const LANGUAGES: Record<string, Language> = {
  en: {
    catalog: EN, root: ['Settings'], tab: 'tab|page', settings: (n) => `${n}[ -]?settings`,
    gone: ['Station', 'Spots & Alerts', 'Services', 'Contesting', 'Appearance', 'App', 'Weak-signal', 'Keyboard modes', 'Digital'],
  },
  de: {
    catalog: DE, root: ['Einstellungen'], tab: 'Tab|Reiter|Registerkarte|Seite', settings: (n) => `${n}[ -]?Einstellungen`,
    gone: ['Station', 'Spots & Alarme', 'Dienste', 'Contest', 'Darstellung', 'App', 'Schwachsignal', 'Tastaturmodi'],
  },
  es: {
    catalog: ES, root: ['Ajustes'], tab: 'pestaña|página', settings: (n) => `ajustes de ${n}`,
    gone: ['Estación', 'Servicios', 'Apariencia', 'App', 'Modos de teclado'],
  },
  fr: {
    catalog: FR, root: ['Réglages', 'Paramètres'], tab: 'onglet|page', settings: (n) => `réglages de ${n}`,
    gone: ['Station', 'Services', 'Apparence', 'Appli', 'Modes clavier'],
  },
  it: {
    catalog: IT, root: ['Impostazioni'], tab: 'scheda|pagina', settings: (n) => `impostazioni di ${n}`,
    gone: ['Stazione', 'Servizi', 'App', 'Modi a tastiera'],
  },
  ja: {
    catalog: JA, root: ['設定'], tab: 'タブ|ページ', settings: (n) => `${n}設定`,
    gone: ['局情報', 'サービス', 'アプリ', 'キーボードモード'],
  },
  ru: {
    catalog: RU, root: ['Настройки', 'Настройках', 'Настроек'], tab: 'вкладк[аеиу]|страниц[аеыу]', settings: (n) => `настройки ${n}`,
    gone: ['Станция', 'Сервисы', 'Соревнования', 'Внешний вид', 'Приложение', 'Клавиатурные режимы'],
  },
  zh: {
    catalog: ZH, root: ['设置'], tab: '标签页|选项卡|页面', settings: (n) => `${n}设置`,
    gone: ['本台', '报点与提醒', '服务', '比赛', '应用', '键盘模式'],
  },
  'zh-hant': {
    catalog: ZH_HANT, root: ['設定'], tab: '標籤頁|分頁|頁面', settings: (n) => `${n}設定`,
    gone: ['本台', '報點與提醒', '服務', '比賽', '應用', '鍵盤模式'],
  },
}

const ARROWS = ['▸', '→', '›', '>', '»']
/** A » is an arrow only after a space: against a word it closes a quotation. */
const ARROW = '(?:\\s*[▸→›>]|\\s+»)'
const OPEN = '[«„“"「『”]?'
const CLOSE = '[»“”"」』]?'
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const any = (names: string[]) => [...names].sort((a, b) => b.length - a.length).map(esc).join('|')
/** Chinese and Japanese run one word into the next; elsewhere a name ends where its letters do. */
const runsOn = (loc: string) => /^(ja|zh)/.test(loc)
/** No `\b`: it knows ASCII letters only. */
const EDGE_BEFORE = '(?<![\\p{L}\\p{N}-])'
const EDGE_AFTER = '(?![\\p{L}\\p{N}])'

/** The names on the page list, as this language draws them. */
const pagesOf = (c: Catalog) => SETTINGS_TABS.map((t) => (c[`settings.tabs.${t.id}`] as string | undefined) ?? t.label)
const sectionsOf = (c: Catalog) => [
  ...SETTINGS_SECTIONS.map((s) => s.label),
  ...Object.keys(c).filter((k) => /^settings\.\w+\.legend$/.test(k)).map((k) => c[k] as string),
]

/** A text that also gives the older name says for which versions ("Settings ▸ Station in Nexus 1.26 and older"). */
const withoutOlder = (text: string) => text.replace(/[(（][^()（）]*1\.26[^()（）]*[)）]/g, '')

function reader(loc: string, lang: Language) {
  const letters = runsOn(loc) ? ['', ''] : [EDGE_BEFORE, EDGE_AFTER]
  const pages = pagesOf(lang.catalog)
  const root = any([...new Set([...lang.root, 'Settings'])])
  const gone = `${letters[0]}(?:${any(lang.gone)})${letters[1]}`
  const holdsGone = pages.filter((p) => lang.gone.some((g) => p.includes(g) && p.includes(' ')))
  // A section's name can end in the word for Settings ("Weitere Funkgerät-Einstellungen"): after an arrow it is a step.
  const holdsRoot = sectionsOf(lang.catalog).filter((n) => lang.root.some((r) => n !== r && n.endsWith(r)))
  const steps = new RegExp(`(${ARROW}\\s*)(?:${any(holdsRoot)})(?=${ARROW})`, 'gu')
  const aside = any([...lang.gone, ...sectionsOf(lang.catalog)].filter((n) => !pages.includes(n)))
  const path = new RegExp(`(?:${root})${CLOSE}${ARROW}\\s*${OPEN}(?=(.{0,60}))`, 'gu')
  const starts = new RegExp(`^(?:${any(pages)})${letters[1]}`, 'u')
  const others: [string, RegExp][] = [
    ['aside', new RegExp(`(?:${root})(?:\\s*[,、，]\\s*(?:\\p{Ll}+\\s+)?|の)${OPEN}(?:${aside})${letters[1]}`, 'gu')],
    ['old page before an arrow', new RegExp(`${gone}${CLOSE}${ARROW}`, 'gu')],
    ['old page and tab', new RegExp(`${gone}${CLOSE}[ -]?(?:${lang.tab})|(?:${lang.tab})\\s*${OPEN}${gone}`, 'gu')],
    // "An der Station Einstellungen → Remote öffnen": there the settings begin a path of their own.
    ['old page and settings', new RegExp(`${lang.settings(`${OPEN}${gone}${CLOSE}`)}(?!${ARROW})`, 'gu')],
  ]
  return (raw: string): string[] => {
    const whole = withoutOlder(raw.replace(/<\/?[a-zA-Z]\w*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' '))
    const text = holdsRoot.length > 0 ? whole.replace(steps, '$1·') : whole
    const out: string[] = []
    // "Set your callsign in Settings →" is a button's own arrow: nothing is named after it.
    for (const m of text.matchAll(path)) if (m[1].trim() && !starts.test(m[1])) out.push(`path: ${m[0]}${m[1]}`)
    // A page's own name can hold an old one ("Meine Station"), so those are read past.
    const rest = holdsGone.length > 0 ? text.replace(new RegExp(any(holdsGone), 'gu'), '·') : text
    for (const [form, re] of others) for (const m of rest.matchAll(re)) out.push(`${form}: ${m[0]}`)
    return out
  }
}

/** Texts that name another program's settings, by key, and the two sets that name an old page on purpose. */
const LEFT_OUT: [RegExp, string][] = [
  [/^remote\.stream\.mic\.denied\.system$/, "the operating system's privacy settings"],
  [/^shell\.lane\.pcMic\.silent$/, "Windows' microphone privacy settings"],
  [/^remote\.lan\.firewall\.public$/, "Windows' network settings"],
  [/^settings\.fdClub\.firewall\.blocked\./, "Windows Defender Firewall's advanced settings"],
  [/^gettingStarted\.wsjtx\.mac$/, "macOS's keyboard settings"],
  [/^sstv\.refuse\.heic$/, "the iPhone's settings"],
  [/^customContest\.ft\.landed$/, "WSJT-X's settings"],
  [/^settings\.connections\.qrz\.test\.fail$/, "QRZ.com's account settings"],
  [/^settings\.confirmations\.clublog\.password\.hint$/, "ClubLog's settings"],
  [/^settings\.n3fjp\.test\.refused$/, "N3FJP's own Settings menu"],
  [/^settings\.logLine\.qsyWipe\.hint$/, 'the contest page, a screen of its own'],
  [/^frame\.moved\.digital\.what$/, 'the table of what moved: its first column is the old name'],
]
const leftOut = (key: string) => LEFT_OUT.some(([re]) => re.test(key))
const formsOf = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).map(String) : [])

describe('every Settings page a catalog names is on the page list', () => {
  it.each(Object.entries(LANGUAGES))('%s', (loc, lang) => {
    const read = reader(loc, lang)
    const wrong = Object.entries(lang.catalog)
      .filter(([k]) => !leftOut(k))
      .flatMap(([k, v]) => formsOf(v).flatMap((s) => read(s).map((w) => `${k}: ${w}`)))
    expect(wrong).toEqual([])
  })

  it('every text left out would be named, in some language (no stale exemption)', () => {
    const stale = LEFT_OUT.filter(
      ([re]) =>
        !Object.entries(LANGUAGES).some(([loc, lang]) =>
          Object.entries(lang.catalog).some(([k, v]) => re.test(k) && formsOf(v).some((s) => reader(loc, lang)(s).length > 0)),
        ),
    )
    expect(stale.map(([re]) => re.source)).toEqual([])
  })
})

// The hosted Remote page and a club's other laptops can run beside a Nexus from before the pages: there the old
// name is the one on the screen the reader is sent to, so these texts give both.
describe('a text that sends someone to another Nexus names its older page too', () => {
  it.each([
    ['remote.trialCallsignNeeded', 'station', ['Station', 'Station', 'Estación', 'Station', 'Stazione', '局情報', 'Станция', '本台', '本台']],
    ['fieldDay.club.link.why.noAnswer', 'contesting', ['Contesting', 'Contest', 'Concursos', 'Concours', 'Contest', 'コンテスト', 'Соревнования', '比赛', '比賽']],
  ] as const)('%s', (key, page, older) => {
    Object.values(LANGUAGES).forEach(({ catalog, root }, i) => {
      const now = catalog[`settings.tabs.${page}`] as string
      const text = catalog[key] as string
      expect(withoutOlder(text)).toContain(`${root[0]} ▸ ${now}`)
      if (older[i] !== now) expect(text).toMatch(new RegExp(`[(（][^)）]*${root[0]} ▸ ${older[i]}[^)）]*[)）]`))
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------------------------------------------

const repo = resolve(__dirname, '..', '..', '..')

/** The string literals of a Rust source, as the program holds them, outside comments and `#[cfg(test)]` modules. */
export function rustStrings(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = []
  let i = 0
  let line = 1
  let depth = 0
  let testsFrom = -1 // the depth a test module opened at
  let testsNext = false
  const to = (end: number) => {
    for (; i < end; i++) if (src[i] === '\n') line++
  }
  const keep = (text: string) => {
    if (testsFrom < 0) out.push({ line, text })
  }
  const TEST_MOD = /#\[cfg\((?:all\()?test\b[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))? )?mod \w+\s*\{/y
  const RAW = /b?r(#*)"/y
  const CHAR = /'(?:\\u\{[^}]*\}|\\x..|\\.|[^\\'])'/uy
  const at = (re: RegExp) => {
    re.lastIndex = i
    return re.exec(src)
  }
  while (i < src.length) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i)
      to(end < 0 ? src.length : end)
    } else if (c === '/' && src[i + 1] === '*') {
      let open = 1
      let j = i + 2
      while (j < src.length && open > 0) {
        if (src.startsWith('/*', j)) (open++, (j += 2))
        else if (src.startsWith('*/', j)) (open--, (j += 2))
        else j++
      }
      to(j)
    } else if ((c === 'r' || c === 'b') && !/\w/.test(src[i - 1] ?? '') && at(RAW)) {
      const m = at(RAW)!
      const from = i + m[0].length
      const end = src.indexOf(`"${m[1]}`, from)
      keep(src.slice(from, end))
      to(end + 1 + m[1].length)
    } else if (c === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1
      keep(src.slice(i + 1, j).replace(/\\\r?\n\s*/g, '').replace(/\\n/g, '\n').replace(/\\(["'\\])/g, '$1'))
      to(j + 1)
    } else if (c === "'" && at(CHAR)) {
      to(i + at(CHAR)![0].length)
    } else {
      if (c === '#' && at(TEST_MOD)) testsNext = true
      if (c === '{') {
        if (testsNext && testsFrom < 0) testsFrom = depth
        testsNext = false
        depth++
      } else if (c === '}' && --depth === testsFrom) testsFrom = -1
      to(i + 1)
    }
  }
  return out
}

/** Another program's settings, as the backend's sentences name them. */
const OTHER_PROGRAMS = /System Settings [▸»>]|N3FJP ▸ Settings ▸|Settings ▸ Apps ▸ Installed apps/g
const english = reader('en', LANGUAGES.en)
/** "Settings > Radio > Rotator": a page that exists, before a section that is on another. */
const SECTION_AFTER = new RegExp(`Settings${ARROW}\\s*(${any(SETTINGS_TABS.map((t) => t.label))})${ARROW}\\s*(${any(SETTINGS_SECTIONS.map((s) => s.label))})${EDGE_AFTER}`, 'gu')
const elsewhere = (text: string) =>
  [...text.replace(/\s+/g, ' ').matchAll(SECTION_AFTER)]
    .filter(([, page, section]) => {
      const tab = SETTINGS_TABS.find((t) => t.label === page)!.id
      return !SETTINGS_SECTIONS.some((s) => s.label === section && s.tab === tab)
    })
    .map(([path]) => `section of another page: ${path}`)
/** The network's own wording changes only on its own decision (LEFT_OUT, for the catalogs). */
const backend = (raw: string) => {
  const text = raw.replace(OTHER_PROGRAMS, '')
  return /Open Spotting Network/.test(text) ? [] : [...english(text), ...elsewhere(text)]
}

/** Controls the backend's sentences send an operator to, and the page (and section) each one is on. */
const CONTROLS: [RegExp, string][] = [
  [/own rigctld port|rigctld TCP Port|"Sharing port"|"Share this radio with other programs"/, 'Other programs'],
  [/"Other programs may key transmit"|Tx Watchdog/, 'Power and safety'],
  [/CI-V (bus )?diagnostic log|Native Icom CI-V is its switch|the address set in Settings/, 'Radio ▸ More radio settings ▸ Advanced'],
  [/Read the sub receiver/, 'Radio ▸ More radio settings'],
  [/set the TX audio of/, 'Radio'],
  [/Accept requests from other computers/, 'Other programs'],
  [/serial port .* choose it/, 'Antenna and rotator'],
]

/** The tracked Rust sources that could hold such a sentence (git's own list), tests in files of their own left out. */
const rustFiles = () =>
  execFileSync('git', ['grep', '-lE', 'Settings|[Ss]ettings (tab|page)', '--', 'crates/*.rs', 'src-tauri/src/*.rs'], {
    cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20,
  })
    .split('\n')
    .filter((f) => f && !/(^|\/)(tests|benches|examples|vendor)\//.test(f) && !/(^|[_/])tests?\.rs$/.test(f))

describe('every Settings page the backend names is on the page list', () => {
  it('holds for the strings of every Rust source outside its tests', () => {
    let named = 0
    const wrong = rustFiles().flatMap((file) =>
      rustStrings(readFileSync(resolve(repo, file), 'utf8')).flatMap(({ line, text }) => {
        if (/Settings\s*▸/.test(text)) named++
        return backend(text).map((w) => `${file}:${line}: ${w}`)
      }),
    )
    // The reader found the backend's pointers at all.
    expect(named).toBeGreaterThan(40)
    expect(wrong).toEqual([])
  }, 60_000)

  it('sends a control’s reader to the page that control is on', () => {
    const texts = rustFiles()
      .flatMap((file) => rustStrings(readFileSync(resolve(repo, file), 'utf8')))
      .map((s) => s.text.replace(/\s+/g, ' '))
      .filter((s) => /Settings (?:[▸→›>»] )/.test(s))
    for (const [control, page] of CONTROLS) {
      const naming = texts.filter((s) => control.test(s))
      expect(naming.length, `premise: a sentence names ${control.source}`).toBeGreaterThan(0)
      expect(naming.filter((s) => !s.includes(`Settings ▸ ${page}`)), control.source).toEqual([])
    }
  }, 60_000)

  // Each change is saved as it is made, and a connection is put in use by Apply: there is no Save to press for either.
  it('asks for no Save that is not there', () => {
    const asks = /save the settings again|save the connection|and save, then|Save, then/i
    const texts = rustFiles().flatMap((file) =>
      rustStrings(readFileSync(resolve(repo, file), 'utf8')).map((s) => `${file}:${s.line}: ${s.text.replace(/\s+/g, ' ')}`),
    )
    expect(asks.test('Save the settings again to relaunch it.'), 'control').toBe(true)
    expect(texts.filter((s) => asks.test(s))).toEqual([])
  }, 60_000)

  it('holds for the club scoreboard page', () => {
    const page = readFileSync(resolve(repo, 'crates/tempo-app/assets/fd_scoreboard.html'), 'utf8')
    const texts = [...page.matchAll(/^\s*\w+: '((?:[^'\\]|\\.)*)',$/gm)].map((m) => m[1])
    expect(texts.filter((s) => s.includes('Settings ▸')).length).toBeGreaterThan(2)
    expect(texts.flatMap(backend)).toEqual([])
  })

  it('CONTROL: the string reader joins a broken line, and skips comments and test modules', () => {
    const src = [
      '// "Settings → Station" in a comment',
      'fn f<\'a>(c: char) { let q = \'"\'; let s = "on the Contesting \\',
      '    tab in Settings"; let r = r#"Settings > Services"#; }',
      '#[cfg(test)]',
      'mod tests { fn g() { let t = "Settings » App"; } }',
      'const LAST: &str = "Settings ▸ Radio";',
    ].join('\n')
    expect(rustStrings(src).map((s) => s.text)).toEqual(['on the Contesting tab in Settings', 'Settings > Services', 'Settings ▸ Radio'])
    expect(rustStrings(src).flatMap((s) => backend(s.text))).toEqual([
      'old page and tab: Contesting tab',
      'path: Settings > Services',
    ])
  })

  it('CONTROL: another program’s settings are not Nexus’s', () => {
    expect(backend('check System Settings > Privacy & Security')).toEqual([])
    expect(backend('in N3FJP ▸ Settings ▸ API?')).toEqual([])
    expect(backend('check Settings > Privacy & Security')).toHaveLength(1)
    expect(backend('Settings > Radio > Rotator')).toEqual(['section of another page: Settings > Radio > Rotator'])
    expect(backend('Settings ▸ Antenna and rotator ▸ Rotator')).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------
// The guide
// ---------------------------------------------------------------------------------------------------------------

describe('every Settings path the guide gives starts at a page', () => {
  // The guide also gives paths in Windows, macOS, WSJT-X and N3FJP, so only a name that is Nexus's own is judged: one
  // the pages dropped, or a section's with its page left out. Release notes say what was true of their version, and a
  // picture's own caption says which version it was taken from.
  // "Advanced" and "Audio" are tabs of WSJT-X's own Settings, which the guide sends operators to.
  const sections = SETTINGS_SECTIONS.map((s) => s.label).filter((l) => l !== 'Advanced' && l !== 'Audio')
  // Pages of the new Settings that a test copy had and no release did: both now stand on the Radio page.
  const never = ['Sound', 'Microphone and headphones']
  const own = new RegExp(`^(?:${any([...LANGUAGES.en.gone, ...never, ...sections])})${EDGE_AFTER}`, 'u')
  const page = new RegExp(`^(?:${any(SETTINGS_TABS.map((t) => t.label))})${EDGE_AFTER}`, 'u')
  const wrongIn = (md: string) => {
    const text = md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\]\([^)]*\)/g, '').replace(/[[*`]/g, '').replace(/\s*\n\s*(?:> ?)?/g, ' ')
    return [...text.matchAll(new RegExp(`(?<!System )Settings${ARROW}\\s*(?=(.{0,60}))`, 'gu'))]
      .filter((m) => own.test(m[1]) && !page.test(m[1]))
      .map((m) => m[0] + m[1])
  }

  it('holds for the guide, the quick start and the wiki', () => {
    const files = execFileSync('git', ['ls-files', 'docs/*.md', 'README.md'], { cwd: repo, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && !/RELEASE_NOTES-/.test(f))
    expect(files.length).toBeGreaterThan(20)
    expect(files.flatMap((f) => wrongIn(readFileSync(resolve(repo, f), 'utf8')).map((w) => `${f}: ${w}`))).toEqual([])
  })

  it('CONTROL: an old name and a bare section fire, across a line and inside a link; other menus do not', () => {
    expect(wrongIn('in [Settings ▸\n  Confirmations](x.md#y).')).toHaveLength(1)
    expect(wrongIn('**Settings → RTTY**, Settings › Services')).toHaveLength(2)
    expect(wrongIn('Settings ▸ Microphone and headphones ▸ This computer, Settings ▸ Sound')).toHaveLength(2)
    expect(wrongIn('Settings ▸ Time & Language, System Settings ▸ General, Settings ▸ RTTY and PSK ▸ RTTY')).toEqual([])
  })
})

describe('CONTROL: each form fires on an old name and is quiet on a new one, in every language', () => {
  it.each(Object.entries(LANGUAGES))('%s', (loc, lang) => {
    const read = reader(loc, lang)
    const page = lang.catalog['settings.tabs.radio'] as string
    const section = lang.catalog['settings.confirmations.legend'] as string
    const tab = { ru: 'вкладка' }[loc] ?? lang.tab.split('|')[0]
    for (const old of lang.gone) {
      for (const root of lang.root) for (const a of ARROWS) expect(read(`${root} ${a} ${old}`), `${root} ${a} ${old}`).not.toEqual([])
      expect(read(`${old} ▸ X`), `${old} ▸`).not.toEqual([])
      expect(read(`(${old} ${tab})`), `${old} ${tab}`).not.toEqual([])
      expect(read(`${tab} «${old}»`), `${tab} ${old}`).not.toEqual([])
      const settings = lang.settings(old).replace('[ -]?', ' ')
      expect(read(settings), settings).not.toEqual([])
      expect(read(`${lang.root[0]}, ${old}`), `aside ${old}`).not.toEqual([])
    }
    // A section with no page before it is no page either.
    for (const a of ARROWS) expect(read(`${lang.root[0]} ${a} ${section}`)).toHaveLength(1)
    expect(read(`${lang.root[0]}, ${section}`)).toHaveLength(1)
    for (const p of pagesOf(lang.catalog)) {
      for (const a of ARROWS) expect(read(`${lang.root[0]} ${a} ${p} ${a} ${section}.`), p).toEqual([])
    }
    expect(read(`${page} ▸ X, ${page} ${tab}`)).toEqual([])
    // Named for the older versions, beside the new one.
    expect(read(`${lang.root[0]} ▸ ${page} (Nexus 1.26: ${lang.root[0]} ▸ ${lang.gone[0]})`)).toEqual([])
  })

  it('the longer word is not the name: "Stationary tab", "Radiosonde"', () => {
    expect(english('a Stationary tab')).toEqual([])
    expect(english('Settings ▸ Radiosonde')).toHaveLength(1)
  })
})

// A MESSAGE THAT NAMES A SETTING NAMES THE SECTION IT STANDS IN. When "More radio settings" took these out of "Rig &
// CAT", the page's name stayed right and the section's did not, which no check above sees.
describe('a message that names a radio setting names the section it is in', () => {
  const MORE = ['phone.sub.readOff']
  const ADVANCED = [
    'settings.audio.flexDax.note', 'settings.transmit.swrStop.noMeterStream', 'phone.micDax.title',
    'cw.scope.nativeHint.civOff', 'cw.scope.nativeHint.civOff.plain', 'phone.scope.nativeHint.civOff',
  ]
  it.each(Object.keys(LANGUAGES))('%s', (lang) => {
    const say = LANGUAGES[lang].catalog as Record<string, string>
    const more = `${say['settings.tabs.radio']} ▸ ${say['settings.rigMore.legend']}`
    const wrong = [
      ...MORE.filter((k) => !say[k].includes(more)),
      ...ADVANCED.filter((k) => !say[k].includes(`${more} ▸ ${say['settings.rigControl.advanced.title']}`)),
    ]
    expect(wrong).toEqual([])
  })
})
