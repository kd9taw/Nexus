// THE ONE-TIME OFFER OF THE SIMPLE LAYOUT on a small screen ("This screen is small. Simple shows less, at full
// size. [Try Simple] [Not now]").
//
// An update never switches an install to Simple (features/layout). An install that was set up before there were
// layouts is instead told once, in one line, where the screen it runs on is small (`suggestedLayout`: the
// working area under 1600 px wide or 900 px tall). The line never takes the keyboard focus, is never shown
// while a transmission is on the air (it waits for the air to clear), is never raised under a launch dialog
// (the Open Spotting Network step on its own, or the welcome opened from Help: it waits for the launch to be
// quiet, AppShell), and is recorded as made the moment it is shown, and only then, so closing it is "not now"
// for good: the same once-per-install gate as the scaled-display prompt (useScaleFitNotice). It goes by itself after half a minute (it stands over a corner of the dock, and the
// switch it points at stays at the right end of the top bar and in Settings either way).
//
// AT THE LAUNCH WHERE THE WELCOME SCREEN OPENS (shell/Welcome.tsx) the same offer is one of its lines, "Changed on
// this computer", with Try Simple beside it, and no pop-up line is raised: recorded as made the same way, and gone
// with the welcome. Until AppShell has said whether the welcome opened, nothing is offered either way. Where the
// welcome is TAKEN AWAY by operating that began (AppShell) with the offer unanswered, it is recorded as not made
// after all, so the next launch makes it again.
//
// THE DESKTOP APP ONLY: "an install" is the app on this computer. A page in a browser has no install to tell.
//
// A NEW install is not told here: its setup wizard asks, with pictures (components/WizardLayoutStep), and the
// first run is recorded as asked.
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import { LAYOUT_OFFERED_KEY, currentLayout, screenWorkArea, suggestedLayout, type Layout } from './features/layout'
import type { WelcomeAtLaunch } from './useZoomResetNotice'

function unmarkOffered(): void {
  try {
    localStorage.removeItem(LAYOUT_OFFERED_KEY)
  } catch {
    /* storage blocked: it reads as offered, never nag */
  }
}

/** How long the line stays. */
const OFFER_MS = 30_000

function offered(): boolean {
  try {
    return localStorage.getItem(LAYOUT_OFFERED_KEY) !== null
  } catch {
    return true
  }
}

function markOffered(): void {
  try {
    localStorage.setItem(LAYOUT_OFFERED_KEY, '1')
  } catch {
    /* storage blocked: the ref below still keeps it to once per run */
  }
}

export function useLayoutOffer(opts: {
  /** The app is up and no setup wizard is open. */
  ready: boolean
  /** This run is the install's first (its wizard asks instead). */
  firstRun: boolean
  onAir: boolean
  /** Switch to a layout the way a press does (refused on the air, with the reason). */
  onPick: (layout: Layout) => void
  /** The welcome screen at this launch (AppShell). Left out: there is none to wait for. */
  welcome?: WelcomeAtLaunch
  /** A launch dialog is up, or still to come (AppShell's launch is not quiet): the pop-up line waits. */
  covered?: boolean
}): { /** Try Simple, from the welcome's line. */ pick: () => void } | null {
  const { ready, firstRun, onAir, onPick, welcome = 'none', covered = false } = opts
  const done = useRef(false)
  // The offer is the welcome's line at this launch.
  const [told, setTold] = useState(false)
  useEffect(() => {
    if (done.current) return
    if (firstRun) {
      done.current = true
      if (!offered()) markOffered()
      return
    }
    if (!ready || onAir || welcome === 'deciding') return
    if (window.__TAURI_INTERNALS__ === undefined) {
      done.current = true
      return
    }
    const area = screenWorkArea()
    if (offered() || currentLayout() !== 'full' || suggestedLayout(area.w, area.h) !== 'simple') {
      done.current = true
      return
    }
    if (welcome === 'open') {
      done.current = true
      markOffered()
      setTold(true)
      return
    }
    // The pop-up line: only with nothing over it, and recorded as made as it is raised.
    if (covered) return
    done.current = true
    markOffered()
    pushToast(t('layout.offer.notice'), 'info', OFFER_MS, {
      action: () => onPick('simple'),
      actionLabel: t('layout.offer.try'),
      secondaryAction: () => {},
      secondaryLabel: t('layout.offer.notNow'),
    })
  }, [ready, firstRun, onAir, onPick, welcome, covered])
  useEffect(() => {
    if (welcome !== 'taken' || !told) return
    setTold(false)
    unmarkOffered()
  }, [welcome, told])
  if (!told || welcome !== 'open') return null
  return {
    pick: () => {
      setTold(false)
      onPick('simple')
    },
  }
}
