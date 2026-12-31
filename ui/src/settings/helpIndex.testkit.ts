// Reads the help behind the "?" (`<Help>`, components/SettingsHelp.tsx) out of the source: which texts there are, the
// section each stands in and the setting it explains. `helpIndex.ts` is that list, committed, because the search needs
// it for pages that are not drawn; `helpIndex.test.ts` holds the two equal.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const COMPONENTS = resolve(dirname(fileURLToPath(import.meta.url)), '../components')

/** Files whose own source names no section: where the panel draws them. */
const DRAWN_IN: Record<string, string> = {
  'AntennaFields.tsx': 'antenna-gain',
  'JtdxDecoderFields.tsx': 'digital-ft8-ft4',
  'Js8ApiSettings.tsx': 'js8',
  'Js8ComposeSettings.tsx': 'js8',
  'Js8FrequencySettings.tsx': 'js8',
  'Js8ListsSettings.tsx': 'js8',
  'Js8PaneStyleSettings.tsx': 'js8',
  'SettingsB4Since.tsx': 'connections-b4',
  'SettingsClusterNodes.tsx': 'spot-sources',
  'SettingsColours.tsx': 'colours',
  'SettingsDateFormat.tsx': 'workspace',
  'SettingsFreedvList.tsx': 'spot-sources',
  'SettingsHighlights.tsx': 'highlighting',
  'SettingsLayoutRow.tsx': 'workspace',
  'SettingsLooks.tsx': 'workspace',
  'SettingsMyBands.tsx': 'operator-radio',
  // The setup wizard, drawn in the Radios section or beside the page.
  'SettingsPanel.tsx': 'radios',
  'SharedLogSettings.tsx': 'shared-log',
  'TciServerSettings.tsx': 'tci-share',
}

/** Help whose key is chosen while drawing (`k={hint}`), and the keys it can be, by file. */
const CHOSEN: Record<string, (text: string) => string[]> = {
  // The rows' own literals: a key written bare, not looked up on the spot.
  default: (text) => [...text.matchAll(/(?<!t\()(?<!k=)['"](settings\.[\w.]+[hH]int)['"]/g)].map((m) => m[1]),
  // The one switch of its two that is not a help that always stays.
  'Js8FrequencySettings.tsx': () => ['settings.js8.returnToLastDial.hint'],
  'SettingsColours.tsx': () => [...readFileSync(resolve(COMPONENTS, '../features/paletteRoles.ts'), 'utf8').matchAll(/hintKey: '([^']+)'/g)].map((m) => m[1]),
}

export interface ScannedHelp {
  /** The catalogue key, or the help's own `id` where its English is still written in the page. */
  name: string
  /** A registry section or group id. */
  at: string
  /** The setting's label, where it is a catalogue key. */
  label?: string
  /** The English, for a help that is in no catalogue. */
  text?: string
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const attr = (el: Tag, name: string) =>
  el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name)?.initializer
const literal = (el: Tag, name: string) => {
  const a = attr(el, name)
  return a && ts.isStringLiteral(a) ? a.text : undefined
}

export function helpFiles(): string[] {
  return readdirSync(COMPONENTS)
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx') && f !== 'SettingsHelp.tsx')
    .filter((f) => /<Help[ \n>]/.test(readFileSync(resolve(COMPONENTS, f), 'utf8')))
}

/** The first key of every `<Help>` that picks its text while drawing (`a ? b : c`, `a && b`) and has no `stays`. */
export function chosenAndShut(): string[] {
  const out: string[] = []
  for (const file of helpFiles()) {
    const source = ts.createSourceFile(file, readFileSync(resolve(COMPONENTS, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const picks = (n: ts.Node): boolean =>
      ts.isConditionalExpression(n) ||
      (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) ||
      n.getChildren().some(picks)
    const visit = (node: ts.Node): void => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const el = ts.isJsxElement(node) ? node.openingElement : node
        const stays = el.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText() === 'stays')
        if (el.tagName.getText() === 'Help' && !stays && picks(node)) {
          out.push(/'([^']+)'/.exec(attr(el, 'k')?.getText() ?? '')?.[1] ?? literal(el, 'k') ?? literal(el, 'id') ?? file)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return out.sort()
}

export function scanHelp(): ScannedHelp[] {
  const out: ScannedHelp[] = []
  for (const file of helpFiles()) {
    const text = readFileSync(resolve(COMPONENTS, file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node, at: string | undefined, label: string | undefined): void => {
      let here = at
      let named = label
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const el = ts.isJsxElement(node) ? node.openingElement : node
        const tag = el.tagName.getText()
        const id = literal(el, 'id')
        if (tag === 'SettingsGroup' && id) here = id
        else if (tag === 'SettingsSection' && id) here = id
        if (tag === 'ServiceLine') here = literal(el, 'target') ?? here
        if (tag === 'SettingsField') {
          named = /className="settings-label">\s*\{t\('([^']+)'\)\}/.exec(node.getText())?.[1]
        }
        if (tag === 'Help') {
          const stays = attr(el, 'stays')
          // `stays` bare: a help that never shuts, so not one of these.
          if (!stays && el.attributes.properties.some((p) => p.getText() === 'stays')) return
          const section = here ?? DRAWN_IN[file]
          if (!section) throw new Error(`${file}: a <Help> in no section. Name its section in DRAWN_IN.`)
          const own = { at: section, ...(named ? { label: named } : {}) }
          if (id === undefined && literal(el, 'k') === 'settings.macroCount.hint') own.at = 'cw'
          if (id) {
            const words = (n: ts.Node): string => (ts.isJsxText(n) ? n.text : n.getChildren().map(words).join(''))
            out.push({ name: id, ...own, text: words(node).replace(/\s+/g, ' ').trim() })
          } else {
            const k = attr(el, 'k')
            const written = k && ts.isStringLiteral(k) ? [k.text] : [...(k?.getText() ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1])
            const names = written.length ? written : (CHOSEN[file] ?? CHOSEN.default)(text)
            // A row drawn from a list: its label is the key beside its help's.
            for (const name of names) out.push(written.length ? { name, ...own } : { name, at: section })
          }
          return
        }
      }
      ts.forEachChild(node, (c) => visit(c, here, named))
    }
    visit(source, undefined, undefined)
  }
  // A list drawn by two `k={hint}` rows of one file is read twice; one entry each.
  const seen = new Set<string>()
  return out.filter((h) => {
    const id = `${h.name}@${h.at}`
    return seen.has(id) ? false : (seen.add(id), true)
  })
}
