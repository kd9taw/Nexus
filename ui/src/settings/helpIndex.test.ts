// The help behind the "?" (components/SettingsHelp.tsx): the search's list of it is the source's own, and the texts that
// must never be behind a "?" are not.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EN } from '../i18n/en'
import { HELP_INDEX } from './helpIndex'
import { chosenAndShut, scanHelp } from './helpIndex.testkit'
import { resolveTarget } from './registry'
import { searchHelp } from './helpSearch'

/**
 * ALWAYS ON THE PAGE. Warnings about transmitting, what Nexus transmits by itself, what could harm a radio, an
 * amplifier or an antenna, what loses data, what is published or sent to whom, and who else may use the station.
 * Adding to this list is free; taking a line off it is the operator's decision.
 */
const ALWAYS_OPEN: readonly string[] = [
  // Whom Nexus answers by itself.
  'settings.js8.autoreplyAllow.hint',
  'settings.js8.txOffsetWhileSending.hint',
  'settings.cw.keyer.hint',
  'settings.rtty.backend.hint',
  'settings.rtty.afskSideband.radioHint',
  'settings.transmit.tciServer.hint.on',
  'settings.transmit.tciServer.hint.off',
  'settings.beacons.txPercent.hint',
  'settings.beacons.txPercent.hint.roundRobin',
  'settings.beacons.rrSlot.hint',
  'settings.beacons.rrSlots.hint',
  'settings.beacons.rrSlots.hint.degenerate',
  'settings.integrations.freedvList.hint',
  'settings.confirmations.lotw.autoUpload.hint',
  'settings.confirmations.cloudlog.note',
  'settings.confirmations.eqsl.upload.hint',
  'settings.confirmations.qrz.upload.hint',
  'settings.confirmations.clublog.upload.hint',
  'settings.confirmations.hrdlog.upload.hint',
  'settings.confirmations.wrl.upload.hint',
  'settings.confirmations.cloudlog.upload.hint',
  'settings.js8.api.hint',
  'settings.js8.sound.device.hint',
  // An alert sound that an open microphone or VOX puts on the air.
  'settings.sounds.onAir',
  'settings.sounds.ownOnAir',
  'settings.launchAtLogin.hint',
  'settings.dataFolder.note',
  'settings.dataFolder.restart',
  'settings.transmit.backup.hint',
  'settings.configurations.reset.hint',
  'settings.connectWeb.exposes',
  'settings.aprs.comment.hint',
  'settings.aprs.is.uplink.hint.call',
  'settings.aprs.is.uplink.hint.noCall',
  'settings.contestStation.power.hint',
  'settings.contestPick.email.hint',
  'settings.contestPick.address.hint',
  'settings.contestKeys.hint',
  'settings.fdWho.call.hint',
  'settings.fdClub.host.hint',
  'settings.fdBoard.hint',
  'settings.fdRules.auto.hint',
  'settings.cw.keyer.flexCatStop',
  'settings.cw.idAfter73.hint',
  'settings.performance.graphicsCard.hint',
  'settings.js8.hbIntervalMin.hint',
  'settings.js8.cqIntervalMin.hint',
  'settings.js8.hbAck.hint',
  'settings.js8.autoreply.hint',
  'settings.js8.autoreplyConfirmation.hint',
  'settings.js8.relay.hint',
  'settings.js8.idleWatchdogMin.hint',
  'settings.js8.holdPtt.hint',
  'settings.js8.txDelay.hint',
  'settings.js8.spotAprs.hint',
  'settings.js8.aprsRelay.hint',
  'settings.js8.spotNever.hint',
  'settings.rtty.autoListen.hint',
  'settings.rtty.autoRepeats.hint',
  'settings.logCopy.hint',
  'settings.dataFolder.snapshots.hint',
  'settings.confirmations.callbookCache.clear.hint',
  'settings.routing.policy.hint',
  'settings.rigControl.ptt.noCatPtt',
  'settings.rigControl.catRts.hint',
  'settings.rigControl.icomLan.hint',
  'settings.rigControl.icomLan.password.saved',
  'settings.rigControl.icomLan.password.none',
  'settings.rigControl.icomLan.password.hint',
  'settings.rigControl.tci.hint',
  'settings.rigControl.tci.host.hint',
  'settings.rigControl.ratedWatts.hint',
  'settings.rigControl.splitDetect.hint',
  'settings.rigControl.plainSsb.hint',
  'settings.rigControl.sstvHoldData.hint',
  'settings.rigControl.aprsDataFm.hint',
  'settings.rigControl.aprsDataFm.hintIcom',
  'settings.rigControl.flexAudio.hint',
  'settings.rigControl.flexClient.hint',
  'settings.rigControl.flexUnbenched.hint',
  'settings.rigControl.serialHandshake.hint',
  'settings.rigControl.pttLineState.hint',
  'settings.audio.txPower.hint',
  'settings.audio.pcMic.hint',
  'settings.audio.pcMic.device.hint',
  'settings.audio.pcMic.radioInput',
  'settings.audio.pcMic.gain.hint',
  'settings.headphoneMonitor.device.hint',
  'settings.headphoneMonitor.device.linuxHint',
  'settings.scopeSource.rfSafety',
  'settings.digital.tunePower.hint',
  'settings.power.keepSet.hint',
  'settings.power.keepSet.amplifier',
  'settings.digital.promptToLog.hint',
  'settings.digital.beacon.hint',
  'settings.integrations.wsjtxUdpAccept.hint',
  'settings.integrations.pskreporter.hint',
  'settings.remoteStream.hint',
  'settings.remoteStream.display',
  'settings.rotator.postPass.hint',
  'settings.rotator.flip.hint',
  'settings.amplifier.follow.hint',
  'settings.amplifier.txDelay.hint',
  'settings.transmit.powerCaps.hint',
  'settings.transmit.swrStop.unverified',
  'settings.transmit.swrStop.noMeterStream',
  'settings.transmit.swrStop.hint',
  'settings.transmit.tuneTimeout.hint',
  'settings.transmit.parsecStop.hint',
  'settings.transmit.foreignPtt.hint',
  'settings.transmit.freedv.lan.hint',
  'settings.transmit.freedv.peer.hint',
  'settings.satelliteDoppler.vfoMap.hint',
  'settings.dxkeeper.uploads.hint',
  'settings.confirmations.lotw.adifLocation.hint',
  'settings.confirmations.cloudlog.url.plainHttp',
  'settings.sstv.txPower.hint',
  'settings.sstv.fskId.hint',
  'settings.sstv.callsignNote',
  'settings.station.licenseClass.hint',
  'settings.msk144.hint',
  'settings.beacons.power.hint',
  'settings.beacons.hint',
  'settings.transmit.tciServer.tx.hint',
  'settings.transmit.tciServer.tx.slotTimed',
  'osn.intro',
  'osn.settings.heard.short',
  'osn.settings.heard.needsTakePart',
  'osn.settings.figures.needsSwitch',
  'osn.settings.figures.on',
  'osn.settings.figures.off',
  'osn.settings.takePart.hint',
  'osn.settings.showScores.hint',
  'osn.settings.figures.hint',
  'osn.settings.heard.hint',
  'osn.settings.counts',
  'osn.settings.marker',
  'osn.settings.limit',
  'osn.settings.sentCount.remote',
  'osn.settings.sentCount',
  'osn.settings.outbox.hint.remote',
  'osn.settings.outbox.hint',
  'osn.settings.outbox.masked',
  'osn.settings.outbox.empty',
  'osn.settings.delete.failed',
  'osn.settings.heard.sent',
  'osn.settings.heard.waiting',
  'osn.settings.heard.delete.failed',
  'osn.settings.station.from',
  'osn.settings.station.open',
  'osn.settings.station.none',
  'settings.js8.sendAtOnce.hint',
  'settings.js8.schedule.hint',
  'settings.js8.api.accept.hint',
  'settings.js8.hbNetworking.hint',
  'settings.js8.hbAnywhere.hint',
  'settings.js8.hbQsoPause.hint',
  'settings.transmit.tciServer.cw.hint',
  'settings.rtty.fskLine.hint',
  'settings.confirmations.qrz.password.hint',
  'settings.confirmations.hamqth.password.hint',
  'settings.confirmations.callbookCache.callook.hint',
  'settings.confirmations.lotw.password.hint',
  'settings.confirmations.lotw.stationLocation.hint',
  'settings.confirmations.eqsl.password.hint',
  'settings.confirmations.clublog.password.hint',
  'settings.confirmations.hrdlog.code.hint',
  'settings.confirmations.wrl.key.hint',
  'settings.confirmations.repeaterbook.token.hint',
  'settings.confirmations.cloudlog.apiKey.hint',
  'settings.confirmations.qrz.autoSync.lastPull',
  'settings.dxkeeper.note',
  'settings.adifTcp.note',
  'settings.n3fjp.note',
  'settings.n3fjp.reportBand.hint',
  'settings.n3fjp.forwardAll.hint',
  'settings.n1mm.broadcastAll.hint',
  'settings.n1mm.addr.sending',
  'settings.n1mm.addr.idle',
  'settings.integrations.hrdLogging.hint',
  'settings.transmit.share.hint.on',
  'settings.transmit.share.hint.off',
  'settings.rigControl.tci.spots.hint',
  'settings.fdBoard.notHosting',
  'settings.sharedLog.own',
  'settings.fst4.hint',
]

