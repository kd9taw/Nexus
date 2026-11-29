import { useEffect, useMemo, useSyncExternalStore } from 'react'

// Responsive size-class driver.
//
// The UI zoom is applied as `zoom: var(--ui-zoom)` on `.app` (a non-root element),
// which magnifies content WITHOUT changing the layout viewport — so plain
// `@media (max-width: …)` queries fire against the *unzoomed* window width and
// mis-fire at every zoom level. The fix: compute the EFFECTIVE content width
// (`innerWidth / zoom`) in JS and publish it as a `data-viewport` size class on
// <html>. CSS keys off `[data-viewport='xs'|'sm'|…]` instead of raw-px media
// queries, so breakpoints are correct at any zoom.

//
// THE TIERS, narrowest first: xs < 768, sm < 1100, md < 1600, lg < 2400, xl < 3200, xxl < 4400, xxxl.
// `xxl` is where an ultra-wide has room for the side stage beside a cockpit (3440×1440, 3840×1600, 4K at
// 100 %); `xxxl` is where there is room for a second one (5120×2160). A rule or a component that means
// "this wide OR WIDER" must say so for every tier above its own: a stylesheet lists each tier's selector
// (scripts/widen-xl-tier.mjs writes the xxl and xxxl twins of every `[data-viewport='xl']` rule, and is
// re-run after a merge that brings a new one), and code asks `viewportAtLeast`, never `=== 'xl'`.

export type ViewportClass = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl' | 'xxxl'

/** Every size class, narrowest first. */
export const VIEWPORT_TIERS: readonly ViewportClass[] = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl']

/** Map an EFFECTIVE (zoom-adjusted) CSS width to a size class. Pure + testable. */
export function classifyViewport(effW: number): ViewportClass {
  if (effW < 768) return 'xs'
  if (effW < 1100) return 'sm'
  if (effW < 1600) return 'md'
  if (effW < 2400) return 'lg'
  if (effW < 3200) return 'xl'
  if (effW < 4400) return 'xxl'
  return 'xxxl'
}

/** Whether `vc` is `tier` or wider. False while nothing is published (null), as every reader of the
 *  class treats that moment: nothing wide is assumed before the first stamp. */
export function viewportAtLeast(vc: ViewportClass | null, tier: ViewportClass): boolean {
  return vc != null && VIEWPORT_TIERS.indexOf(vc) >= VIEWPORT_TIERS.indexOf(tier)
}

const VIEWPORT_CLASSES: readonly string[] = VIEWPORT_TIERS

function readViewportClass(): ViewportClass | null {
  const v = document.documentElement.getAttribute('data-viewport')
  return v != null && VIEWPORT_CLASSES.includes(v) ? (v as ViewportClass) : null
}

function subscribeViewportClass(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-viewport'] })
  return () => mo.disconnect()
}

/**
 * The size class `useViewport` publishes on <html>, as a value a component can decide from — the
 * dashboard rail renders nothing below `lg`. It READS the published class and never computes its
 * own, so a component and the stylesheet cannot disagree about the window; null until the first stamp.
 */
export function useViewportClass(): ViewportClass | null {
  return useSyncExternalStore(subscribeViewportClass, readViewportClass, () => null)
}

function readViewportSize(): string {
  const style = document.documentElement.style
  return `${style.getPropertyValue('--vw-eff')} ${style.getPropertyValue('--vh-eff')}`
}

function subscribeViewportSize(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => mo.disconnect()
}

/**
 * The effective size `useViewport` publishes on <html> (`--vw-eff` × `--vh-eff`), for a layout that turns on
 * the height as well as the width: a phone on its side is `sm` by its 915 px of width and has 412 px of height.
 * Read, never computed again, as `useViewportClass` reads the class; null until the first stamp.
 */
export function useViewportSize(): { width: number; height: number } | null {
  const raw = useSyncExternalStore(subscribeViewportSize, readViewportSize, () => '')
  return useMemo(() => {
    const [width, height] = raw.split(' ').map(parseFloat)
    return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null
  }, [raw])
}

/** `--vw-eff` as published on <html> (useViewport below, and the index.html preseed before first
 *  paint), in effective CSS px; null where nothing is published. */
function readEffWidth(): number | null {
  const v = parseFloat(document.documentElement.style.getPropertyValue('--vw-eff'))
  return Number.isFinite(v) && v > 0 ? v : null
}

