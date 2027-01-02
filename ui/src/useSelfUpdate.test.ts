// @vitest-environment jsdom
//
// "Not now" must actually mean not now (operator-adjacent report, 2026-08-16).
//
// `dismissed` was a boolean that was WRITTEN by dismiss() and read by nothing, so closing the
// update banner lasted exactly until the hourly re-check re-ran the whole flow, silently
// re-downloaded, and put the banner straight back. Dismissal is per-VERSION on purpose:
// refusing 1.4.1 today must not also swallow 1.5.0 next month — an update the operator has
// never been asked about is not something a stale "no" should answer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useSelfUpdate } from './useSelfUpdate'
import { checkForUpdateManual } from './features/updateCheck'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { t } from './i18n'
import type { UpdateInfo } from './types'

type Handle = {
  available: boolean
  version?: string
  download?: (cb: (ev: { event: string; data?: { contentLength?: number; chunkLength?: number } }) => void) => Promise<void>
  install?: () => Promise<void>
}

let nextCheck: () => Promise<Handle | null>
/** What `check_beta_update` returns when the beta channel is exercised (null = up to date; an
 *  Error = the check fails with it). */
let betaInfo: { version: string; notes: string | null } | null | Error = null
/** What `update_route` says of this install: a package the updater can replace (the NSIS setup,
 *  the AppImage, the macOS app) unless a test is a .deb. */
let selfUpdates = true
/** What the old notice's own feed says (`check_for_update`); null = unreachable. */
let noticeInfo: UpdateInfo | null = null
/** Whether `open_download_page` reached a browser. */
let pageOpens = true
/** What `client_status` says: null on a computer running its own station, else the link to the
 *  station this computer drives (only the builds matter here). */
let driving: { phase: string; stationBuild?: string | null } | null = null
/** What each `update_handoff` answers, in turn (a refusal, or null to go ahead); empty = go ahead. */
let handoffs: (string | null)[] = []
/** What each `install_beta_update` answers, in turn (the hand-off's refusal, or null once
 *  installed), at once or when the promise resolves; empty = installed. */
let betaInstall: (string | null | Promise<string | null>)[] = []
const checkCalls: number[] = []
/** Every `invoke(cmd)` the hook made through the api bridge, in order. */
const invoked: string[] = []
let toasts: Toast[] = []
let unsubscribe: () => void = () => {}

const PAGE = 'https://github.com/kd9taw/nexus/releases/latest'
const INFO: UpdateInfo = { current: '1.15.0', latest: '9.9.9', updateAvailable: true, downloadUrl: PAGE }

beforeEach(() => {
  vi.useFakeTimers()
  checkCalls.length = 0
  invoked.length = 0
  betaInfo = null
  selfUpdates = true
  noticeInfo = null
  pageOpens = true
  driving = null
  handoffs = []
  betaInstall = []
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  ;(window as unknown as { __TAURI__: unknown }).__TAURI__ = {
    updater: {
      check: () => {
        checkCalls.push(Date.now())
        return nextCheck()
      },
    },
    // The api.ts bridge: update_install_block answers "nothing blocks" so install()
    // proceeds; restart_app just has to be SEEN — the assertion is that it is called.
    core: {
      invoke: (cmd: string) => {
        invoked.push(cmd)
        if (cmd === 'update_install_block') return Promise.resolve(null)
        if (cmd === 'update_handoff') return Promise.resolve(handoffs.shift() ?? null)
        if (cmd === 'install_beta_update') return Promise.resolve(betaInstall.shift() ?? null)
        if (cmd === 'client_status') return Promise.resolve(driving)
        if (cmd === 'check_beta_update') {
          return betaInfo instanceof Error ? Promise.reject(betaInfo) : Promise.resolve(betaInfo)
        }
        if (cmd === 'update_route') return Promise.resolve({ selfUpdate: selfUpdates, downloadPage: PAGE })
        if (cmd === 'app_version') return Promise.resolve('1.15.0')
        if (cmd === 'check_for_update') {
          return noticeInfo ? Promise.resolve(noticeInfo) : Promise.reject(new Error('offline'))
        }
        if (cmd === 'open_download_page') {
          return pageOpens ? Promise.resolve() : Promise.reject(new Error('no launcher opened it'))
        }
        return Promise.resolve(undefined)
      },
    },
  }
})
afterEach(() => {
  vi.useRealTimers()
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
})

/** The old prompt: the "update available" toast, found by its own words. */
const notices = () =>
  toasts.filter((x) => x.message === t('update.available', { latest: '9.9.9', current: '1.15.0' }))
const messages = () => toasts.map((x) => x.message)

const HOUR = 60 * 60 * 1000

function offering(
  version: string,
  download: () => Promise<void> = () => Promise.resolve(), // instant "download" — phase goes straight to ready
): () => Promise<Handle | null> {
  return () =>
    Promise.resolve({
      available: true,
      version,
      download,
    })
}

/** Let the hook's async check/download chain settle under fake timers. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** The updater plugin's own `Update` (tauri-plugin-updater 2.10.1, guest-js/index.ts): its methods
 *  are class methods that read `this.rid`, so one called detached from the object throws "Cannot
 *  read properties of undefined (reading 'rid')". The plain-function fakes above cannot see that. */
class PluginShapedUpdate {
  available = true
  rid = 7
  downloadedBytes?: { rid: number }
  constructor(public version: string) {}
  async download(): Promise<void> {
    this.downloadedBytes = { rid: this.rid + 1 }
  }
  async install(): Promise<void> {
    if (!this.downloadedBytes) throw new Error('Update.install called before Update.download')
  }
}

