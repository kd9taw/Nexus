// ABOUT NEXUS: Help ▸ About Nexus, Settings ▸ Nexus itself, and the setup wizard. Its first page is the
// Appropriate Legal Notices of the GPL (LegalNotices.tsx); its other two are the license, whole, and every
// notice this program carries (LicenseText.tsx). It asks the radio, the station and the network for nothing.
//
// IT COVERS NO STOP CONTROL. It is not modal and has no backdrop: it stands in the part of the window that
// holds no stop control (`roomClearOf`), and a click on Stop TX reaches Stop TX, and closes this. Esc closes
// it too, and is a stop of its own on the screens where it always is (useEscStop).
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import * as RD from '@radix-ui/react-dialog'
import { appVersion } from '../api'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'
import { HOW_TO_READ, LICENSE_NAME } from '../legalNotices'
import { LegalNotices } from './LegalNotices'
import { AllNotices, LicenseText } from './LicenseText'
import { EDGE, GAP, stopBoxes, type Rect } from './ui/menuClear'

const NEXUS = 'Nexus'
const LICENSE_FILES = ['COPYING.txt']
const LICENSE_ONLINE = 'https://www.gnu.org/licenses/gpl-3.0.txt'
/** The room the first page wants, CSS px. */
const WANT = { width: 760, height: 480 }
/** How often an open page asks whether a stop control has moved under it. */
const LOOK_AGAIN_MS = 250

/** The part of the window, clear of every stop, that shows the most of a box `want` large; of equal ones, the
 *  nearest to the middle. Every edge it can have is the window's or a stop's. */
export function roomClearOf(stops: Rect[], win: { width: number; height: number }, want: { width: number; height: number }): Rect {
  const all: Rect = { left: EDGE, top: EDGE, right: win.width - EDGE, bottom: win.height - EDGE }
  const lefts = [all.left, ...stops.map((s) => s.right + GAP)]
  const rights = [all.right, ...stops.map((s) => s.left - GAP)]
  const tops = [all.top, ...stops.map((s) => s.bottom + GAP)]
  const bottoms = [all.bottom, ...stops.map((s) => s.top - GAP)]
  let best = all
  let bestShown = 0
  let bestOff = Infinity
  for (const left of lefts) for (const right of rights) for (const top of tops) for (const bottom of bottoms) {
    if (right <= left || bottom <= top) continue
    if (stops.some((s) => s.left < right && s.right > left && s.top < bottom && s.bottom > top)) continue
    const shown = Math.min(1, (right - left) / want.width) * Math.min(1, (bottom - top) / want.height)
    const off = Math.hypot(left + right - win.width, top + bottom - win.height)
    if (shown > bestShown || (shown === bestShown && off < bestOff)) {
      best = { left, top, right, bottom }
      bestShown = shown
      bestOff = off
    }
  }
  return best
}

function useRoom(open: boolean): Rect | null {
  const [room, setRoom] = useState<Rect | null>(null)
  const look = useCallback(() => {
    const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
    const next = roomClearOf(stopBoxes(), { width: window.innerWidth, height: window.innerHeight }, { width: WANT.width * zoom, height: WANT.height * zoom })
    setRoom((r) => (r && r.left === next.left && r.top === next.top && r.right === next.right && r.bottom === next.bottom ? r : next))
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    look()
    window.addEventListener('resize', look)
    const timer = window.setInterval(look, LOOK_AGAIN_MS)
    return () => {
      window.removeEventListener('resize', look)
      window.clearInterval(timer)
    }
  }, [open, look])
  return room
}

export function AboutNexus({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [page, setPage] = useState<'about' | 'license' | 'notices'>('about')
  const [version, setVersion] = useState('')
  const room = useRoom(open)
  const returnFocus = useFocusReturn(open)
  useEffect(() => {
    if (open) appVersion().then(setVersion, () => {})
  }, [open])
  const close = () => {
    setPage('about')
    onClose()
  }
  const tab = (id: typeof page, label: string) => (
    <button type="button" className={`theme-chip${page === id ? ' active' : ''}`} aria-pressed={page === id} onClick={() => setPage(id)}>
      {label}
    </button>
  )
  return (
    <RD.Root open={open} modal={false} onOpenChange={(o) => { if (!o) close() }}>
      <RD.Portal>
        <div
          className="about-room"
          style={room ? { left: room.left, top: room.top, width: room.right - room.left, height: room.bottom - room.top } : { inset: EDGE }}
        >
          <RD.Content
            className="about-nexus"
            aria-describedby={undefined}
            // The setup wizard is modal, and takes every scroll outside itself: this one is not its own.
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onCloseAutoFocus={returnFocus}
            // The Help menu hands the keyboard back as it closes, after this has opened: not a press outside.
            onFocusOutside={(e) => e.preventDefault()}
          >
            <RD.Title className="ui-dialog-title">{t('about.title')}</RD.Title>
            {/* Focusable, so the keyboard scrolls a long text; the CW screen under it takes Page Up and Down for its speed. */}
            <div
              className="about-body"
              key={page}
              tabIndex={0}
              role="region"
              aria-label={page === 'license' ? LICENSE_NAME : page === 'notices' ? t('about.notices') : t('about.title')}
              onKeyDown={(e) => { if (e.key === 'PageUp' || e.key === 'PageDown') e.stopPropagation() }}
            >
              {page === 'about' && <LegalNotices name={NEXUS} version={version} read={HOW_TO_READ} />}
              {page === 'license' && <LicenseText files={LICENSE_FILES} missing={t('about.licenseMissing', { license: LICENSE_NAME, url: LICENSE_ONLINE })} />}
              {page === 'notices' && <AllNotices />}
            </div>
            <div className="about-actions">
              {tab('about', t('about.title'))}
              {tab('license', LICENSE_NAME)}
              {tab('notices', t('about.notices'))}
              <button type="button" className="theme-chip about-close" onClick={close}>{t('about.close')}</button>
            </div>
          </RD.Content>
        </div>
      </RD.Portal>
    </RD.Root>
  )
}

/** A button that opens About Nexus: Settings ▸ Nexus itself and the setup wizard. */
export function AboutButton({ className }: { className: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={className} onClick={() => setOpen(true)}>{t('about.title')}</button>
    <AboutNexus open={open} onClose={() => setOpen(false)} />
  </>
}
