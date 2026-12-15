// The receive filter's width between the − and the +, on Phone and CW: the number, which can be typed (`HzEntry`) and
// which the mouse wheel steps, up for wider (#674). What a step or a typed width does is `useFilterWidth`'s.
import { useRef } from 'react'
import { t } from '../i18n'
import type { PassbandLimits } from '../spectrum/markers'
import type { FilterWidth } from '../useFilterWidth'
import { HzEntry } from './HzEntry'
import { useWheelNotches } from './WheelRange'

interface Props {
  hz: number | null
  text: string
  drawnInKhz?: boolean
  limits: PassbandLimits
  width: FilterWidth
  disabled: boolean
  describedBy?: string
  /** Why the width cannot be set, in place of how to set it. */
  deadTitle?: string
}

export function FilterWidthEntry({ hz, text, drawnInKhz, limits, width, disabled, describedBy, deadTitle }: Props) {
  const ref = useRef<HTMLSpanElement>(null)
  useWheelNotches(ref, true, {
    // Not while a width is being typed: the box would hold one number and the radio another.
    open: () => !disabled && ref.current?.querySelector('input') == null,
    onNotches: width.wheel,
  })
  return (
    <span ref={ref} className="ph-filter-val mono">
      <HzEntry
        hz={hz}
        text={text}
        minHz={limits.minHz}
        maxHz={limits.maxHz}
        onCommit={width.set}
        disabled={disabled}
        drawnInKhz={drawnInKhz}
        label={t('cockpit.filterWidth.entry.aria')}
        openLabel={t('cockpit.filterWidth.entry.open', { value: text })}
        title={(disabled ? deadTitle : undefined) ?? t('cockpit.filterWidth.entry.title')}
        describedBy={describedBy}
      />
    </span>
  )
}