describe('self-update dismissal', () => {
  it('downloads through the plugin-shaped Update, its methods called on the object', async () => {
    const up = new PluginShapedUpdate('9.9.9')
    nextCheck = () => Promise.resolve(up as unknown as Handle)
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.error).toBeNull()
    expect(result.current.phase).toBe('ready')
    expect(up.downloadedBytes).toEqual({ rid: 8 })
  })

  it('downloads an offered update and reaches ready (control)', async () => {
    nextCheck = offering('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.9')
  })

  it('a dismissed version STAYS dismissed across the hourly re-check', async () => {
    nextCheck = offering('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')

    act(() => result.current.dismiss())
    expect(result.current.phase).toBe('idle')

    // The hourly tick re-checks — and must NOT resurrect the banner for the same version.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
    expect(checkCalls.length, 'control: the re-check itself still runs').toBeGreaterThanOrEqual(2)
    expect(result.current.phase, 'the dismissed version must not come back').toBe('idle')
  })

  it('a NEWER version than the dismissed one still lands', async () => {
    nextCheck = offering('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.dismiss())

    nextCheck = offering('10.0.0')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('10.0.0')
  })
})

describe('install and restart', () => {
  // The mac QA audit (2026-08-17): the updater plugin's install() swaps the bundle on disk
  // and resolves with the OLD build still running on macOS/Linux — nothing restarts unless
  // WE do it. The hook must therefore invoke restart_app AFTER the plugin install resolves,
  // never before (a restart mid-swap would relaunch a half-written bundle).
  it('install() asks the backend to restart once the plugin install resolves', async () => {
    let installed = false
    nextCheck = () =>
      Promise.resolve({
        available: true,
        version: '9.9.9',
        download: () => Promise.resolve(),
        install: () => {
          installed = true
          return Promise.resolve()
        },
      })
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')

    act(() => result.current.install())
    await settle()
    expect(installed, 'control: the plugin install itself ran').toBe(true)
    expect(invoked).toContain('restart_app')
    expect(result.current.phase, 'still installing while the restart is in flight').toBe('installing')
  })

  // Windows loses everything a quit would have flushed unless we flush it OURSELVES, first.
  // `tauri-plugin-updater` 2.10.1 ends its Windows arm with `ShellExecuteW(installer)` then
  // `std::process::exit(0)` (updater.rs:865) — the return value is not even read, so once that
  // line is reached the process is gone. `exit` delivers no `RunEvent`, and `quit_cleanup`
  // hangs off `ExitRequested`/`Exit`, so on a Windows self-update the conversation history,
  // the Field Day log, the open propagation episodes, the window geometry and the tail of the
  // diagnostic log all die unwritten. The plugin's own `on_before_exit` hook is not reachable
  // from the JS command path (the plugin `Builder` does not expose it), so the flush has to be
  // asked for from here, BEFORE install() — after it, there is no "after".
  it('install() flushes the journals BEFORE handing off to the installer', async () => {
    nextCheck = () =>
      Promise.resolve({
        available: true,
        version: '9.9.9',
        download: () => Promise.resolve(),
        install: () => {
          invoked.push('plugin:install')
          return Promise.resolve()
        },
      })
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()

    act(() => result.current.install())
    await settle()
    const flush = invoked.indexOf('prepare_update_install')
    const handoff = invoked.indexOf('plugin:install')
    expect(handoff, 'control: the plugin install itself ran').toBeGreaterThanOrEqual(0)
    expect(flush, 'the backend was never asked to flush').toBeGreaterThanOrEqual(0)
    expect(flush, 'the flush must precede the handoff — the process may not survive it').toBeLessThan(handoff)
  })

  it('a failing plugin install surfaces the error and never restarts', async () => {
    nextCheck = () =>
      Promise.resolve({
        available: true,
        version: '9.9.9',
        download: () => Promise.resolve(),
        install: () => Promise.reject(new Error('Read-only file system (os error 30)')),
      })
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()

    act(() => result.current.install())
    await settle()
    expect(result.current.phase).toBe('error')
    expect(result.current.error).toContain('Read-only file system')
    expect(invoked, 'a failed swap must not restart into the old bundle').not.toContain('restart_app')
  })
})