function subscribeEffWidth(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => mo.disconnect()
}

/**
 * Whether the EFFECTIVE window is at least `minEffW` CSS px wide — for a decision the stylesheet
 * cannot make, because it moves a pane between parents (Phone's left side, which shows from about
 * 1280 px). Like `useViewportClass` it READS what useViewport publishes (`--vw-eff`, zoom-corrected)
 * and never measures the window itself, so it cannot disagree with `[data-viewport]`; false while
 * nothing is published. Re-renders only when the answer changes.
 */
export function useEffectiveWidthAtLeast(minEffW: number): boolean {
  return useSyncExternalStore(subscribeEffWidth, () => (readEffWidth() ?? 0) >= minEffW, () => false)
}

/** `--vh-eff` as published on <html>, in effective CSS px; null where nothing is published. */
function readEffHeight(): number | null {
  const v = parseFloat(document.documentElement.style.getPropertyValue('--vh-eff'))
  return Number.isFinite(v) && v > 0 ? v : null
}

/**
 * Whether the EFFECTIVE window is at least `minEffH` CSS px tall — `useEffectiveWidthAtLeast`'s twin, for
 * a default the stylesheet cannot set because it decides whether a pane is on screen at all (the Stats
 * pane, on where there is room). Read from what useViewport publishes (the same style attribute, so the
 * same subscription), never measured again; false while nothing is published.
 */
export function useEffectiveHeightAtLeast(minEffH: number): boolean {
  return useSyncExternalStore(subscribeEffWidth, () => (readEffHeight() ?? 0) >= minEffH, () => false)
}

/** Read the live `--ui-zoom` (defaults to 1 if unset/invalid). */
function currentZoom(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')
  const z = parseFloat(raw)
  return Number.isFinite(z) && z > 0 ? z : 1
}

/**
 * Keep `data-viewport` (and `--vh-eff` / `--vw-eff`) on <html> in sync with the
 * effective viewport, live on resize (rAF-debounced). One listener for the whole app.
 *
 * Pass the current UI `scale` so the size class is recomputed when the operator
 * changes zoom (the effective width shifts even though the window didn't resize).
 */
export function useViewport(scale?: number, visibleArea = false): void {
  useEffect(() => {
    let raf = 0
    const apply = () => {
      const zoom = currentZoom()
      // Standalone phone observers opt into the area above an on-screen keyboard.
      // Existing desktop cockpits retain their layout-viewport behavior.
      // A pinch shrinks the visual viewport too, by its scale, and the page must not
      // follow that: it shrank the stream page into a corner of the zoomed view. Times
      // its scale the area is the one at the page's own scale, so the keyboard still
      // counts and a pinch does not (at scale 1 this is the area exactly as before).
      const viewport = visibleArea ? window.visualViewport : null
      const width = viewport ? viewport.width * viewport.scale : window.innerWidth
      const height = viewport ? viewport.height * viewport.scale : window.innerHeight
      const effW = width / zoom
      const effH = height / zoom
      const d = document.documentElement
      d.setAttribute('data-viewport', classifyViewport(effW))
      d.style.setProperty('--vh-eff', `${effH}px`)
      d.style.setProperty('--vw-eff', `${effW}px`)
      // Fill-to-bottom correction: measure the app shell's RENDERED height and fix
      // any shortfall with an explicit pixel height. `zoom` × percentage-height
      // semantics vary across engine versions (a static calc() left a dead band at
      // the bottom of every view on some builds); measuring the real box and
      // correcting in layout units is right regardless of which semantic applies.
      const app = document.querySelector<HTMLElement>('.app')
      if (app) {
        app.style.height = '' // re-measure the stylesheet's natural 100% first
        const visual = app.getBoundingClientRect().height // post-zoom visual px
        const gap = height - visual
        if (Math.abs(gap) > 1) {
          const layoutH = parseFloat(getComputedStyle(app).height) // layout px
          if (Number.isFinite(layoutH)) {
            app.style.height = `${layoutH + gap / zoom}px`
          }
        }
      }
    }
    const onResize = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    // Defer one frame so a just-changed --ui-zoom is committed before we read it.
    raf = requestAnimationFrame(apply)
    window.addEventListener('resize', onResize)
    if (visibleArea) window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (visibleArea) window.visualViewport?.removeEventListener('resize', onResize)
      cancelAnimationFrame(raf)
    }
  }, [scale, visibleArea])
}
