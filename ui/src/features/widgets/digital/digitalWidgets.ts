// THE DIGITAL FRAME PANES' REGISTRY ENTRIES — the cockpit list's keyboard and image part (features/widgets/cockpitWidgets
// takes this list whole). Each is a pane its cockpit builds from its own state and hands its board (digital/digitalFrame):
// drawn exactly as the cockpit built it, by the cockpit's own pane frame (a title bar and a box), so a host draws it
// bare; and nothing outside its own frame. None transmits: TX On, Tune, ATU, Stop TX, the arming switches, the abort,
// the keys, the send line, the latches and Esc Stop are the frame's strip and dock, never a widget.
//
// Typed `as const`, so the registry's compile-time guard reads every id as written: an id that is a word of the stop
// line's name guard does not compile.
import { t } from '../../../i18n'
import { WIDGET_DEFAULT_SETTINGS } from '../settings'
import type { CockpitWidgetDef, WidgetLinks } from '../cockpitWidgets'
import { digitalFramePane } from './digitalFrame'

const SETTINGS = WIDGET_DEFAULT_SETTINGS
const NO_LINKS: WidgetLinks = { reads: [], publishes: [] }

export const DIGITAL_WIDGETS = [
  // RTTY: the decoded text (a feed) and the crossed-ellipse tuning scope beside the waterfall (its own width).
  { id: 'rttyStream', title: () => t('rtty.pane.stream.title'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 80, frames: ['rtty'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('rttyStream'), ownFrame: true },
  { id: 'rttyTuning', title: () => t('rtty.tuning.title'), role: 'fill', weight: 1, minWidthEm: 12, minHeightEm: 5, usefulWidthEm: 16, frames: ['rtty'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('rttyTuning'), ownFrame: true },
  // PSK: the decoded text.
  { id: 'pskStream', title: () => t('psk.pane.stream.title'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 80, frames: ['psk'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('pskStream'), ownFrame: true },
  // JTTY: WSJT-X's All decodes and QSO frequency panes (a click on a confirmed call fills the Call box; it sends nothing).
  { id: 'jttyAll', title: () => t('jtty.pane.all.title'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 70, frames: ['jtty'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('jttyAll'), ownFrame: true },
  { id: 'jttyQso', title: () => t('jtty.pane.rx.title'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 6, usefulWidthEm: 60, frames: ['jtty'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('jttyQso'), ownFrame: true },
  // Tempo: the stations and band activity work a station on a double-click (App's handler), and the conversation's
  // thread sends an unacknowledged message of ours again on a tap, so all three may start a transmission and stand in
  // Tempo's frame only.
  { id: 'tempoStations', title: () => t('operate.panel.stations'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 8, usefulWidthEm: 30, frames: ['tempo'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('tempoStations'), ownFrame: true },
  { id: 'tempoConversation', title: () => t('tempo.header.band'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 8, usefulWidthEm: 70, frames: ['tempo'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('tempoConversation'), ownFrame: true },
  { id: 'tempoBandActivity', title: () => t('shell.bandActivity.title'), role: 'fill', weight: 1, minWidthEm: 18, minHeightEm: 8, usefulWidthEm: 40, frames: ['tempo'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('tempoBandActivity'), ownFrame: true },
  // SSTV: the picture being received, the gallery and the composer (which holds no Send: that is the dock's).
  { id: 'sstvReceive', title: () => t('sstv.stage.aria'), role: 'fill', weight: 1.2, minWidthEm: 22, minHeightEm: 10, usefulWidthEm: 60, frames: ['sstv'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('sstvReceive'), ownFrame: true },
  { id: 'sstvGallery', title: () => t('sstv.panel.gallery'), role: 'fill', weight: 1, minWidthEm: 18, minHeightEm: 8, usefulWidthEm: 50, frames: ['sstv'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('sstvGallery'), ownFrame: true },
  { id: 'sstvComposer', title: () => t('sstv.panel.txcompose'), role: 'content', minWidthEm: 20, usefulWidthEm: 50, frames: ['sstv'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('sstvComposer'), ownFrame: true },
  // APRS: the map and the stations select a station (one selection, two views); the messages and the card only show.
  // None keys a transmitter: Send beacon and Send message are the dock's.
  { id: 'aprsMap', title: () => t('aprs.pane.map.title'), role: 'fill', weight: 1.6, minWidthEm: 24, minHeightEm: 12, usefulWidthEm: 120, frames: ['aprs'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('aprsMap'), ownFrame: true },
  { id: 'aprsStations', title: () => t('aprs.pane.stations.title'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 8, usefulWidthEm: 60, frames: ['aprs'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('aprsStations'), ownFrame: true },
  { id: 'aprsMessages', title: () => t('aprs.messages.title'), role: 'fill', weight: 0.6, minWidthEm: 18, minHeightEm: 5, usefulWidthEm: 50, frames: ['aprs'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('aprsMessages'), ownFrame: true },
  { id: 'aprsStationCard', title: () => t('aprs.pane.card.title'), role: 'fill', weight: 0.8, minWidthEm: 18, minHeightEm: 6, usefulWidthEm: 36, frames: ['aprs'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('aprsStationCard'), ownFrame: true },
  // JS8: RX and Band activity only show and tune the RX offset; the stations' quick asks (SNR?, INFO?, the grid, Store)
  // send, so they may start a transmission and stand in JS8's frame only; the inbox's Reply fills the compose box.
  { id: 'js8Rx', title: () => t('js8.panel.activity'), role: 'fill', weight: 2, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 80, frames: ['js8'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('js8Rx'), ownFrame: true },
  { id: 'js8Band', title: () => t('js8.panel.offsets'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 80, frames: ['js8'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('js8Band'), ownFrame: true },
  { id: 'js8Stations', title: () => t('js8.panel.stations'), role: 'fill', weight: 1, minWidthEm: 22, minHeightEm: 6, usefulWidthEm: 60, frames: ['js8'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('js8Stations'), ownFrame: true },
  { id: 'js8Inbox', title: () => t('js8.panel.inbox'), role: 'fill', weight: 1, minWidthEm: 22, minHeightEm: 5, usefulWidthEm: 60, frames: ['js8'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: digitalFramePane('js8Inbox'), ownFrame: true },
] as const satisfies readonly CockpitWidgetDef[]
