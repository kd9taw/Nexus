// @vitest-environment jsdom
//
// The message when a radio is plugged in: what it says is only what USB said, when it waits, and what
// each of its buttons keeps. That nothing opens a port on the way is held in Rust (plugwatch.rs,
// plug_message.rs); here, that this side asks for nothing that does.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as api from './api'
import { Toasts } from './components/Toasts'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { DetectedRig } from './types'
import { plugInWords, usePlugInMessage } from './usePlugInMessage'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  newUsbDevices: vi.fn(),
  answerUsbDevices: vi.fn(),
  detectRigs: vi.fn(),
  probeCatPorts: vi.fn(),
  testCat: vi.fn(),
}))

const rig = (over: Partial<DetectedRig>): DetectedRig =>
  ({
    portName: 'COM3', vid: 0x10c4, pid: 0xea60, product: '', manufacturer: '', suggestedModel: null, suggestedModelName: null,
    chip: 'CP210x', driverNote: null, driverUrl: null, driverBundled: false, suggestedAudio: null, suggestedAudioOut: null,
    ...over,
  }) as DetectedRig
const ICOM = rig({ suggestedModel: 3073, suggestedModelName: 'Icom IC-7300' })
const YAESU = rig({ portName: 'COM5', looksLike: ['Yaesu'], civSide: true, pairPort: 'COM6' })
const PLAIN = rig({ portName: 'COM9', purposeUnknown: true })
const CABLE = rig({ portName: 'COM7', interfaceName: 'Digirig Mobile' })

let toasts: Toast[] = []
let unsub = () => {}
let plugged: () => void = () => {}
beforeEach(() => {
  unsub = subscribeToasts((t) => (toasts = t))
  vi.mocked(api.newUsbDevices).mockReset().mockResolvedValue([ICOM])
  vi.mocked(api.answerUsbDevices).mockReset().mockResolvedValue(undefined)
  ;(window as unknown as { __TAURI__: unknown }).__TAURI__ = {
    event: {
      listen: async (name: string, fn: () => void) => {
        if (name === 'usb-devices-changed') plugged = fn
        return () => {}
      },
    },
  }
})
afterEach(() => {
  cleanup()
  for (const t of toasts) dismissToast(t.id)
  unsub()
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
})

const setUp = vi.fn()
let dot: string | null = null
type Props = Partial<Parameters<typeof usePlugInMessage>[0]>
function Host(p: Props) {
  dot = usePlugInMessage({ ready: true, busy: false, inSettings: false, contest: false, another: false, onSetUp: setUp, ...p })
  return <Toasts />
}
const settle = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0))
})
const show = async (p: Props = {}) => {
  const view = render(<Host {...p} />)
  await settle()
  return { to: async (next: Props) => (view.rerender(<Host {...next} />), settle()) }
}
const words = () => toasts.map((t) => t.message)
const press = async (name: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}

describe('what it says', () => {
  it('names a radio only where USB does', () => {
    expect(plugInWords([ICOM], false)).toBe('New radio found: Icom IC-7300 on COM3.')
    expect(plugInWords([YAESU], false)).toBe('New USB device found. It looks like a Yaesu, CAT is COM5.')
    expect(plugInWords([{ ...YAESU, civSide: null }], false)).toBe('New USB device found. It looks like a Yaesu, on COM5.')
    expect(plugInWords([CABLE], false)).toBe('New radio cable found: Digirig Mobile on COM7.')
  })
  it('asks whether a plain cable is a radio, and says why it did not look', () => {
    expect(plugInWords([PLAIN], true)).toBe(
      'New serial cable found on COM9. Is it a radio? Nexus has not opened the port: that can key some transmitters.',
    )
  })
  it('asks for a second radio as another one', () => {
    expect(plugInWords([ICOM], true)).toBe('New radio found: Icom IC-7300 on COM3. Add it as another radio?')
  })
  it('several devices are one message', async () => {
    vi.mocked(api.newUsbDevices).mockResolvedValue([ICOM, YAESU, PLAIN])
    await show()
    expect(words()).toEqual([
      'New USB devices found: Icom IC-7300 on COM3 · looks like a Yaesu, on COM5 · serial cable on COM9.',
    ])
    await press(/Never for these/)
    expect(api.answerUsbDevices).toHaveBeenCalledWith(['COM3', 'COM5', 'COM9'], true)
  })
})

