/** HOW EACH SETTING IS SAVED. Four ways, and the page says which as it happens:
 *
 *   at once   a switch, a list, a slider when it is let go
 *   on leaving a typed box: Enter, or leaving the box
 *   Apply     things that only work together: the radio's connection and its sound devices, the rotator, the
 *             amplifier, a login, another program's address. They wait, and nothing of them is sent, until
 *             their group's Apply.
 *   Save      the transmit safety values: their own Save, never a scroll, a held key or leaving the page
 *
 * Only the last two are listed here. The first two are told apart by the control itself (`useSaving.ts`), so a
 * new setting saves at once, or on leaving its box, without being named anywhere. A new setting that belongs
 * with a radio's port, a sound card or a login, or that guards a transmission, MUST be added here;
 * `howSaves.test.ts` holds the lists against the station's own (the fields it keeps from another computer).
 */
import type { MessageKey } from '../i18n'
import type { Settings } from '../types'
import type { SettingsTabId } from './registry'

export type SettingKey = keyof Settings
export type ApplyGroup =
  | 'radio' | 'rotator' | 'amplifier'
  | 'lotw' | 'eqsl' | 'qrz' | 'clublog' | 'cloudlog' | 'hamqth'
  | 'programs' | 'js8Api' | 'aprsIs' | 'address' | 'club' | 'osn'

interface Group {
  tab: SettingsTabId
  /** What the bar calls the group: a catalogue entry, or a service's own name. */
  title: MessageKey | { name: string }
  /** What may hear of it: said beside "Not applied yet". */
  reaches: 'radio' | 'other'
  /** Its settings, each with its name on the page. `null`: moves with another one and is never named. */
  keys: Partial<Record<SettingKey, MessageKey | null>>
}