// An install must never cut a transmission. The press asks the gate, but a transmission can start
// after it: during the logbook's save before the installer, during a beta download, or while the
// new files are put in place. So the backend is asked again at the hand-off itself, immediately
// before the installer and before the relaunch, and it halts and waits for the unkey when clear.
describe('the hand-off re-checks the radio', () => {
  const TRANSMITTING = 'Transmitting — finish the over first'
  function offeringInstall(version: string) {
    return () =>
      Promise.resolve({
        available: true,
        version,
        download: () => Promise.resolve(),
        install: () => {
          invoked.push('plugin:install')
          return Promise.resolve()
        },
      })
  }

  it('asks the hand-off after the flush and before the installer, and again before the relaunch', async () => {
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.install())
    await settle()
    const flush = invoked.indexOf('prepare_update_install')
    const first = invoked.indexOf('update_handoff')
    const install = invoked.indexOf('plugin:install')
    const last = invoked.lastIndexOf('update_handoff')
    const restart = invoked.indexOf('restart_app')
    expect(install, 'control: it installed').toBeGreaterThanOrEqual(0)
    expect(flush).toBeLessThan(first)
    expect(first, 'the hand-off is asked before the installer').toBeLessThan(install)
    expect(install).toBeLessThan(last)
    expect(last, 'and again before the relaunch').toBeLessThan(restart)
  })

  it('a transmission started since the press: nothing installs, the update waits, and says why', async () => {
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    handoffs = [TRANSMITTING]
    act(() => result.current.install())
    await settle()
    expect(invoked).not.toContain('plugin:install')
    expect(invoked).not.toContain('restart_app')
    expect(result.current.phase, 'the downloaded update is kept').toBe('ready')
    expect(result.current.blockReason).toBe(TRANSMITTING)

    // Once the over ends, the same press installs the update it kept.
    act(() => result.current.install())
    await settle()
    expect(invoked).toContain('plugin:install')
    expect(invoked).toContain('restart_app')
  })

  it('on the beta channel: a transmission started during the download installs nothing', async () => {
    betaInfo = { version: '9.9.9-beta1', notes: null }
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()
    betaInstall = [TRANSMITTING]
    act(() => result.current.install())
    await settle()
    expect(invoked).toContain('install_beta_update')
    expect(invoked).not.toContain('restart_app')
    expect(result.current.phase).toBe('ready')
    expect(result.current.blockReason).toBe(TRANSMITTING)
  })

  it('a transmission started while the files were put in place: no relaunch, and the next press only relaunches', async () => {
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    handoffs = [null, TRANSMITTING]
    act(() => result.current.install())
    await settle()
    expect(invoked.filter((c) => c === 'plugin:install')).toHaveLength(1)
    expect(invoked).not.toContain('restart_app')
    expect(result.current.phase).toBe('ready')
    expect(result.current.blockReason).toBe(TRANSMITTING)

    act(() => result.current.install())
    await settle()
    expect(invoked.filter((c) => c === 'plugin:install'), 'installed once, not twice').toHaveLength(1)
    expect(invoked).toContain('restart_app')
  })
})

// Installing here while this computer drives a station leaves it a build the station refuses,
// and the operator is locked out until someone at the shack updates too. So in client mode an
// offered update is HELD at the press: nothing installs until the operator confirms the warning.
describe('while this computer drives a station', () => {
  function offeringInstall(version: string) {
    return () =>
      Promise.resolve({
        available: true,
        version,
        download: () => Promise.resolve(),
        install: () => {
          invoked.push('plugin:install')
          return Promise.resolve()
        },
      })
  }

  it('an offered update is held at the press, not installed, and says the station’s version', async () => {
    driving = { phase: 'live', stationBuild: '1.15.0' }
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')
    expect(result.current.held).toEqual({ stationBuild: '1.15.0' })

    act(() => result.current.install())
    await settle()
    expect(invoked).not.toContain('plugin:install')
    expect(invoked).not.toContain('prepare_update_install')
    expect(invoked).not.toContain('restart_app')
    expect(result.current.phase).toBe('ready')
  })

  it('on the beta channel too', async () => {
    driving = { phase: 'live', stationBuild: '1.15.0' }
    betaInfo = { version: '9.9.9-beta1', notes: null }
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()
    act(() => result.current.install())
    await settle()
    expect(invoked).not.toContain('install_beta_update')
    expect(invoked).not.toContain('restart_app')
    expect(result.current.held).toEqual({ stationBuild: '1.15.0' })
  })

  it('"Install anyway", the warning confirmed, installs and restarts', async () => {
    driving = { phase: 'live', stationBuild: '1.15.0' }
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.installAnyway())
    await settle()
    expect(invoked).toContain('plugin:install')
    expect(invoked).toContain('restart_app')
  })

  it('the station already at the offered version: nothing to hold, it installs', async () => {
    driving = { phase: 'refused', stationBuild: '9.9.9' }
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.held).toBeNull()
    act(() => result.current.install())
    await settle()
    expect(invoked).toContain('plugin:install')
  })

  it('CONTROL: on a computer running its own station nothing changes', async () => {
    driving = null
    nextCheck = offeringInstall('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.held).toBeNull()
    act(() => result.current.install())
    await settle()
    expect(invoked).toContain('plugin:install')
    expect(invoked).toContain('restart_app')
  })
})

describe('opt-in beta channel', () => {
  it('checks the beta feed (not the stable plugin) and reaches ready', async () => {
    betaInfo = { version: '1.10.3-beta.2', notes: 'notes' }
    // If the stable plugin check were used, this rejection would surface — it must NOT run.
    nextCheck = () => Promise.reject(new Error('stable check must not run in beta mode'))
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('1.10.3-beta.2')
    expect(invoked, 'the beta check ran').toContain('check_beta_update')
    expect(checkCalls, 'the stable plugin check never ran on the beta channel').toHaveLength(0)
  })

  it('installs through the beta path, flushing before the handoff, then restarts', async () => {
    betaInfo = { version: '1.10.3-beta.2', notes: null }
    nextCheck = () => Promise.reject(new Error('stable check must not run in beta mode'))
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()

    act(() => result.current.install())
    await settle()
    const flush = invoked.indexOf('prepare_update_install')
    const handoff = invoked.indexOf('install_beta_update')
    expect(handoff, 'the beta installer ran').toBeGreaterThanOrEqual(0)
    expect(flush, 'the backend was asked to flush').toBeGreaterThanOrEqual(0)
    expect(flush, 'flush must precede the beta install — the process may not survive it').toBeLessThan(handoff)
    expect(invoked, 'macOS/Linux restart goes through quit cleanup').toContain('restart_app')
    // The stable plugin install must never be reached on the beta channel.
    expect(invoked).not.toContain('plugin:install')
  })

  it('stays quiet when the beta feed reports nothing newer', async () => {
    betaInfo = null
    nextCheck = () => Promise.reject(new Error('stable check must not run in beta mode'))
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()
    expect(result.current.phase).toBe('idle')
    expect(result.current.version).toBeNull()
  })
})

