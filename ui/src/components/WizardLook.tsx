// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) — born migrated. Its words
// come from the catalog; the sample dial, calls and reports in the picture are on-air tokens, the
// same in every language, and sit in LOOK_SAMPLE.
//
// LOOK AND FEEL — the setup wizard's step for how Nexus looks (operator, 2026-11-30: "a clear section
// that allows the operator to select their color profile and look and feel"; a new operator who was
// shown one look could not know there were others).
//
// What it guarantees:
//   · EVERY LOOK IS HERE: Light, Dark and System and every built-in theme (features/skins.ts), each a
//     card with a picture of itself, its name and its one-line personality (ThemeSwitcher's gallery,
//     the same cards and the same picks as Settings ▸ Appearance ▸ Theme), and Text size beside them.
//   · A PICK IS LIVE AND IS THE PICK: the card calls the app's own setters (useTheme, useSkin,
//     useTextSize, handed down from App), so the whole window repaints at once, the wizard included,
//     and the choice is stored exactly as a pick in Settings is. There is nothing to apply on Finish
//     and nothing to undo on Skip: skipping the wizard keeps the look that was picked.
//   · THE PICTURE UNDER THE TITLE IS THE LOOK ON SCREEN NOW, drawn with the page's own tokens (the
//     dial in a display well, a scope trace, three decodes, the mode keys), so it follows the pick,
//     Text size and every readability mode with the rest of the window. It is a picture: nothing in
//     it can be pressed, a screen reader is not shown it, and it holds no transmit control.
//   · ONE COLUMN IS WORDS AND THE PICTURE, AND NOTHING THERE CAN BE PRESSED; EVERY CHOICE (Text size,
//     the cards, the way to Settings) IS IN THE OTHER. Stop TX stays clickable above every dialog, at
//     its own place (components/StopLayer.tsx), and that place depends on the screen under the box:
//     part way down its left side over Full FT, where a first run opens; at its foot over Simple FT;
//     at the top of its right side over Simple's Settings, where a re-run opens. So the place is not
//     assumed, it is READ, from the stop layer's own mirrors beside the box (`useStopClear` below). A
//     stop at the box's foot: the box ends above it. One still over the box: the words-and-picture column stands on its side and is at least as wide
//     as it takes for the choices to begin past it (styles.css .wizard-look-side), and the two never
//     wrap, so at every scroll position Stop TX may lie over the words or the picture, never over a
//     choice. The first-run probe scrolls the step end to end and holds it.
//   · THE FINER OPTIONS STAY IN SETTINGS (motion, contrast, Night, the colour roles): this step says
//     where, and on a re-run from Settings its last line is the way there.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { t } from '../i18n'
import type { SkinId } from '../features/skins'
import type { ThemeChoice } from '../useTheme'
import type { TextSize } from '../useTextSize'
import { ThemeSwitcher } from './ThemeSwitcher'

export interface WizardLookProps {
  /** The operator's pick, 'system' included, and the built-in theme painting now (App's hooks). */
  theme: ThemeChoice
  skin: SkinId | null
  onTheme: (t: ThemeChoice) => void
  onSkin: (id: SkinId | null) => void
  textSize: TextSize
  onTextSize: (s: TextSize) => void
  /** Leave the wizard for Settings ▸ Appearance. Given on a re-run from Settings only: on the first
   *  run the same words are plain text, because a link there would abandon the setup. */
  onOpenAppearance?: () => void
}

// The id is the stored value; the word beside it is Settings ▸ Appearance ▸ Workspace's own, read
// when it is drawn.
const TEXT_SIZES: { id: TextSize; label: () => string }[] = [
  { id: 'normal', label: () => t('settings.workspace.textSize.normal') },
  { id: 'large', label: () => t('settings.workspace.textSize.large') },
  { id: 'larger', label: () => t('settings.workspace.textSize.larger') },
]

