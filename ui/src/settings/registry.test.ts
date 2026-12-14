// Guards for the settings registry.
//
// The registry is only worth having if it is PROVEN to describe the real panel. Four reorgs
// decayed because placement lived in the shape of the JSX and nothing checked it; a registry
// that is allowed to drift from the panel is the same failure with an extra file. So:
//
//   1. EXHAUSTIVENESS — every `<legend>` the panel renders is a registered section, and every
//      registered section is rendered. Neither direction alone is enough: the first catches a
//      new section added without a registry entry (the ~3-fields-a-day path), the second
//      catches a registry entry left behind when a section is deleted or renamed.
//   2. THE ADVANCED RULE — a setting may hide in a collapsed disclosure only if it is not
//      needed in the first hour. Issue #62 was an operator who could not find a toggle that
//      already shipped, inside the collapsed Advanced group. The rule was written down in the
//      0.17 plan and never enforced by anything, so it did not hold.
//   3. DENSITY — no tab may grow past a ceiling without someone deciding to raise it. This is
//      the guard the previous four reorgs lacked entirely: they each fixed the symptom (tab
//      count) while the thing operators actually scan (sections per page) grew monotonically.
//
// These run in node — the registry is pure data, so none of this needs a DOM.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EN } from '../i18n/en'
import { startsFolded } from './experience'
import {
  searchSettings,
  SETTINGS_TABS,
  SETTINGS_SECTIONS,
  TAB_ALIASES,
  resolveTarget,
  sectionById,
  sectionsForTab,
  sectionSlug,
} from './registry'

const here = dirname(fileURLToPath(import.meta.url))

/**
 * The panel's source, plus every component a section has been extracted INTO.
 *
 * ⚠️ ADD A FILE HERE WHEN YOU EXTRACT A SECTION. This guard reads legends out of the source
 * text, so a `<fieldset>` that moves to its own component vanishes from the guard's view and
 * its registry entry looks orphaned. `SettingsStation.tsx` was the first (2026-08-18, the i18n
 * pilot); the failure it would otherwise have produced named the registry, not the move.
 */
const panelMain = readFileSync(resolve(here, '../components/SettingsPanel.tsx'), 'utf8')
const stationSource = readFileSync(resolve(here, '../components/SettingsStation.tsx'), 'utf8')
// Expand extracted sections at their actual call sites. Appending their source
// made Station's first section appear last as soon as a second section existed.
const stationCalls = [...panelMain.matchAll(/<SettingsStation\b[\s\S]*?\/>/g)]
if (stationCalls.length !== 1) throw new Error('Expected exactly one SettingsStation render site')
const panelSrc = panelMain.replace(stationCalls[0][0], stationSource)

/** The panel writes legends as JSX with HTML entities (`&amp;`, `&mdash;`); the registry holds
 * plain text. Decode the handful the panel actually uses so the two can be compared.
 *
 * A MIGRATED section writes its legend as `{t('key')}` instead of literal English, so resolve
 * that through the English catalog — which is what the panel actually renders. Doing it here
 * rather than loosening the guard keeps the doc headings and deep-link anchors checked against
 * the real text, in either form. */
const decode = (s: string) => {
  const key = /^\{t\('([^']+)'\)\}$/.exec(s.trim())?.[1]
  const raw = key ? (EN as Record<string, unknown>)[key] : s
  if (key && typeof raw !== 'string') {
    throw new Error(`legend key ${key} is not a plain English catalog entry`)
  }
  return String(raw)
    .replace(/&amp;/g, '&')
    .replace(/&mdash;/g, '—')
    .replace(/&rarr;/g, '→')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .trim()
}

/** Every `<legend>` in the panel, in source order. */
function panelLegends(): string[] {
  return [...panelSrc.matchAll(/<legend>([\s\S]*?)<\/legend>/g)].map((m) =>
    decode(m[1].replace(/\s+/g, ' ')),
  )
}

/** Every collapsible `SettingsGroup` title in the panel. Attribute order is not fixed — the
 * anchor `id` may precede `title` — so match the tag and pull `title` out of it.
 *
 * A MIGRATED group writes `title={t('key')}` instead of a literal, exactly as a migrated
 * section writes its legend; `decode` resolves either form through the English catalog, so the
 * doc headings and deep-link anchors stay checked against the text that really renders. */
function panelGroups(): string[] {
  return [...panelSrc.matchAll(/<SettingsGroup\s+([^>]*?)>/g)]
    .map((m) =>
      m[1]
        .match(/title=(?:"([^"]+)"|(\{t\('[^']+'\)\}))/)
        ?.slice(1)
        .find(Boolean),
    )
    .filter((t): t is string => Boolean(t))
    .map(decode)
}

