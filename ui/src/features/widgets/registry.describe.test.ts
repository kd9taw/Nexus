// A PANEL'S ONE LINE FOLLOWS THE LANGUAGE (features/widgets/registry `describe`).
//
// The Add panel list says what each panel is in one line. That line was read once, when the registry was built, and
// kept: whatever language Nexus was in at that moment (English, before the operator's own language has been loaded)
// stayed in the list for good, under a name that did follow the language.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { installCatalog, setLocale, t } from '../../i18n'
import { DE } from '../../i18n/de'
import { RU } from '../../i18n/ru'
import { WIDGETS, widgetById } from './registry'

beforeAll(() => {
  installCatalog('de', DE)
  installCatalog('ru', RU)
})
afterEach(() => setLocale('en'))

describe('a panel’s one line in the Add panel list', () => {
  it('is read when it is asked for, in the language of that moment, like the panel’s name', () => {
    for (const id of ['clock', 'radioLine', 'contests', 'waterfall']) {
      const entry = widgetById(id)!
      setLocale('en')
      const english = [entry.title, entry.describe]
      expect(english[1]).toBe(t(`palette.describe.${id}` as never))
      setLocale('de')
      const german = [entry.title, entry.describe]
      expect(german[1], `${id}: the line is still English after the language changed`).toBe(t(`palette.describe.${id}` as never))
      expect(german[1], id).not.toBe(english[1])
    }
  })

  it('holds for every entry: none keeps a line from another language', () => {
    setLocale('en')
    const english = new Map(WIDGETS.map((w) => [w.id, w.describe]))
    setLocale('ru')
    const stale = WIDGETS.filter((w) => w.describe !== '' && w.describe === english.get(w.id)).map((w) => w.id)
    expect(stale).toEqual([])
  })
})
