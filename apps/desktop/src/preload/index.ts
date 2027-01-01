import type {NativeRecipesSnapshot} from '../shared/native-recipes.js';
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { AgentEvent } from "@vunemi/agent-core";
import type { OutboxEvent } from "@vunemi/mail";
import { CH, type TaskPermissionsSnapshot, type ActivityEntry, type AddonView, type ArtefactView, type AutomationView, type EmbeddedState, type EngineView, type LockState, type MeetingLine, type MeetingStatusView, type MemorySearchStatus, type SpeakersView, type VunemiApi, type WatchView, type QueuedMessage, type SessionList, type UpdateStatus, type VoiceStatus } from "../shared/ipc.js";
import type { Locale } from "@vunemi/i18n";

const api: VunemiApi = {
  nativeRecipeTargets:()=>ipcRenderer.invoke(CH.nativeRecipeTargets),
  beginNativeRecipeSetup:input=>ipcRenderer.invoke(CH.beginNativeRecipeSetup,input),
  prepareNativeRecipe:req=>ipcRenderer.invoke(CH.prepareNativeRecipe,req),
  approveNativeRecipe:req=>ipcRenderer.invoke(CH.approveNativeRecipe,req),
  cancelNativeRecipeSetup:owner=>ipcRenderer.invoke(CH.cancelNativeRecipeSetup,owner),
  listNativeRecipes:()=>ipcRenderer.invoke(CH.listNativeRecipes),
  revokeNativeRecipe:req=>ipcRenderer.invoke(CH.revokeNativeRecipe,req),
  onNativeRecipesChanged:listener=>{const fn=(_e:IpcRendererEvent,s:NativeRecipesSnapshot)=>listener(s);ipcRenderer.on(CH.nativeRecipesChanged,fn);return()=>ipcRenderer.removeListener(CH.nativeRecipesChanged,fn);},
  listProviders: () => ipcRenderer.invoke(CH.listProviders),
  getCoordinatorStatus: () => ipcRenderer.invoke(CH.coordinatorStatus),
  getModelSettings: () => ipcRenderer.invoke(CH.modelSettingsGet),
  setModelSettings: (settings) => ipcRenderer.invoke(CH.modelSettingsSet, settings),
  checkModel: (spec) => ipcRenderer.invoke(CH.modelCheck, spec),
  startRun: (req) => ipcRenderer.invoke(CH.startRun, req),
  pickFiles: () => ipcRenderer.invoke(CH.pickFiles),
  // The renderer no longer sees a dropped file's path (File.path is gone);
  // only the preload can ask for it.
  pathForFile: (file) => webUtils.getPathForFile(file),
  steerRun: (req) => ipcRenderer.invoke(CH.steerRun, req),
  dropQueued: (id) => ipcRenderer.invoke(CH.dropQueued, id),
  interruptQueued: (id) => ipcRenderer.invoke(CH.interruptQueued, id),
  listQueued: () => ipcRenderer.invoke(CH.listQueued),
  onQueue: (listener) => {
    const handler = (_e: IpcRendererEvent, queue: QueuedMessage[]) => listener(queue);
    ipcRenderer.on(CH.queueChanged, handler);
    return () => ipcRenderer.removeListener(CH.queueChanged, handler);
  },
  stopRun: () => ipcRenderer.invoke(CH.stopRun),
  pauseRun: () => ipcRenderer.invoke(CH.pauseRun),
  resumeRun: () => ipcRenderer.invoke(CH.resumeRun),
  resolveApproval: (callId, decision, owner) => ipcRenderer.invoke(CH.resolveApproval, callId, decision, owner),
  endApproveAll:runId=>ipcRenderer.invoke(CH.endApproveAll,runId),
  resolveTaskApproval:request=>ipcRenderer.invoke(CH.resolveTaskApproval,request),
  listTaskPermissions:request=>ipcRenderer.invoke(CH.listTaskPermissions,request),
  revokeTaskPermission:request=>ipcRenderer.invoke(CH.revokeTaskPermission,request),
  onTaskPermissionsChanged:listener=>{
    const handler=(_event:IpcRendererEvent,snapshot:TaskPermissionsSnapshot)=>listener(snapshot);
    ipcRenderer.on(CH.taskPermissionsChanged,handler);
    return ()=>ipcRenderer.removeListener(CH.taskPermissionsChanged,handler);
  },
  resolveChoice: (runId, callId, answer, owner) => ipcRenderer.invoke(CH.resolveChoice, runId, callId, answer, owner),
  openChoiceSource: (url) => ipcRenderer.invoke(CH.openChoiceSource, url),
  resolveHandoff: (callId, outcome, owner) => ipcRenderer.invoke(CH.resolveHandoff, callId, outcome, owner),
  resolvePlan: (decision, owner) => ipcRenderer.invoke(CH.resolvePlan, decision, owner),
  resetSession: () => ipcRenderer.invoke(CH.resetSession),
  getContext: (model) => ipcRenderer.invoke(CH.contextGet, model),
  compactNow: (model, runId) => ipcRenderer.invoke(CH.contextCompact, model, runId),
  listSessions: () => ipcRenderer.invoke(CH.sessionsList),
  previewChatImport: () => ipcRenderer.invoke(CH.chatImportPreview),
  getPrivateMemory: () => ipcRenderer.invoke(CH.privateMemoryGet),
  savePrivateProfile: (revision, owner, summary) => ipcRenderer.invoke(CH.privateMemorySaveProfile, revision, owner, summary),
  choosePrivateMemoryFolder: () => ipcRenderer.invoke(CH.privateMemoryFolder),
  previewPrivateMemory: (owner, model, summary, folderToken) => ipcRenderer.invoke(CH.privateMemoryPreview, owner, model, summary, folderToken),
  commitPrivateMemory: (token, ids, summary) => ipcRenderer.invoke(CH.privateMemoryCommit, token, ids, summary),
  cancelPrivateMemory: token => ipcRenderer.invoke(CH.privateMemoryCancel, token),
  getPrivateMemoryDocument: id => ipcRenderer.invoke(CH.privateMemoryDocument, id),
  updatePrivateMemoryDocument: (revision, id, text) => ipcRenderer.invoke(CH.privateMemoryUpdateDocument, revision, id, text),
  commitChatImport: (token, ids) => ipcRenderer.invoke(CH.chatImportCommit, token, ids),
  cancelChatImport: token => ipcRenderer.invoke(CH.chatImportCancel, token),
  listMentions: () => ipcRenderer.invoke(CH.mentionsList),
  newSession: (projectId) => ipcRenderer.invoke(CH.sessionsNew, projectId),
  addProject: () => ipcRenderer.invoke(CH.projectsAdd),
  removeProject: (id) => ipcRenderer.invoke(CH.projectsRemove, id),
  revealProject: (id) => ipcRenderer.invoke(CH.projectsReveal, id),
  openSession: (id) => ipcRenderer.invoke(CH.sessionsOpen, id),
  listAttention:()=>ipcRenderer.invoke(CH.attentionList),
  dismissAttention:(items)=>ipcRenderer.invoke(CH.attentionDismiss,{items:items.map(({sessionId,taskId,updatedAt})=>({sessionId,taskId,updatedAt}))}),
  openAttentionTask:(target)=>ipcRenderer.invoke(CH.attentionOpen,target),
  resumeInterrupted: (model, sessionId) => ipcRenderer.invoke(CH.sessionsResume, model, sessionId),
  dismissInterrupted: (sessionId) => ipcRenderer.invoke(CH.sessionsDismiss, sessionId),
  deleteSession: (id) => ipcRenderer.invoke(CH.sessionsDelete, id),
  resetPreference: target => ipcRenderer.invoke(CH.resetPreference,target),
  preferenceMemory: () => ipcRenderer.invoke(CH.sessionsPreferences),
  rateRun: (sessionId, runId, target, vote) => ipcRenderer.invoke(CH.sessionsRateRun, sessionId, runId, target, vote),
  renameSession: (id, title) => ipcRenderer.invoke(CH.sessionsRename, id, title),
  onSessions: (listener) => {
    const handler = (_e: IpcRendererEvent, list: SessionList) => listener(list);
    ipcRenderer.on(CH.sessionsChanged, handler);
    return () => ipcRenderer.removeListener(CH.sessionsChanged, handler);
  },
  meetingsList: (query) => ipcRenderer.invoke(CH.meetingsList, query),
  meetingsGet: (id) => ipcRenderer.invoke(CH.meetingsGet, id),
  meetingsStatus: () => ipcRenderer.invoke(CH.meetingsStatus),
  meetingsStart: (microphone) => ipcRenderer.invoke(CH.meetingsStart, microphone),
  meetingsStop: (model) => ipcRenderer.invoke(CH.meetingsStop, model),
  meetingsPause: () => ipcRenderer.invoke(CH.meetingsPause),
  meetingsResume: () => ipcRenderer.invoke(CH.meetingsResume),
  meetingsRetry: (id, model) => ipcRenderer.invoke(CH.meetingsRetry, id, model),
  meetingsRecover: (model) => ipcRenderer.invoke(CH.meetingsRecover, model),
  meetingsRename: (id, title) => ipcRenderer.invoke(CH.meetingsRename, id, title),
  meetingsDelete: (id) => ipcRenderer.invoke(CH.meetingsDelete, id),
  meetingsExport: (id) => ipcRenderer.invoke(CH.meetingsExport, id),
  meetingsLevels: () => ipcRenderer.invoke(CH.meetingsLevels),
  meetingsDevices: () => ipcRenderer.invoke(CH.meetingsDevices),
  meetingsNameSpeaker: (id, speaker, name) => ipcRenderer.invoke(CH.meetingsNameSpeaker, id, speaker, name),
  meetingsMergeSpeakers: (id, from, into) => ipcRenderer.invoke(CH.meetingsMergeSpeakers, id, from, into),
  meetingsMoveLine: (id, start, speaker) => ipcRenderer.invoke(CH.meetingsMoveLine, id, start, speaker),
  addons: () => ipcRenderer.invoke(CH.addons),
  installAddon: (id) => ipcRenderer.invoke(CH.addonsInstall, id),
  cancelAddon: (id) => ipcRenderer.invoke(CH.addonsCancel, id),
  removeAddon: (id) => ipcRenderer.invoke(CH.addonsRemove, id),
  onAddons: (listener) => {
    const handler = (_e: IpcRendererEvent, list: AddonView[]) => listener(list);
    ipcRenderer.on(CH.addonsChanged, handler);
    return () => ipcRenderer.removeListener(CH.addonsChanged, handler);
  },
  meetingSpeakers: () => ipcRenderer.invoke(CH.meetingSpeakers),
  setMeetingSpeakers: (on) => ipcRenderer.invoke(CH.meetingSpeakersSet, on),
  downloadMeetingSpeakers: () => ipcRenderer.invoke(CH.meetingSpeakersDownload),
  cancelMeetingSpeakers: () => ipcRenderer.invoke(CH.meetingSpeakersCancel),
  meetingsShared: () => ipcRenderer.invoke(CH.meetingsShared),
  setMeetingsShared: (on) => ipcRenderer.invoke(CH.meetingsSharedSet, on),
  onMeetingSpeakers: (listener) => {
    const handler = (_e: IpcRendererEvent, view: SpeakersView) => listener(view);
    ipcRenderer.on(CH.meetingSpeakersChanged, handler);
    return () => ipcRenderer.removeListener(CH.meetingSpeakersChanged, handler);
  },
  onMeetings: (listener) => {
    const handler = (_e: IpcRendererEvent, status: MeetingStatusView) => listener(status);
    ipcRenderer.on(CH.meetingsChanged, handler);
    return () => ipcRenderer.removeListener(CH.meetingsChanged, handler);
  },
  onMeetingLine: (listener) => {
    const handler = (_e: IpcRendererEvent, event: { id: string; line: MeetingLine }) => listener(event.id, event.line);
    ipcRenderer.on(CH.meetingsLine, handler);
    return () => ipcRenderer.removeListener(CH.meetingsLine, handler);
  },
  appVersion: () => ipcRenderer.invoke(CH.appVersion),
  copyAnswer: async (text) => {
    if (!(navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive) throw new Error("Copy requires user activation");
    await ipcRenderer.invoke(CH.copyAnswer, text);
  },
  reportProblem: () => ipcRenderer.invoke(CH.reportProblem),
  updatesStatus: () => ipcRenderer.invoke(CH.updatesStatus),
  checkUpdates: () => ipcRenderer.invoke(CH.updatesCheck),
  downloadUpdate: () => ipcRenderer.invoke(CH.updatesDownload),
  installUpdate: () => ipcRenderer.invoke(CH.updatesInstall),
  getUpdatesAuto: () => ipcRenderer.invoke(CH.updatesAutoGet),
  setUpdatesAuto: (on) => ipcRenderer.invoke(CH.updatesAutoSet, on),
  openDownloadPage: () => ipcRenderer.invoke(CH.updatesOpenDownloadPage),
  platformInfo: () => ipcRenderer.invoke(CH.platformInfo),
  onUpdates: (listener) => {
    const handler = (_e: unknown, status: UpdateStatus) => listener(status);
    ipcRenderer.on(CH.updatesChanged, handler);
    return () => ipcRenderer.removeListener(CH.updatesChanged, handler);
  },
  listMemory: () => ipcRenderer.invoke(CH.memoryList),
  updateMemory: (id, text) => ipcRenderer.invoke(CH.memoryUpdate, id, text),
  deleteMemory: (id) => ipcRenderer.invoke(CH.memoryDelete, id),
  forgetMemory: () => ipcRenderer.invoke(CH.memoryForget),
  getSoul: () => ipcRenderer.invoke(CH.soulGet),
  setSoul: (text) => ipcRenderer.invoke(CH.soulSet, text),
  listWorkNotes: (scope) => ipcRenderer.invoke(CH.workNotesList, scope),
  modelsMemory: () => ipcRenderer.invoke(CH.modelsMemory),
  deleteWorkNote: (id, scope) => ipcRenderer.invoke(CH.workNotesDelete, id, scope),
  resolveMemory: (runId, proposalId, decision, text) => ipcRenderer.invoke(CH.memoryResolve, runId, proposalId, decision, text),
  resolveTopic: (runId, decision, name) => ipcRenderer.invoke(CH.topicsResolve, runId, decision, name),
  setTopic: (name) => ipcRenderer.invoke(CH.topicsSet, name),
  topicsTree: () => ipcRenderer.invoke(CH.topicsTree),
  topicsNote: (topic, title) => ipcRenderer.invoke(CH.topicsNote, topic, title),
  topicsSource: (topic, name) => ipcRenderer.invoke(CH.topicsSource, topic, name),
  topicsSearch: (query, topic) => ipcRenderer.invoke(CH.topicsSearch, query, topic),
  topicsSaveNote: (topic, note, was) => ipcRenderer.invoke(CH.topicsSaveNote, topic, note, was),
  topicsDeleteNote: (topic, title) => ipcRenderer.invoke(CH.topicsDeleteNote, topic, title),
  topicsDeleteSource: (topic, name) => ipcRenderer.invoke(CH.topicsDeleteSource, topic, name),
  topicsCreate: (name, about) => ipcRenderer.invoke(CH.topicsCreate, name, about),
  topicsSetAbout: (topic, about) => ipcRenderer.invoke(CH.topicsSetAbout, topic, about),
  topicsAddSources: (topic) => ipcRenderer.invoke(CH.topicsAddSources, topic),
  topicsUnlink: (topic, folder) => ipcRenderer.invoke(CH.topicsUnlink, topic, folder),
  topicsSetMeaning: (topic, folder, subfolder, on) => ipcRenderer.invoke(CH.topicsSetMeaning, topic, folder, subfolder, on),
  topicsRemoveCopies: (topic) => ipcRenderer.invoke(CH.topicsRemoveCopies, topic),
  topicsFile: (topic, name) => ipcRenderer.invoke(CH.topicsFile, topic, name),
  topicsRevealFile: (topic, name) => ipcRenderer.invoke(CH.topicsRevealFile, topic, name),
  topicsReveal: (topic, item) => ipcRenderer.invoke(CH.topicsReveal, topic, item),
  topicsRevealOriginal: (topic, name) => ipcRenderer.invoke(CH.topicsRevealOriginal, topic, name),
  topicsDelete: (topic) => ipcRenderer.invoke(CH.topicsDelete, topic),
  topicsKeep: (topic) => ipcRenderer.invoke(CH.topicsKeep, topic),
  onTopicsChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(CH.topicsChanged, handler);
    return () => ipcRenderer.removeListener(CH.topicsChanged, handler);
  },
  memorySearch: () => ipcRenderer.invoke(CH.memorySearch),
  memorySearchDownload: () => ipcRenderer.invoke(CH.memorySearchDownload),
  memorySearchCancel: () => ipcRenderer.invoke(CH.memorySearchCancel),
  onMemorySearch: (listener) => {
    const handler = (_e: IpcRendererEvent, status: MemorySearchStatus) => listener(status);
    ipcRenderer.on(CH.memorySearchChanged, handler);
    return () => ipcRenderer.removeListener(CH.memorySearchChanged, handler);
  },
  forgetEverything: () => ipcRenderer.invoke(CH.forgetEverything),
  getAppearance: () => ipcRenderer.invoke(CH.appearanceGet),
  setAppearance: (appearance) => ipcRenderer.invoke(CH.appearanceSet, appearance),
  searchLocation: () => ipcRenderer.invoke(CH.searchLocationGet),
  setSearchLocation: (profile) => ipcRenderer.invoke(CH.searchLocationSet, profile),
  getLanguage: () => ipcRenderer.invoke(CH.languageGet),
  setLanguage: (locale) => ipcRenderer.invoke(CH.languageSet, locale),
  getLock: () => ipcRenderer.invoke(CH.lockGet),
  unlock: () => ipcRenderer.invoke(CH.lockUnlock),
  setAppLock: (on) => ipcRenderer.invoke(CH.lockSet, on),
  getTrustedSites: () => ipcRenderer.invoke(CH.trustedSitesGet),
  addTrustedSite: (raw) => ipcRenderer.invoke(CH.trustedSitesAdd, raw),
  removeTrustedSite: (host) => ipcRenderer.invoke(CH.trustedSitesRemove, host),
  onLock: (listener) => {
    const handler = (_e: unknown, state: LockState) => listener(state);
    ipcRenderer.on(CH.lockChanged, handler);
    return () => ipcRenderer.removeListener(CH.lockChanged, handler);
  },
  onLanguage: (listener) => {
    const handler = (_e: IpcRendererEvent, locale: Locale) => listener(locale);
    ipcRenderer.on(CH.languageChanged, handler);
    return () => ipcRenderer.removeListener(CH.languageChanged, handler);
  },
  getPolicy: () => ipcRenderer.invoke(CH.policyGet),
  setPolicy: (settings) => ipcRenderer.invoke(CH.policySet, settings),
  onEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, event: AgentEvent | AgentEvent[]) => {
      if (Array.isArray(event)) {
        for (const item of event) listener(item);
      } else listener(event);
    };
    ipcRenderer.on(CH.event, handler);
    return () => ipcRenderer.removeListener(CH.event, handler);
  },
  listConnections: () => ipcRenderer.invoke(CH.connectionsList),
  connectionsOn: () => ipcRenderer.invoke(CH.connectionsOn),
  setConnection: (id, on) => ipcRenderer.invoke(CH.connectionsSet, id, on),
  setConnectionPart: (id, partId, on) => ipcRenderer.invoke(CH.connectionsSetPart, id, partId, on),
  connectConnection: (id) => ipcRenderer.invoke(CH.connectionsConnect, id),
  openPrivacySettings: (pane) => ipcRenderer.invoke(CH.connectionsPrivacy, pane),
  disconnectConnection: (id) => ipcRenderer.invoke(CH.connectionsDisconnect, id),
  addAccount: (id, provider, input) => ipcRenderer.invoke(CH.connectionsAddAccount, id, provider, input),
  removeAccount: (id, accountId) => ipcRenderer.invoke(CH.connectionsRemoveAccount, id, accountId),
  mailAppAccounts: () => ipcRenderer.invoke(CH.mailAppAccounts),
  listOutbox: () => ipcRenderer.invoke(CH.outboxList),
  cancelOutbox: (id) => ipcRenderer.invoke(CH.outboxCancel, id),
  dismissOutbox: (id) => ipcRenderer.invoke(CH.outboxDismiss, id),
  onOutbox: (listener) => {
    const handler = (_e: IpcRendererEvent, event: OutboxEvent) => listener(event);
    ipcRenderer.on(CH.outboxChanged, handler);
    return () => ipcRenderer.removeListener(CH.outboxChanged, handler);
  },
  addMcpServer: (server) => ipcRenderer.invoke(CH.connectionsAddMcp, server),
  removeConnection: (id) => ipcRenderer.invoke(CH.connectionsRemove, id),
  listActivity: () => ipcRenderer.invoke(CH.activityList),
  undoActivity: (id) => ipcRenderer.invoke(CH.activityUndo, id),
  onActivity: (listener) => {
    const handler = (_e: IpcRendererEvent, entries: ActivityEntry[]) => listener(entries);
    ipcRenderer.on(CH.activityChanged, handler);
    return () => ipcRenderer.removeListener(CH.activityChanged, handler);
  },
  listArtefacts: () => ipcRenderer.invoke(CH.artefactsList),
  openArtefact: (id) => ipcRenderer.invoke(CH.artefactsOpen, id),
  previewArtefact: (id) => ipcRenderer.invoke(CH.artefactsPreview, id),
  previewBounds: (bounds) => ipcRenderer.send(CH.previewBounds, bounds),
  previewClose: () => ipcRenderer.send(CH.previewClose),
  revealArtefact: (id) => ipcRenderer.invoke(CH.artefactsReveal, id),
  showShortcut: (name) => ipcRenderer.invoke(CH.shortcutShow, name),
  undoArtefact: (id) => ipcRenderer.invoke(CH.artefactsUndo, id),
  listAutomations: () => ipcRenderer.invoke(CH.automationsList),
  setAutomationEnabled: (id, enabled) => ipcRenderer.invoke(CH.automationsSet, id, enabled),
  addSuggestedAutomation: (id) => ipcRenderer.invoke(CH.automationsSuggest, id),
  deleteAutomation: (id) => ipcRenderer.invoke(CH.automationsDelete, id),
  runAutomation: (id) => ipcRenderer.invoke(CH.automationsRun, id),
  revokeAutomation: (id, what) => ipcRenderer.invoke(CH.automationsRevoke, id, what),
  automationLibrary: () => ipcRenderer.invoke(CH.automationsLibrary),
  installRecipe: (id, when) => ipcRenderer.invoke(CH.automationsInstall, id, when),
  installShortcut: (id) => ipcRenderer.invoke(CH.automationsShortcut, id),
  undoDeleteAutomation: () => ipcRenderer.invoke(CH.automationsUndoDelete),
  summarizeAutomation: (args) => ipcRenderer.invoke(CH.automationsSummarize, args),
  adjustAutomation: (args, when,callId,owner) => ipcRenderer.invoke(CH.automationsAdjust, args, when,callId,owner),
  onAutomations: (listener) => {
    const handler = (_e: IpcRendererEvent, rows: AutomationView[]) => listener(rows);
    ipcRenderer.on(CH.automationsChanged, handler);
    return () => ipcRenderer.removeListener(CH.automationsChanged, handler);
  },
  listWatches: () => ipcRenderer.invoke(CH.watchesList),
  setWatchEnabled: (id, enabled) => ipcRenderer.invoke(CH.watchesSet, id, enabled),
  setWatchEvery: (id, schedule) => ipcRenderer.invoke(CH.watchesEvery, id, schedule),
  deleteWatch: (id) => ipcRenderer.invoke(CH.watchesDelete, id),
  undoDeleteWatch: () => ipcRenderer.invoke(CH.watchesUndoDelete),
  runWatch: (id) => ipcRenderer.invoke(CH.watchesRun, id),
  acceptWatchCandidate: (id, url) => ipcRenderer.invoke(CH.watchesAccept, id, url),
  refuseWatchCandidate: (id, url) => ipcRenderer.invoke(CH.watchesRefuse, id, url),
  undoWatchSwitch: (id) => ipcRenderer.invoke(CH.watchesUndoSwitch, id),
  onWatches: (listener) => {
    const handler = (_e: IpcRendererEvent, rows: WatchView[]) => listener(rows);
    ipcRenderer.on(CH.watchesChanged, handler);
    return () => ipcRenderer.removeListener(CH.watchesChanged, handler);
  },
  onWatchOpen: (listener) => {
    const handler = (_e: IpcRendererEvent, id: string) => listener(id);
    ipcRenderer.on(CH.watchesOpen, handler);
    return () => ipcRenderer.removeListener(CH.watchesOpen, handler);
  },
  takeWatchOpen: () => ipcRenderer.invoke(CH.watchesTakeOpen),
  sendBattery: (level) => ipcRenderer.send(CH.watchesBattery, level),
  onArtefacts: (listener) => {
    const handler = (_e: IpcRendererEvent, rows: ArtefactView[]) => listener(rows);
    ipcRenderer.on(CH.artefactsChanged, handler);
    return () => ipcRenderer.removeListener(CH.artefactsChanged, handler);
  },
  readImage: (path) => ipcRenderer.invoke(CH.readImage, path),
  voiceStatus: (prepare) => ipcRenderer.invoke(CH.voiceStatus, prepare),
  voiceDownload: () => ipcRenderer.invoke(CH.voiceDownload),
  voiceDownloadCancel: () => ipcRenderer.invoke(CH.voiceDownloadCancel),
  onVoiceStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, status: VoiceStatus) => listener(status);
    ipcRenderer.on(CH.voiceChanged, handler);
    return () => ipcRenderer.removeListener(CH.voiceChanged, handler);
  },
  requestMic: (prepareCommand) => ipcRenderer.invoke(CH.requestMic, prepareCommand),
  transcribe: (wav,finalCommand) => ipcRenderer.invoke(CH.transcribe, wav,finalCommand),
  launchSpokenApp: text => ipcRenderer.invoke(CH.launchSpokenApp,text),
  synthesize: (text) => ipcRenderer.invoke(CH.synthesize, text),
  stopSpeaking: () => ipcRenderer.invoke(CH.stopSpeaking),
  vaultStatus: () => ipcRenderer.invoke(CH.vaultStatus),
  vaultUnlock: () => ipcRenderer.invoke(CH.vaultUnlock),
  vaultSet: (name, value, note) => ipcRenderer.invoke(CH.vaultSet, name, value, note),
  vaultDelete: (name) => ipcRenderer.invoke(CH.vaultDelete, name),
  onBrowserShortcut: listener => { const fn = (_e: IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value); ipcRenderer.on(CH.browserShortcut, fn); return () => ipcRenderer.removeListener(CH.browserShortcut, fn); },
  browserLibrary: query => ipcRenderer.invoke(CH.browserLibrary, query),
  browserAction: action => ipcRenderer.invoke(CH.browserAction, action),
  onBrowserLibrary: listener => { const fn = (_e: IpcRendererEvent, view: Parameters<typeof listener>[0]) => listener(view); ipcRenderer.on(CH.browserLibraryChanged, fn); return () => ipcRenderer.removeListener(CH.browserLibraryChanged, fn); },
  getBrowserDownloads: () => ipcRenderer.invoke(CH.browserDownloads),
  onBrowserDownloads: listener => { const fn = (_e: IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value); ipcRenderer.on(CH.browserDownloadsChanged, fn); return () => ipcRenderer.removeListener(CH.browserDownloadsChanged, fn); },
  onBrowserSelection: listener => { const fn = (_e: IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value); ipcRenderer.on(CH.browserSelection, fn); return () => ipcRenderer.removeListener(CH.browserSelection, fn); },
  getEmbedded: () => ipcRenderer.invoke(CH.embeddedGet),
  embeddedOpen: (url) => ipcRenderer.invoke(CH.embeddedOpen, url),
  travelOpen: (url) => ipcRenderer.invoke(CH.travelOpen, url),
  embeddedNavigate: (id, url) => ipcRenderer.invoke(CH.embeddedNavigate, id, url),
  embeddedHistory: (id, action) => ipcRenderer.invoke(CH.embeddedHistory, id, action),
  embeddedActivate: (id) => ipcRenderer.invoke(CH.embeddedActivate, id),
  embeddedClose: (id) => ipcRenderer.invoke(CH.embeddedClose, id),
  embeddedOpenOutside: (id) => ipcRenderer.invoke(CH.embeddedOpenOutside, id),
  embeddedDismissPasskey: (id) => ipcRenderer.invoke(CH.embeddedDismissPasskey, id),
  embeddedSignIn: (id) => ipcRenderer.invoke(CH.embeddedSignIn, id),
  embeddedSignInDone: () => ipcRenderer.invoke(CH.embeddedSignInDone),
  embeddedSignInCancel: () => ipcRenderer.invoke(CH.embeddedSignInCancel),
  embeddedBounds: (bounds) => ipcRenderer.send(CH.embeddedBounds, bounds),
  embeddedLayoutBegin: (cause) => ipcRenderer.sendSync(CH.embeddedLayoutBegin, cause),
  embeddedLayoutDrag: (active) => { ipcRenderer.sendSync(CH.embeddedLayoutDrag, active); },
  embeddedLayoutCommit: (epoch, bounds) => ipcRenderer.sendSync(CH.embeddedLayoutCommit, epoch, bounds),
  onEmbeddedLayoutInvalidated: (fn) => {
    const listener = () => fn();
    ipcRenderer.on(CH.embeddedLayoutInvalidated, listener);
    return () => ipcRenderer.removeListener(CH.embeddedLayoutInvalidated, listener);
  },
  onEmbeddedState: (listener) => {
    const handler = (_e: IpcRendererEvent, state: EmbeddedState) => listener(state);
    ipcRenderer.on(CH.embeddedState, handler);
    return () => ipcRenderer.removeListener(CH.embeddedState, handler);
  },
  getEngine: () => ipcRenderer.invoke(CH.engineGet),
  onEngine: (listener) => {
    const handler = (_e: IpcRendererEvent, view: EngineView) => listener(view);
    ipcRenderer.on(CH.engineChanged, handler);
    return () => ipcRenderer.removeListener(CH.engineChanged, handler);
  },
  engineSearch: (text) => ipcRenderer.invoke(CH.engineSearch, text),
  enginePopular: () => ipcRenderer.invoke(CH.enginePopular),
  engineInspect: (repo) => ipcRenderer.invoke(CH.engineInspect, repo),
  engineDownload: (req) => ipcRenderer.invoke(CH.engineDownload, req),
  engineTune: (id) => ipcRenderer.invoke(CH.engineTune, id),
  engineTuneCancel: () => ipcRenderer.invoke(CH.engineTuneCancel),
  engineCancel: () => ipcRenderer.invoke(CH.engineCancel),
  engineRemove: (id) => ipcRenderer.invoke(CH.engineRemove, id),
  debugPortOpen: () => ipcRenderer.invoke(CH.debugPortOpen),
  engineAddLocal: () => ipcRenderer.invoke(CH.engineAddLocal),
  engineWarm: (spec) => ipcRenderer.invoke(CH.engineWarm, spec),
  engineSetContext: (id, context) => ipcRenderer.invoke(CH.engineSetContext, id, context),
};

contextBridge.exposeInMainWorld("vunemi", api);
