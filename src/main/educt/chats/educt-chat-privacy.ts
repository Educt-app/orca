// Educt fork: a private chat (educt-chat-owners.ts) answers only its owner and an admin. A request
// naming it answers as for a chat that isn't there; the bot's chat lists and tree, the workspace's
// tabs, the chats' status and the notices leave it out.
import type { RpcMethodShare } from '../../../shared/bots/bot-share-rpc-methods'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eductHomeBot } from '../roles/educt-bot-access'
import { eductRoleUserOf } from '../roles/educt-roles'
import type { EductUser } from '../users/educt-users-file'
import { eductChatOwner, eductRecordChatOwner } from './educt-chat-owners'

export const EDUCT_CHAT_HIDDEN = 'Chat não encontrado neste servidor.'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** Whether a person sees a chat: theirs, no one's, or any chat for an admin. Without rules (users
 *  off, not a paired device) every chat; a device bound to no one, only the shared ones. */
export function eductUserSeesChat(user: EductUser | null | undefined, sessionId: string): boolean {
  if (user === undefined || user?.role === 'admin') {
    return true
  }
  const owner = eductChatOwner(sessionId)
  return owner === undefined || owner === user?.id
}

/** The person whose rules apply to a paired device; undefined when none do. */
function personOfDevice(deviceId: string | undefined): EductUser | null | undefined {
  return deviceId ? eductRoleUserOf({ kind: 'paired-device', deviceId }) : undefined
}

export function eductDeviceSeesChat(deviceId: string | undefined, sessionId: string): boolean {
  return eductUserSeesChat(personOfDevice(deviceId), sessionId)
}

const ADDRESS_PREFIX = 'orca_session_id:'
const TAB_PREFIX = 'structured-agent-session-'

/** A chat id as a request may spell it: bare, as an `orca_session_id:` address, or as its tab. */
function chatIdOf(value: unknown): string | undefined {
  const id = text(value) ?? text(fieldsOf(value).sessionId)
  return id?.startsWith(ADDRESS_PREFIX)
    ? id.slice(ADDRESS_PREFIX.length)
    : id?.startsWith(TAB_PREFIX)
      ? id.slice(TAB_PREFIX.length)
      : id
}

/** The chats a request names: by upstream's share declaration, and by the fields that name one (an
 *  `agent.*` method's `id`, a chat it forks or resumes from, a tab of it). */
function sessionsNamed(
  method: { name: string; share?: RpcMethodShare },
  params: unknown
): string[] {
  const fields = fieldsOf(params)
  const share = method.share
  const shared =
    share && share !== 'not-shared' && share.kind === 'chat' ? share.sessionId(params) : undefined
  const tabId = text(fields.tabId)
  return [
    shared,
    fields.sessionId,
    fieldsOf(fields.envelope).sessionId,
    fields.chatId,
    fields.sourceSessionId,
    fields.targetSessionId,
    fields.forkFrom,
    fields.resumeFrom,
    method.name.startsWith('agent.') ? fields.id : undefined,
    tabId?.startsWith(TAB_PREFIX) ? tabId : undefined,
    ...(Array.isArray(fields.sessionIds) ? fields.sessionIds : [])
  ].flatMap((value) => {
    const sessionId = chatIdOf(value)
    return sessionId ? [sessionId] : []
  })
}

/** Why the caller may not make a request naming another person's private chat; null when they may. */
export function eductChatRefusal(
  method: { name: string; share?: RpcMethodShare },
  caller: RpcCallerIdentity | undefined,
  params: unknown
): string | null {
  const user = eductRoleUserOf(caller)
  return sessionsNamed(method, params).every((sessionId) => eductUserSeesChat(user, sessionId))
    ? null
    : EDUCT_CHAT_HIDDEN
}

/** A chat about to open in `worktree` (a workspace selector) is its person's when that is a bot's
 *  home: claimed before it exists, so no list shows it to anyone else. An id the server minted
 *  (`fresh`) is new; a client's is claimed only once the chats on the server show it is. Returns
 *  whether the claim was made, or put off until the chat opens. */
export function eductClaimChatIn(
  caller: RpcCallerIdentity | undefined,
  worktree: string | undefined,
  sessionId: string | undefined,
  { fresh = false }: { fresh?: boolean } = {}
): 'claimed' | 'later' | 'no' {
  // An agent through a person's pairing opens a shared chat.
  const user =
    caller?.kind === 'paired-device' && caller.agent ? undefined : eductRoleUserOf(caller)
  if (!user || !sessionId || !eductHomeBot(worktree)) {
    return 'no'
  }
  const store = getStructuredAgentSessionHost()?.deps.store
  if (!fresh && !store) {
    return 'later'
  }
  if (!fresh && store?.getConversation(sessionId)) {
    return 'no'
  }
  eductRecordChatOwner(sessionId, user.id)
  return 'claimed'
}

