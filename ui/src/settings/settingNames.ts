/** EVERY SETTING BY THE NAME ON ITS PAGE, for the search. An operator types what the page says, in the language it says
 * it in: the registry's words are English and none of them is a setting's own name.
 *
 * Most names are `settingPlaces.ts`'s, which the type makes complete for what "What I changed" counts. The rest are here:
 * what is the operator's by nature (`yours`), what is kept on this computer alone (looks, windows), and the names of
 * cards and services. `settingNames.test.ts` and SettingsPanel.names.test.tsx read every name off the pages, drawn and in
 * the source, and hold the two lists to them: a new setting without its name here fails there.
 */
import { t, type MessageKey } from '../i18n'
import { FEATURES } from '../features/registry'
import { JS8_SPEED_LIST } from '../js8Vocab'
import { SETTING_PLACES, type SettingName } from './settingPlaces'
import { nameOf } from './whatChanged'

const HERE: Record<string, readonly SettingName[]> = {
  'operator-radio': [
    'settings.station.callsign.label',
    'settings.station.grid.label',
    'settings.station.opName.label',
    'settings.station.fdOperator.label',
    'settings.station.opState.label',
    'settings.station.licenseClass.label',
    'settings.station.experience.label',
    'settings.station.frequency.label',
    'freq.channel.label',
    'freq.dial.label',
  ],
  'operator-radio--my-station-profiles': [
    'settings.stationProfiles.title',
  ],
  'rig-control': [
    'settings.rigControl.ptt.label',
    'settings.rigControl.catRts.label',
    'settings.rigControl.detect.label',
    'settings.rigControl.rigModel.label',
    'settings.rigControl.conn.label',
    'settings.rigControl.serialPort.label',
    'settings.rigControl.baud.label',
    'settings.rigControl.icomLan.host.label',
    'settings.rigControl.icomLan.user.label',
    'settings.rigControl.icomLan.password.label',
    'settings.rigControl.icomLan.port.label',
    'settings.rigControl.netAddr.label',
    'settings.rigControl.tci.host.label',
    'settings.rigControl.tci.port.label',
    'settings.rigControl.tci.find.label',
    'settings.rigControl.tci.trx.label',
    'settings.rigControl.tci.dialect.label',
    'settings.rigControl.tci.audio.label',
    'settings.rigControl.pttPort.label',
    'settings.rigControl.omnirig.label',
    'settings.rigControl.txAudio.label',
  ],
  'audio': [
    'settings.audio.input.label',
    'settings.audio.output.label',
    'settings.audio.spectrum.label',
    'settings.audio.rxLevel.label',
    'rxLine.label',
  ],
  'rig-advanced': [
    'settings.rigControl.civLog.label',
    'settings.rigControl.scopeRate.label',
    'settings.rigControl.advanced.title',
    'settings.rigControl.plainSsb.label',
    'settings.rigControl.sstvHoldData.label',
    'settings.rigControl.serialHandshake.label',
    'settings.rigControl.pttLineState.label',
    'settings.rigControl.icomNative.label',
    'settings.rigControl.flexAudio.label',
    'settings.rigControl.flexClient.label',
    'settings.rigControl.flexUnbenched.label',
    'settings.rigControl.flexIp.label',
    'settings.rigControl.civAddr.label',
    'settings.rigControl.aprsDataFm.label',
  ],
  'profiles': [
    'settings.profiles.list.label',
    'settings.profiles.save.label',
  ],
  'power': [
    'settings.rigControl.ratedWatts.label',
  ],
  'amplifier': [
    'settings.amplifier.host.label',
    'settings.amplifier.model.label',
    'settings.digital.stationPower.label',
    'settings.amplifier.port.label',
  ],
  'antenna-gain': [
    'settings.digital.stationPower.label',
  ],
  'rotator': [
    'settings.rotator.model.label',
    'settings.rotator.external.label',
    'settings.rotator.port.label',
  ],
  'digital-ft8-ft4--transmit-sequencing': [
    'settings.digital.transmit.title',
  ],
  'digital-ft8-ft4--auto-cq-caller-selection': [
    { name: 'Blocked callsigns' },
    'settings.digital.autoCq.title',
  ],
  'digital-ft8-ft4--logging-behavior': [
    'settings.digital.logging.title',
  ],
  'digital-ft8-ft4--decoder': [
    'settings.digital.decoder.title',
    'settings.digital.jtdx.advanced',
    'settings.digital.jtdx.cycles.label',
    'settings.digital.jtdx.sensitivity.label',
    'settings.digital.jtdx.rxSens.label',
    'settings.digital.jtdx.threads.label',
    'settings.digital.jtdx.candThin.label',
    'settings.digital.jtdx.wideDx.label',
    'settings.digital.jtdx.swl.label',
    'settings.digital.passband.low',
    'settings.digital.passband.high',
  ],
  'digital-ft8-ft4--station-housekeeping': [
    'settings.digital.housekeeping.title',
  ],
  'quick-reply-macros': [
    { name: 'QSO' },
    'settings.quickReply.chat.label',
    'settings.quickReply.band.label',
  ],
  'working-frequencies': [
    'settings.workingFrequencies.stock.label',
    'settings.workingFrequencies.overrides.label',
  ],
  'phone--mode': [
    'settings.phone.mode.title',
  ],
  'phone--microphone': [
    'settings.phone.mic.title',
  ],
  'cw--keyer': [
    'settings.cw.keyer.title',
  ],
  'cw--macros-f-key-profiles': [
    'settings.cw.macros.title',
    'settings.cw.macros.label',
    'settings.macroCount.label',
  ],
  'rtty': [
    'settings.macroCount.label',
  ],
  'rtty--keying': [
    'settings.rtty.keying.title',
  ],
  'rtty--signal': [
    'settings.rtty.signal.title',
  ],
  'rtty--auto-call': [
    'settings.rtty.autoCall.title',
  ],
  'psk': [
    'settings.macroCount.label',
  ],
  'psk--jtty': [
    'settings.jtty.title',
  ],
  'js8--speed-receiving': [
    'settings.js8.receiving.title',
  ],
  'js8--frequencies': [
    'settings.js8.freq.title',
    'settings.js8.freqs.label',
    'settings.js8.schedule.list.label',
  ],
  'js8--automatic-transmissions': [
    'settings.js8.automatic.title',
    'settings.js8.hbAckDeny.label',
    'settings.js8.autoreplyAllow.label',
    'settings.js8.autoreplyDeny.label',
  ],
  'js8--station-text': [
    'settings.js8.station.title',
    'settings.js8.info.label',
    'settings.js8.status.label',
    'settings.js8.groups.label',
  ],
  'js8--sending': [
    'settings.js8.sending.title',
  ],
  'js8--composing': [
    'settings.js8.compose.title',
    'settings.js8.saved.label',
  ],
  'js8--spotting-and-aprs-is': [
    'settings.js8.spotting.title',
    'settings.js8.spotNever.label',
  ],
  'js8--lists-and-marks': [
    'settings.js8.lists.title',
    'settings.js8.rxBlocklist.label',
    'settings.js8.highlightPrimary.label',
    'settings.js8.highlightSecondary.label',
  ],
  'js8--sounds': [
    'settings.js8.sound.cq',
    'settings.js8.sound.hb',
    'settings.js8.sound.ack',
    'settings.js8.sound.directed',
    'settings.js8.sound.inbox',
    'settings.js8.sound.callNew',
    'settings.js8.sound.callOld',
  ],
  'js8--colours-and-fonts': [
    'settings.js8.style.pane.rx',
    'settings.js8.style.color.rxBg',
    'settings.js8.style.color.tableBg',
    'settings.js8.style.color.composeBg',
    'settings.js8.style.color.rxFg',
    'settings.js8.style.color.txFg',
    'settings.js8.style.font.rx',
    'settings.js8.style.font.tx',
    'settings.js8.style.pane.lists',
    'settings.js8.style.color.tableFg',
    'settings.js8.style.color.composeFg',
    'settings.js8.style.color.tableSelected',
    'settings.js8.style.color.directed',
    'settings.js8.style.color.cq',
    'settings.js8.style.color.primary',
    'settings.js8.style.color.secondary',
    'settings.js8.style.font.table',
    'settings.js8.style.font.compose',
    'settings.js8.style.pane.compose',
  ],
  'js8--js8call-api': [
    'settings.js8.api.title',
  ],
  'sstv--receiving': [
    'settings.sstv.receiving.title',
  ],
  'sstv--transmitting': [
    'settings.sstv.transmitting.title',
  ],
  'aprs--over-the-air': [
    'settings.aprs.rf.title',
  ],
  'aprs--aprs-is-internet-feed': [
    'settings.aprs.is.title',
    'settings.aprs.is.watchCalls.label',
  ],
  'contest-pick': [
    'settings.contestPick.event.label',
    'settings.contestPick.role.label',
    'settings.fieldDay.mode.label',
    'settings.contestPick.contest.label',
  ],
  'field-day': [
    'settings.fieldDay.category.label',
    'settings.fieldDay.class.label',
    'settings.fieldDay.section.label',
    'settings.fieldDay.power.label',
  ],
  'contest-category': [
    'settings.contestCategory.journal.label',
    'settings.contestPick.entryClass.label',
    'settings.contestPick.band.label',
    'settings.contestPick.transmitter.label',
    'settings.contestPick.overlay.label',
    'settings.contestPick.soapbox.label',
    'settings.contestPick.category.label',
    'settings.contestPick.power.label',
    'settings.contestPick.assisted.label',
    'settings.contestPick.station.label',
    'settings.contestCategory.unassisted.label',
    'settings.contestPick.email.label',
    'settings.contestPick.club.label',
    'settings.contestPick.operators.label',
    'settings.contestPick.address.label',
    'settings.contestPick.address.city',
    'settings.contestPick.address.state',
    'settings.contestPick.address.postalCode',
    'settings.contestPick.address.country',
  ],
  'scp-call-history': [
    'settings.contestAids.history.label',
  ],
  'contest-keys': [
    'settings.contestKeys.rtty.steps.label',
    'settings.contestKeys.phone.steps.label',
  ],
  'field-day-identity': [
    'settings.fdWho.call.label',
    'settings.fdWho.position.label',
    'settings.fdWho.operator.label',
  ],
  'field-day-club': [
    'settings.fdClub.eventName.label',
    'settings.fdClub.join.label',
    'settings.fdBoard.url.label',
  ],
  'logbook-display': [
    'settings.workspace.callCardHover.label',
  ],
  'log-line': [
    'settings.logLine.qsyWipe.label',
  ],
  'log-copy': [
    'settings.logCopy.label',
    'settings.logCopy.folder',
  ],
  'iota-list': [
    'settings.iotaList.label',
  ],
  'data-folder': [
    'settings.dataFolder.current.label',
    'settings.dataFolder.path.label',
  ],
  'confirmations--lotw': [
    { name: 'LoTW' },
    'settings.confirmations.lotw.username.label',
    'settings.confirmations.lotw.password.label',
    'settings.confirmations.lotw.sync.label',
    'settings.confirmations.lotw.stationLocation.label',
    'settings.confirmations.lotw.tqslPath.label',
  ],
  'confirmations--eqsl': [
    { name: 'eQSL' },
    'settings.confirmations.eqsl.username.label',
    'settings.confirmations.eqsl.qthNickname.label',
    'settings.confirmations.eqsl.password.label',
    'settings.confirmations.eqsl.sync.label',
  ],
  'confirmations--qrz': [
    { name: 'QRZ' },
    'settings.stationProfiles.qrzKey',
    'settings.confirmations.qrz.sync.label',
  ],
  'confirmations--clublog': [
    { name: 'ClubLog' },
    'settings.confirmations.clublog.email.label',
    'settings.confirmations.clublog.callsign.label',
    'settings.confirmations.clublog.password.label',
    'settings.confirmations.clublog.apiKey.label',
  ],
  'confirmations--hrdlog': [
    { name: 'HRDLog' },
    'settings.confirmations.hrdlog.code.label',
  ],
  'confirmations--world-radio-league': [
    { name: 'World Radio League' },
    'settings.confirmations.wrl.key.label',
    'settings.confirmations.wrl.export.label',
  ],
  'confirmations--repeaterbook': [
    { name: 'RepeaterBook' },
    'settings.confirmations.repeaterbook.token.label',
  ],
  'confirmations--cloudlog-wavelog': [
    { name: 'Cloudlog / Wavelog' },
    'settings.confirmations.cloudlog.url.label',
    'settings.confirmations.cloudlog.stationId.label',
    'settings.confirmations.cloudlog.apiKey.label',
  ],
  'callbook--qrz': [
    { name: 'QRZ' },
    'settings.confirmations.qrz.username.label',
    'settings.confirmations.qrz.password.label',
  ],
  'callbook--hamqth': [
    { name: 'HamQTH' },
    'settings.confirmations.hamqth.username.label',
    'settings.confirmations.hamqth.password.label',
  ],
  'callbook--callbook-cache': [
    'settings.confirmations.callbookCache.title',
    'settings.confirmations.callbookCache.refresh.label',
    'settings.confirmations.callbookCache.clear.label',
  ],
  'spot-sources': [
    'settings.integrations.clusterNodes.label',
  ],
  'alerts': [
    'settings.alerts.watchlist.label',
  ],
  'open-spotting-network': [
    'osn.settings.takePart.label',
    'osn.settings.showScores.label',
    'osn.settings.heard.label',
    'osn.settings.notices.label',
    'osn.settings.status.label',
    'osn.settings.outbox.label',
    'osn.settings.heard.counts.label',
    'osn.settings.station.label',
  ],
  'wsjtx-udp': [
    { name: 'WSJT-X' },
  ],
  'n3fjp': [
    'settings.n3fjp.test.label',
  ],
  'remote-access': [
    'remote.lan.switch',
    'settings.connectStation.label',
  ],
  'workspace': [
    'settings.workspace.looks.label',
    'settings.workspace.layout.label',
    'settings.workspace.language.label',
    'settings.workspace.textSize.label',
    'settings.workspace.localClock.label',
    'settings.workspace.scale.label',
    'settings.workspace.scale.cap.label',
    'settings.workspace.scale.shrink.label',
    'settings.workspace.scale.fit.label',
    'settings.workspace.density.label',
    'settings.workspace.txMeters.label',
    'settings.workspace.panes.label',
  ],
  'highlighting': [
    'signals.list.classic.label',
  ],
  'waterfall-scopes': [
    'settings.waterfallScopes.shared.label',
    'settings.waterfallScopes.ft.label',
  ],
  'map-globe': [
    'settings.streetMaps.label',
    'settings.workspace.logbookGlobe.label',
  ],
  'features': [
    'settings.features.profile.label',
  ],
  'windows': [
    'settings.windows.reopen.label',
  ],
  'configurations': [
    'settings.transmit.backup.label',
    'settings.configurations.reset.label',
  ],
  'fault-logs': [
    'report.item.logRecent',
    'settings.integrations.catTrace.label',
  ],
  'radio-routing': [
    'settings.radios.routing.title',
    'settings.routing.default.label',
    'settings.routing.test.label',
  ],
  'scope-source': [
    'settings.scopeSource.host.label',
    'settings.scopeSource.port.label',
  ],
  'tci-share': [
    'settings.transmit.tciServer.programs.label',
  ],
  'connect-web': [
    'settings.connectWeb.url.label',
  ],
  'contest-station': [
    'settings.contestStation.power.label',
    'settings.contestStation.county.label',
    'settings.contestStation.state.label',
    'settings.contestStation.check.label',
    'settings.contestStation.cqZone.label',
    'settings.contestStation.ituZone.label',
  ],
  'transmit-limits': [
    'settings.transmit.swrStop.threshold',
  ],
  'other-logs': [
    'settings.transmit.freedv.peer.label',
  ],
  'hrd-logging': [
    { name: 'HRD Logbook' },
  ],
  'theme': [
    'settings.workspace.theme.label',
    'settings.workspace.contrast.label',
    'settings.workspace.night.label',
    'settings.workspace.field.label',
  ],
  'performance': [
    'settings.performance.motion.label',
    'settings.performance.graphicsCard.label',
  ],
  'contest-rules-updates': [
    'settings.fdRules.auto.label',
  ],
  'shared-log': [
    'settings.sharedLog.join.address',
    'settings.sharedLog.join.code',
  ],
}

