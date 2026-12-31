// WHO WRITES IN SETTINGS, AND HOW. A save waits for the one before it while the page goes on being used, so what it
// writes is what was pressed, never the page as it is by then (`Press`, useSaving.ts). Every call in Settings that
// writes is listed here, in the function it stands in. A new one fails until it goes through `saving.press` and
// `saving.send`, or is listed with the reason its value cannot change after the press.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = [
  ...readdirSync(resolve(src, 'components')).filter((f) => /^(Settings|StationProfile|Osn).*\.tsx?$/.test(f)).map((f) => `components/${f}`),
  ...readdirSync(resolve(src, 'settings')).filter((f) => /\.tsx?$/.test(f)).map((f) => `settings/${f}`),
].filter((f) => !/\.(test|testkit)\.tsx?$/.test(f))

/** The page's own roads to the station, inside the rule and under it. */
const ROADS = ['patchSettings', 'patchRadio', 'inSettingsQueue', 'switchOsnOff', 'saveForm', 'persistRadioForm', 'commitSave', 'saveOnly', 'saveDue', 'saving.alone', 'saving.beside', 'saving.send', 'saving.store']
/** A command of the station that changes something, by its name in the api module. */
const VERB = /^(set|save|clear|reset|import|add|remove|rename|update|delete|store|apply|enable|disable|write|put|forget|switch|install)[A-Z]/

interface Call { file: string; within: string; name: string; node: ts.CallExpression; fn: ts.Node | null }
function calls(file: string, text = readFileSync(resolve(src, file), 'utf8')): Call[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const api = new Set<string>()
  for (const s of source.statements) {
    if (!ts.isImportDeclaration(s) || !/(^|\/)api$/.test((s.moduleSpecifier as ts.StringLiteral).text)) continue
    const named = s.importClause?.namedBindings
    if (named && ts.isNamedImports(named)) named.elements.forEach((e) => VERB.test((e.propertyName ?? e.name).text) && api.add(e.name.text))
    if (named && ts.isNamespaceImport(named)) throw new Error(`${file}: import the api's functions by name`)
  }
  const found: Call[] = []
  const walk = (node: ts.Node, within: string, fn: ts.Node | null) => {
    let [name, at] = [within, fn]
    const own = ts.isFunctionDeclaration(node) ? node.name?.text
      : (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : undefined
    // The function of the page it stands in: not the component, and not a helper inside it.
    if (own && !/^[A-Z]/.test(own) && !fn) [name, at] = [own, node]
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText()
      if (ROADS.includes(callee) || api.has(callee)) found.push({ file, within: name || 'on the control', name: callee, node, fn: at })
    }
    ts.forEachChild(node, (child) => walk(child, name, at))
  }
  walk(source, '', null)
  return found
}
const all = FILES.flatMap((f) => calls(f))
const listed = () => [...new Set(all.map((c) => `${c.file} ${c.within} ${c.name}`))].sort()

// Why each may write.
const PRESS = 'a press, taken before anything is awaited, handed to the rule'
const UNDER = 'inside the rule: it is handed the values'
const WHOLE = 'the whole of the settings, from a file or a profile and never from the page, in its turn'
const OFF = 'an OFF of the network, sent ahead of what waits: only the switches pressed'
const LIST = 'a list sent whole, made from the one before it, in the order pressed (`sendList`)'
const LIVE = 'a slider the radio follows as it is dragged: the value it is handed'
const SECRET = 'a password or key and never a setting: what the button was given'
const UNDO = 'the values an Undo was offered for, asked of the station first'
const OWN = 'one command of its own, with the value it was pressed with or none'