describe('the registry describes the panel that actually renders', () => {
  it('registers every legend the panel renders', () => {
    // A legend is a top-level section, or a section nested inside a top-level section's fieldset
    // (the weak-signal group's five modes); a collapsible `SettingsGroup` is the other nested form.
    const groups = new Set(panelGroups())
    const registered = new Set(
      SETTINGS_SECTIONS.filter((s) => !s.parent || !groups.has(s.label)).map((s) => s.label),
    )
    const missing = panelLegends().filter((l) => !registered.has(l))
    expect(
      missing,
      `SettingsPanel.tsx renders these legends with no registry entry — add them to ` +
        `SETTINGS_SECTIONS so they get an anchor, a doc heading and search keywords`,
    ).toEqual([])
  })

  it('registers every collapsible group the panel renders', () => {
    const registered = new Set(SETTINGS_SECTIONS.filter((s) => s.parent).map((s) => s.label))
    const missing = panelGroups().filter((g) => !registered.has(g))
    expect(missing, 'SettingsGroup titles with no registry entry').toEqual([])
  })

  it('renders every section the registry claims', () => {
    const rendered = new Set([...panelLegends(), ...panelGroups()])
    const orphans = SETTINGS_SECTIONS.filter((s) => !rendered.has(s.label)).map((s) => s.id)
    expect(
      orphans,
      'registry entries with no matching legend/group in SettingsPanel.tsx — a stale entry ' +
        'publishes a doc heading and a deep-link target that go nowhere',
    ).toEqual([])
  })

  it('gives every section a unique, anchor-safe id', () => {
    const ids = SETTINGS_SECTIONS.map((s) => s.id)
    expect([...new Set(ids)].sort()).toEqual([...ids].sort())
    const bad = ids.filter((id) => !/^[a-z0-9-]+$/.test(id))
    expect(bad, 'ids become DOM anchors and doc slugs — lowercase, digits and dashes only').toEqual(
      [],
    )
  })

  it('points every section at a real tab, and every nested group at a real parent', () => {
    const tabIds = new Set(SETTINGS_TABS.map((t) => t.id))
    expect(SETTINGS_SECTIONS.filter((s) => !tabIds.has(s.tab)).map((s) => s.id)).toEqual([])
    const ids = new Set(SETTINGS_SECTIONS.map((s) => s.id))
    const orphanParents = SETTINGS_SECTIONS.filter((s) => s.parent && !ids.has(s.parent)).map(
      (s) => `${s.id} -> ${s.parent}`,
    )
    expect(orphanParents).toEqual([])
    // A nested group must live on the same tab as its parent, or the deep link expands a
    // disclosure the operator cannot see.
    const strayTabs = SETTINGS_SECTIONS.filter(
      (s) => s.parent && sectionById(s.parent)?.tab !== s.tab,
    ).map((s) => s.id)
    expect(strayTabs).toEqual([])
  })

  it('leaves no tab empty', () => {
    const empty = SETTINGS_TABS.filter((t) => sectionsForTab(t.id).length === 0).map((t) => t.id)
    expect(empty, 'a tab with no sections renders a blank page').toEqual([])
  })
})

describe('the panel rail and the registry agree', () => {
  // ⚠️ WHY THIS IS A TEST AND NOT AN IMPORT. `docs-match-code.test.ts:420-484` parses the
  // literal `SETTINGS_TABS = [...]` declaration OUT of SettingsPanel.tsx with a regex and
  // asserts the manual's `##` headings equal those labels in order. Re-exporting the registry's
  // array from the panel would leave that parser with nothing to read, and the tempting fix
  // (weakening the docs guard) is the dead-fix pattern its own header warns about. So the panel
  // keeps its literal array, and THIS test is what stops the two drifting apart.
  it('renders exactly the registry tabs, in registry order', () => {
    const decl = panelSrc.match(/const SETTINGS_TABS[^=]*=\s*\[([\s\S]*?)\n\]/)
    expect(decl, 'SettingsPanel.tsx must keep a literal SETTINGS_TABS array').toBeTruthy()
    const panelTabs = [...decl![1].matchAll(/id:\s*'([a-z0-9]+)',\s*label:\s*'([^']*)'/g)].map((m) => ({
      id: m[1],
      label: decode(m[2]),
    }))
    expect(panelTabs).toEqual(SETTINGS_TABS.map((t) => ({ id: t.id, label: t.label })))
  })

  it('lists sections in the order the panel renders them', () => {
    // Membership is not enough. The generated manual walks this array, so an array that holds
    // the right sections in the wrong order publishes a reference that describes a panel nobody
    // has — which is the drift this registry exists to stop, just quieter. Caught exactly that
    // way: the JSX move that put Audio under the CAT rows left this array still listing it after
    // the satellite stack, and the manual dutifully documented the old order.
    // Compared PER TAB, deliberately. The panel's source order is not the rail's order — the
    // Appearance blocks are declared first in the file — and only the active tab ever mounts, so
    // cross-tab source order is invisible to an operator and meaningless to the manual. What
    // must agree is the order WITHIN a page.
    const rendered = [...panelSrc.matchAll(/id="settings-([a-z0-9-]+)"/g)].map((m) => m[1])
    // Nested disclosures render inside their parent's fieldset, so compare only top-level ones.
    const nested = new Set(SETTINGS_SECTIONS.filter((s) => s.parent).map((s) => s.id))
    const byId = new Map(SETTINGS_SECTIONS.map((s) => [s.id, s]))
    for (const tab of SETTINGS_TABS) {
      const declared = SETTINGS_SECTIONS.filter((s) => s.tab === tab.id && !nested.has(s.id)).map(
        (s) => s.id,
      )
      const actual = rendered.filter((id) => !nested.has(id) && byId.get(id)?.tab === tab.id)
      expect(actual, `${tab.label} renders its sections in a different order than declared`).toEqual(
        declared,
      )
    }
  })

  it('anchors every section it renders', () => {
    // The anchor is what a deep link scrolls to; a section without one is reachable only by
    // landing on its tab and scrolling by eye, which is the state this whole change exists to end.
    const anchored = new Set(
      [...panelSrc.matchAll(/id="settings-([a-z0-9-]+)"/g)].map((m) => m[1]),
    )
    const groupAnchored = new Set(
      [...panelSrc.matchAll(/<SettingsGroup\s+id="([a-z0-9-]+)"/g)].map((m) => m[1]),
    )
    const missing = SETTINGS_SECTIONS.filter(
      (s) => !anchored.has(s.id) && !groupAnchored.has(s.id),
    ).map((s) => s.id)
    expect(missing, 'sections with no DOM anchor in SettingsPanel.tsx').toEqual([])
  })
})

