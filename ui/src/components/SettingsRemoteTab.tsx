// Settings ▸ Remote, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { SettingsSection } from './SettingsSection'
import { RemoteStation } from '../remote-native/RemoteStation'
import { ConnectEntry } from '../lan/ConnectEntry'
import { LanStation } from '../remote-native/LanStation'
import { BetaNote } from '../remote-web/BetaNote'
import type { Settings } from '../types'
import { t } from '../i18n'
import { UnlessOwnLogbook } from './SettingsOwnLogbook'
import { drivesAnotherStation } from '../features/durableStore'
import type { FieldKey } from './settingsPanelShared'
import { IS_WINDOWS } from '../platform'
import { Help, SettingsField } from './SettingsHelp'

interface SettingsRemoteTabProps {
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  locked: (key: FieldKey) => boolean
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  setAtStation: (key: FieldKey) => JSX.Element | null
}

export function SettingsRemoteTab({
  fold,
  locked,
  form,
  updateBool,
  setAtStation,
}: SettingsRemoteTabProps) {
  return (
    <>
          <SettingsSection id="remote-access" {...fold('remote-access')}>
            <legend>{t('remote.settingsLegend')}</legend>
            {/* One card (the operator, 2026-10-02): the streaming switch first, with the beta line beside
                it ("access could be revoked at any time"), then where this station stands with the
                Remote service and its browsers (RemoteStation, with the old options under Advanced). */}
            <BetaNote />
            {/* REMOTE AS A STREAM (TX sign-off 2026-09-27, "Session permit"): an approved browser
                holding station control is shown this window and operates it; while one is
                attached, every transmission stops within five seconds of it going away, and
                seven of its picture freezing (the engine is the guard: engine/remote_stream.rs).
                OFF by default. Offered on Windows, where the station can capture its window,
                explained as unavailable elsewhere, and never on the Remote page: the key is
                withheld from Remote's settings projection, so no browser can switch it on. */}
            {IS_WINDOWS && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.remoteStream.label')}</span>
                  <button disabled={locked('remoteStream')} data-setting="remoteStream"
                    type="button"
                    role="switch"
                    aria-checked={form.remoteStream === true}
                    className={`toggle${form.remoteStream === true ? ' on' : ''}`}
                    onClick={() => updateBool('remoteStream', form.remoteStream !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('remoteStream')}
                <span className="settings-hint">{t('settings.remoteStream.hint')}</span>
                {/* What the capture needs from this PC, as far as the code shows it: a minimized
                    window gives no picture, and closing Nexus ends the capture. */}
                <span className="settings-hint">{t('settings.remoteStream.display')}</span>
              </div>
            )}
            {/* Operator decision: the stream's lower-bandwidth mode through the TURN relay. OFF by
                default; only a relayed path's picture bit rate changes (tempo_stream picture.rs
                Bound::on), never receive audio, a direct path or the shack's network. Not
                station-only (no data-setting): it neither transmits, guards a transmission nor
                names a credential address, so a save from afar may set it like any such setting. */}
            {IS_WINDOWS && (
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.remoteRelayLighter.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.remoteRelayLighter === true}
                    className={`toggle${form.remoteRelayLighter === true ? ' on' : ''}`}
                    onClick={() => updateBool('remoteRelayLighter', form.remoteRelayLighter !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.remoteRelayLighter.hint" />
              </SettingsField>
            )}
            {!IS_WINDOWS && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.remoteStream.label')}</span>
                <span className="settings-hint">{t('settings.remoteStream.unavailable')}</span>
              </div>
            )}
            {/* A computer driving a station: this station's Remote and its network listener are the
                station's, set up on its own screen, and every read of them from here is refused. One
                line says so, in place of a card that could only say the read failed. */}
            {drivesAnotherStation() ? (
              <div className="settings-field">
                <span className="settings-hint">{t('settings.remote.atStation')}</span>
              </div>
            ) : (
              // Remote gives access to the station, and a profile's own logbook is not the station's.
              <UnlessOwnLogbook instead={<p className="settings-note" role="status">{t('settings.remote.ownLogbook')}</p>}>
                <RemoteStation />
                {/* Remote over this network (the operator, 2026-10-04): this station's own listener, for Nexus on
                    another computer on the same network with no internet. Windows only, as the stream it
                    serves is; never on the Remote page, and every press on it is the shack's own. */}
                {IS_WINDOWS && <LanStation />}
                {!IS_WINDOWS && (
                  <div className="settings-field">
                    <span className="settings-label">{t('remote.lan.switch')}</span>
                    <span className="settings-hint">{t('remote.lan.unavailable')}</span>
                  </div>
                )}
              </UnlessOwnLogbook>
            )}
            {/* The other end: this PC operating a station, through the one Connect to my station…
                entry, which finds it on this network first and otherwise reaches it over the
                internet. Last in the card, after this station's own Remote, which the operator
                ordered first. Windows only, where the webview is the Chromium the page is tested
                on; elsewhere the note says to use a browser. Never on the Remote page. */}
            {IS_WINDOWS && <ConnectEntry />}
            {!IS_WINDOWS && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.connectStation.label')}</span>
                <span className="settings-hint">{t('settings.remoteStations.unavailable')}</span>
              </div>
            )}
          </SettingsSection>
    </>
  )
}