export const APPLY_GROUPS: Record<ApplyGroup, Group> = {
  radio: {
    tab: 'radio',
    title: 'settings.saving.group.radio',
    reaches: 'radio',
    keys: {
      rigModel: 'settings.rigControl.rigModel.label',
      rigModelName: null,
      rigConn: 'settings.rigControl.conn.label',
      serialPort: 'settings.rigControl.serialPort.label',
      baud: 'settings.rigControl.baud.label',
      pttMethod: 'settings.rigControl.ptt.label',
      pttSerialPort: 'settings.rigControl.pttPort.label',
      catRtsKeysPtt: 'settings.rigControl.catRts.label',
      rigAddr: 'settings.rigControl.netAddr.label',
      omnirigSlot: 'settings.rigControl.omnirig.label',
      icomNativeCat: 'settings.rigControl.icomNative.label',
      civAddr: 'settings.rigControl.civAddr.label',
      icomDataMode: null,
      icomLanHost: 'settings.rigControl.icomLan.host.label',
      icomLanUser: 'settings.rigControl.icomLan.user.label',
      icomLanPort: 'settings.rigControl.icomLan.port.label',
      tciHost: 'settings.rigControl.tci.host.label',
      tciPort: 'settings.rigControl.tci.port.label',
      tciTrx: 'settings.rigControl.tci.trx.label',
      tciDialect: 'settings.rigControl.tci.dialect.label',
      tciAudio: 'settings.rigControl.tci.audio.label',
      catSerialHandshake: 'settings.rigControl.serialHandshake.label',
      catPttLineState: 'settings.rigControl.pttLineState.label',
      dataModesPlainSsb: 'settings.rigControl.plainSsb.label',
      sstvHoldDataSubmode: 'settings.rigControl.sstvHoldData.label',
      aprsDataFm: 'settings.rigControl.aprsDataFm.label',
      flexRadioIp: 'settings.rigControl.flexIp.label',
      flexNativeAudio: 'settings.rigControl.flexAudio.label',
      flexNativeCat: 'settings.rigControl.flexClient.label',
      flexNativeUnbenched: 'settings.rigControl.flexUnbenched.label',
      sdrconnectHost: 'settings.scopeSource.host.label',
      sdrconnectPort: 'settings.scopeSource.port.label',
      // Its sound, picked and applied with it: on a one-cable interface they are the same cable.
      audioIn: 'settings.audio.input.label',
      audioOut: 'settings.audio.output.label',
      txCardModels: null,
      txAudioSource: 'settings.rigControl.txAudio.label',
    },
  },
  rotator: {
    tab: 'antenna',
    title: 'settings.saving.group.rotator',
    reaches: 'other',
    keys: {
      rotatorModel: 'settings.rotator.model.label',
      rotatorPort: 'settings.rotator.port.label',
      rotatorBaud: 'settings.rotator.port.label',
      rotatorHost: 'settings.rotator.external.label',
    },
  },
  amplifier: {
    tab: 'power',
    title: 'settings.saving.group.amplifier',
    reaches: 'other',
    keys: { ampModel: 'settings.amplifier.model.label', ampPort: 'settings.saving.ampPort' },
  },
  lotw: {
    tab: 'uploads',
    title: { name: 'LoTW' },
    reaches: 'other',
    keys: {
      lotwUsername: 'settings.confirmations.lotw.username.label',
      lotwStationLocation: 'settings.confirmations.lotw.stationLocation.label',
      tqslPath: 'settings.confirmations.lotw.tqslPath.label',
    },
  },
  eqsl: {
    tab: 'uploads',
    title: { name: 'eQSL' },
    reaches: 'other',
    keys: {
      eqslUsername: 'settings.confirmations.eqsl.username.label',
      eqslQthNickname: 'settings.confirmations.eqsl.qthNickname.label',
    },
  },
  qrz: {
    tab: 'uploads',
    title: { name: 'QRZ' },
    reaches: 'other',
    keys: { qrzUsername: 'settings.confirmations.qrz.username.label' },
  },
  clublog: {
    tab: 'uploads',
    title: { name: 'ClubLog' },
    reaches: 'other',
    keys: {
      clublogEmail: 'settings.confirmations.clublog.email.label',
      clublogCallsign: 'settings.confirmations.clublog.callsign.label',
      clublogApiKey: 'settings.confirmations.clublog.apiKey.label',
    },
  },
  cloudlog: {
    tab: 'uploads',
    title: { name: 'Cloudlog / Wavelog' },
    reaches: 'other',
    keys: {
      cloudlogUrl: 'settings.confirmations.cloudlog.url.label',
      cloudlogStationId: 'settings.confirmations.cloudlog.stationId.label',
    },
  },
  hamqth: {
    tab: 'uploads',
    title: { name: 'HamQTH' },
    reaches: 'other',
    keys: { hamqthUsername: 'settings.confirmations.hamqth.username.label' },
  },
  programs: {
    tab: 'programs',
    title: 'settings.saving.group.programs',
    reaches: 'other',
    keys: {
      wsjtxUdpAddr: 'settings.integrations.udpAddr.label',
      companionAddr: 'settings.integrations.companionAddr.label',
      hrdUdpAddr: 'settings.integrations.hrdAddr.label',
      dxkeeperHost: 'settings.dxkeeper.host.label',
      dxkeeperBasePort: null,
      n3fjpHost: 'settings.n3fjp.host.label',
      n3fjpPort: 'settings.n3fjp.port.label',
      n1mmAddr: 'settings.n1mm.addr.label',
      adifTcpHost: 'settings.adifTcp.host.label',
      adifTcpPort: 'settings.adifTcp.port.label',
      rigctldPort: 'settings.rigControl.rigctldPort.label',
      catBrokerPort: 'settings.rigControl.sharingPort.label',
      tciServerPort: 'settings.transmit.tciServer.port.label',
      freedvLogPort: 'settings.transmit.freedv.logPort.label',
      freedvHeardPort: null,
      logIntakePeer: 'settings.transmit.freedv.peer.label',
    },
  },
  // What a station sends to the network, and its answer to each question about it: turning one switch on offers the
  // next already on, so nothing goes out until the whole of it has been looked at. Turned OFF, each acts at once, with
  // no Apply (`osnOff` in SettingsPanel.tsx).
  osn: { tab: 'spots', title: { name: 'Open Spotting Network' }, reaches: 'other', keys: { osn: null } },
  js8Api: {
    tab: 'js8',
    title: 'settings.saving.group.js8Api',
    reaches: 'other',
    keys: { js8ApiTcpPort: 'settings.js8.api.tcpPort.label', js8ApiUdpPort: 'settings.js8.api.udpPort.label' },
  },
  aprsIs: {
    tab: 'aprs',
    title: { name: 'APRS-IS' },
    reaches: 'other',
    keys: { aprsIsHost: 'settings.aprs.is.host.label', aprsIsPort: 'settings.aprs.is.port.label' },
  },
  address: {
    tab: 'contesting',
    title: 'settings.contestPick.address.label',
    reaches: 'other',
    keys: {
      contestAddress: 'settings.contestPick.address.label',
      contestAddressCity: 'settings.contestPick.address.city',
      contestAddressState: 'settings.contestPick.address.state',
      contestAddressPostalcode: 'settings.contestPick.address.postalCode',
      contestAddressCountry: 'settings.contestPick.address.country',
    },
  },
  club: {
    tab: 'contesting',
    title: 'settings.saving.group.club',
    reaches: 'other',
    keys: { fdHostPort: 'settings.fdClub.hostPort.label', fdScoreboardPort: 'settings.fdBoard.port.label' },
  },
}