/**
 * Help whose text is chosen while drawing and may still be shut in every case: none of its texts says why a control is
 * off or how things stand. Any other `<Help>` with a chosen text says when it `stays`.
 */
const CHOSEN_AND_SHUT: readonly string[] = [
  // Whose list of frequencies it is: the list itself is beside it.
  'settings.js8.freqs.hint.stock',
  // What to type for the one Field Day or the other.
  'settings.fieldDay.category.hint',
  // How a rules file is taken, with a signing key in the build or without.
  'settings.fdRules.hintKeyed',
  // One radio or several; which one is being edited stands on its card and above the form.
  'settings.radios.hint.multi',
  // Which port, by computer and radio.
  'settings.rigControl.serialPort.hint.mac',
  // The file it writes, and the one beside it in JS8.
  'settings.integrations.allTxt.hint',
  // Where the recordings go.
  'settings.integrations.qsoWav.hint',
]

const components = resolve(dirname(fileURLToPath(import.meta.url)), '../components')

describe('the help behind the "?"', () => {
  it('is listed for the search exactly as the pages draw it', () => {
    expect(HELP_INDEX).toEqual(scanHelp())
  })

  it('stands in sections the registry knows', () => {
    for (const h of HELP_INDEX) expect(resolveTarget(h.at), `${h.name} at ${h.at}`).not.toBeNull()
  })

  it('never holds a warning', () => {
    const shut = new Set(HELP_INDEX.map((h) => h.name))
    expect(ALWAYS_OPEN.filter((k) => shut.has(k))).toEqual([])
    const source = readdirSync(components)
      .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
      .map((f) => readFileSync(resolve(components, f), 'utf8'))
      .join('\n')
    // Each is a text of the catalogue that a page still draws: a renamed key must not leave this list guarding nothing.
    expect(ALWAYS_OPEN.filter((k) => !(k in EN) || !source.includes(`'${k}'`) && !source.includes(`"${k}"`))).toEqual([])
  })

  it('never holds where a password or a key is kept, or who may command the radio', () => {
    const words = (h: (typeof HELP_INDEX)[number]) => h.text ?? JSON.stringify(EN[h.name as keyof typeof EN])
    expect(HELP_INDEX.filter((h) => /keychain|can command/i.test(words(h))).map((h) => h.name)).toEqual([])
  })

  it('says when it stays, where its text depends on how things stand', () => {
    expect(chosenAndShut()).toEqual([...CHOSEN_AND_SHUT].sort())
  })

  it('is found by its own words, the setting first', () => {
    const [hit] = searchHelp('mast rests')
    expect(hit?.entry.at).toBe('rotator')
    expect(hit?.snippet).toContain('mast rests')
    expect(searchHelp('zzqx')).toEqual([])
    expect(searchHelp('a')).toEqual([])
  })
})
