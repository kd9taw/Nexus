// THE API FUNCTIONS THAT DO NOT TRANSMIT — every function the api module exports that was read and found to
// key, arm, tune, send and stop nothing, and to set nothing the transmit path reads (its power, its frequency
// offset, its sequencing, its gate). The other half of the classification is features/boards/txApi.testkit
// (`isTransmitCall`); txApi.classified.test.ts holds the two to cover the api module exactly, with no name on
// both sides.
//
// HOW A NAME GETS HERE. By being read. A new api function is on neither side and the test is red: read what
// the backend command does, then add its name here, or to the reviewed transmit list in txApi.testkit with
// what it does on the air. When unsure it is transmit: the cost of that is one import moved to frame chrome,
// the cost of the other mistake is a panel that can key.
//
// WHAT IS HERE THOUGH IT TOUCHES THE RADIO. Moving the rig is not transmitting: the dial, the band, the mode,
// the VFO, the receive offset, the filters and the receive levels, the rotator, the scope, a spot worked
// (which retunes and opens a cockpit). Posting a spot to a cluster and pushing a contact to a logbook go to
// the network, not the air. The tracking calls steer the rig for a satellite or the moon and key nothing.
//
// WHAT IS HERE THOUGH IT ENDS THE SESSION. `restartApp`, `chooseRadio` and `useSingleRadio` are the app's own
// lifecycle: each restarts or relaunches this window, and the quit's cleanup unkeys the rig on the way out. None
// starts, arms or directs a transmission.
export const API_NOT_TRANSMIT: readonly string[] = [
  'addFreqMarker', 'addRadio', 'allTxtLocation', 'answerRemoteAutostartOffer', 'appVersion',
  // The message for a radio plugged in: what there is to ask about, and the answers kept. No port is opened.
  'answerUsbDevices', 'askAgainAboutUsbDevice', 'newUsbDevices', 'quietUsbDevices',
  // One request to the Open Spotting Network's server for a report card; nothing reaches the radio.
  'askOsnCard',
  'applyConfirmationCheck', 'applyLogFixes', 'applyParkStates', 'archiveConversation', 'askLog', 'benchRoadSwitch',
  'bulkEditApply', 'bulkEditPreview', 'callbookCacheClear', 'callbookCacheCount', 'callbookRefresh',
  'callbookUpdateCancel', 'callbookUpdatePreview', 'callbookUpdateStart', 'callbookUpdateStatus',
  'callbookUpdateTakeEnd', 'cancelConfirmationCheck', 'catTrace', 'catTraceStatus', 'checkBetaUpdate',
  'checkForUpdate', 'checkLogbook', 'chooseRadio', 'civDiagnosticLog', 'civDiagnosticStatus', 'clearActivation',
  'clearCallHistory', 'clearClublogPassword', 'clearDataFolder', 'clearEqslPassword', 'clearEqslSentMarks',
  'clearHamqthPassword', 'clearHrdlogCode', 'clearHuntTarget', 'clearIcomLanPassword', 'clearLotwPassword',
  'clearQrzPassword', 'clickTciSpot', 'clientAudio', 'clientAudioLevel', 'clientAudioTest', 'clientStatus',
  'clientStillHere', 'clipboardReadText', 'closePanelWindow', 'clubFirewallPress', 'clubFirewallStatus', 'clublogPushQso',
  'clublogTestConnection', 'clusterSelfSpot', 'confirmPendingLog', 'confirmationCheck', 'connectWebStatus',
  'contactPathDay', 'contestClear', 'contestEdit', 'contestEntryPut', 'contestEntryReset', 'contestIMoved',
  'contestLogManual', 'contestLogManualRows', 'contestLogSatellite', 'contestLoggedQth', 'contestMergeUnmerged',
  'contestDomainLists', 'contestPlace', 'contestRemoveLast', 'contestRemoved', 'contestRestore', 'contestSelfSpot', 'contestStatsPlaces',
  'contestUnmerged', 'contestWindows', 'contestCalendarBetween', 'contestWorking', 'cwClear', 'cwDecode', 'cwSkim', 'deleteCustomContest',
  'deleteOsnUnsent', 'deleteOsnUnsentHeard', 'deleteQsoById', 'detectRigs', 'diagLogLocation', 'discardPendingLog', 'discoverFlex', 'dismissPropEngineNote',
  'dockBandmapWindow', 'downloadEqslReport', 'downloadLotwReport', 'downloadParks', 'editQsoById', 'eqslPushQso',
  'eqslSentMarkReview', 'eqslTestConnection', 'exportChannels', 'exportCustomAwards', 'exportCustomContest',
  'exportGeneralLog', 'exportLog', 'exportLogForActivation', 'exportLogForOperator', 'exportSelectedLog',
  'exportSettingsBundle', 'fdClubAllowBack', 'fdClubExport', 'fdClubGivePosition', 'fdClubImport', 'fdClubLogNewest',
  'fdClubRemovePosition', 'fdDiscoverEvents', 'fdLogManual', 'fdMergeToGeneral', 'fdScoreboardStatus', 'fdSetUpload',
  'fetchCty', 'fetchFccStates', 'fetchFdRules', 'fetchLotwUsers', 'fetchTlesNow', 'fillLogGrids',
  'findLogDuplicates', 'findLogGridOffers', 'focusWindow', 'forgetBoardWindows', 'freqMarkerQsy', 'geocodeCity', 'getActivation',
  'getAllRigModels', 'getAllSpots', 'getAprsHealth', 'getAprsHeard', 'getAprsIsStatus', 'getAprsStations',
  'getAprsTxNotice', 'getArrivalOutlook', 'getAssistanceJournal', 'getAudioDevices', 'getAudioScopeFrame',
  'getAurora', 'getAwardStatus', 'getAwards', 'getBandOutlook', 'getBandPlan', 'getBestTimes', 'getCallHistory',
  'getCallHistoryStatus', 'getCallStats', 'getCallbookLogins', 'getCatCwNoMorseRigModels', 'getCatCwUnprovenRigModels',
  'getCloudlogStations', 'getClusterNodes', 'getConfirmationDiagnostics', 'getConnectionLog', 'getContests',
  'getCredentialsStatus', 'getCtyStatus', 'getCustomAwards', 'getDataFolder', 'getLogCopy', 'getOwnLogbook', 'setOwnLogbook', 'setLogCopy', 'pickLogCopyFolder', 'logCopyNow', 'getUseGraphicsCard', 'getDeclination', 'getDecodeRefill',
  // The shared station log: its state, and sharing turned on and off. The log only; nothing reaches the radio.
  'logToStation', 'sharedLogNotTaken', 'sharedLogOverview', 'shareStationLog', 'stopLoggingToHome', 'stopSharingStationLog',
  'getDisplayMetrics', 'getDxccChart', 'getDxccEntities', 'getDxccEntityContinents', 'getDxccEntityLocations',
  'getDxccEntityNames', 'getDxpedWindows', 'getFastPower', 'getRxLevelAdvice', 'getFccStatesStatus', 'getFdRulesStatus', 'getFdRuleset',
  'getFeedHealth', 'getFreedvListStatus', 'getFreqMarkers', 'getGettingOut', 'getIotaGroups', 'getIotaIslands', 'getIotaListStatus',
  'getIotaOffer', 'getIssPass', 'getJourney', 'getJs8State', 'getJttyState', 'getKc2gMuf', 'getKpForecast',
  'getLicensedBandPlan', 'getLogStats', 'getLogTimeline', 'getLotwUsersStatus', 'getMeters', 'getMoonStatus',
  'getNeedAlerts', 'getOpeningsLog', 'getOsnBands', 'getOsnCardState', 'getOsnDxcc', 'getOsnFiguresState', 'getOsnNotices', 'getOsnReach', 'getOsnScores', 'getOsnStationPreview', 'getOsnView', 'getOtaMapSpots', 'getOtaSpots', 'getPathOutlook', 'getPathRegions', 'getPca',
  'getPortlessRigModels', 'getPotaActivator', 'getPrivilegeSpans', 'getPropagation', 'getPskState',
  'getPttMicDataRigModels', 'getRemoteStationStatus', 'getRfFrame', 'getRigModels', 'getRttyScope', 'getRttyState',
  'getSatDetail', 'getSatPassNeeds', 'getSatSchedule', 'getSatSked', 'getSatTrackStatus', 'getSatTransponder',
  'getSatellites', 'getScopeFrame', 'getScopeRow', 'getScpCalls', 'getScpStatus', 'getSerialPorts',
  'getSerialPortsDetailed', 'getSettings', 'getSnapshot', 'getSolarIndices', 'getSolarRegions', 'getSpaceWxScales',
  'getSpectrumRow', 'getSstvState', 'getStreamWatched', 'getTciSpots', 'getTleStatus', 'getTvStation',
  'getVoiceMessages', 'getWhatToQsl', 'getWindowBehind', 'getWindowOnTop', 'getXrayNow', 'hrdlogPushQso',
  'huntedParksCount', 'icomLanPasswordSaved', 'importAdif', 'importCallHistory', 'importCustomContest',
  'importHuntedParksCsv', 'importLog', 'importLotwUnmatched', 'importParksCsv', 'importPotaLog', 'importTles',
  'isTauri', 'alertSoundSamples', 'alertSpeechSamples', 'js8Composer', 'js8DefaultFrequencies', 'js8Enter', 'js8HopAnswer',
  'js8InboxDelete', 'js8InboxDroppedClear', 'js8InboxMark', 'js8LocatorRefusal', 'js8QsyToCentre', 'js8SelectCall',
  'js8SetAvoidAllcall', 'js8SetFilter', 'js8SetGroups', 'js8SetQsyCenter', 'js8SetRxBlocklist', 'js8SetRxSpeeds',
  'js8TypeaheadState', 'js8WordCheck', 'js8WordSuggestions', 'jttyClear',
  'jttyDecodeAgain', 'jttyLogPromptAnswer', 'jttyLogPromptRelease', 'jttySetBand', 'jttySetRx', 'jttySetSerial',
  'keysToConfirm', 'leaveDecoderScreen', 'listContests', 'listCustomContests', 'listUnusableCustomContests',
  // The question before a start whose log is missing: no engine and no radio run behind it.
  'logFolderOpenThere', 'logFolderPick', 'logFolderQuestion', 'logFolderStartNew', 'logFolderTryAgain', 'logFolderUse',
  'logActivations', 'logCurrentQso', 'logOperators', 'logPathGrades', 'logQso', 'logbookSaveChoice', 'lookupPark',
  'lookupParkLive', 'lotwFixSatBands', 'lotwSatBandFixes', 'lotwSatNames', 'lotwTestConnection', 'mailDev', 'markLotwUploaded',
  'markQslCardById', 'markQslSentById', 'markSetupWizardSeen', 'mergeLogDuplicates', 'n3fjpTestConnection',
  'noteActivationExported', 'notifyErase', 'openDownloadPage', 'openDxpedPage', 'openExternalUrl', 'openSoundSettings',
  'openLanStationsWindow', 'openPanelWindow', 'openQrzPage', 'openQslLabels', 'osNotify', 'osnAntennaKind', 'parkStateReview',
  'parksCount', 'pathGradingStatus', 'pickBand', 'pickDataFolder', 'pickJs8SoundFile', 'playJs8SoundHere',
  'pointRotator', 'pointRotatorAtCall', 'pointRotatorElevation', 'postSpot', 'prepareUpdateInstall',
  'previewCustomContest', 'previewCw', 'previewFdRuleset', 'previewImport', 'probeCatPorts', 'pskAfcReset',
  'pskClear', 'pskSetMode', 'purgeLog', 'qrzCorrectApply', 'qrzCorrectPreview', 'qrzCorrectUndoMiss', 'qrzLookup',
  'qrzPushQso', 'qrzTestConnection', 'qslCardQueue', 'qsoHistory', 
  'queueQslCardById', 'radioLaunchInfo', 'radioPickerTimedOut', 'radioPickerUnavailable', 'radioprogDeleteProject',
  'radioprogFileNotice', 'radioprogListProjects', 'radioprogSaveProject', 'readCustomAwardsFile', 'readRotator', 'readSubReceiver',
  'readRotatorState', 'recentlyDeletedQsos', 'recordingsLocation', 'redecode', 'redoQsoChange',
  'refusedThroughStream', 'removeFreqMarker', 'removeRadio', 'removeStationProfile',
  'renameRadio', 'repairClock', 'repeaterSearch', 'requestWindowAttention', 'resetLotwCursor', 'resolveEntity',
  'restartApp', 'restoreDeletedQso', 'restoreEqslSentMarks', 'resumeActivation', 'retireWantedCalls', 'revealAllTxt',
  'problemReportBuild', 'problemReportLastRun', 'problemReportRender', 'problemReportSave',
  'revealDiagLog', 'revealInDownloads', 'revealRecordings', 'revealSstvGallery', 'rotatorBearingToCall',
  'routePreview', 'routePreviewDraft', 'rttyAfcReset', 'rttyClear', 'runningAsAdmin', 'saveCustomContest', 'savePngToDownloads',
  'satScreenShown', 'saveTextAs', 'saveTextToDownloads', 'scpEnsure', 'searchParks', 'selectFreedv', 'selectPeer', 'selfSpot',
  'setActivation', 'setActivationGrid', 'setActivationState', 'setAfGain', 'setAgc', 'setAiCw',
  'setArea', 'setAttDb', 'setBetaUpdates', 'setBlockedCalls', 'setClientAudio', 'setClublogPassword',
  'setContour', 'setContourFreq', 'setContourLevel', 'setCustomAwards', 'setCwPeerInfo', 'setCwRstSent', 'setDataFolder',
  'setDecodeDepth', 'setDefaultRadio', 'setDxBox', 'setDxccById', 'setEmeFtol', 'setMoonDoppler', 'setEqslPassword', 'setExperienceLevel',
  'setFdOperator', 'setFdRulesAutoCheck', 'setFilterWidth', 'setFlexPanRef', 'setFlexPanSpan', 'setFreedvHearBand', 'setFreedvSquelch', 'setFrequency', 'setHamqthPassword',
  'setHrdlogCode', 'setHuntTarget', 'setIcomLanPassword', 'setIfShift', 'setIotaListEnabled', 'setJt65Sync', 'setLaunchAtLogin', 'setUseGraphicsCard', 'setLogFormGrid',
  'setLogbookColumns', 'setLogbookFilters', 'setLotwPassword', 'setMode', 'setMonitorGain', 'setMsk144Ftol',
  'setNotchFreq', 'setNotchPos', 'setNrLevel', 'setOperatingMode', 'setPegLock', 'setPounceSpotterFilter', 'setPreampDb',
  'setQrzPassword', 'setRadioBands', 'setRadioEnabled', 'setRadioSwitchPolicy', 'setRepeaterbookToken', 'setRfGain',
  'setRit', 'setRoutingRules', 'setRxGain', 'setRxOffset', 'setSatTagById', 'setSatTransponder', 'setScopeFixed',
  'setScopeRef', 'setScopeSpan', 'setSidebandOverride', 'setSlice', 'setSource', 'setSquelch', 'setSubLevel',
  'setTier', 'setTitleBarTheme', 'setUnassistedMode', 'setVfo', 'setWatchList', 'setWindowBehind', 'setWindowFullscreen', 'setWindowOnTop',
  'setYaesuScopeMode', 'shackFileList', 'shackFileRead', 'shackFileSave', 'shackGalleryImage', 'spectrumBackendNote', 'sstvAutoDisarm',
  'sstvDeleteImage', 'sstvDeleteImages', 'sstvManualRx', 'startConfirmationCheck', 'startFreedvAgain', 'startMoonTrack',
  'startQsoRecording', 'startSatTrack', 'stopQsoRecording', 'stopRotator', 'stopSatTrack', 'streetMapAsset',
  'streetMapCancel', 'streetMapDownload', 'streetMapInfo', 'streetMapInstallFile', 'streetMapPacks', 'streetMapRead',
  'streetMapRemove', 'streetMapSize', 'streetMapUnfinished', 'streetMapUpdates', 'subscribeSnapshot', 'swapVfo',
  'syncLotwReport', 'syncQrz', 'tciProbe', 'testCat', 'testRadioCat', 'uiStateLoad',
  'uiStateSave', 'undoHistoryRun', 'undoQsoChange', 'undoableHistoryRuns', 'updateInstallBlock',
  'updateRoute', 'uploadBacklog', 'uploadLotwReport', 'uploadLotwReportByIds',
  'useSingleRadio', 'webviewProbe', 'windowUnsaved', 'windowsMovedToThisScreen', 'windowsToReopen', 'workSpot', 'workSpotRecall', 'wrlPushQso',
  // Winlink mail over the internet: TCP to the Winlink server, no radio, no audio device, no transmit path. The
  // connect opens a mail session over the network; a radio (modem) session is not in the api module.
  'clearWinlinkPassword', 'setWinlinkPassword', 'winlinkCancel', 'winlinkCompose', 'winlinkConnect',
  'winlinkDisconnect', 'winlinkFolder', 'winlinkFolderMessage', 'winlinkInbox', 'winlinkMarkRead', 'winlinkMessage',
  'winlinkSessionStatus',
  // The mailbox's folders: files on this computer (move, delete to Trash, empty it, mark, search, the
  // operator's own folders). Nothing here opens a session or reaches a device.
  'winlinkDelete', 'winlinkFolderCreate', 'winlinkFolderRemove', 'winlinkFolderRename', 'winlinkFolders',
  'winlinkMark', 'winlinkMove', 'winlinkSearch', 'winlinkTrashEmpty', 'winlinkTrashPurge',
  // Attachments: read from the mailbox for Forward, or written into a folder the operator picked.
  'winlinkAttachmentReplace', 'winlinkAttachments', 'winlinkAttachmentSave',
  // The address book and the message being written: files in the mailbox folder.
  'winlinkContactRemove', 'winlinkContactSave', 'winlinkContacts', 'winlinkGroupRemove', 'winlinkGroupSave',
  'winlinkDraft', 'winlinkDraftRemove', 'winlinkDraftSave',
]
