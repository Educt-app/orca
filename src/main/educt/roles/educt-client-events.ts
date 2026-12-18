// Educt fork: what a paired device's person hears on the client-events stream
// (`runtime.clientEvents.subscribe`): nothing about a bot they may not see, a room with such a bot,
// another person's private chat, or a hidden bot's home. What these notices make an app re-read is
// filtered on its own (educt-results.ts), so the rest pass as they are.
import type { RuntimeClientEvent } from '../../../shared/remote-runtime/session-graph/runtime-client-events'
import type { BotChangeKind } from '../../../shared/bots/bot-change-scope'
import { ptyWorkspaceOf } from '../../runtime/terminal/records/pty-audience'
import { eductDeviceSeesBot, eductHomeBot, eductRoomBots } from './educt-bot-access'
import { eductListsSession } from './educt-bot-lists'
import { eductRoleUserOf } from './educt-roles'

type BotsChanged = Extract<RuntimeClientEvent, { type: 'botsChanged' }>

const TAB_PREFIX = 'structured-agent-session-'

function byBot<T>(
  map: Readonly<Record<string, T>> | undefined,
  sees: (botId: string) => boolean
): Record<string, T> | undefined {
  return map && Object.fromEntries(Object.entries(map).filter(([botId]) => sees(botId)))
}

/** A bots notice about the bots the person sees: other bots' ids, kinds, items, counts and rooms
 *  left out; null when it was about none of theirs. */
function botsChangedFor(event: BotsChanged, deviceId: string): BotsChanged | null {
  const sees = (botId: string) => eductDeviceSeesBot(deviceId, botId)
  // A room the store doesn't have (deleted) passes, so a view still open on it learns it is gone.
  const seesRoom = (groupId: unknown) =>
    typeof groupId !== 'string' || eductRoomBots(groupId).every(sees)
  const botIds = event.botIds?.filter(sees)
  // A kind `kindBots` names for hidden bots alone is not about the person's.
  const about = (kind: BotChangeKind) => event.kindBots?.[kind]?.some(sees) ?? true
  const kinds = event.kinds?.filter(about)
  if (botIds?.length === 0 || kinds?.length === 0) {
    return null
  }
  const kindBots =
    event.kindBots &&
    Object.fromEntries(
      Object.entries(event.kindBots).map(([kind, ids]) => [kind, ids?.filter(sees)])
    )
  const needsYou = event.needsYou && {
    ...event.needsYou,
    counts: byBot(event.needsYou.counts, sees) ?? {},
    ...(event.needsYou.othersLast ? { othersLast: byBot(event.needsYou.othersLast, sees) } : {})
  }
  return {
    ...event,
    ...(botIds ? { botIds } : {}),
    ...(kinds ? { kinds } : {}),
    ...(kindBots ? { kindBots } : {}),
    ...(needsYou ? { needsYou } : {}),
    ...(event.itemUids ? { itemUids: byBot(event.itemUids, sees) } : {}),
    ...(event.groupIds ? { groupIds: event.groupIds.filter(seesRoom) } : {}),
    ...(event.receivedGroupIds ? { receivedGroupIds: event.receivedGroupIds.filter(seesRoom) } : {})
  }
}

type EventOf<T extends RuntimeClientEvent['type']> = Extract<RuntimeClientEvent, { type: T }>
type Decision<T extends RuntimeClientEvent['type']> =
  | 'pass'
  | ((event: EventOf<T>, deviceId: string) => RuntimeClientEvent | null)

/** Whether a workspace is anything but a hidden bot's home. */
function seesWorkspace(deviceId: string, workspaceId: string | null | undefined): boolean {
  const home = eductHomeBot(workspaceId ?? undefined)
  return home === undefined || eductDeviceSeesBot(deviceId, home)
}

/** An event about a workspace, unless it is a hidden bot's home. */
const byHome =
  <T extends RuntimeClientEvent['type']>(
    workspaceOf: (event: EventOf<T>) => string | null | undefined
  ): Decision<T> =>
  (event, deviceId) =>
    seesWorkspace(deviceId, workspaceOf(event)) ? event : null