/** The radio's sound: applied on its own, there is nothing to ask the radio. */
export const SOUND_KEYS: readonly SettingKey[] = ['audioIn', 'audioOut', 'txCardModels', 'txAudioSource']

/** What SET needs beside the secret it stores, by the group the login waits in: the boxes that may not be empty. */
export const LOGIN_NAMES = {
  lotw: ['lotwUsername'],
  eqsl: ['eqslUsername'],
  qrz: ['qrzUsername'],
  clublog: ['clublogEmail'],
  cloudlog: ['cloudlogUrl'],
  hamqth: ['hamqthUsername'],
  radio: ['icomLanHost', 'icomLanUser'],
} as const satisfies Partial<Record<ApplyGroup, readonly SettingKey[]>>
export type LoginGroup = keyof typeof LOGIN_NAMES

/** Of what waits with a radio's connection, its Icom network login: read only by a radio on that connection. */
export const ICOM_LAN_LOGIN: readonly string[] = ['icomLanHost', 'icomLanUser', 'icomLanPort']

/** The transmit safety values, each saved by its own Save and no other way. The transmit safety SWITCHES are not
 *  here: a switch has no half-typed value, so it saves at once like any other, and only as its key is let go. The
 *  licence class is: a list walked with the arrow keys passes through every class on the way. */
export const SAFETY: Partial<Record<SettingKey, MessageKey | null>> = {
  licenseClass: 'settings.station.licenseClass.label',
  maxPowerPhone: 'settings.saving.maxPowerPhone',
  maxPowerCw: 'settings.saving.maxPowerCw',
  maxPowerDigital: 'settings.saving.maxPowerDigital',
  swrStopThreshold: 'settings.transmit.swrStop.threshold',
  tuneTimeoutSecs: 'settings.transmit.tuneTimeout.label',
  txWatchdogMin: 'settings.transmit.txWatchdog.label',
  js8IdleWatchdogMin: 'settings.js8.idleWatchdogMin.label',
}

/** Moved in the radio as the slider moves, through their own commands: no save of the settings follows. */
export const LIVE: readonly SettingKey[] = ['txLevel', 'rxGain']

/** Never shown, waiting or saved: only their names are. */
export const SECRET: readonly SettingKey[] = ['clublogApiKey']

const GROUP_OF = new Map<string, ApplyGroup>(
  (Object.keys(APPLY_GROUPS) as ApplyGroup[]).flatMap((g) => Object.keys(APPLY_GROUPS[g].keys).map((k) => [k, g] as const)),
)

/** The group whose Apply a setting waits for, or null. */
export const groupOf = (key: string): ApplyGroup | null => GROUP_OF.get(key) ?? null
export const isSafety = (key: string): boolean => key in SAFETY
/** Whether a changed setting is held until the operator says so (Apply, or its own Save). */
export const waits = (key: string): boolean => isSafety(key) || GROUP_OF.has(key)

/** Where a transmit safety value stands that is not on Power and safety. */
const SAFETY_PAGE: Partial<Record<string, SettingsTabId>> = { licenseClass: 'station', js8IdleWatchdogMin: 'js8' }

/** How many of the waiting settings stand on each page. A setting that moves with another one is not counted. */
export function waitingByPage(keys: readonly string[]): Partial<Record<SettingsTabId, number>> {
  const n: Partial<Record<SettingsTabId, number>> = {}
  for (const key of keys) {
    if (labelKeyOf(key) === null) continue
    const g = groupOf(key)
    const page = g ? APPLY_GROUPS[g].tab : (SAFETY_PAGE[key] ?? 'power')
    n[page] = (n[page] ?? 0) + 1
  }
  return n
}

/** A waiting setting's name on the page, where the catalogue has it. */
export function labelKeyOf(key: string): MessageKey | null {
  const g = groupOf(key)
  return (g ? APPLY_GROUPS[g].keys[key as SettingKey] : SAFETY[key as SettingKey]) ?? null
}

/** `form` with every changed setting NOT in `keys` as it is saved: what a save of `keys` alone writes. */
export function onlyThese(form: Settings, saved: Settings, changed: readonly string[], keys: readonly string[]): Settings {
  const next = { ...form } as unknown as Record<string, unknown>
  const was = saved as unknown as Record<string, unknown>
  for (const key of changed) {
    if (keys.includes(key)) continue
    if (key in was) next[key] = was[key]
    else delete next[key]
  }
  return next as unknown as Settings
}
