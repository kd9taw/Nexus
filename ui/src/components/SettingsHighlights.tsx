// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word comes from the
// catalog; the meaning and preset ids are the stored tokens.
//
// Settings ▸ Appearance ▸ Colours ▸ Decode highlighting — the signal standard's highlight list
// (tokens/signals.ts), the WSJT-X way: a preset chip row (the Nexus standard, WSJT-X's two factory
// tables, GridTracker's colours, the Nexus colours of before), the Classic highlighting switch (full-row
// fills, one switch for every feed that reads the list), then one row per meaning, highest
// priority first: a switch, its colour (a swatch, and a picker), its name and its text tag, and
// buttons to move it up or down. A colour that cannot be made readable on the theme on screen says
// so on its row (the floors are tokens/signals.ts's, the fit is `fitSignal`).
//
// The list is held by features/signalHighlights.ts, its one writer; this component only renders it.
import type { CSSProperties } from 'react'
import { t } from '../i18n'
import { useSignalHighlights, type PresetId } from '../features/signalHighlights'
import { SIGNALS, SIGNAL_PRESETS, fitSignal, type SignalId } from '../tokens/signals'
import { Help, SettingsField } from './SettingsHelp'
import './SettingsHighlights.css'

function presetName(id: PresetId): string {
  switch (id) {
    case 'nexus':
      return t('signals.preset.nexus')
    case 'wsjtx':
      return t('signals.preset.wsjtx')
    case 'wsjtx-2':
      return t('signals.preset.wsjtx2')
    case 'gridtracker':
      return t('signals.preset.gridtracker')
    case 'nexus-classic':
      return t('signals.preset.nexusClassic')
  }
}

function meaningName(id: SignalId): string {
  switch (id) {
    case 'my-call':
      return t('signals.meaning.myCall')
    case 'watch':
      return t('signals.meaning.watch')
    case 'new-dxcc':
      return t('signals.meaning.newDxcc')
    case 'new-dxcc-band':
      return t('signals.meaning.newDxccBand')
    case 'new-zone':
      return t('signals.meaning.newZone')
    case 'new-zone-band':
      return t('signals.meaning.newZoneBand')
    case 'new-grid':
      return t('signals.meaning.newGrid')
    case 'new-grid-band':
      return t('signals.meaning.newGridBand')
    case 'new-state':
      return t('signals.meaning.newState')
    case 'new-call':
      return t('signals.meaning.newCall')
    case 'new-call-band':
      return t('signals.meaning.newCallBand')
    case 'new-continent':
      return t('signals.meaning.newContinent')
    case 'new-continent-band':
      return t('signals.meaning.newContinentBand')
    case 'new-itu':
      return t('signals.meaning.newItu')
    case 'new-itu-band':
      return t('signals.meaning.newItuBand')
    case 'cq':
      return t('signals.meaning.cq')
    case 'my-tx':
      return t('signals.meaning.myTx')
    case 'lotw':
      return t('signals.meaning.lotw')
  }
}

/** The theme on screen's feed surfaces, read from the page; null where the page cannot say (a test
 *  host with no sheet), and then no row claims a colour is unreadable. */
function surfacesOnScreen(): { surfaces: string[]; text: string; base: 'dark' | 'light' } | null {
  if (typeof document === 'undefined') return null
  const cs = getComputedStyle(document.documentElement)
  const read = (tk: string) => cs.getPropertyValue(tk).trim()
  const surfaces = ['--bg', '--panel', '--bg-elev'].map(read)
  const text = read('--text')
  if (![...surfaces, text].every((v) => /^#[0-9a-f]{6}$/i.test(v))) return null
  return { surfaces, text, base: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark' }
}

export function SettingsHighlights() {
  const list = useSignalHighlights()
  const screen = surfacesOnScreen()
  const high = typeof document !== 'undefined' && document.documentElement.getAttribute('data-contrast') === 'high'
  const title = t('signals.list.label')
  return (
    <SettingsField as="div" className="settings-field signal-highlights">
      <span className="theme-switcher" role="group" aria-label={t('signals.list.presets')}>
        {SIGNAL_PRESETS.map((p) => {
          const on = p.id === list.preset
          return (
            <button key={p.id} type="button" className={`theme-chip${on ? ' active' : ''}`} aria-pressed={on} onClick={() => list.pickPreset(p.id)}>
              {presetName(p.id)}
            </button>
          )
        })}
      </span>
      <label className="settings-check">
        <input type="checkbox" checked={list.classic} onChange={(e) => list.setClassic(e.target.checked)} />
        <span>{t('signals.list.classic.label')}</span>
      </label>
      <Help k="signals.list.classic.hint" />
      <ol className="signal-list" aria-label={title}>
        {list.rows.map((row, i) => {
          const name = meaningName(row.id)
          const tag = SIGNALS.find((s) => s.id === row.id)!.tag.replace(' {band}', '')
          const swatch = row.colour ? ({ '--swatch-dark': row.colour, '--swatch-light': row.colour } as CSSProperties) : undefined
          const unreadable = !!(screen && row.colour && row.enabled && !fitSignal(row.colour, screen, { base: screen.base, high, night: false }))
          return (
            <li key={row.id} className="signal-row">
              <input type="checkbox" checked={row.enabled} aria-label={t('signals.list.enable', { meaning: name })} onChange={(e) => list.setEnabled(row.id, e.target.checked)} />
              <span className="palette-swatch" style={swatch} aria-hidden="true" />
              <span className="signal-name">{name}</span>
              <span className="signal-tag">{tag}</span>
              {row.id === 'watch' ? (
                <span className="settings-hint">{t('signals.list.watchOwn')}</span>
              ) : (
                <input
                  type="color"
                  className="signal-colour"
                  value={row.colour ?? '#808080'}
                  aria-label={t('signals.list.colour', { meaning: name })}
                  onChange={(e) => list.setColour(row.id, e.target.value)}
                />
              )}
              <button type="button" className="palette-reset" disabled={i === 0} aria-label={t('signals.list.up', { meaning: name })} onClick={() => list.move(row.id, -1)}>
                ↑
              </button>
              <button
                type="button"
                className="palette-reset"
                disabled={i === list.rows.length - 1}
                aria-label={t('signals.list.down', { meaning: name })}
                onClick={() => list.move(row.id, 1)}
              >
                ↓
              </button>
              {unreadable && <span className="settings-hint signal-warn">{t('signals.list.unreadable')}</span>}
            </li>
          )
        })}
      </ol>
      <Help k="signals.list.hint" />
    </SettingsField>
  )
}