/** One decision per event type, so a type upstream adds can't reach a person without one. */
const DECISIONS: { [T in RuntimeClientEvent['type']]: Decision<T> } = {
  botsChanged: botsChangedFor,
  orchestrationSessionWorkersChanged: (event, deviceId) =>
    eductListsSession(deviceId)(event.sessionId) ? event : null,
  nativeChatLaunchDraftResolved: (event, deviceId) => {
    const tab = event.tabId.startsWith(TAB_PREFIX) ? event.tabId.slice(TAB_PREFIX.length) : null
    return tab === null || eductListsSession(deviceId)(tab) ? event : null
  },
  // Another person's reads of the chats they see; none of theirs: no event.
  notificationAttentionAcknowledged: (event, deviceId) => {
    const { worktree, reads } = event.acknowledgement
    const seen = reads.filter((read) => eductListsSession(deviceId)(read.sessionId))
    const home = eductHomeBot(worktree?.workspaceId)
    return (reads.length > 0 && seen.length === 0) ||
      (home !== undefined && !eductDeviceSeesBot(deviceId, home))
      ? null
      : { ...event, acknowledgement: { ...event.acknowledgement, reads: seen } }
  },
  pullRequestChanged: byHome((event) => event.worktreeId),
  activateWorktree: byHome((event) => event.worktreeId),
  // A terminal agent's notice for a workspace: without a hidden bot's home.
  terminalAgentAttention: byHome((event) => event.worktreeId),
  // Lists of workspaces: without a hidden bot's home; none left of those it named, no event.
  worktreesChanged: (event, deviceId) =>
    event.sortOrders
      ? {
          ...event,
          sortOrders: event.sortOrders.filter((row) => seesWorkspace(deviceId, row.worktreeId))
        }
      : event,
  gitStatusChanged: (event, deviceId) => {
    const worktreeIds = event.worktreeIds?.filter((id) => seesWorkspace(deviceId, id))
    return worktreeIds?.length === 0 && event.worktreeIds?.length
      ? null
      : { ...event, ...(worktreeIds ? { worktreeIds } : {}) }
  },
  linearLinkedIssueUpdated: byHome((event) => event.worktreeId),
  workspaceMetadataSet: byHome((event) => event.worktreeId),
  worktreeTerminalSleepState: byHome((event) => event.worktreeId),
  terminalSideEffects: byHome(
    (event) => event.batch.worktreeId ?? ptyWorkspaceOf(event.batch.ptyId)
  ),
  // About no one bot or chat: re-read triggers whose answers are filtered, or the host's own state.
  reposChanged: 'pass',
  agentListChanged: 'pass',
  worktreeRowsChanged: 'pass',
  agentOrchestrationChanged: 'pass',
  // A setting of the server, with no bot or chat in it.
  botQueueFollowUpsChanged: 'pass',
  nativeChatQueueFollowUpsChanged: 'pass',
  nativeChatCiResultLinesChanged: 'pass',
  activityMarksChanged: 'pass',
  sshStateChanged: 'pass',
  relayHostsChanged: 'pass',
  relayHostRowsChanged: 'pass',
  settingsChanged: 'pass',
  workspaceViewChanged: 'pass',
  automationsChanged: 'pass',
  agentCliUpdateFinished: 'pass',
  mcpServersChanged: 'pass',
  browserProfilesChanged: 'pass',
  workspaceCleanupRunFinished: 'pass',
  peerMailReturned: 'pass',
  sidebarInputsChanged: 'pass'
}

type AnyDecision =
  | 'pass'
  | ((event: RuntimeClientEvent, deviceId: string) => RuntimeClientEvent | null)

/** The event as the device's person may hear it; null when it is not theirs to hear. */
export function eductClientEventFor(
  deviceId: string | undefined,
  event: RuntimeClientEvent
): RuntimeClientEvent | null {
  const user = deviceId ? eductRoleUserOf({ kind: 'paired-device', deviceId }) : undefined
  if (!deviceId || user === undefined || user?.role === 'admin') {
    return event
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the table's entry for this event's type takes this event's type.
  const decision = DECISIONS[event.type] as AnyDecision
  return decision === 'pass' ? event : decision(event, deviceId)
}

/** `deliver`, for the events the device's person may hear. */
export function eductHeardBy(
  deviceId: string | undefined,
  deliver: (event: RuntimeClientEvent) => void
): (event: RuntimeClientEvent) => void {
  return (event) => {
    const heard = eductClientEventFor(deviceId, event)
    if (heard) {
      deliver(heard)
    }
  }
}
