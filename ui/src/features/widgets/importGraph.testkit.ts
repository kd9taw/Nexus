// THE IMPORT GRAPH OF A MODULE, READ FROM SOURCE — for the transmit seam's test (txSeam.test.ts). It reads
// each file with the TypeScript parser (no type checking, no bundler): what it imports at run time, by
// name, and from where. Nothing here is a test of its own.
//
// WHAT COUNTS AS AN EDGE. A static `import` or `export … from` that is not type-only (a type import is
// erased, so it cannot carry a call), and a dynamic `import('…')`. Only files under ui/src are followed;
// a package, a stylesheet, an image or JSON is a leaf.
import ts from 'typescript'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export interface ModuleImport {
  /** The file the specifier resolves to under ui/src, or null for a package or an asset. */
  file: string | null
  spec: string
  /** The exported names taken from it, as the exporting module calls them (`default` for a default import). */
  names: string[]
  /** `import * as ns`, `export * from`, or a dynamic import: every export is reachable, by any name. */
  whole: boolean
  /** The local name of a namespace import, where there is one. */
  namespace?: string
}

export interface ModuleInfo {
  file: string
  text: string
  imports: ModuleImport[]
}

const EXT = ['.ts', '.tsx', '/index.ts', '/index.tsx']

function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = resolve(dirname(from), spec)
  if (existsSync(base) && statSync(base).isFile()) return /\.(ts|tsx)$/.test(base) ? base : null
  for (const e of EXT) if (existsSync(base + e)) return base + e
  return null
}

/** One module's run-time imports. */
export function readModule(file: string): ModuleInfo {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const imports: ModuleImport[] = []
  const add = (spec: string, names: string[], whole: boolean, namespace?: string) =>
    imports.push({ file: resolveSpec(file, spec), spec, names, whole, ...(namespace ? { namespace } : {}) })
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      if (!clause) add(node.moduleSpecifier.text, [], false)
      else if (!clause.isTypeOnly) {
        const names: string[] = []
        let whole = false
        let namespace: string | undefined
        if (clause.name) names.push('default')
        const b = clause.namedBindings
        if (b && ts.isNamespaceImport(b)) {
          whole = true
          namespace = b.name.text
        } else if (b) for (const el of b.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text)
        if (names.length > 0 || whole) add(node.moduleSpecifier.text, names, whole, namespace)
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !node.isTypeOnly) {
      const c = node.exportClause
      if (!c || ts.isNamespaceExport(c)) add(node.moduleSpecifier.text, [], true)
      else {
        const names = c.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
        if (names.length > 0) add(node.moduleSpecifier.text, names, false)
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0]
      // A dynamic import whose target cannot be read is recorded with an empty specifier, for the caller to refuse.
      add(arg && ts.isStringLiteralLike(arg) ? arg.text : '', [], true)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { file, text, imports }
}

/**
 * Every module reachable from `roots` at run time, each with the chain of files that reached it first.
 * `stopAt` files are recorded but not followed: the boundary the caller is asking about.
 */
export function reachableFrom(roots: readonly string[], stopAt: ReadonlySet<string>): Map<string, { info: ModuleInfo; via: string[] }> {
  const seen = new Map<string, { info: ModuleInfo; via: string[] }>()
  const queue: Array<{ file: string; via: string[] }> = roots.map((file) => ({ file, via: [] }))
  while (queue.length > 0) {
    const { file, via } = queue.shift()!
    if (seen.has(file)) continue
    const info = readModule(file)
    seen.set(file, { info, via })
    if (stopAt.has(file)) continue
    for (const imp of info.imports) if (imp.file && !seen.has(imp.file)) queue.push({ file: imp.file, via: [...via, file] })
  }
  return seen
}
