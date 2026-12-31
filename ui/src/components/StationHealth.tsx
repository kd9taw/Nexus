// The station's checks (settings/stationHealth.ts), worked out once while Settings is open, for the front page and for the
// lights in the list of pages: two readings of the same thing could disagree on the same screen.
//
// ⛔ It asks nothing of the radio, a sound device or a service (settings/useStationReads.ts).
import { createContext, type ReactNode } from 'react'
import type { CredStatus, RadioStatus, Settings } from '../types'
import { stationHealth, type Read, type StationHealth } from '../settings/stationHealth'
import { useStationReads } from '../settings/useStationReads'
import { licenseClassName } from './SettingsStation'

export const StationHealthContext = createContext<StationHealth | null>(null)

interface Props {
  /** The settings as saved, never the form's unsaved ones. */
  saved: Settings | null
  radio: RadioStatus | undefined
  creds: Read<CredStatus[]> | null
  deviceName: (device: string) => string
  children: ReactNode
}

export function StationHealthProvider({ saved, radio, creds, deviceName, children }: Props) {
  const reads = useStationReads(radio)
  const health = stationHealth({
    ...reads,
    saved,
    radio,
    creds,
    deviceName,
    // Its name without what the list explains after it.
    licenceName: (value) => licenseClassName(value).split(' — ')[0],
  })
  return <StationHealthContext.Provider value={health}>{children}</StationHealthContext.Provider>
}