describe('when it is shown', () => {
  it('comes with the word that something was plugged in, once, and goes when it is unplugged', async () => {
    vi.mocked(api.newUsbDevices).mockResolvedValue([])
    await show()
    expect(words()).toEqual([])
    vi.mocked(api.newUsbDevices).mockImplementation(async () => [{ ...ICOM }])
    await act(async () => plugged())
    await settle()
    const first = toasts.map((t) => t.id)
    expect(first).toHaveLength(1)
    await act(async () => plugged())
    await settle()
    expect(toasts.map((t) => t.id), 'the same device: the same message').toEqual(first)
    vi.mocked(api.newUsbDevices).mockResolvedValue([])
    await act(async () => plugged())
    await settle()
    expect(words()).toEqual([])
  })
  it('waits for the end of an over, and once shown stays the same message through the next', async () => {
    const v = await show({ busy: true })
    expect(words()).toEqual([])
    await v.to({})
    const first = toasts.map((t) => t.id)
    expect(first).toHaveLength(1)
    for (const during of [{ busy: true }, { contest: true }, { busy: true, contest: true }]) {
      await v.to(during)
      expect(toasts.map((t) => t.id)).toEqual(first)
      expect(dot).toBeNull()
      await v.to({})
      expect(toasts.map((t) => t.id)).toEqual(first)
    }
    await v.to({ busy: true })
    vi.mocked(api.newUsbDevices).mockResolvedValue([])
    await act(async () => plugged())
    await settle()
    expect(words(), 'unplugged during the over').toEqual([])
  })
  it('one plugged in during an over is told after it, also when the message on show was answered meanwhile', async () => {
    const v = await show()
    const first = words()
    await v.to({ busy: true })
    vi.mocked(api.newUsbDevices).mockResolvedValue([ICOM, YAESU])
    await act(async () => plugged())
    await settle()
    expect(words()).toEqual(first)
    await press(/Not now/)
    expect(api.answerUsbDevices).toHaveBeenCalledExactlyOnceWith(['COM3'], false)
    expect(words()).toEqual([])
    await v.to({})
    expect(words()).toEqual(['New USB device found. It looks like a Yaesu, CAT is COM5.'])
  })
  it('is not shown over Settings or the wizard, and not after them for what was set up there', async () => {
    const v = await show()
    expect(words()).toHaveLength(1)
    await v.to({ inSettings: true })
    expect(words()).toEqual([])
    vi.mocked(api.newUsbDevices).mockResolvedValue([])
    await v.to({})
    expect(words(), 'set up in Settings meanwhile').toEqual([])
  })
  it('after Settings it waits for the list read since: what was new before may be set up now', async () => {
    const v = await show()
    await v.to({ inSettings: true })
    let answer: (rigs: DetectedRig[]) => void = () => {}
    vi.mocked(api.newUsbDevices).mockImplementation(() => new Promise((r) => (answer = r)))
    await v.to({})
    expect(words(), 'before the list is read').toEqual([])
    await act(async () => answer([YAESU]))
    await settle()
    expect(words(), 'what is still new').toEqual(['New USB device found. It looks like a Yaesu, CAT is COM5.'])
  })
  it('in a contest it is a dot alone, and the message comes after it', async () => {
    const v = await show({ contest: true })
    expect(words()).toEqual([])
    expect(dot).toContain('after the contest')
    await v.to({})
    expect(words()).toHaveLength(1)
    expect(dot).toBeNull()
  })
  it('an answer that is no list, and a refusal, are nothing to say', async () => {
    for (const answer of [async () => ({}), async () => null, async () => { throw new Error('refused') }]) {
      vi.mocked(api.newUsbDevices).mockImplementation(answer as never)
      await show()
      expect(words()).toEqual([])
      cleanup()
    }
  })
  it('asks nothing where it is not the window of the computer the radio is on', async () => {
    await show({ ready: false })
    expect(api.newUsbDevices).not.toHaveBeenCalled()
    expect(words()).toEqual([])
  })
})

describe('its buttons', () => {
  it('Set it up opens the place for that port, Not now and ✕ keep it for later, Never for good', async () => {
    for (const [name, never] of [[/Set it up/, false], [/Not now/, false], [/Never for this one/, true], [/Dismiss|Close/, false]] as const) {
      setUp.mockReset()
      vi.mocked(api.answerUsbDevices).mockClear()
      await show()
      await press(name)
      expect(api.answerUsbDevices, String(name)).toHaveBeenCalledExactlyOnceWith(['COM3'], never)
      expect(words(), String(name)).toEqual([])
      expect(setUp.mock.calls, String(name)).toEqual(String(name).includes('Set') ? [['COM3']] : [])
      cleanup()
    }
  })
  it('takes no focus, is no dialog, and opens no port', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    await show()
    expect(words()).toHaveLength(1)
    expect(document.activeElement).toBe(field)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await press(/Set it up/)
    for (const f of [api.detectRigs, api.probeCatPorts, api.testCat]) expect(f).not.toHaveBeenCalled()
    field.remove()
  })
})
