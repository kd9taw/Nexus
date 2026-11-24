// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog; a hardcoded one fails CI.

import { useState, type ReactNode } from 'react'
import { AwardsView } from './AwardsView'
import { JourneyView } from './JourneyView'
import { t } from '../i18n'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { SectionToolbar } from './SectionToolbar'
import type { AwardSummary, DiagnosticsReport } from '../types'

/** PER-SURFACE: which tab this window is parked on is "where I am", not "what I like". */
const TAB_KEY = 'nexus.awardsTab'
type Tab = 'journey' | 'official'

/**
 * The combined Awards section: a single workspace with two tabs — **Journey** (the
 * for-fun, beginner-first achievement layer) and **Official Awards** (the sacred
 * DXCC/WAS/… tracker). One nav entry, a clean fixed tab bar, a shared scroll body.
 *
 * When the operator has turned the Achievements (gamification) capability off, the
 * Journey layer disappears entirely and this is just the plain official tracker.
 */
export function AwardsJourney({
  showGamification,
  onOpenSettings,
  onOpenLogbook,
  observation,
  diagnostics,
}: {
  showGamification: boolean
  /** Open a contact in the Logbook's editor — passed straight through to the official tracker. */
  onOpenLogbook?: (call: string, id?: string | null) => void
  observation?: AwardSummary
  /** The station's confirmation diagnostics beside an observed summary (read only). */
  diagnostics?: DiagnosticsReport
  /** Open Settings at a section id — passed straight through to the official tracker, whose
   * "fix this login" rows are the one place here that points into Settings. */
  onOpenSettings?: (target: string) => void
}) {
  const [savedTab, setTab] = useState<Tab>(() => (surfaceGet(TAB_KEY) as Tab) || 'journey')
  const tab = observation ? 'official' : savedTab
  const choose = (t: Tab) => {
    if (observation && t === 'journey') return
    setTab(t)
    surfaceSet(TAB_KEY, t)
  }

  // THE PAGE (the sections' restyle, components/sections.css): the section's toolbar, a pane of its own height,
  // carries its name and the two tabs; the tab's page fills the rest.
  const bar = (tabs: ReactNode) => (
    <section className="pane-frame section-bar">
      <SectionToolbar className="section-toolbar" title={<h2 className="section-name">{t('awards.title')}</h2>} find={tabs} work={null} />
    </section>
  )

  // Achievements off → no Journey, just the official tracker (no tab bar).
  if (!showGamification) {
    return (
      <main className="awards-journey section-page">
        {bar(null)}
        <div className="aj-scroll">
          <AwardsView showGamification={false} onOpenSettings={onOpenSettings} onOpenLogbook={onOpenLogbook} observation={observation} diagnostics={diagnostics} />
        </div>
      </main>
    )
  }

  return (
    <main className="awards-journey section-page">
      {bar(
      <div className="aj-tabs" role="tablist" aria-label={t('awards.tabs.aria')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'journey'}
          className={`aj-tab${tab === 'journey' ? ' active' : ''}`}
          onClick={() => choose('journey')}
          disabled={!!observation}
          title={observation ? t('remote.awardsObserver') : undefined}
        >
          {t('awards.tab.journey')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'official'}
          className={`aj-tab${tab === 'official' ? ' active' : ''}`}
          onClick={() => choose('official')}
        >
          {t('awards.tab.official')}
        </button>
      </div>,
      )}
      <div className="aj-scroll">
        {tab === 'journey' ? (
          <JourneyView />
        ) : (
          <AwardsView showGamification onOpenSettings={onOpenSettings} onOpenLogbook={onOpenLogbook} observation={observation} diagnostics={diagnostics} />
        )}
      </div>
    </main>
  )
}