/** What the picture shows: a dial, the mode keys and three decodes. On-air tokens, never translated. */
const LOOK_SAMPLE = {
  dial: '14.074.000',
  modes: ['FT8', 'CW', 'SSB'],
  rows: [
    { snr: '+04', level: 'strong', text: 'CQ DX K1ABC FN42' },
    { snr: '-09', level: 'marginal', text: 'W9XYZ JA1ZZZ PM95' },
    { snr: '-17', level: 'weak', text: 'CQ POTA VE3AAA FN03' },
  ],
  // A scope trace: a noise floor with three signals on it.
  trace: '0,20 10,19 18,20 24,8 30,19 44,20 52,18 58,3 64,19 78,20 90,19 96,12 102,20 120,19',
} as const

/** The look on screen now, as a small cockpit. */
function LookPreview() {
  return (
    <div className="look-preview" aria-hidden="true">
      <div className="look-preview-top">
        <span className="look-preview-dial well">{LOOK_SAMPLE.dial}</span>
        <span className="look-preview-modes">
          {LOOK_SAMPLE.modes.map((m, i) => (
            <span key={m} className={`theme-chip${i === 0 ? ' active' : ''}`}>
              {m}
            </span>
          ))}
        </span>
      </div>
      <div className="look-preview-scope well">
        <svg viewBox="0 0 120 22" preserveAspectRatio="none" focusable="false">
          <polyline points={LOOK_SAMPLE.trace} />
        </svg>
      </div>
      <div className="look-preview-rows">
        {LOOK_SAMPLE.rows.map((r) => (
          <span key={r.text} className="look-preview-row">
            <span className={`look-preview-snr ${r.level}`}>{r.snr}</span>
            <span className="look-preview-msg">{r.text}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/** Where Stop TX stands over the box, as the words-and-picture column needs it: the side it is on, and
 *  how wide that column must be (in its own CSS px) for the choices to begin past it. Null: no stop is
 *  over the box, and the column keeps its own width. */
interface StopFloor {
  side: 'left' | 'right'
  px: number
}

/** The least height, in window px, the box keeps when it ends above a Stop TX at its foot. Below it the
 *  box keeps its height and the columns alone keep the choices clear. */
const LOOK_MIN_H = 240
/** The box's own tallest, as a share of the window: styles.css `.ui-dialog.setup-wizard-look` max-height. */
const LOOK_MAX_VH = 0.93

/**
 * Keeps every choice on this step clear of Stop TX, wherever the screen under the box put it. It reads the
 * stop layer's mirrors (StopLayer.tsx: each drawn at its button's own place, over every overlay) beside the
 * box, and:
 *  · A STOP AT THE BOX'S FOOT, where its buttons (Back, Skip, Next) stand on one row across the box and
 *    no column could keep them clear (a dock at the window's foot: Simple FT at a small window): the box
 *    ENDS ABOVE IT (`--look-max-h` on the box), where that leaves it LOOK_MIN_H or more. The foot is
 *    where it is at the box's tallest, so ending the box cannot move it.
 *  · ANY STOP STILL OVER THE BOX (FT's strip part way down over Full FT; the top of Simple's Settings,
 *    which a re-run opens over): the words-and-picture column stands on that side and is as wide as it
 *    takes for the choices to begin past it (the returned floor).
 * Re-read whenever the layer redraws a mirror (it redraws one the moment its button moves: a text size, a
 * resize, a different screen) and whenever the row resizes. The box's top, its tallest, its foot row's
 * height, the row's edges and its gap do not depend on the answer (the box stands at a fixed top), so one
 * reading is the answer.
 */
function useStopClear(row: RefObject<HTMLDivElement | null>, side: RefObject<HTMLDivElement | null>): StopFloor | null {
  const [floor, setFloor] = useState<StopFloor | null>(null)
  const measure = () => {
    const r = row.current
    const s = side.current
    const box = r?.closest<HTMLElement>('.ui-dialog')
    if (!r || !s || !box) return
    const b = box.getBoundingClientRect()
    const beside = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')]
      .map((m) => m.getBoundingClientRect())
      .filter((q) => q.width > 0 && q.height > 0 && q.left < b.right && b.left < q.right && q.bottom > b.top)
    // The foot row's band at the box's tallest; a stop reaching into it, with LOOK_MIN_H above it, ends
    // the box above it (1 px of rounding).
    const foot = box.querySelector('.wizard-actions')?.getBoundingClientRect().height ?? 0
    const footTop = b.top + LOOK_MAX_VH * window.innerHeight - foot - (parseFloat(getComputedStyle(box).paddingBottom) || 0)
    const low = beside.filter((q) => q.bottom > footTop).map((q) => q.top - 1).filter((y) => y - b.top >= LOOK_MIN_H)
    const end = low.length ? Math.min(...low) : null
    const want = end == null ? '' : `${Math.floor(end - b.top)}px`
    if (box.style.getPropertyValue('--look-max-h') !== want) {
      if (want) box.style.setProperty('--look-max-h', want)
      else box.style.removeProperty('--look-max-h')
    }
    const over = beside.filter((q) => end == null || q.top < end)
    let next: StopFloor | null = null
    if (over.length) {
      const c = r.getBoundingClientRect()
      // Window px to the column's own px: the dialog's content carries the app's zoom.
      const z = s.offsetWidth > 0 ? s.getBoundingClientRect().width / s.offsetWidth : 1
      const gap = (parseFloat(getComputedStyle(r).columnGap) || 0) * z
      const left = Math.min(...over.map((q) => q.left))
      const right = Math.max(...over.map((q) => q.right))
      // The side column's width that puts the choices past the stops, standing on either side (+1 px of rounding).
      const onLeft = right - c.left - gap + 1
      const onRight = c.right - left - gap + 1
      const pick: StopFloor['side'] = onLeft <= onRight ? 'left' : 'right'
      next = { side: pick, px: Math.ceil(Math.max(0, pick === 'left' ? onLeft : onRight) / z) }
    }
    setFloor((was) => (was?.side === next?.side && was?.px === next?.px ? was : next))
  }
  const measured = useRef(measure)
  measured.current = measure
  useLayoutEffect(() => measured.current())
  useEffect(() => {
    const run = () => measured.current()
    const layer = document.querySelector('.stop-layer')
    const mo = new MutationObserver(run)
    if (layer) mo.observe(layer, { childList: true, subtree: true, attributes: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run)
    if (row.current) ro?.observe(row.current)
    window.addEventListener('resize', run)
    // The box outlives this step (the wizard's other steps): it gets its own height back.
    const box = row.current?.closest<HTMLElement>('.ui-dialog')
    return () => {
      mo.disconnect()
      ro?.disconnect()
      window.removeEventListener('resize', run)
      box?.style.removeProperty('--look-max-h')
    }
  }, [row])
  return floor
}

export function WizardLook({ theme, skin, onTheme, onSkin, textSize, onTextSize, onOpenAppearance }: WizardLookProps) {
  const row = useRef<HTMLDivElement>(null)
  const sideRef = useRef<HTMLDivElement>(null)
  const floor = useStopClear(row, sideRef)
  return (
    <div ref={row} className="wizard-look" data-stop-side={floor?.side}>
      <div
        ref={sideRef}
        className="wizard-look-side"
        style={floor ? ({ '--look-floor': `${floor.px}px` } as CSSProperties) : undefined}
      >
        <h2 className="wizard-title">{t('setup.look.title')}</h2>
        <p className="wizard-sub">{t('setup.look.sub')}</p>
        <LookPreview />
      </div>
      <div className="wizard-look-main">
        <div className="wizard-look-size">
          <span className="wizard-look-size-label" id="wizard-look-size">
            {t('settings.workspace.textSize.label')}
          </span>
          <div className="theme-switcher" role="group" aria-labelledby="wizard-look-size">
            {TEXT_SIZES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`theme-chip${textSize === s.id ? ' active' : ''}`}
                aria-pressed={textSize === s.id}
                onClick={() => onTextSize(s.id)}
              >
                {s.label()}
              </button>
            ))}
          </div>
        </div>
        <ThemeSwitcher theme={theme} skin={skin} onChange={onTheme} onSkinChange={onSkin} preview idBase="wizard-look" />
        <p className="wizard-license-sub wizard-look-more">
          {t('setup.look.more.hint')}{' '}
          {onOpenAppearance ? (
            <button type="button" className="wizard-look-link" onClick={onOpenAppearance}>
              {t('setup.look.more')}
            </button>
          ) : (
            <span className="wizard-look-where">{t('setup.look.more')}</span>
          )}
        </p>
      </div>
    </div>
  )
}