const CONTINENTS: readonly (readonly [string, MessageKey])[] = [
  ['NA', 'hideCountries.continent.na'],
  ['SA', 'hideCountries.continent.sa'],
  ['EU', 'hideCountries.continent.eu'],
  ['AF', 'hideCountries.continent.af'],
  ['AS', 'hideCountries.continent.as'],
  ['OC', 'hideCountries.continent.oc'],
]
const BEEPS: readonly MessageKey[] = [
  'settings.alerts.myCall.label',
  'settings.alerts.newAlerts.label',
  'settings.alerts.cq.label',
  'settings.alerts.potaNewActivation.label',
]
const TONES: readonly MessageKey[] = [
  ...BEEPS,
  'settings.accessibility.txRxEarcon.label',
  'settings.accessibility.decodeTick.label',
  'settings.accessibility.cwTurnSound.label',
  'settings.accessibility.logPromptSound.label',
]

export interface NamedSetting {
  /** A registry section or group, or a service's line. */
  at: string
  /** Its name on its page, in the operator's language. */
  name: string
}

const words = (name: SettingName) => nameOf({ name })

/** Every name with its place, in the operator's language; each name once in a place. */
export function settingNames(): NamedSetting[] {
  const all: NamedSetting[] = [
    ...Object.values(SETTING_PLACES).flatMap((p) => (typeof p === 'string' ? [] : [{ at: p.at, name: nameOf(p) }])),
    ...Object.entries(HERE).flatMap(([at, names]) => names.map((n) => ({ at, name: words(n) }))),
    ...JS8_SPEED_LIST.map((s) => ({ at: 'js8--speed-receiving', name: s.label })),
    ...CONTINENTS.map(([code, k]) => ({ at: 'alerts', name: `${words(k)} (${code})` })),
    ...BEEPS.map((k) => ({ at: 'alert-sounds', name: t('settings.sounds.beep.label', { sound: words(k) }) })),
    ...TONES.map((k) => ({ at: 'alert-sounds', name: t('settings.sounds.tone.label', { sound: words(k) }) })),
    // The profile's own name follows it on the page.
    { at: 'contest-keys', name: t('settings.contestKeys.cw.steps.label', { profile: '' }).trim() },
    ...FEATURES.filter((f) => !f.hidden).map((f) => ({ at: 'features', name: f.label })),
  ]
  const seen = new Set<string>()
  return all.filter((s) => {
    const id = `${s.at} ${s.name}`
    return seen.has(id) ? false : (seen.add(id), true)
  })
}

/** Two names an operator would call the same: case, accents and marks aside, in any script. */
export const sameName = (a: string, b: string) => fold(a) === fold(b)
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()

export interface NameHit extends NamedSetting {
  /** The whole name was typed. */
  exact: boolean
}

/** The settings whose name is `query`, all of them, then those whose name holds every word of it: at most `limit` of these. */
export function searchNames(query: string, limit = 6): NameHit[] {
  const q = fold(query)
  if (!q) return []
  const asked = q.split(' ')
  // One letter is in every name; one Chinese or Japanese character is already a word.
  const enough = q.length >= 2 || /[\u3040-\u30ff\u3400-\u9fff]/.test(q)
  const exact: NameHit[] = []
  const near: { hit: NameHit; rank: number }[] = []
  for (const s of settingNames()) {
    const name = fold(s.name)
    if (name === q) exact.push({ ...s, exact: true })
    else if (enough && asked.every((w) => name.includes(w)))
      near.push({ hit: { ...s, exact: false }, rank: name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2 })
  }
  return [...exact, ...near.sort((a, b) => a.rank - b.rank).slice(0, limit).map((n) => n.hit)]
}