/** Creates admitted before the chats were on the server, by chat, with when they were admitted. A
 *  create that throws leaves its entry; only the first moments after the server starts add any. */
const putOff = new Map<string, number>()

/** `agentSession.create` names the new chat's id and the home as it is admitted. */
export function eductClaimNewChat(
  methodName: string,
  caller: RpcCallerIdentity | undefined,
  params: unknown
): void {
  const fields = fieldsOf(params)
  const sessionId = text(fieldsOf(fields.envelope).sessionId)
  if (
    methodName === 'agentSession.create' &&
    sessionId &&
    eductClaimChatIn(caller, text(fields.worktree), sessionId) === 'later'
  ) {
    putOff.set(sessionId, Date.now())
  }
}

/** A create put off at admission is claimed once it answers, when the chat it opened was founded
 *  after it was admitted: upstream's create also opens a chat that already exists, by its id. */
export function eductClaimCreatedChat(
  methodName: string,
  caller: RpcCallerIdentity | undefined,
  params: unknown,
  result: unknown
): void {
  const fields = fieldsOf(params)
  const answer = fieldsOf(result)
  const sessionId = text(fieldsOf(fields.envelope).sessionId)
  const admittedAt = sessionId === undefined ? undefined : putOff.get(sessionId)
  if (methodName !== 'agentSession.create' || !sessionId || admittedAt === undefined) {
    return
  }
  putOff.delete(sessionId)
  const founded = getStructuredAgentSessionHost()?.deps.store.getConversation(sessionId)?.createdAt
  if (answer.ok === false || 'refusal' in answer || founded === undefined || founded < admittedAt) {
    return
  }
  eductClaimChatIn(caller, text(fields.worktree), sessionId, { fresh: true })
}

type TabsSnapshot = {
  tabs: readonly { type: string; id: string }[]
  activeTabId: string | null
  tabGroups?: readonly {
    tabOrder: readonly string[]
    activeTabId?: string | null
    recentTabIds?: readonly string[]
  }[]
}

/** A workspace's tabs as a device's person sees them: without another person's private chats. A
 *  group keeps its place even when emptied, so the tab layout still names every group. */
export function eductTabsFor<T extends TabsSnapshot>(deviceId: string | undefined, snapshot: T): T {
  const user = personOfDevice(deviceId)
  if (!user || user.role === 'admin') {
    return snapshot
  }
  const hidden = new Set(
    snapshot.tabs.flatMap((tab) => {
      const sessionId = tab.type === 'agent-session' ? text(fieldsOf(tab).sessionId) : undefined
      return sessionId && !eductUserSeesChat(user, sessionId) ? [tab.id] : []
    })
  )
  if (hidden.size === 0) {
    return snapshot
  }
  const kept = (id: string) => !hidden.has(id)
  return {
    ...snapshot,
    tabs: snapshot.tabs.filter((tab) => kept(tab.id)),
    ...(snapshot.tabGroups
      ? {
          tabGroups: snapshot.tabGroups.map((group) => ({
            ...group,
            tabOrder: group.tabOrder.filter(kept),
            activeTabId: group.activeTabId && kept(group.activeTabId) ? group.activeTabId : null,
            ...(group.recentTabIds ? { recentTabIds: group.recentTabIds.filter(kept) } : {})
          }))
        }
      : {}),
    ...(snapshot.activeTabId && !kept(snapshot.activeTabId)
      ? { activeTabId: null, activeTabType: null }
      : {})
  }
}

/** A list of chats (`chats` or `sessions`, each named by `id`, `chatId` or `sessionId`), and a chat
 *  tree's `workspaceChats`, without another person's private chats. */
export function eductChatListFor(deviceId: string | undefined, result: unknown): unknown {
  const user = personOfDevice(deviceId)
  const fields = fieldsOf(result)
  if (user === undefined || user?.role === 'admin') {
    return result
  }
  const seen = (entry: unknown) => {
    const row = fieldsOf(entry)
    const chatId = chatIdOf(row.id) ?? chatIdOf(row.chatId) ?? chatIdOf(row.sessionId)
    return !chatId || eductUserSeesChat(user, chatId)
  }
  const workspaceChats = fieldsOf(fields.workspaceChats)
  return {
    ...fields,
    ...(Array.isArray(fields.chats) ? { chats: fields.chats.filter(seen) } : {}),
    ...(Array.isArray(fields.sessions) ? { sessions: fields.sessions.filter(seen) } : {}),
    ...('workspaceChats' in fields
      ? {
          workspaceChats: Object.fromEntries(
            Object.entries(workspaceChats).filter(([, chatId]) => seen({ chatId }))
          )
        }
      : {})
  }
}
