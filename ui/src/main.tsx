import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ClientInput } from './components/ClientBanner'
import { TextMenu } from './components/TextMenu'
import { DetachedPanel } from './DetachedPanel'
import { LogFolderAsk } from './components/LogFolderAsk'
import { redockAllStalePopouts } from './features/panelState'
import { followContestTableChanges, reloadContestTable } from './features/contestTable'
import { migrateKeyerFold } from './features/keyerFold'
import { loadDurable, setRemoteStation } from './features/durableStore'
import { linkProgramWindows } from './programWindows'
import { loadMailDev } from './features/mailDev'
import { installStreamInput } from './remote-native/stream-input'
import { initLocale, installCatalog } from './i18n'
import { DE } from './i18n/de'
import { ES } from './i18n/es'
import { FR } from './i18n/fr'
import { IT } from './i18n/it'
import { JA } from './i18n/ja'
import { RU } from './i18n/ru'
import { ZH } from './i18n/zh'
import { ZH_HANT } from './i18n/zh-hant'
import { installExternalLinkInterceptor } from './externalLinks'
import { installFilePickerNotice } from './filePickerNotice'
import { clientStatus, closePanelWindow, isTauri, mailDev, openExternalUrl, runningAsAdmin } from './api'
import { pushToast } from './toast'
import { setOsnFiguresSource } from './features/osnFigures'
import { OSN_STATION } from './features/osnStation'
import { t } from './i18n'
import './styles.css'
// AFTER styles.css, deliberately: the cockpit pane grid's structural rules are all flat
// single-class selectors, so an equal-specificity tie with anything in styles.css must
// resolve in the structural sheet's favour (source order breaks the tie). See the header
// of cockpit-panes.css; cockpit-panes.test.ts guards both the order and the isolation.
import './cockpit-panes.css'
// The shell's sheet (the global bar and its second row), last: on a tie it wins (shell/shell.css).
import './shell/shell.css'

// A torn-off window (created by open_panel_window) loads the app at `?panel=<name>`
// and renders just that panel for multi-monitor use.
const panel = new URLSearchParams(window.location.search).get('panel')
// The question a start asks when the log's folder is gone. Nothing of the station runs behind it
// (src-tauri/src/log_folder.rs), so this page asks the station for nothing else.
const asksLogFolder = new URLSearchParams(window.location.search).get('ask') === 'log-folder'

// Lists are heard from the windows of this program only, from the first moment (features/durableStore).
linkProgramWindows()

// Tag the document so per-panel CSS can target one torn-off window. No rule uses it
// today (the Needed window's font bump was removed when pop-outs stopped being pinned to
// the 65% zoom floor — see useScale.ts); the hook stays because a per-panel override has
// nowhere else to live, and because the attribute is what tells you, in the inspector,
// which surface a window is.
if (panel) document.documentElement.dataset.panel = panel

// The contests the station's rules offer, and the value lists their exchanges draw on — read in
// every window (a pop-out names contests too), before anything needs a contest's name, and again
// whenever the station puts a newer rules file in use while it runs.
if (!asksLogFolder) void reloadContestTable()
if (!asksLogFolder) followContestTableChanges(window.__TAURI__?.event?.listen)

// Fresh main-window boot: clear any stale "popped out" state. A detached waterfall window never
// survives an app restart, so a leftover pop-out — e.g. from a crash while popped out — would
// otherwise hide the docked panel with no window to re-dock it. It does survive a reload of this
// page alone, so it is closed as well (nothing where there is none): one waterfall, not two (#718).
// Panels the operator explicitly REMOVED are untouched; those are meant to stay gone.
//
// EVERY vocabulary, not just Operate's — this ran on OPERATE_PANELS alone, which left a stored
// 'popped' in any other cockpit's record to persist across launches. See redockAllStalePopouts.
if (!panel && !asksLogFolder) {
  // The voice keyer's fold, carried once from the old Phone panel record to the dock's own key
  // (features/keyerFold), BEFORE anything below rewrites a record and drops the id it no longer knows.
  migrateKeyerFold()
  redockAllStalePopouts()
  void closePanelWindow('waterfall').catch(() => {})
  try {
    localStorage.removeItem('nexus.waterfall.detached')
  } catch {
    /* localStorage unavailable — nothing to clear */
  }
}

// The band figures' boxes read this computer's station (features/osnStation), in every window that draws them.
setOsnFiguresSource(OSN_STATION)