const TABLE: Record<string, string> = {
  'components/OsnSettings.tsx remove deleteOsnUnsent': OWN,
  'components/OsnSettings.tsx removeHeard deleteOsnUnsentHeard': OWN,
  'components/SettingsAppTab.tsx chooseDataFolder setDataFolder': OWN,
  'components/SettingsAppTab.tsx on the control clearDataFolder': OWN,
  'components/SettingsAppTab.tsx on the control saveTextAs': OWN,
  'components/SettingsAppTab.tsx on the control saveTextToDownloads': OWN,
  'components/SettingsAppTab.tsx toggleBetaUpdates setBetaUpdates': OWN,
  'components/SettingsAppTab.tsx toggleLaunchAtLogin setLaunchAtLogin': OWN,
  'components/SettingsContestingTab.tsx declareUnassisted setUnassistedMode': OWN,
  'components/SettingsContestingTab.tsx joinFoundEvent patchSettings': OWN,
  'components/SettingsContestingTab.tsx on the control clearCallHistory': OWN,
  'components/SettingsContestingTab.tsx on the control importCallHistory': OWN,
  'components/SettingsContestingTab.tsx on the control setFdRulesAutoCheck': OWN,
  'components/SettingsGraphicsCard.tsx choose setUseGraphicsCard': OWN,
  'components/SettingsLogCopy.tsx on the control setLogCopy': OWN,
  'components/SettingsLogbookTab.tsx onForgetHamqthPassword clearHamqthPassword': SECRET,
  'components/SettingsLogbookTab.tsx onForgetQrzPassword clearQrzPassword': SECRET,
  'components/SettingsLogbookTab.tsx onSaveHamqthPassword setHamqthPassword': SECRET,
  'components/SettingsLogbookTab.tsx onSaveQrzPassword setQrzPassword': SECRET,
  'components/SettingsLogbookTab.tsx resetLogbookColumns setLogbookColumns': OWN,
  'components/SettingsOwnLogbook.tsx choose setOwnLogbook': OWN,
  'components/SettingsPanel.tsx applyKeys saving.send': PRESS,
  'components/SettingsPanel.tsx applyRxGainLive setRxGain': LIVE,
  'components/SettingsPanel.tsx applyTxLevelLive setTxLevel': LIVE,
  'components/SettingsPanel.tsx checked commitSave': UNDER,
  'components/SettingsPanel.tsx commitSave persistRadioForm': UNDER,
  'components/SettingsPanel.tsx handleAddRadio addRadio': OWN,
  'components/SettingsPanel.tsx handleAutoTestPorts saving.send': PRESS,
  'components/SettingsPanel.tsx handleAutoTestPorts saving.store': UNDER,
  'components/SettingsPanel.tsx handleLoadProfile inSettingsQueue': WHOLE,
  'components/SettingsPanel.tsx handleLoadProfile saving.alone': WHOLE,
  'components/SettingsPanel.tsx handleLoadProfile setSettings': WHOLE,
  'components/SettingsPanel.tsx handleMakeActive setActiveRadio': OWN,
  'components/SettingsPanel.tsx handleRadioEnabled setRadioEnabled': OWN,
  'components/SettingsPanel.tsx handleRemoveRadio removeRadio': OWN,
  'components/SettingsPanel.tsx handleRenameRadio renameRadio': OWN,
  'components/SettingsPanel.tsx handleResetConfig inSettingsQueue': WHOLE,
  'components/SettingsPanel.tsx handleResetConfig resetSettings': WHOLE,
  'components/SettingsPanel.tsx handleResetConfig saving.alone': WHOLE,
  'components/SettingsPanel.tsx handleSetDefaultRadio setDefaultRadio': OWN,
  'components/SettingsPanel.tsx handleSetExperience setExperienceLevel': OWN,
  'components/SettingsPanel.tsx handleSetSwitchPolicy setRadioSwitchPolicy': OWN,
  'components/SettingsPanel.tsx handleTestCat saving.send': PRESS,
  'components/SettingsPanel.tsx handleToggleRadioBand setRadioBands': LIST,
  'components/SettingsPanel.tsx mutateRules setRoutingRules': LIST,
  'components/SettingsPanel.tsx on the control apiSetBlockedCalls': OWN,
  'components/SettingsPanel.tsx onClearIcomLanPassword clearIcomLanPassword': SECRET,
  'components/SettingsPanel.tsx onRestoreBackup importSettingsBundle': WHOLE,
  'components/SettingsPanel.tsx onRestoreBackup inSettingsQueue': WHOLE,
  'components/SettingsPanel.tsx onRestoreBackup saving.alone': WHOLE,
  'components/SettingsPanel.tsx onSetIcomLanPassword setIcomLanPassword': SECRET,
  'components/SettingsPanel.tsx osnOff saving.beside': OFF,
  'components/SettingsPanel.tsx osnOff switchOsnOff': OFF,
  'components/SettingsPanel.tsx persistRadioForm patchRadio': UNDER,
  'components/SettingsPanel.tsx persistRadioForm saveForm': UNDER,
  'components/SettingsPanel.tsx saveDue saveOnly': UNDER,
  'components/SettingsPanel.tsx saveForm patchSettings': UNDER,
  'components/SettingsPanel.tsx saveLogin saveForm': UNDER,
  'components/SettingsPanel.tsx saveLogin saving.send': PRESS,
  'components/SettingsPanel.tsx setLoginNow saving.send': PRESS,
  'components/SettingsPanel.tsx setLoginNow saving.store': UNDER,
  'components/SettingsPanel.tsx settleDrive saveDriveEdit': OWN,
  'components/SettingsPanel.tsx stopTurnOff patchSettings': OWN,
  'components/SettingsPanel.tsx turnOffWithChecklist commitSave': UNDER,
  'components/SettingsPanel.tsx turnOffWithChecklist saving.send': PRESS,
  'components/SettingsPanel.tsx undoLast saving.store': UNDO,
  'components/SettingsSatellitesTab.tsx on the control importTles': OWN,
  'components/SettingsServicesTab.tsx onExportForWrl saveTextToDownloads': OWN,
  'components/SettingsServicesTab.tsx onForgetCloudlogKey clearCloudlogKey': SECRET,
  'components/SettingsServicesTab.tsx onForgetClublogPassword clearClublogPassword': SECRET,
  'components/SettingsServicesTab.tsx onForgetEqslPassword clearEqslPassword': SECRET,
  'components/SettingsServicesTab.tsx onForgetHrdlogCode clearHrdlogCode': SECRET,
  'components/SettingsServicesTab.tsx onForgetLotwPassword clearLotwPassword': SECRET,
  'components/SettingsServicesTab.tsx onForgetQrzLogbookKey clearQrzLogbookKey': SECRET,
  'components/SettingsServicesTab.tsx onForgetRbToken setRepeaterbookToken': SECRET,
  'components/SettingsServicesTab.tsx onForgetWrlKey clearWrlKey': SECRET,
  'components/SettingsServicesTab.tsx onRedownloadLotw resetLotwCursor': OWN,
  'components/SettingsServicesTab.tsx onSaveCloudlogKey setCloudlogKey': SECRET,
  'components/SettingsServicesTab.tsx onSaveClublogPassword setClublogPassword': SECRET,
  'components/SettingsServicesTab.tsx onSaveEqslPassword setEqslPassword': SECRET,
  'components/SettingsServicesTab.tsx onSaveHrdlogCode setHrdlogCode': SECRET,
  'components/SettingsServicesTab.tsx onSaveLotwPassword setLotwPassword': SECRET,
  'components/SettingsServicesTab.tsx onSaveQrzLogbookKey setQrzLogbookKey': SECRET,
  'components/SettingsServicesTab.tsx onSaveRbToken setRepeaterbookToken': SECRET,
  'components/SettingsServicesTab.tsx onSaveWrlKey setWrlKey': SECRET,
  'components/StationProfiles.tsx remove removeStationProfile': OWN,
  'components/StationProfiles.tsx save saveStationProfile': OWN,
  'components/StationProfiles.tsx write setStationProfileQrzKey': OWN,
  'settings/panelSettings.ts patchPanelSettings patchSettings': UNDER,
  'settings/patch.ts patchRadio inSettingsQueue': UNDER,
  'settings/patch.ts patchRadio updateRadioProfile': UNDER,
  'settings/patch.ts patchSettings inSettingsQueue': UNDER,
  'settings/patch.ts patchSettings setSettings': UNDER,
  'settings/patch.ts switchOsnOff inSettingsQueue': UNDER,
  'settings/patch.ts switchOsnOff setSettings': UNDER,
}