// The banner must not contradict the switch: a beta still on offer after betas were switched off
// named a version the operator had just refused, and its Install restarted Nexus and installed
// nothing.
describe('beta versions switched off while a beta is on offer', () => {
  const BETA = '9.9.9-beta.1'
  const TRANSMITTING = 'Transmitting — finish the over first'
  const installs = () =>
    invoked.filter((c) => ['install_beta_update', 'plugin:install', 'restart_app'].includes(c))
  function stable(version: string) {
    return () =>
      Promise.resolve({
        available: true,
        version,
        download: () => Promise.resolve(),
        install: () => {
          invoked.push('plugin:install')
          return Promise.resolve()
        },
      })
  }
  async function press(result: { current: { install: () => void } }) {
    act(() => result.current.install())
    await settle()
  }
  async function hourLater() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
  }
  /** The hook with a beta on offer, and the switch. `stableFirst`: betas were off at the start, so
   *  a version on the stable list was downloaded before the beta took its place. */
  async function betaOnOffer(stableFirst = false) {
    betaInfo = { version: BETA, notes: null }
    const { result, rerender } = renderHook(({ betas }) => useSelfUpdate(betas), {
      initialProps: { betas: !stableFirst },
    })
    const betas = async (on: boolean) => {
      rerender({ betas: on })
      await settle()
    }
    await settle()
    if (stableFirst) {
      expect(result.current.version, 'control: the stable version waits').toBe('9.9.8')
      await betas(true)
    }
    expect(result.current.phase, 'control: the beta is on offer').toBe('ready')
    expect(result.current.version).toBe(BETA)
    return { result, betas }
  }

  it('the offer goes at once, stays away, and Install has nothing to do', async () => {
    nextCheck = () => Promise.resolve(null)
    const { result, betas } = await betaOnOffer()
    await betas(false)
    expect(checkCalls, 'control: the stable list was read').toHaveLength(1)
    expect(result.current.phase).toBe('idle')
    expect(result.current.version).toBeNull()
    await hourLater()
    expect(result.current.phase).toBe('idle')
    await press(result)
    expect(installs()).toEqual([])
  })

  it('it goes with no connection too', async () => {
    nextCheck = () => Promise.reject(new Error('offline'))
    const { result, betas } = await betaOnOffer()
    await betas(false)
    expect(result.current.phase).toBe('idle')
    expect(result.current.version).toBeNull()
  })

  it('a beta whose install failed goes as well', async () => {
    nextCheck = () => Promise.resolve(null)
    const { result, betas } = await betaOnOffer()
    betaInstall = [Promise.reject(new Error('download failed'))]
    await press(result)
    expect(result.current.phase, 'control: the install failed').toBe('error')
    await betas(false)
    expect(result.current.phase).toBe('idle')
  })

  it('a newer stable version is offered in its place, and Install installs that one', async () => {
    nextCheck = stable('9.9.8')
    const { result, betas } = await betaOnOffer()
    await betas(false)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.8')
    await press(result)
    expect(installs()).toEqual(['plugin:install', 'restart_app'])
  })

  it('a stable version that waited before the beta came is offered again', async () => {
    nextCheck = stable('9.9.8')
    const { result, betas } = await betaOnOffer(true)
    await betas(false)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.8')
    await press(result)
    expect(installs()).toEqual(['plugin:install', 'restart_app'])
  })

  it('CONTROL: what came from the stable list stays, and is not downloaded again', async () => {
    const download = vi.fn(() => Promise.resolve())
    nextCheck = offering('9.9.8', download)
    const { result, rerender } = renderHook(({ betas }) => useSelfUpdate(betas), {
      initialProps: { betas: false },
    })
    await settle()
    for (const betas of [true, false]) {
      rerender({ betas }) // the beta list has nothing newer
      await settle()
      expect(result.current.phase).toBe('ready')
      expect(result.current.version).toBe('9.9.8')
    }
    expect(download).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: switched on again, the beta is offered again', async () => {
    nextCheck = () => Promise.resolve(null)
    const { result, betas } = await betaOnOffer()
    await betas(false)
    await betas(true)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe(BETA)
  })

  it.each([
    ['a stable version waits too', stable('9.9.8'), true],
    ['there is no connection', () => Promise.reject(new Error('offline')), false],
  ])('an install under way ends as it began, also when %s', async (_when, check, stableFirst) => {
    nextCheck = check
    const { result, betas } = await betaOnOffer(stableFirst)
    let finish: (why: string | null) => void = () => {}
    betaInstall = [new Promise((resolve) => (finish = resolve))]
    await press(result)
    expect(result.current.phase, 'control: the beta is being installed').toBe('installing')
    await betas(false)
    expect(result.current.phase).toBe('installing')
    expect(result.current.version).toBe(BETA)
    finish(null)
    await settle()
    expect(installs(), 'the beta alone, then the restart').toEqual(['install_beta_update', 'restart_app'])
  })

  it('an install refused after the switch went off restarts nothing, and the next check takes the beta away', async () => {
    nextCheck = () => Promise.resolve(null)
    const { result, betas } = await betaOnOffer()
    let finish: (why: string | null) => void = () => {}
    betaInstall = [new Promise((resolve) => (finish = resolve))]
    await press(result)
    await betas(false)
    finish(TRANSMITTING)
    await settle()
    expect(result.current.phase).toBe('ready')
    expect(invoked).not.toContain('restart_app')
    await hourLater()
    expect(result.current.phase).toBe('idle')
    expect(result.current.version).toBeNull()
  })

  it('a beta already in place, waiting only for the restart, keeps its banner and is not installed twice', async () => {
    nextCheck = stable('9.9.8')
    const { result, betas } = await betaOnOffer()
    handoffs = [TRANSMITTING] // the relaunch is refused, the files are in place
    await press(result)
    expect(installs(), 'control: in place, not restarted').toEqual(['install_beta_update'])
    await betas(false)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe(BETA)
    await press(result)
    expect(installs()).toEqual(['install_beta_update', 'restart_app'])
  })
})

