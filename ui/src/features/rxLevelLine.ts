// "Level advice while operating" (Settings ▸ Radio ▸ Audio): whether the one line about the receive level may
// come up on the operating screens (components/RxLevelLine). Default ON.
//
// APP-GLOBAL, bare localStorage, the same classification as the station card on hover (features/callCardHover): a
// standing statement about how this operator wants the app to behave on this computer, whatever radio is in use.

import { useEffect, useState } from 'react'
import type { RadioProfile, Settings } from '../types'
import { flexClientServes } from './dax'
import type { View } from './registry'

/** The screens that decode the receive audio, each with a send area of its own. Not Phone: nothing is decoded there,
 *  and the operator hears a level that is wrong. */
export const RX_LEVEL_VIEWS: ReadonlySet<View> = new Set<View>(['operate', 'chat', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs'])

/** The radio in use, from the settings a screen holds. Their own rig and audio fields are the radio's that was in use
 *  when they were read, and a switch of radio (a band of the other one) reads none again: then it is in the list. */
export const radioInUse = (s: Settings, active: number | undefined): Settings | RadioProfile =>
  (active !== s.activeRadio && s.radios?.find((r) => r.id === active)) || s

/** The sound card Nexus hears on `r`, by the name it is stored under, or null where there is nothing to advise on: the
 *  audio comes over TCI or from the Flex itself, or no card was picked. Where Settings judges nothing, nor does the line. */
export function heardCard(r: Settings | RadioProfile): string | null {
  const tci = r.rigConn === 'tci' && r.rigModel !== 0 && (r.tciHost ?? '127.0.0.1').trim() !== '' && r.tciPort !== 0 && (r.tciAudio ?? true)
  return tci || (flexClientServes(r) && r.flexNativeAudio) ? null : r.audioIn || null
}

export const RX_LEVEL_LINE_KEY = 'nexus.audio.levelLine'
const CHANGED_EVENT = 'nexus-rx-level-line-changed'

/** Is the line on? On unless the operator turned it off. */
export function rxLevelLineOn(): boolean {
  try {
    return localStorage.getItem(RX_LEVEL_LINE_KEY) !== 'off'
  } catch {
    return true // blocked storage: keep the default
  }
}

/** Turn the line on or off, and tell every mounted reader in this window at once. */
export function setRxLevelLine(on: boolean): void {
  try {
    localStorage.setItem(RX_LEVEL_LINE_KEY, on ? 'on' : 'off')
  } catch {
    /* blocked storage: the change still applies to the readers for this session */
  }
  window.dispatchEvent(new CustomEvent<boolean>(CHANGED_EVENT, { detail: on }))
}

/** The current setting, re-rendering when it changes here or in another window. */
export function useRxLevelLine(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(rxLevelLineOn)
  useEffect(() => {
    const onChange = (e: Event) => setOn((e as CustomEvent<boolean>).detail === true)
    const onStorage = (e: StorageEvent) => {
      if (e.key === RX_LEVEL_LINE_KEY) setOn(rxLevelLineOn())
    }
    window.addEventListener(CHANGED_EVENT, onChange)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return [on, setRxLevelLine]
}
