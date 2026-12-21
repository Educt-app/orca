// Educt fork: what a reader may call: the methods that only read (lists, reads, subscriptions, the
// views a client opens to watch a chat or a terminal), and the calls that only set up the reader's own
// connection. Every other method is refused to a reader, so one upstream adds stays closed until it
// is put here. Grouped by namespace; each group lists the method names after it.
const READS_BY_NAMESPACE: Readonly<Record<string, string>> = {
  accounts: 'list subscribe unsubscribe',
  agent: 'list read show wait',
  agentActivity: 'marks',
  agentCliUpdate: 'subscribe',
  agentSession:
    'accountUsage agents commands continuationContext conversationOutline currentRequests earlierOperations find handoffStatus history item mcpAppDocument modelCatalog options readVisual readVisualImage sendRecorded subscribe subscribeAvailability subscribeStatus subscribeTurnCompletions unsubscribe',
  agentSessionAttachment: 'read readTextChunk',
  aiVault: 'listSessions resolveSessionTitles searchSessions searchStatus',
  artifacts: 'getPublishedLink list mobileAvailability mobileList',
  automation: 'list show',
  bitbucket: 'status',
  bots: 'access.list activity avatar.read chatTree chats chats.search educt.me folders.list composio.app composio.apps composio.connections composio.eventsStatus composio.key composio.status googleSetup.read groups.list groups.read groups.turnRows import.sources items.list items.owner.list items.owner.show items.owner.status items.show list memory.history roster share.status share.view tidyUp.get tools.context tools.details tools.list tools.problems work.list',
  browser:
    'find get identity.get intercept.list readImage readPrintPdf screencast.unsubscribe snapshot wait',
  computer: 'capabilities',
  connector: 'slackMirror.status',
  emulator: 'availability list listDevices listSimulators',
  files:
    'hostPathsExist list listAll listMarkdownDocuments pathsExist read readChatImage readChunk readDir readDocPreview readDocPreviewChunk readPreview readTerminalArtifact readTerminalArtifactChunk readTerminalArtifactPreview resolveTerminalPath search searchPaths stat statTerminalArtifact unwatch watch',
  folderWorkspace: 'getPathStatus list show',
  git: 'blame diff history refs status taskFolderMemberDiff taskFolderStatus',
  github:
    'countWorkItems listAssignableUsers listBindableAccounts listIssues listLabels listWorkItems project.listAccessible project.listAssignableUsersBySlug project.listIssueTypesBySlug project.listLabelsBySlug project.listViews project.resolveRef project.viewTable',
  gitlab: 'listAssignableUsers listIssues listLabels listMRs listWorkItems',
  host: 'wsl.listDistros',
  hostedReview: 'detectProvider getCreationEligibility',
  jira: 'getIssue getIssueStream getProjectStatusOrder listAssignableUsers listCreateFields listFavouriteFilters listIssueTypes listIssues listPriorities listProjects listTransitions lookupIssueSummary readStatus searchIssues searchUsers status',
  layout: 'getRemoteSnapshots subscribe unsubscribe',
  linear:
    'getCustomView getIssue getProject listCustomViewIssues listCustomViewProjects listCustomViews listIssues listProjectIssues listProjects listTeams resolveCurrentIssue searchIssues status',
  linkPreview: 'get image',
  managedRuntime: 'subscribe',
  managedServer: 'status',
  markdown: 'readTab',
  mcpServers: 'details list previewPaste problems',
  mobileRelay: 'hosts.list',
  nativeChat: 'readSession subscribe unsubscribe',
  notifications: 'getMissedSince reportDesktopPresence subscribe unsubscribe',
  orcaAccount: 'status subscribe unsubscribe',
  orchestration:
    'callerShow dispatchShow gateList partyLocation requestShow runCurrent runList runShow sessionWorkers taskList workerApprovalsSubscribe workerApprovalsUnsubscribe workerList workerShow workerTranscript',
  pairedServerAsks: 'list',
  plugins: 'list readPanelEntry',
  project: 'list readInlineIcons',
  projectGroup: 'list',
  projectHostSetup: 'list',
  reference: 'find list',
  repo: 'list searchRefs show',
  runtime:
    'automaticWork.status clientCapabilities.update clientEvents.subscribe clientEvents.unsubscribe',
  session:
    'readTerminalScrollback tabs.list tabs.listAll tabs.subscribe tabs.subscribeAll tabs.terminalShellChoices tabs.unsubscribe tabs.unsubscribeAll',
  settings: 'get getAgentLaunch getTerminalQuickCommands',
  skills: 'getInstallProgress listManagedInstalls planBundledOrca previewDelete previewInstall',
  speech: 'models.list openAiKey.status',
  ssh: 'getState listEditableTargets listRemovedTargetLabels listTargetSummaries listTargets',
  stats: 'summary',
  status: 'get',
  terminal:
    'ackOutput agentId agentStatus getAutoRestoreFit getDisplayMode inspectProcess isRunningAgent list multiplex read readKittyFile resolveActive resolveIdentity resolvePane show subscribe subscribeClaudeAgentViews unsubscribe wait',
  ui: 'get getJiraQuickFilters getJiraSavedFilters',
  updater: 'getStatus',
  webhooks: 'calls list',
  workspaceCleanup: 'getCachedScan preview',
  workspacePorts: 'probePage',
  worktree:
    'autoName.availability autoName.wait detectedList lineageList list listRetiredNames previewNestedRemoval ps resolveCallerParent resolveMrBase resolvePrBase show'
}

export const EDUCT_READER_METHODS: ReadonlySet<string> = new Set(
  Object.entries(READS_BY_NAMESPACE).flatMap(([namespace, names]) =>
    names.split(' ').map((name) => `${namespace}.${name}`)
  )
)