// ONE UPDATE PROMPT (operator, 2026-09-29). The self-updater is the prompt wherever it can
// replace this install; the old notice (a toast whose Download button opens the release page)
// speaks only where it cannot. App.updatePrompt.test.tsx holds the launch half in the real App.
describe('where the updater cannot replace this install (the .deb packages)', () => {
  // The plugin is in every desktop build, and the manifest's bare `linux-x86_64` key (the
  // AppImage) matches a .deb on a PC, so the check "succeeded", the AppImage downloaded, and
  // Install failed every time: the plugin installs a .deb only from a .deb.
  it('never checks, downloads or offers, on either channel, at launch or on the hour', async () => {
    selfUpdates = false
    nextCheck = offering('9.9.9')
    betaInfo = { version: '1.10.3-beta.2', notes: null }
    for (const beta of [false, true]) {
      const { result, unmount } = renderHook(() => useSelfUpdate(beta))
      await settle()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(HOUR + 1000)
      })
      expect(invoked, 'control: the route was asked').toContain('update_route')
      expect(checkCalls, 'no stable check, so no AppImage download').toHaveLength(0)
      expect(invoked, 'no beta check').not.toContain('check_beta_update')
      expect(result.current.phase).toBe('idle')
      unmount()
    }
  })
})

describe('the old notice', () => {
  it('gives way when the install prompt arrives later', async () => {
    // Launch: the self-update check fails, so the notice speaks…
    noticeInfo = INFO
    nextCheck = () => Promise.reject(new Error('Could not fetch a valid release JSON from the remote'))
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(notices(), 'premise: the notice is up').toHaveLength(1)
    // …and on the hour the self-updater gets through. Both on one screen is the bug.
    nextCheck = offering('9.9.9')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
    expect(result.current.phase).toBe('ready')
    expect(notices(), 'one prompt: the notice gave way').toHaveLength(0)
  })

  it('gives way on the beta channel too', async () => {
    noticeInfo = INFO
    betaInfo = new Error('no pre-release manifest yet')
    const { result } = renderHook(() => useSelfUpdate(true))
    await settle()
    expect(notices(), 'premise: the notice is up').toHaveLength(1)
    betaInfo = { version: '1.10.3-beta.2', notes: null }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
    expect(result.current.phase).toBe('ready')
    expect(notices(), 'one prompt: the notice gave way').toHaveLength(0)
  })
})

