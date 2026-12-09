// Educt fork: a private chat (educt-chat-owners.ts) answers only its owner and an admin. A request
// naming it answers as for a chat that isn't there; the bot's chat lists and tree, the workspace's
// tabs, the chats' status and the notices leave it out.
import type { RpcMethodShare } from '../../../shared/bots/bot-share-rpc-methods'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductAuditBot } from '../audit/educt-audit'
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

/** Whether a person sees a chat: theirs, no one's, or any chat for an admin. */
export function eductUserSeesChat(user: EductUser | null | undefined, sessionId: string): boolean {
  if (!user || user.role === 'admin') {
    return true
  }
  const owner = eductChatOwner(sessionId)
  return owner === undefined || owner === user.id
}

/** The person whose rules apply to a paired device; undefined when none do. */
function personOfDevice(deviceId: string | undefined): EductUser | null | undefined {
  return deviceId ? eductRoleUserOf({ kind: 'paired-device', deviceId }) : undefined
}

export function eductDeviceSeesChat(deviceId: string | undefined, sessionId: string): boolean {
  return eductUserSeesChat(personOfDevice(deviceId), sessionId)
}

/** The chats a request names: by upstream's share declaration, and by the fields that name one. */
function sessionsNamed(method: { share?: RpcMethodShare }, params: unknown): string[] {
  const fields = fieldsOf(params)
  const share = method.share
  const shared =
    share && share !== 'not-shared' && share.kind === 'chat' ? share.sessionId(params) : undefined
  return [
    shared,
    text(fields.sessionId),
    text(fieldsOf(fields.envelope).sessionId),
    text(fields.chatId)
  ].flatMap((sessionId) => (sessionId ? [sessionId] : []))
}

/** Why the caller may not make a request naming another person's private chat; null when they may. */
export function eductChatRefusal(
  method: { share?: RpcMethodShare },
  caller: RpcCallerIdentity | undefined,
  params: unknown
): string | null {
  const user = eductRoleUserOf(caller)
  return sessionsNamed(method, params).every((sessionId) => eductUserSeesChat(user, sessionId))
    ? null
    : EDUCT_CHAT_HIDDEN
}

/** A chat about to open in `worktree` (a workspace selector) is its person's when that is a bot's
 *  home. Called before the chat exists, so no list ever shows it to anyone else. */
export function eductClaimChatIn(
  caller: RpcCallerIdentity | undefined,
  worktree: string | undefined,
  sessionId: string | undefined
): void {
  const user = eductRoleUserOf(caller)
  if (user && sessionId && eductHomeBot(worktree)) {
    eductRecordChatOwner(sessionId, user.id)
  }
}

/** `agentSession.create` names the new chat's id and the home as it is admitted. */
export function eductClaimNewChat(
  methodName: string,
  caller: RpcCallerIdentity | undefined,
  params: unknown
): void {
  const fields = fieldsOf(params)
  if (methodName === 'agentSession.create') {
    eductClaimChatIn(caller, text(fields.worktree), text(fieldsOf(fields.envelope).sessionId))
  }
}

/** A chat a person's create or launch opened, once it exists, for a home named some other way than
 *  `folder:` and known only by where the chat opened. */
export function eductClaimOpenedChat(
  methodName: string,
  caller: RpcCallerIdentity | undefined,
  result: unknown
): void {
  const user = eductRoleUserOf(caller)
  if (!user || (methodName !== 'agent.launch' && methodName !== 'agentSession.create')) {
    return
  }
  const fields = fieldsOf(result)
  const sessionId =
    text(fieldsOf(fields.outcome).sessionId) ??
    text(fields.sessionId) ??
    text(fieldsOf(fields.value).sessionId)
  if (sessionId && eductAuditBot(null, sessionId)) {
    eductRecordChatOwner(sessionId, user.id)
  }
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

/** A bot's chat list (`chats[].id`) or tree (`chats[].chatId`) without another person's private chats. */
export function eductChatListFor(deviceId: string | undefined, result: unknown): unknown {
  const user = personOfDevice(deviceId)
  const fields = fieldsOf(result)
  if (!user || user.role === 'admin' || !Array.isArray(fields.chats)) {
    return result
  }
  return {
    ...fields,
    chats: fields.chats.filter((chat) => {
      const chatId = text(fieldsOf(chat).id) ?? text(fieldsOf(chat).chatId)
      return !chatId || eductUserSeesChat(user, chatId)
    })
  }
}
