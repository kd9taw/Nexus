// The session log's auto-follow rule (MailView.test.tsx: usePinnedScroll, never a bare scrollTop)
// reads MailView.tsx, where the hook is still called. The panes left that file for this folder, so
// the rule's other half is read here too: no pane scrolls anything by hand, and the session pane's
// log takes MailView's pinned ref.
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe("the Mail screen's panes", () => {
  it('never set scrollTop, and the session log takes the pinned ref', () => {
    const files = readdirSync(__dirname).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
    expect(files, 'control: the panes are read').toContain('MailSessionPane.tsx')
    for (const f of files) {
      expect(readFileSync(resolve(__dirname, f), 'utf8'), f).not.toContain('scrollTop')
    }
    expect(readFileSync(resolve(__dirname, 'MailSessionPane.tsx'), 'utf8')).toContain('ref={logRef}')
  })
})