describe('Settings ▸ Check for updates', () => {
  /** Mount the hook up to date, so a press has something to find. */
  async function upToDateAtLaunch() {
    nextCheck = () => Promise.resolve(null)
    const hook = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(hook.result.current.phase, 'premise: up to date at launch').toBe('idle')
    invoked.length = 0
    return hook
  }
  const press = async () => {
    await act(async () => {
      await checkForUpdateManual()
    })
    await settle()
  }

  it('finds an update the launch did not, says it is downloading, then offers the install', async () => {
    const { result } = await upToDateAtLaunch()
    noticeInfo = INFO // the notice's feed would say "available": it must not be the one asked
    nextCheck = offering('9.9.9')
    await press()
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.9')
    expect(messages()).toContain(t('update.downloading', { version: '9.9.9' }))
    expect(notices(), 'no old notice beside it').toHaveLength(0)
    expect(invoked, "the notice's feed was not asked").not.toContain('check_for_update')
    // Nexus never installs on its own schedule: finding an update is not a press of Install.
    for (const cmd of ['prepare_update_install', 'install_beta_update', 'restart_app']) {
      expect(invoked, cmd).not.toContain(cmd)
    }
  })

  it('offers again a version put off with "Not now": the operator asked', async () => {
    nextCheck = offering('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.dismiss())
    expect(result.current.phase).toBe('idle')
    await press()
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.9')
  })

  it('while an update is ready, starts nothing, adds nothing and installs nothing', async () => {
    nextCheck = offering('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')
    const checks = checkCalls.length
    invoked.length = 0
    await press()
    expect(result.current.phase, 'the banner stays as it is').toBe('ready')
    expect(checkCalls, 'no second check or download').toHaveLength(checks)
    expect(toasts, 'the banner on screen is the answer').toHaveLength(0)
    expect(invoked).not.toContain('restart_app')
  })

  it('says "up to date" with the running version', async () => {
    await upToDateAtLaunch()
    noticeInfo = INFO
    await press()
    expect(messages()).toEqual([t('update.upToDate', { current: '1.15.0' })])
    expect(invoked, "the notice's feed was not asked").not.toContain('check_for_update')
  })

  it("falls back to the notice's own check when the self-update check fails", async () => {
    await upToDateAtLaunch()
    noticeInfo = INFO
    nextCheck = () => Promise.reject(new Error('Could not fetch a valid release JSON from the remote'))
    await press()
    expect(invoked).toContain('check_for_update')
    expect(notices(), 'the notice, with its Download button').toHaveLength(1)
  })

  it("is the notice's check on a .deb, exactly as before", async () => {
    selfUpdates = false
    nextCheck = offering('9.9.9')
    renderHook(() => useSelfUpdate(false))
    await settle()
    noticeInfo = INFO
    await press()
    expect(notices()).toHaveLength(1)
    expect(checkCalls, 'the updater stayed out of it').toHaveLength(0)
  })

  it('while the launch download is still on its way, says so, and a failure then is shown', async () => {
    let fail: (e: Error) => void = () => {}
    nextCheck = offering('9.9.9', () => new Promise<void>((_resolve, reject) => (fail = reject)))
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase, 'premise: downloading').toBe('downloading')
    const checks = checkCalls.length
    await press()
    expect(messages()).toContain(t('update.downloading', { version: '9.9.9' }))
    expect(checkCalls, 'no second check or download').toHaveLength(checks)
    await act(async () => {
      fail(new Error('connection reset'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.phase, 'it became a download the operator asked for').toBe('error')
  })

  it('shows a download that fails after the press, with the way out', async () => {
    const { result } = await upToDateAtLaunch()
    nextCheck = offering('9.9.9', () => Promise.reject(new Error('connection reset')))
    await press()
    expect(result.current.phase, 'the operator asked, so the failure is theirs to see').toBe('error')
    expect(result.current.error).toContain('connection reset')
    expect(notices(), 'the banner carries the download page; no second prompt').toHaveLength(0)
  })
})

describe('the way out of a failed update', () => {
  async function failedInstall() {
    nextCheck = () =>
      Promise.resolve({
        available: true,
        version: '9.9.9',
        download: () => Promise.resolve(),
        install: () => Promise.reject(new Error('Read-only file system (os error 30)')),
      })
    const hook = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => hook.result.current.install())
    await settle()
    expect(hook.result.current.phase, 'premise: the install failed').toBe('error')
    return hook
  }

  it('opens the download page, and puts this version away for the session', async () => {
    const { result } = await failedInstall()
    act(() => result.current.downloadInstead())
    await settle()
    expect(invoked).toContain('open_download_page')
    expect(result.current.phase).toBe('idle')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOUR + 1000)
    })
    expect(result.current.phase, 'the hourly check does not bring the same version back').toBe('idle')
  })

  it('hands over the address when no browser opens, and keeps the failure on screen', async () => {
    pageOpens = false
    const { result } = await failedInstall()
    act(() => result.current.downloadInstead())
    await settle()
    const handover = toasts.find((x) => x.message === t('update.downloadFailed', { url: PAGE }))
    expect(handover, 'the address, to copy').toBeTruthy()
    expect(handover!.actionLabel).toBe(t('update.copyLink'))
    expect(result.current.phase).toBe('error')
  })
})

