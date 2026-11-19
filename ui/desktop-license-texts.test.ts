// The desktop build's license texts, which Settings ▸ Licenses reads (src/components/SettingsLicenses.tsx):
// NOTICE.txt, the repository's NOTICE as it is, then THIRD-PARTY.txt and rust/THIRD-PARTY.txt. Runs
// the plugin vite.config.ts builds with, as the build runs it, so a NOTICE dropped from the build or
// changed on its way is a red here and not a dialog that says the texts are not in this build.
//
// Beside vite.config.ts rather than under src/: the app's TypeScript project (tsconfig.app.json)
// covers src/ alone, and the config and remote-licenses.ts are the node project's.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import config from './vite.config'

describe('the desktop build emits the texts Settings ▸ Licenses shows', () => {
  it('emits the repository NOTICE as NOTICE.txt, as it is, beside the two third-party files', () => {
    const plugins = ((config as { plugins?: unknown[] }).plugins ?? []).flat(Infinity) as Plugin[]
    const plugin = plugins.find((p) => p?.name === 'desktop-license-texts')
    expect(plugin, 'the plugin is in the build').toBeTruthy()
    // A bundle as the build hands it over: a chunk holding React, which the license inventory
    // requires of every desktop bundle (remote-licenses.ts).
    const react = fileURLToPath(new URL('./node_modules/react/index.js', import.meta.url))
    const bundle = { 'index.js': { type: 'chunk', modules: { [react]: {} } } }
    const emitted: Record<string, string> = {}
    const generate = plugin!.generateBundle as (this: unknown, options: unknown, bundle: unknown) => void
    generate.call({ emitFile: (file: { fileName: string; source: string }) => { emitted[file.fileName] = file.source } }, {}, bundle)
    expect(Object.keys(emitted).sort()).toEqual(['NOTICE.txt', 'THIRD-PARTY.txt', 'rust/THIRD-PARTY.txt'])
    expect(emitted['NOTICE.txt']).toBe(readFileSync(new URL('../NOTICE', import.meta.url), 'utf8'))
  })

  // The bundled fonts (src/fonts.css): a font file in the bundle brings the OFL.txt beside it into
  // THIRD-PARTY.txt; no font file, no font licence. The font files are named as Vite names an asset a
  // stylesheet's url() pulls in: its path from the ui/ folder.
  const thirdParty = (assets: string[]): string => {
    const plugins = ((config as { plugins?: unknown[] }).plugins ?? []).flat(Infinity) as Plugin[]
    const plugin = plugins.find((p) => p?.name === 'desktop-license-texts')!
    const react = fileURLToPath(new URL('./node_modules/react/index.js', import.meta.url))
    const bundle: Record<string, unknown> = { 'index.js': { type: 'chunk', modules: { [react]: {} } } }
    assets.forEach((name, i) => { bundle[`assets/font-${i}.woff2`] = { type: 'asset', originalFileNames: [name] } })
    const emitted: Record<string, string> = {}
    const generate = plugin.generateBundle as (this: unknown, options: unknown, bundle: unknown) => void
    generate.call({ emitFile: (file: { fileName: string; source: string }) => { emitted[file.fileName] = file.source } }, {}, bundle)
    return emitted['THIRD-PARTY.txt']
  }
  const ofl = (folder: string): string => readFileSync(new URL(`./src/assets/fonts/${folder}/OFL.txt`, import.meta.url), 'utf8')

  it('adds each font file that src/fonts.css declares, with its OFL text, and nothing when no font is bundled', () => {
    const css = readFileSync(new URL('./src/fonts.css', import.meta.url), 'utf8')
    const urls = [...css.matchAll(/url\('\.\/([^']+)'\)/g)].map((m) => `src/${m[1]}`)
    expect(urls).toEqual(['src/assets/fonts/inter/InterVariable.woff2', 'src/assets/fonts/jetbrains-mono/JetBrainsMono.woff2'])
    for (const url of urls) expect(existsSync(fileURLToPath(new URL(`./${url}`, import.meta.url))), url).toBe(true)

    const without = thirdParty([])
    expect(without).not.toContain('SIL OPEN FONT LICENSE')

    const withFonts = thirdParty(urls)
    for (const [folder, copyright] of [
      ['inter', 'Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)'],
      ['jetbrains-mono', 'Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)'],
    ]) {
      expect(ofl(folder).split('\n')[0]).toBe(copyright)
      expect(ofl(folder)).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007')
      expect(withFonts).toContain(ofl(folder))
    }
    expect(withFonts.indexOf('Font: Inter 4.1')).toBeLessThan(withFonts.indexOf('Font: JetBrains Mono 2.304'))
    // Only the font notices are added: everything else is as the build without fonts emits it.
    expect(withFonts.replace(/Font: [^\n]*\n[\s\S]*?OTHER DEALINGS IN THE FONT SOFTWARE\.\n\n/g, '')).toBe(without)
  })

  it('stops the build for a font file from a folder it has no licence entry for', () => {
    expect(() => thirdParty(['src/assets/fonts/unreviewed/Some.woff2'])).toThrow(/BUNDLED_FONTS does not name/)
  })
})