describe('the Advanced rule', () => {
  // (minority ∧ never-needed-in-hour-one ∧ cannot break the default path). Only the middle
  // clause is machine-checkable, and it is the one Issue #62 turned on.
  it('hides nothing behind a disclosure that a first-hour operator needs', () => {
    const violations = SETTINGS_SECTIONS.filter((s) => s.advanced && s.neededInHourOne).map(
      (s) => `${s.id} is advanced:true but neededInHourOne:true`,
    )
    expect(
      violations,
      'a setting needed to get on the air must not hide in a collapsed group — that is the ' +
        'Issue #62 failure (an operator filed a feature request for a toggle that shipped)',
    ).toEqual([])
  })

  it('only nests advanced sections inside a parent', () => {
    // An `advanced` section that is not nested is a contradiction: there is no disclosure to
    // hide it in, so the flag is claiming a protection the panel does not provide.
    const loose = SETTINGS_SECTIONS.filter((s) => s.advanced && !s.parent).map((s) => s.id)
    expect(loose).toEqual([])
  })
})

describe('density — the guard the four prior reorgs lacked', () => {
  // Sections-per-tab is what an operator scans. It grew 10→19→22→26→36 across four reorgs, each
  // of which optimised TAB COUNT instead. Raising this ceiling must be a deliberate edit with a
  // reason, not a side effect of landing a feature.
  //
  // 12→13 (2026-09, JS8): JS8 is a first-class digital mode joining RTTY/PSK/SSTV/APRS on this
  // same tab, each of which needs exactly the same shape of section (speed/receiving, the
  // automatic-transmission switches, station text) that JS8's own settings need — there is no
  // tab a keyboard-mode's settings belong on besides Digital. It shipped staged (`defaultOff`)
  // and the density cost was counted anyway, because this registry is scanned regardless of the
  // feature toggle; JS8 is now ON by default (2026-09), so the section is one every operator
  // scans and the cost counted here is simply the real one.
  //
  // TOP-LEVEL sections are what is counted (2026-10, the Settings regroup). A nested section sits
  // under its parent's heading, so an operator scanning the page passes one heading, not one per
  // child: counting every section made grouping RAISE the number while lowering what is scanned.
  // A second, higher ceiling on the whole tab stops grouping from hiding unlimited depth.
  const MAX_TOP_LEVEL_PER_TAB = 12
  const MAX_SECTIONS_PER_TAB = 16

  function densityFindings(sections: { id: string; tab: string; parent?: string }[]): string[] {
    const out: string[] = []
    for (const tab of new Set(sections.map((s) => s.tab))) {
      const all = sections.filter((s) => s.tab === tab)
      const top = all.filter((s) => !s.parent)
      if (top.length > MAX_TOP_LEVEL_PER_TAB)
        out.push(`${tab} has ${top.length} top-level sections (ceiling ${MAX_TOP_LEVEL_PER_TAB})`)
      if (all.length > MAX_SECTIONS_PER_TAB)
        out.push(`${tab} has ${all.length} sections in all (ceiling ${MAX_SECTIONS_PER_TAB})`)
    }
    return out
  }

  it('keeps every tab under the density ceiling', () => {
    expect(
      densityFindings(SETTINGS_SECTIONS),
      'split the tab or move a section — do not raise the ceiling to make this pass without ' +
        'deciding that a deeper page is genuinely better for the operator',
    ).toEqual([])
  })

  it('counts top-level sections, and still bounds what grouping can hide (controls)', () => {
    const many = (n: number, nested = 0) => [
      ...Array.from({ length: n }, (_, i) => ({ id: `t${i}`, tab: 'x' })),
      ...Array.from({ length: nested }, (_, i) => ({ id: `n${i}`, tab: 'x', parent: 't0' })),
    ]
    // At the ceiling, with nested children under it, passes: the children are not scanned.
    expect(densityFindings(many(MAX_TOP_LEVEL_PER_TAB, MAX_SECTIONS_PER_TAB - MAX_TOP_LEVEL_PER_TAB))).toEqual([])
    // One top-level over fires; so does grouping past the total.
    expect(densityFindings(many(MAX_TOP_LEVEL_PER_TAB + 1))).toHaveLength(1)
    expect(densityFindings(many(2, MAX_SECTIONS_PER_TAB))).toHaveLength(1)
    // The real Weak-signal tab: its five modes nest under one heading, so an operator scanning it
    // passes one top-level section, and the whole tab stays under both ceilings.
    const weak = SETTINGS_SECTIONS.filter((s) => s.tab === 'weaksignal')
    expect(weak.filter((s) => s.parent === 'weak-signal').length).toBe(5)
    expect(weak.filter((s) => !s.parent).map((s) => s.id)).toEqual(['weak-signal'])
    expect(densityFindings(weak)).toEqual([])
  })

  it('gives every section searchable words beyond its own label', () => {
    // The vocabulary operators type lives in hints, not labels: nothing in "Rig Control" or
    // "Audio" contains "COM port" or "sound card". A section with no keywords is unfindable by
    // anyone who does not already know its name — which is the population that needs search.
    const bare = SETTINGS_SECTIONS.filter((s) => s.keywords.length === 0).map((s) => s.id)
    expect(bare).toEqual([])
    const lazy = SETTINGS_SECTIONS.filter((s) => {
      const label = s.label.toLowerCase()
      return s.keywords.every((k) => label.includes(k.toLowerCase()))
    }).map((s) => s.id)
    expect(lazy, 'keywords that only repeat the label add nothing').toEqual([])
  })
})