// The plugin keeps each downloaded installer in memory until its `Update` is closed (the bytes
// sit in the webview's resource table), and every `check()` makes a new `Update`. An update left
// waiting for Install was downloaded again by every hourly re-check and the old copy never
// closed: about one installer's worth of memory and bandwidth an hour on Windows.
describe('the hourly re-check while an update waits', () => {
  /** The plugin's `Update` with the resource accounting that matters here, as tauri-plugin-updater
   *  2.10.1 keeps it: the download runs on in Rust after a `close()`, and its bytes land in the
   *  resource table when it ends, closed or not. Only a `close()` after that frees them. */
  class CountedUpdate {
    static made: CountedUpdate[] = []
    available = true
    downloads = 0
    closes = 0
    installs = 0
    /** The downloaded installer is held in the plugin's memory. */
    bytes = false
    constructor(
      public version: string,
      private fetch: () => Promise<void> = () => Promise.resolve(),
    ) {
      CountedUpdate.made.push(this)
    }
    async download(): Promise<void> {
      this.downloads++
      await this.fetch()
      this.bytes = true
    }
    async install(): Promise<void> {
      if (this.closes) throw new Error('Update.install on a closed Update')
      if (!this.bytes) throw new Error('Update.install called before Update.download')
      this.installs++
    }
    async close(): Promise<void> {
      this.bytes = false
      this.closes++
    }
  }
  const made = () => CountedUpdate.made
  const downloads = () => made().reduce((n, u) => n + u.downloads, 0)
  /** Updates still open in the plugin other than `kept`, or whose bytes arrived after their close:
   *  memory nothing will ever free. */
  const leaked = (kept: CountedUpdate | null) => made().filter((u) => u !== kept && (u.closes === 0 || u.bytes))
  const offeringCounted = (version: string) => () => Promise.resolve(new CountedUpdate(version) as unknown as Handle)
  const hours = async (n: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(n * HOUR)
    })
  }

  beforeEach(() => {
    CountedUpdate.made = []
  })

  it('three hours of checks download the waiting version once and leak nothing', async () => {
    nextCheck = offeringCounted('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')
    const first = made()[0]
    await hours(3)
    expect(checkCalls, 'control: the hourly checks still run').toHaveLength(4)
    expect(downloads(), 'downloaded once').toBe(1)
    expect(leaked(first), 'each re-check’s own Update is closed').toHaveLength(0)
    expect(first.closes, 'the download waiting for Install stays open').toBe(0)
    expect(result.current.phase, 'the banner never left').toBe('ready')

    act(() => result.current.install())
    await settle()
    expect(first.installs, 'Install uses the download that waited').toBe(1)
  })

  it('a newer version closes the waiting one exactly once and downloads the newer', async () => {
    nextCheck = offeringCounted('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    const old = made()[0]
    nextCheck = offeringCounted('10.0.0')
    await hours(1)
    const newer = made()[1]
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('10.0.0')
    expect(newer.downloads).toBe(1)
    expect(old.closes, 'the replaced download is freed').toBe(1)
    await hours(2)
    expect(old.closes, 'and only once').toBe(1)
    expect(downloads(), '9.9.9 once, 10.0.0 once').toBe(2)
    expect(leaked(newer)).toHaveLength(0)
    expect(newer.closes).toBe(0)
  })

  it('a download still on its way at the hour is not started again', async () => {
    let finish: () => void = () => {}
    nextCheck = () =>
      Promise.resolve(new CountedUpdate('9.9.9', () => new Promise<void>((resolve) => (finish = resolve))) as unknown as Handle)
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase, 'premise: downloading').toBe('downloading')
    await hours(1)
    expect(checkCalls, 'control: the hour checked').toHaveLength(2)
    expect(downloads()).toBe(1)
    await act(async () => {
      finish()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.phase).toBe('ready')
    expect(leaked(made()[0])).toHaveLength(0)
  })

  // A download can outlast the hour on a slow line. If a newer version replaces it meanwhile, the
  // replaced download is closed when it ends (closing it earlier frees nothing: its bytes arrive
  // after), and its ending does not take the banner from the newer one.
  for (const ending of ['finishes', 'fails'] as const) {
    it(`a newer version arriving mid-download wins, and the replaced download is freed when it ${ending}`, async () => {
      const ends: Array<() => void> = []
      const slow = (version: string) => () =>
        Promise.resolve(
          new CountedUpdate(version, () =>
            new Promise<void>((resolve, reject) =>
              ends.push(() => (ending === 'fails' && version === '9.9.9' ? reject(new Error('connection reset')) : resolve())),
            ),
          ) as unknown as Handle,
        )
      nextCheck = slow('9.9.9')
      const { result } = renderHook(() => useSelfUpdate(false))
      await settle()
      nextCheck = slow('10.0.0')
      await hours(1)
      const [old, newer] = made()
      expect(newer.downloads, 'premise: the newer download started').toBe(1)
      await act(async () => {
        ends[0]()
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(old.closes, 'closed once, after its download ended').toBe(1)
      expect(old.bytes, 'its bytes are not left in memory').toBe(false)
      expect(result.current.phase, 'the newer download is still on its way').toBe('downloading')
      expect(result.current.version).toBe('10.0.0')
      await act(async () => {
        ends[1]()
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(result.current.phase).toBe('ready')
      expect(result.current.version).toBe('10.0.0')
      expect(leaked(newer)).toHaveLength(0)
      expect(newer.closes).toBe(0)
      expect(old.closes, 'and only once').toBe(1)
    })
  }

  // Two downloads overlap: the replaced one ends first. Its ending must not unmark the newer one,
  // still running, or an unmount then closes the newer too early, and again when it ends.
  it('overlapping downloads: the replaced one ending first leaves the newer one marked as running', async () => {
    const ends: Array<() => void> = []
    const slow = (version: string) => () =>
      Promise.resolve(new CountedUpdate(version, () => new Promise<void>((resolve) => ends.push(resolve))) as unknown as Handle)
    nextCheck = slow('9.9.9')
    const { result, unmount } = renderHook(() => useSelfUpdate(false))
    await settle()
    nextCheck = slow('10.0.0')
    await hours(1)
    await act(async () => {
      ends[0]()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.phase, 'premise: the newer download is still on its way').toBe('downloading')
    unmount()
    await settle()
    const newer = made()[1]
    expect(newer.closes, 'not closed while its download runs').toBe(0)
    await act(async () => {
      ends[1]()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(made().map((u) => u.closes), 'each closed once, after its download ended').toEqual([1, 1])
    expect(leaked(null)).toHaveLength(0)
  })

  it('unmounting mid-download frees the download when it ends', async () => {
    let finish: () => void = () => {}
    nextCheck = () =>
      Promise.resolve(new CountedUpdate('9.9.9', () => new Promise<void>((resolve) => (finish = resolve))) as unknown as Handle)
    const { unmount } = renderHook(() => useSelfUpdate(false))
    await settle()
    unmount()
    await act(async () => {
      finish()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(made()[0].closes).toBe(1)
    expect(leaked(null)).toHaveLength(0)
  })

  // Install waits on the backend (the TX check, the journal flush) before it reaches the plugin.
  // A re-check landing in that wait must not swap a newer, undownloaded update in under the press.
  it('Install pressed while a newer version is found installs the version pressed', async () => {
    nextCheck = offeringCounted('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    const pressed = made()[0]
    const core = (window as unknown as { __TAURI__: { core: { invoke: (cmd: string) => Promise<unknown> } } }).__TAURI__.core
    const bridge = core.invoke
    let flushed: () => void = () => {}
    core.invoke = (cmd: string) =>
      cmd === 'prepare_update_install' ? new Promise<undefined>((resolve) => (flushed = () => resolve(undefined))) : bridge(cmd)
    act(() => result.current.install())
    await settle()
    expect(result.current.phase, 'premise: waiting on the flush').toBe('installing')
    nextCheck = offeringCounted('10.0.0')
    await hours(1)
    expect(checkCalls, 'control: the hour checked').toHaveLength(2)
    await act(async () => {
      flushed()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.error).toBeNull()
    expect(pressed.installs, 'the version pressed is installed').toBe(1)
    expect(pressed.closes).toBe(0)
    expect(invoked).toContain('restart_app')
    const newer = made()[1]
    expect(newer.downloads, 'the newer one waits for the next launch').toBe(0)
    expect(newer.closes).toBe(1)
  })

  for (const refused of ['blocked', 'held'] as const) {
    it(`CONTROL: an Install press ${refused}, installing nothing, does not stop a newer version landing`, async () => {
      if (refused === 'held') driving = { phase: 'live', stationBuild: '1.15.0' }
      else {
        const core = (window as unknown as { __TAURI__: { core: { invoke: (cmd: string) => Promise<unknown> } } }).__TAURI__.core
        const bridge = core.invoke
        core.invoke = (cmd: string) => (cmd === 'update_install_block' ? Promise.resolve('TX is armed') : bridge(cmd))
      }
      nextCheck = offeringCounted('9.9.9')
      const { result } = renderHook(() => useSelfUpdate(false))
      await settle()
      act(() => result.current.install())
      await settle()
      expect(made()[0].installs, 'premise: nothing installed').toBe(0)
      nextCheck = offeringCounted('10.0.0')
      await hours(1)
      expect(result.current.phase).toBe('ready')
      expect(result.current.version).toBe('10.0.0')
    })
  }

  it('CONTROL: an Install press whose TX check cannot be asked does not stop a newer version landing', async () => {
    const core = (window as unknown as { __TAURI__: { core: { invoke: (cmd: string) => Promise<unknown> } } }).__TAURI__.core
    const bridge = core.invoke
    core.invoke = (cmd: string) => (cmd === 'update_install_block' ? Promise.reject(new Error('engine gone')) : bridge(cmd))
    nextCheck = offeringCounted('9.9.9')
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.install())
    await settle()
    expect(result.current.phase, 'premise: the press failed').toBe('error')
    core.invoke = bridge
    act(() => result.current.dismiss())
    nextCheck = offeringCounted('10.0.0')
    await hours(1)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('10.0.0')
    expect(leaked(made()[1])).toHaveLength(0)
  })

  it('a check that answers after unmount is closed', async () => {
    let answer: (h: Handle) => void = () => {}
    nextCheck = () => new Promise<Handle>((resolve) => (answer = resolve))
    const { unmount } = renderHook(() => useSelfUpdate(false))
    await settle()
    unmount()
    const late = new CountedUpdate('9.9.9')
    await act(async () => {
      answer(late as unknown as Handle)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(late.downloads).toBe(0)
    expect(late.closes).toBe(1)
  })

  it('CONTROL: a download that failed is tried again on the hour, and the failed one closed', async () => {
    let fail = true
    nextCheck = () =>
      Promise.resolve(
        new CountedUpdate('9.9.9', () => (fail ? Promise.reject(new Error('connection reset')) : Promise.resolve())) as unknown as Handle,
      )
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase, 'premise: a quiet failure').toBe('idle')
    fail = false
    await hours(1)
    expect(result.current.phase).toBe('ready')
    expect(downloads()).toBe(2)
    expect(made()[0].closes).toBe(1)
    expect(leaked(made()[1])).toHaveLength(0)
  })

  it('"Not now" closes the waiting download, and so does unmounting', async () => {
    nextCheck = offeringCounted('9.9.9')
    const first = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => first.result.current.dismiss())
    expect(made()[0].closes).toBe(1)
    await hours(1)
    expect(downloads(), 'the dismissed version is not downloaded again').toBe(1)
    expect(leaked(null)).toHaveLength(0)
    first.unmount()
    expect(made()[0].closes, 'closed once, not again at unmount').toBe(1)

    CountedUpdate.made = []
    const second = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(second.result.current.phase).toBe('ready')
    second.unmount()
    expect(made()[0].closes).toBe(1)
  })

  it('CONTROL: after a failed Install the next check downloads it afresh and offers it again', async () => {
    let broken = true
    class FailingInstall extends CountedUpdate {
      async install(): Promise<void> {
        if (broken) throw new Error('Read-only file system (os error 30)')
        return super.install()
      }
    }
    nextCheck = () => Promise.resolve(new FailingInstall('9.9.9') as unknown as Handle)
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    act(() => result.current.install())
    await settle()
    expect(result.current.phase, 'premise: the install failed').toBe('error')
    broken = false
    await hours(1)
    expect(result.current.phase).toBe('ready')
    expect(downloads()).toBe(2)
    expect(made()[0].closes).toBe(1)
  })

  it('a failed hourly check keeps the downloaded update on screen', async () => {
    let fail = false
    nextCheck = () => (fail ? Promise.reject(new Error('offline')) : offeringCounted('9.9.9')())
    const { result } = renderHook(() => useSelfUpdate(false))
    await settle()
    expect(result.current.phase).toBe('ready')
    fail = true
    await hours(1)
    expect(checkCalls, 'control: the hour checked').toHaveLength(2)
    expect(result.current.phase).toBe('ready')
    expect(result.current.version).toBe('9.9.9')
    act(() => result.current.install())
    await settle()
    expect(made()[0].installs, 'and it still installs').toBe(1)
  })
})
