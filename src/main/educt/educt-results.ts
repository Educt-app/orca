// Educt fork: an answer on its way to a paired device, as its person may see it (the bots and chats
// they reach, who wrote each room post), and what an answer records (a private chat a launch opened).
import { resolveRpcCallerIdentity } from '../runtime/rpc/callers/rpc-caller-identity'
import { eductChatListFor, eductClaimOpenedChat, eductTabsFor } from './chats/educt-chat-privacy'
import { eductFilterResult } from './roles/educt-bot-lists'
import { eductRoleUserOf } from './roles/educt-roles'
import { eductRoomPageFor } from './rooms/educt-room-authors'

type Transport = Parameters<typeof resolveRpcCallerIdentity>[0]

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** A tab snapshot, or a list of them (`snapshots`), without another person's private chats. */
function tabsFor(deviceId: string | undefined, result: unknown): unknown {
  const fields = fieldsOf(result)
  if (Array.isArray(fields.tabs) && 'activeTabId' in fields) {
    return eductTabsFor(deviceId, {
      ...fields,
      tabs: fields.tabs,
      activeTabId: typeof fields.activeTabId === 'string' ? fields.activeTabId : null
    })
  }
  return Array.isArray(fields.snapshots)
    ? { ...fields, snapshots: fields.snapshots.map((snapshot) => tabsFor(deviceId, snapshot)) }
    : result
}

export function eductAfterResult(
  methodName: string,
  transport: Transport,
  result: unknown
): unknown {
  const caller = resolveRpcCallerIdentity(transport)
  const deviceId = caller?.kind === 'paired-device' ? caller.deviceId : undefined
  eductClaimOpenedChat(methodName, caller, result)
  const listed = eductFilterResult(methodName, transport, result)
  if (methodName === 'bots.groups.read') {
    return eductRoomPageFor(eductRoleUserOf(caller), listed)
  }
  if (methodName === 'bots.chats' || methodName === 'bots.chatTree') {
    return eductChatListFor(deviceId, listed)
  }
  return methodName.startsWith('session.tabs.') ? tabsFor(deviceId, listed) : listed
}