describe('resolveTarget — a stale pointer must land, never dead-end', () => {
  it('resolves a plain tab id and a tab label', () => {
    expect(resolveTarget('radio')).toEqual({ tab: 'radio' })
    expect(resolveTarget('Services')).toEqual({ tab: 'services' })
  })

  it('resolves a section to its tab AND the section', () => {
    expect(resolveTarget('audio')).toEqual({ tab: 'radio', section: 'audio' })
    expect(resolveTarget('Confirmations')).toEqual({ tab: 'services', section: 'confirmations' })
  })

  it('resolves the path forms the app and docs actually write', () => {
    expect(resolveTarget('Settings ▸ Radio ▸ Audio')).toEqual({ tab: 'radio', section: 'audio' })
    expect(resolveTarget('Settings -> Radio')).toEqual({ tab: 'radio' })
  })

  it('lands a pointer written against the old Modes tab on the section it named', () => {
    // The section wins over the (now-deleted) tab name, so the hundreds of pointers written as
    // "Settings ▸ Modes ▸ X" keep landing exactly — on X's NEW tab, without being rewritten.
    // This is what makes the split safe to ship ahead of the pointer sweep.
    expect(resolveTarget('Settings > Modes > CW')).toEqual({ tab: 'cw', section: 'cw' })
    expect(resolveTarget('Settings ▸ Modes ▸ APRS')).toEqual({ tab: 'aprs', section: 'aprs' })
    expect(resolveTarget('Settings ▸ Modes ▸ RTTY')).toEqual({ tab: 'keyboard', section: 'rtty' })
    // A bare "Modes" can no longer name one page; it lands on FT8 / FT4, as Digital does.
    expect(resolveTarget('Settings ▸ Modes')).toEqual({ tab: 'ft' })
    // Same for the folded-away Frequencies tab.
    expect(resolveTarget('Settings ▸ Frequencies')).toEqual({ tab: 'ft' })
  })

  it('lands a pointer written against the old Digital tab on the section it named, or on FT8 / FT4', () => {
    // Digital split into six tabs along its section boundaries; every pointer that names a section
    // lands on it, on its new tab, without being rewritten.
    expect(resolveTarget('Settings ▸ Digital ▸ JS8')).toEqual({ tab: 'js8', section: 'js8' })
    expect(resolveTarget('Settings ▸ Digital ▸ SSTV')).toEqual({ tab: 'sstv', section: 'sstv' })
    expect(resolveTarget('Settings ▸ Digital ▸ PSK')).toEqual({ tab: 'keyboard', section: 'psk' })
    expect(resolveTarget('Settings ▸ Digital ▸ Q65')).toEqual({ tab: 'weaksignal', section: 'q65' })
    expect(resolveTarget('Settings ▸ Digital ▸ Working Frequencies')).toEqual({ tab: 'ft', section: 'working-frequencies' })
    // The section's old label, by its old manual anchor and by its words.
    expect(resolveTarget('digital-ft8ft4')).toEqual({ tab: 'ft', section: 'digital-ft8-ft4' })
    expect(resolveTarget('Settings ▸ Digital (FT8/FT4)')).toEqual({ tab: 'ft', section: 'digital-ft8-ft4' })
    // The bare old tab name, by id and by label.
    expect(resolveTarget('digital')).toEqual({ tab: 'ft' })
    expect(resolveTarget('Settings ▸ Digital')).toEqual({ tab: 'ft' })
  })

  it('lands every legacy tab name still live in the tree', () => {
    // These four are the residue the 0.17 sweep missed and are STILL cited in the app today:
    // Features ×11, Logbook & QSL ×6, Integrations ×4, Connections ×3.
    expect(resolveTarget('Settings ▸ Features')?.tab).toBe('app')
    expect(resolveTarget('Settings ▸ Logbook & QSL')?.tab).toBe('services')
    expect(resolveTarget('Settings ▸ Integrations')?.tab).toBe('services')
    expect(resolveTarget('Settings ▸ Connections')?.tab).toBe('services')
    // And the pre-0.17 names for what is now the Radio tab.
    expect(resolveTarget('Settings ▸ Rig / CAT')?.tab).toBe('radio')
    expect(resolveTarget('Settings ▸ Rig Control')?.tab).toBe('radio')
  })

  it('lands Field Day\'s section by the names it had, and "Contest mode" on the switch', () => {
    // Field Day's section kept its id through two names. "Field Day Setup" still names what it
    // holds, the class and section; "Contest mode" named the switch it held, which now sits
    // under the picker, so a stale pointer by that name lands there. Both old labels' slugs are
    // declared, so the docs guard and the manual's generator know the names are dead.
    expect(resolveTarget('field-day-setup')).toEqual({ tab: 'contesting', section: 'field-day' })
    expect(resolveTarget('Field Day')).toEqual({ tab: 'contesting', section: 'field-day' })
    expect(resolveTarget('contest-mode')).toEqual({ tab: 'contesting', section: 'contest-pick' })
    expect(resolveTarget('Settings ▸ Contesting ▸ Your entry')).toEqual({
      tab: 'contesting',
      section: 'contest-category',
    })
  })

  it('lands the Event card, Club Sync and the rules updates by every name they have had', () => {
    // The first card was "Contest" and the club's "Field Day Club Sync"; "Check for rules updates"
    // was a row of the first card and has its own section now. Ids did not change. An old label,
    // its slug (the manual's old anchor) and the new label all land on the same section.
    const at = (section: string) => ({ tab: 'contesting', section })
    for (const name of ['contest-pick', 'contest', 'Contest', 'event', 'Event', 'Settings ▸ Contesting ▸ Contest',
      'Settings ▸ Contesting ▸ Event']) {
      expect(resolveTarget(name), name).toEqual(at('contest-pick'))
    }
    for (const name of ['field-day-club', 'field-day-club-sync', 'Field Day Club Sync', 'club-sync', 'Club Sync',
      'Settings ▸ Contesting ▸ Field Day Club Sync', 'Settings ▸ Contesting ▸ Club Sync']) {
      expect(resolveTarget(name), name).toEqual(at('field-day-club'))
    }
    for (const name of ['contest-rules-updates', 'rules-updates', 'rules-data', 'check-for-rules-updates',
      'Check for rules updates', 'Contest list and rules updates']) {
      expect(resolveTarget(name), name).toEqual(at('contest-rules-updates'))
    }
    // The six sections this change did not touch, by id and by label: nothing else moved.
    for (const [id, label] of [
      ['contest-station', 'Your station data'], ['contest-category', 'Your entry'],
      ['scp-call-history', 'Super Check Partial and call history'], ['contest-keys', 'Enter Sends Message'],
      ['field-day', 'Field Day'], ['field-day-identity', "Who's who at this event"],
    ]) {
      expect(resolveTarget(id), id).toEqual(at(id))
      expect(resolveTarget(label), label).toEqual(at(id))
    }
    // The tab itself is still the tab, not the card that used to share its first word.
    expect(resolveTarget('Contesting')).toEqual({ tab: 'contesting' })
    expect(resolveTarget('contesting')).toEqual({ tab: 'contesting' })
  })

  it('a search for the rules data finds its own section first, and the first card by its new name', () => {
    for (const q of ['rules update', 'rules data', 'check for rules updates', 'contest list']) {
      expect(searchSettings(q)[0]?.section.id, q).toBe('contest-rules-updates')
    }
    expect(searchSettings('event')[0]?.section.id).toBe('contest-pick')
    expect(searchSettings('club sync')[0]?.section.id).toBe('field-day-club')
    // The switch is still found where it is.
    expect(searchSettings('start contest')[0]?.section.id).toBe('contest-pick')
  })

  it('the RST sent box is found in Your station data, where it now is, and Switch contest… in Event', () => {
    for (const q of ['rst sent', 'snt', 'sent report']) {
      expect(searchSettings(q)[0]?.section.id, q).toBe('contest-station')
    }
    expect(searchSettings('switch contest')[0]?.section.id).toBe('contest-pick')
    // Field Day's own section box is still found in Field Day's card.
    expect(searchSettings('arrl section')[0]?.section.id).toBe('field-day')
  })

  it('every alias resolves to a live tab', () => {
    const tabIds = new Set(SETTINGS_TABS.map((t) => t.id))
    const dead = Object.entries(TAB_ALIASES)
      .filter(([, v]) => !tabIds.has(v))
      .map(([k, v]) => `${k} -> ${v}`)
    expect(dead).toEqual([])
  })

  it('prefers the section when a legacy name is also a live section', () => {
    // "Audio" is both a pre-0.17 tab name and a live section. Landing on the section is
    // strictly better: the operator asked for the control, not the page that now holds it.
    expect(resolveTarget('Settings ▸ Audio')).toEqual({ tab: 'radio', section: 'audio' })
  })

  it('resolves a section id however the operator capitalised it', () => {
    // Prose names a mode the way a ham writes it — "Settings ▸ Q65", "MSK144", "JT65" — not in
    // the lowercase the id happens to use. Case-sensitive lookup silently returned null for
    // every one of those, which is the dead-end this resolver exists to prevent.
    expect(resolveTarget('Q65')).toEqual({ tab: 'weaksignal', section: 'q65' })
    expect(resolveTarget('MSK144')).toEqual({ tab: 'weaksignal', section: 'msk144' })
    expect(resolveTarget('Settings ▸ JT65')).toEqual({ tab: 'weaksignal', section: 'jt65' })
    expect(sectionById('APRS')?.id).toBe('aprs')
  })

  it('returns null rather than guessing at something it does not know', () => {
    expect(resolveTarget('')).toBeNull()
    expect(resolveTarget('Settings ▸ Nonexistent Thing')).toBeNull()
  })
})

