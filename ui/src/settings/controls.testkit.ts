// Every control the Settings source draws, one line each, for `controls.test.ts`: read from the source and not from a
// page, because many are drawn only for one radio, one computer or once something else is switched on.
import ts from 'typescript'

const CONTROLS = ['input', 'select', 'textarea', 'button']
/** The panel's own ways in, which are no setting. */
const FRAME = ['SettingsSearch', 'SettingsSectionList']

/** `<file> <kind> <what it changes>` for each control of one source file, in source order. */
export function controlsOf(file: string, text: string): string[] {
  const out: string[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText()
      const own = tag[0] === tag[0].toUpperCase()
      const attrs = node.attributes.properties.map((p) => p.getText().replace(/\s+/g, ' '))
      const changes = attrs.find((a) => /^on(Change|Click|Blur|Commit|Toggle|Pick|Set)=/.test(a))
      if (FRAME.includes(tag)) return
      if (CONTROLS.includes(tag) || (own && changes)) out.push(`${file} ${tag} ${changes ?? attrs.find((a) => /^(type|ref|value)=/.test(a)) ?? ''}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

/** The files the Settings pages are written in. */
export const isSettingsFile = (f: string) =>
  /^(Settings\w*|AntennaFields|Js8\w*Settings|OsnSettings|SharedLogSettings|TciServerSettings|JtdxDecoderFields)\.tsx$/.test(f) &&
  !['SettingsHelp.tsx', 'SettingsSearch.tsx', 'SettingsSectionList.tsx'].includes(f)
