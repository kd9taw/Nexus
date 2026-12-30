// RADEV2'S CHANNELS ON THE SCREEN: the buttons of its panel (FreedvNativePane) and the rows of Phone's band menu
// (BandMenu), from the station's one list (`FreedvNative.channels`). A press on either is the same tune.
import type { FreedvNative } from '../types'
import type { BandMenuChannel } from '../components/BandMenu'
import { t } from '../i18n'

type Channel = FreedvNative['channels'][number]

/** A channel is the dial's own within this: half the dial's 10 Hz digit would miss a signal just centred. */
const ON_CHANNEL_HZ = 200
export const onChannel = (c: Channel, dialMhz: number) => Math.abs(c.mhz - dialMhz) * 1e6 <= ON_CHANNEL_HZ

/** "14.236", and "5.4035" where the fourth place says something. */
export const channelMhz = (c: Channel) => c.mhz.toFixed(4).replace(/0$/, '')

/** What a press does, or why there is none. */
export function channelTitle(c: Channel): string {
  if (c.locked === 'license') return t('phone.freedvNative.channel.licence')
  if (c.locked) return t('phone.freedvNative.channel.country')
  const tune = t('phone.freedvNative.channel.title', { mhz: channelMhz(c) })
  return c.check ? `${tune}\n${t('phone.freedvNative.channel.check')}` : tune
}

/** The band menu's rows under `band`. */
export function bandMenuChannels(n: FreedvNative, band: string, dialMhz: number, canTune: boolean, onTune: (mhz: number) => void): BandMenuChannel[] {
  return n.channels
    .filter((c) => c.band === band)
    .map((c) => ({
      label: (c.locked ? '🔒 ' : '') + channelMhz(c),
      words: c.locked === 'license' ? t('bandPicker.channel.license') : c.locked ? t('bandPicker.channel.country') : c.check ? t('bandPicker.channel.check') : undefined,
      title: channelTitle(c),
      ticked: onChannel(c, dialMhz),
      disabled: c.locked != null || !canTune,
      onPick: () => onTune(c.mhz),
    }))
}