// Every `<a target="_blank">` needs routing through Rust (externalLinks.ts has the whole
// story: the opener plugin's injected handler swallows the click and its invoke is
// ACL-denied). Main window AND pop-outs — panels render external anchors too (APRS cards).
// In a plain browser (vite dev preview) there is no bridge and no plugin interceptor, so the
// native `_blank` behavior is correct and we install nothing.
if (isTauri()) {
  installExternalLinkInterceptor((url) => {
    openExternalUrl(url).catch((e) => {
      // A dead link failing SILENTLY is the exact bug class this fixes — say so instead.
      pushToast(t('externalLink.failed', { detail: e instanceof Error ? e.message : String(e) }), 'error')
    })
  })
  // And a file button that may do nothing, because Nexus runs as administrator, says so (#678).
  installFilePickerNotice(runningAsAdmin, () => pushToast(t('filePicker.asAdmin'), 'info', 12_000))
}

// Outermost net. App carries its own boundary around the workspace (so a view crash
// leaves the rail usable), but a throw ABOVE `.shell` — the top bar, the Now Bar, App's
// own render — would still take the root down to a bare black window with no way out,
// which is exactly the 0.24.6 field report. A pop-out is a separate React root and gets
// nothing from the main window's boundary, so it needs its own. Recovery here is a
// window reload: at this level there is no navigation left to fall back to.
const reload = { label: t('crash.reload'), onClick: () => window.location.reload() }

// The product name, not prose: it is the same six characters in every language, and a catalog
// entry for it is an invitation to "localise" a brand. Same escape hatch as GUIDE_EXAMPLES.
const APP_NAME = 'Nexus'

const tree = (
  <StrictMode>
    {asksLogFolder ? (
      <ErrorBoundary label={APP_NAME} action={reload}>
        <LogFolderAsk />
      </ErrorBoundary>
    ) : panel ? (
      <ErrorBoundary label={t('crash.panelWindow', { panel })} action={reload}>
        {/* Driving a station over the internet, input here answers "Still there?" too. */}
        <ClientInput />
        <DetachedPanel panel={panel} />
        {/* Right-click: Copy on highlighted text, Cut/Copy/Paste/Select all in a text box; never the webview's menu. */}
        <TextMenu />
      </ErrorBoundary>
    ) : (
      <ErrorBoundary label={APP_NAME} action={reload} report>
        <App />
        <TextMenu />
      </ErrorBoundary>
    )}
  </StrictMode>
)

// Load the durable store BEFORE the first render, because the modules it backs — the memory
// bank, the watchlist, the chase sets and their alarms — read synchronously during their own
// module init and on first paint. Reading them before the store is loaded would fall through to
// `localStorage` and, worse, a subsequent write would then persist that stale answer over the
// durable copy. See features/durableStore.ts.
//
// `loadDurable` never rejects: with no bridge it leaves the cache empty and every call site
// falls back to `localStorage` exactly as before. `.finally` rather than `.then` so a future
// change that does let it throw still renders the app rather than a blank window — the 0.24.6
// failure mode, and not one to re-create over a preferences file.
//
// First, whether this computer drives another station (client mode). There the station's keys of
// the durable store are that station's, never this computer's own (`setRemoteStation`), and this
// window is not the station's: it feeds no hosted Remote and takes no streamed input.
let driving = false
void (async () => {
  if (asksLogFolder) return
  if (isTauri()) driving = (await clientStatus().catch(() => null)) !== null
  setRemoteStation(driving)
  await loadDurable()
  // Whether this launch shows the hidden Mail screen (NEXUS_MAIL_DEV=1), before the first render
  // resolves the view a deep link or the last session asks for. Never rejects.
  await loadMailDev(mailDev)
})().finally(() => {
  // A streamed Remote operator's input, as DOM events in this window and nowhere else. The main
  // window only: the station sends it nowhere else. Inert until a stream is admitted at the shack.
  if (!panel && !driving && !asksLogFolder) installStreamInput()
  // Language BEFORE the first render, for the same reason the durable store is: `t()` reads a
  // module-level variable, so a locale applied after mount would leave the first paint in
  // English and switch it under the operator a frame later. Reads the stored choice, else the
  // OS language; unknown or uninstalled falls through to English, silently and safely.
  // Register every shipped language BEFORE initLocale, which only accepts a locale that has a
  // catalog. Static imports, never a fetch: a catalog that arrives over the network is a
  // catalog that is absent in a field-day tent.
  installCatalog('de', DE)
  installCatalog('es', ES)
  installCatalog('fr', FR)
  installCatalog('it', IT)
  installCatalog('ja', JA)
  installCatalog('ru', RU)
  installCatalog('zh', ZH)
  installCatalog('zh-hant', ZH_HANT)
  initLocale()
  createRoot(document.getElementById('root')!).render(tree)
})