/** What is wrong with a call of `saving.send`, or null: its press is taken in the same function, before its first await. */
function wrongSend(c: Call): string | null {
  const inside = <T extends ts.Node>(is: (n: ts.Node) => n is T): T[] => {
    const out: T[] = []
    const walk = (n: ts.Node) => {
      if (is(n)) out.push(n)
      ts.forEachChild(n, walk)
    }
    walk(c.fn!)
    return out
  }
  if (!c.fn) return 'not in a function of its own'
  const isPress = (n?: ts.Node): n is ts.CallExpression => !!n && ts.isCallExpression(n) && n.expression.getText() === 'saving.press'
  const first = c.node.arguments[0]
  const from = isPress(first) ? first
    : ts.isIdentifier(first) ? inside(ts.isVariableDeclaration).find((d) => d.name.getText() === first.text)?.initializer : undefined
  if (!isPress(from)) return 'not handed a press'
  const waited = inside(ts.isAwaitExpression).find((a) => a.end <= from.pos)
  return waited ? `pressed only after "${waited.getText().slice(0, 40)}"` : null
}

describe('who writes in Settings', () => {
  it('is this table', () => {
    expect(listed()).toEqual(Object.keys(TABLE).sort())
  })

  it('every send is handed what was pressed, taken before anything is awaited', () => {
    const sends = all.filter((c) => c.name === 'saving.send')
    expect(sends.length).toBeGreaterThan(5)
    expect(sends.map((c) => [c.within, wrongSend(c)]).filter(([, no]) => no)).toEqual([])
  })

  it('CONTROL: a writer that is not listed, and one that waits before it presses, are both seen', () => {
    const planted = calls('components/SettingsNew.tsx', `
      import { setSettings, setTxLevel as level, getSettings } from '../api'
      export function Page() {
        const late = async () => { await saving.settle(); await saving.send(saving.press(['a'])) }
        const none = () => saving.send({ keys: ['a'], values: form })
        const good = async () => { const press = saving.press(['a']); await ask(); await saving.send(press) }
        return <button onClick={() => { void getSettings().then(setSettings); void setSettings(form); level(3) }} />
      }`)
    expect(planted.map((c) => `${c.within} ${c.name}`)).toEqual([
      'late saving.send', 'none saving.send', 'good saving.send', 'on the control setSettings', 'on the control level',
    ])
    expect(planted.slice(0, 3).map(wrongSend)).toEqual([expect.stringContaining('pressed only after'), 'not handed a press', null])
  })
})
