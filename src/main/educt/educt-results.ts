// Educt fork: an answer on its way to a paired device, as its person may see it (the bots and chats
// they reach, who wrote each room post, their own marks on the bots' items, who changed a bot's
// memory, their own account among the host's settings), and the private chat a create made once
// the chats were on.
import {
  eductAccountAnswer,
  eductAccountUsageFor,
  eductSettingsFor
} from './accounts/educt-claude-account-views'
import { resolveRpcCallerIdentity } from '../runtime/rpc/callers/rpc-caller-identity'
import { eductChatListFor, eductClaimCreatedChat, eductTabsFor } from './chats/educt-chat-privacy'
import { eductBotsWithOwnMarks } from './items/educt-item-marks'
import { eductMemoryHistoryFor } from './memory/educt-memory-authors'
import { eductFilterResult } from './roles/educt-bot-lists'
import { eductRoleUserOf } from './roles/educt-roles'
import { eductRoomPageFor } from './rooms/educt-room-authors'

type Transport = Parameters<typeof resolveRpcCallerIdentity>[0]

/** Answers that list chats: a bot's list, tree and search, and the chats a restart can resume. */
const CHAT_LISTS: ReadonlySet<string> = new Set([
  'bots.chats',
  'bots.chatTree',
  'bots.chats.search',
  'agentSession.restartResumable'
])

/** Answers that carry bots' records, and with them the item marks. */
const BOT_RECORDS: ReadonlySet<string> = new Set(['bots.list', 'bots.create', 'bots.update'])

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
  { method: { name: methodName }, params }: { method: { name: string }; params: unknown },
  transport: Transport,
  result: unknown
): unknown {
  const caller = resolveRpcCallerIdentity(transport)
  eductClaimCreatedChat(methodName, caller, params, result)
  const deviceId = caller?.kind === 'paired-device' ? caller.deviceId : undefined
  const listed = eductFilterResult(methodName, transport, result)
  if (methodName === 'bots.groups.read') {
    return eductRoomPageFor(eductRoleUserOf(caller), listed)
  }
  if (CHAT_LISTS.has(methodName)) {
    return eductChatListFor(deviceId, listed)
  }
  if (methodName === 'bots.memory.history') {
    return eductMemoryHistoryFor(deviceId, listed)
  }
  if (BOT_RECORDS.has(methodName)) {
    return eductBotsWithOwnMarks(caller, listed)
  }
  if (methodName === 'settings.get' || methodName === 'settings.getAgentLaunch') {
    return eductSettingsFor(eductRoleUserOf(caller), listed)
  }
  if (methodName === 'agentSession.accountUsage') {
    return eductAccountUsageFor(eductRoleUserOf(caller), listed)
  }
  if (methodName.startsWith('accounts.')) {
    return eductAccountAnswer(methodName, eductRoleUserOf(caller), params, listed)
  }
  return methodName.startsWith('session.tabs.') ? tabsFor(deviceId, listed) : listed
}