describe('the Settings regroup — every section keeps its id and lands on one tab', () => {
  // The regroup moved sections between tabs (Satellites, Services and App are new; Logging &
  // Connectors and Config are gone) WITHOUT renaming a section id: the ids are the deep-link
  // targets, the manual's anchors and the search results. A move is a registry edit AND a JSX
  // wrapper edit, and these hold the two halves together.

  /** The tab wrapper each anchor renders under: the nearest `{tab === 'x'` before it. */
  function wrapperTabOf(anchorIndex: number): string | undefined {
    const before = panelSrc.slice(0, anchorIndex)
    const all = [...before.matchAll(/\{tab === '([a-z0-9]+)'/g)]
    return all[all.length - 1]?.[1]
  }

  it('renders every section exactly once, under the wrapper of the tab the registry names', () => {
    const wrong: string[] = []
    for (const s of SETTINGS_SECTIONS) {
      const anchors = [
        ...panelSrc.matchAll(new RegExp(`id="settings-${s.id}"|<SettingsGroup\\s+id="${s.id}"`, 'g')),
      ]
      if (anchors.length !== 1) {
        wrong.push(`${s.id} has ${anchors.length} anchors`)
        continue
      }
      const under = wrapperTabOf(anchors[0].index!)
      if (under !== s.tab) wrong.push(`${s.id}: registry says ${s.tab}, renders under ${under}`)
    }
    expect(wrong).toEqual([])
  })

  it('resolves every section id to its own tab and itself', () => {
    const tabIds = new Set(SETTINGS_TABS.map((t) => t.id))
    for (const s of SETTINGS_SECTIONS) {
      expect(resolveTarget(s.id), s.id).toEqual({ tab: s.tab, section: s.id })
      expect(tabIds.has(s.tab), s.id).toBe(true)
    }
  })

  it('puts each section on its new tab', () => {
    const tabOf = (id: string) => sectionById(id)?.tab
    expect(['satellite-doppler', 'orbital-elements'].map(tabOf)).toEqual(['satellites', 'satellites'])
    for (const id of ['confirmations', 'connections', 'integrations-feeds', 'antenna-gain', 'dxkeeper', 'adif-tcp', 'n3fjp', 'n1mm'])
      expect(tabOf(id), id).toBe('services')
    for (const id of ['features', 'app-updates', 'start-at-sign-in', 'this-computer', 'performance', 'data-folder', 'configurations'])
      expect(tabOf(id), id).toBe('app')
    for (const id of ['workspace', 'theme', 'colours', 'waterfall-scopes', 'map-globe', 'connect-web', 'accessibility'])
      expect(tabOf(id), id).toBe('appearance')
    // Remote keeps its own tab.
    expect(tabOf('remote-access')).toBe('remote')
    for (const id of ['jt65', 'msk144', 'beacons-wspr-fst4w', 'fst4', 'q65']) {
      expect(tabOf(id), id).toBe('weaksignal')
      expect(sectionById(id)?.parent, id).toBe('weak-signal')
    }
    expect(SETTINGS_TABS.map((t) => t.id)).toEqual([
      'station', 'remote', 'radio', 'satellites', 'phone', 'cw', 'ft', 'weaksignal', 'keyboard',
      'js8', 'sstv', 'aprs', 'spots', 'logbook', 'services', 'contesting', 'appearance', 'app',
    ])
  })

  it('puts every section on the tab of the Digital split, in order (the step\'s table of eighteen)', () => {
    // The whole placement, tab by tab, sections in panel order: a section that drifts to another
    // tab, or a tab that gains or loses one, is a deliberate edit of this table.
    const placed = Object.fromEntries(SETTINGS_TABS.map((t) => [t.id, sectionsForTab(t.id).map((s) => s.id)]))
    expect(placed).toEqual({
      station: ['operator-radio'],
      remote: ['remote-access'],
      radio: ['radios', 'profiles', 'rig-control', 'rig-advanced', 'audio', 'headphone-monitor', 'scope-source',
        'rotator', 'amplifier', 'transmit-limits'],
      satellites: ['satellite-doppler', 'orbital-elements'],
      phone: ['phone'],
      cw: ['cw'],
      ft: ['digital-ft8-ft4', 'quick-reply-macros', 'working-frequencies'],
      weaksignal: ['weak-signal', 'jt65', 'msk144', 'beacons-wspr-fst4w', 'fst4', 'q65'],
      keyboard: ['rtty', 'psk'],
      js8: ['js8'],
      sstv: ['sstv'],
      aprs: ['aprs'],
      spots: ['pounce', 'alerts', 'alert-sounds'],
      logbook: ['logbook-display', 'log-line', 'logbook-history', 'callbook', 'connections-b4', 'lotw-users', 'callsign-state',
        'country-file', 'iota-list'],
      services: ['connections', 'integrations-feeds', 'antenna-gain', 'dxkeeper', 'adif-tcp', 'n3fjp', 'n1mm', 'confirmations'],
      contesting: ['contest-pick', 'field-day', 'contest-station', 'contest-category', 'scp-call-history', 'contest-keys',
        'field-day-identity', 'field-day-club', 'contest-rules-updates'],
      appearance: ['workspace', 'theme', 'colours', 'highlighting', 'waterfall-scopes', 'map-globe', 'windows',
        'connect-web', 'accessibility'],
      app: ['features', 'app-updates', 'open-spotting-network', 'start-at-sign-in', 'this-computer', 'performance',
        'data-folder', 'shared-log', 'configurations'],
    })
    // Every section is on one of them: none was dropped by the split.
    expect(Object.values(placed).flat().sort()).toEqual(SETTINGS_SECTIONS.map((s) => s.id).sort())
  })

  it('draws the tabs in four groups, in order: station, modes, logging, program', () => {
    const runs = SETTINGS_TABS.map((t) => t.group).filter((g, i, a) => g !== a[i - 1])
    expect(runs).toEqual(['station', 'modes', 'logging', 'program'])
    expect(SETTINGS_TABS.filter((t) => t.group === 'modes').map((t) => t.id)).toEqual([
      'phone', 'cw', 'ft', 'weaksignal', 'keyboard', 'js8', 'sstv', 'aprs',
    ])
  })

  it('lands the removed tabs\' names on their new homes', () => {
    // Old tab ids, as a stored deep link or a pointer may still carry them.
    expect(resolveTarget('logging')).toEqual({ tab: 'services' })
    // `configurations` is also a section id (Backup & reset), on App: the section wins.
    expect(resolveTarget('configurations')).toEqual({ tab: 'app', section: 'configurations' })
    expect(resolveTarget('config')).toEqual({ tab: 'app' })
    // Their old labels, bare and in a path.
    expect(resolveTarget('Logging & Connectors')).toEqual({ tab: 'services' })
    expect(resolveTarget('Config')).toEqual({ tab: 'app' })
    expect(resolveTarget('Settings ▸ Logging & Connectors ▸ Confirmations')).toEqual({
      tab: 'services',
      section: 'confirmations',
    })
    expect(resolveTarget('Settings ▸ Config ▸ Backup & reset')).toEqual({ tab: 'app', section: 'configurations' })
    expect(resolveTarget('Settings ▸ Radio ▸ Satellite Doppler')).toEqual({
      tab: 'satellites',
      section: 'satellite-doppler',
    })
    expect(resolveTarget('Settings ▸ Appearance ▸ Features')).toEqual({ tab: 'app', section: 'features' })
    // The new tabs by name.
    expect(resolveTarget('Satellites')).toEqual({ tab: 'satellites' })
    expect(resolveTarget('App')).toEqual({ tab: 'app' })
    // Control: a name nobody ever used still resolves to nothing.
    expect(resolveTarget('Settings ▸ Loggingg')).toBeNull()
  })

  it('never folds Accessibility or Features, on the tabs they now live on', () => {
    for (const level of ['newToHobby', 'newToDigital'] as const) {
      expect(startsFolded('accessibility', level), level).toBe(false)
      expect(startsFolded('features', level), level).toBe(false)
      // Control: a section beside each, on the same tab, does fold.
      expect(startsFolded('theme', level), level).toBe(true)
      expect(startsFolded('app-updates', level), level).toBe(true)
    }
    // Top-level, so no folding parent can hide them either.
    expect(sectionById('accessibility')?.parent).toBeUndefined()
    expect(sectionById('features')?.parent).toBeUndefined()
  })

  it('finds the new tabs by their names in search', () => {
    const ids = (q: string) => searchSettings(q).map((h) => h.section.id)
    expect(ids('satellite')).toContain('satellite-doppler')
    expect(ids('services')).toContain('connections')
    expect(ids('app')).toContain('app-updates')
    expect(ids('weak signal')).toContain('weak-signal')
    // The six tabs of the Digital split, by the names the tab list shows.
    expect(ids('FT8 / FT4')).toContain('digital-ft8-ft4')
    expect(ids('Weak-signal')).toContain('weak-signal')
    expect(ids('Keyboard modes')).toContain('rtty')
    expect(ids('JS8')[0]).toBe('js8')
    expect(ids('SSTV')[0]).toBe('sstv')
    expect(ids('APRS')[0]).toBe('aprs')
  })
})

describe('slugs agree with the generated manual', () => {
  it('produces the anchor form the docs contract uses', () => {
    expect(sectionSlug('Operator & Radio')).toBe('operator-radio')
    expect(sectionSlug('Digital (FT8/FT4)')).toBe('digital-ft8ft4')
    expect(sectionSlug('FT8 and FT4')).toBe('ft8-and-ft4')
    expect(sectionSlug('Spots & Alerts')).toBe('spots-alerts')
  })

  it('gives every section a unique slug', () => {
    const slugs = SETTINGS_SECTIONS.map((s) => sectionSlug(s.label))
    const dupes = slugs.filter((s, i) => slugs.indexOf(s) !== i)
    expect(dupes, 'two sections sharing a slug collide as doc anchors').toEqual([])
  })
})

describe('searchSettings — the operator types their own words', () => {
  const ids = (q: string) => searchSettings(q).map((h) => h.section.id)

  it('finds the TCI connection by the Expert Electronics radio and program an MB1 owner names (#568)', () => {
    // An MB1 owner searches for the box on the desk, its maker, or the program it runs, and the
    // connection that serves it (ExpertSDR's TCI) lives in Rig & CAT.
    for (const q of ['mb1', 'expert electronics', 'expertsdr', 'eesdr']) {
      expect(searchSettings(q)[0]?.section.id, q).toBe('rig-control')
    }
  })

  it('finds a section by the words that are NOT in its label', () => {
    // The whole reason this searches keywords. None of these strings appear in the heading the
    // operator would have to guess, and each is what a real report called the thing.
    expect(ids('com port')).toContain('rig-control') // heading says "Rig & CAT"
    expect(ids('sound card')).toContain('audio') // heading says "Audio"
    expect(ids('pl tone')).toContain('phone') // heading says "Phone (SSB / FM)"
    expect(ids('wpm')).toContain('cw')
    expect(ids('keps')).toContain('orbital-elements')
    expect(ids('atno')).toContain('pounce')
    expect(ids('esm')).toContain('contest-keys') // heading says "Enter Sends Message"
    expect(ids('search and pounce')).toContain('contest-keys')
    expect(ids('text size')).toContain('workspace')
    // The Display sections (2026-09-26): Night moved to Theme with its row; the looks are in
    // Workspace; the palettes, the Logbook globe and Motion each have a section of their own.
    expect(ids('night mode')).toContain('theme') // the row says "Night"
    expect(ids('dark adaptation')).toContain('theme')
    expect(ids('one tap')).toContain('workspace') // the row says "Look"
    expect(ids('colour blind')).toContain('waterfall-scopes')
    expect(ids('logbook globe')).toContain('map-globe')
    expect(ids('reduce motion')).toContain('performance')
    // The two power words: the audio drive lives in Audio, SSTV's starting RF power in SSTV.
    expect(ids('drive')).toContain('audio')
    expect(ids('rf power')).toContain('sstv')
    // #390: the note on each watch-list entry, whose rows sit in the Alerts section.
    expect(ids('watch list notes')).toContain('alerts')
    // The built-in themes (2026-09-27) by their names, and by what an operator wants of one; bare
    // 'amber' still reaches Colours first, which owns that word.
    for (const q of ['amber lcd', 'blue vfd', 'silver chassis', 'paper', 'bright', 'oled', 'true black', 'rig looks']) {
      expect(ids(q)[0], `"${q}" must reach the Theme section`).toBe('theme')
    }
    expect(ids('amber')[0]).toBe('colours')
  })

  it('finds the pop-up switch (#391) by the words that report used', () => {
    // "how do I turn off the popup notifications in the bottom right of the application?"
    for (const q of ['popup', 'pop-up notifications', 'popups', 'notifications', 'bottom right', 'toast']) {
      expect(ids(q)[0], `"${q}" must reach the Alerts section first`).toBe('alerts')
    }
  })

  it('finds the toggle from issue #62 by the words that report used', () => {
    // An FT-991A owner could not find "Data modes use plain SSB" — it was folded inside the
    // collapsed Advanced group — and filed a feature request for a capability that had already
    // shipped. It was closed with a hint rewrite; the findability cause is what this fixes.
    for (const q of ['plain ssb', 'data modes', 'no rf', 'rigblaster', 'mic jack']) {
      expect(ids(q), `"${q}" must reach the Advanced group`).toContain('rig-advanced')
    }
  })

  it('is punctuation- and case-blind, the way an operator types', () => {
    // ⚠️ THESE QUERIES ARE CHOSEN SO ONLY THE CODE CAN SATISFY THEM. The first version of this
    // test used 'CI-V' and 'civ', both of which are LISTED KEYWORDS — so it passed with the
    // punctuation handling deliberately removed, and proved nothing. Every spelling below is
    // absent from `keywords`, so each one fails unless the search really is punctuation-blind.
    expect(ids('wsjtx')).toContain('integrations-feeds') // keyword is 'wsjt-x'
    expect(ids('civ')).toContain('rig-control') // (a listed keyword, but see 'ciV' below)
    expect(ids('ciV')).toContain('rig-control') // case-blind
    expect(ids('pltone')).toContain('phone') // keyword is 'pl tone'
    expect(ids('soundcard')).toContain('audio') // matches 'sound card' either way
    expect(ids('comport')).toContain('rig-control') // keyword is 'com port'
    expect(ids('stopbits')).toContain('rig-control') // keyword is 'stop bits'
  })

  it('requires every word of a multi-word query to land', () => {
    // Otherwise the weaker half drags in everything: "audio contest" would return Audio.
    expect(ids('audio device')).toContain('audio')
    expect(ids('audio contest')).toEqual([])
  })

  it('ranks an exact label above a mere keyword mention', () => {
    // "CW" is the CW section's whole label and also a keyword elsewhere.
    expect(searchSettings('cw')[0].section.id).toBe('cw')
  })

  it('"contest mode" finds the switch under the picker on Contesting, and nothing in Features, where it no longer is', () => {
    for (const q of ['contest mode', 'field day mode']) {
      const found = searchSettings(q).map((h) => h.section.id)
      expect(found[0], q).toBe('contest-pick')
      expect(found, q).not.toContain('features')
    }
  })

  it('says WHAT matched, so a result never looks arbitrary', () => {
    const hit = searchSettings('sound card').find((h) => h.section.id === 'audio')
    expect(hit?.matched).toBe('sound card')
  })

  it('returns nothing for a blank query, and for a word nobody uses', () => {
    expect(searchSettings('')).toEqual([])
    expect(searchSettings('   ')).toEqual([])
    expect(searchSettings('zzzznotasetting')).toEqual([])
  })

  it('every hit resolves to a real landing place', () => {
    // Search that finds a section it cannot navigate to is worse than no search.
    for (const q of ['com port', 'sound card', 'plain ssb', 'aprs', 'lotw', 'keyer']) {
      for (const h of searchSettings(q)) {
        const t = resolveTarget(h.section.id)
        expect(t, `${q} -> ${h.section.id} must resolve`).not.toBeNull()
        expect(t?.section).toBe(h.section.id)
      }
    }
  })
})

describe('the named groups: a place to land, and a search result', () => {
  it('resolves a group by its id, and by its words after its section or tab', () => {
    expect(resolveTarget('js8--lists-and-marks')).toEqual({ tab: 'js8', section: 'js8', group: 'js8--lists-and-marks' })
    expect(resolveTarget('Settings ▸ JS8 ▸ Lists and marks')).toEqual({ tab: 'js8', section: 'js8', group: 'js8--lists-and-marks' })
    expect(resolveTarget('Settings ▸ Services ▸ Confirmations ▸ QRZ')).toEqual({ tab: 'services', section: 'confirmations', group: 'confirmations--qrz' })
    expect(resolveTarget('Settings ▸ Logbook ▸ QRZ')).toEqual({ tab: 'logbook', section: 'callbook', group: 'callbook--qrz' })
    // A control's name after a section is still only that section (no group by that name).
    expect(resolveTarget('Settings ▸ JS8 ▸ Sounds')).toEqual({ tab: 'js8', section: 'js8', group: 'js8--sounds' })
    expect(resolveTarget('Settings ▸ JS8 ▸ Allow TX offset changes while sending')).toEqual({ tab: 'js8', section: 'js8' })
    // Control: a group's bare words never hijack a section of the same name.
    expect(resolveTarget('Propagation')).not.toEqual(expect.objectContaining({ group: expect.anything() }))
  })

  it('finds a group by its name in search, landing on its card', () => {
    const hit = searchSettings('Lists and marks')[0]
    expect(hit.section.id).toBe('js8')
    expect(hit.group?.id).toBe('js8--lists-and-marks')
    // A section's own name still outranks a group of the same words.
    expect(searchSettings('Confirmations')[0].group).toBeUndefined()
  })
})
