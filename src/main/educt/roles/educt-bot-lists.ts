// Educt fork: the lists and notices a paired device gets, without the bots its person may not see
// (educt-bot-access.ts): the bot list (with its facts by bot) and roster, the rooms with such a bot,
// the chats' status and the notices (in the app, missed ones, and phone pushes) about their chats.
// A device whose person can't be limited (an admin, users off, no person) gets everything at no cost.
import {
  resolveRpcCallerIdentity,
  type RpcCallerIdentity
} from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductAuditBot } from '../audit/educt-audit'
import { eductBotsOfSession, eductDeviceSeesBot } from './educt-bot-access'
import { eductDeviceSeesChat } from '../chats/educt-chat-privacy'
import { eductRoleUserOf } from './educt-roles'

type Transport = Parameters<typeof resolveRpcCallerIdentity>[0]

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function deviceOf(caller: RpcCallerIdentity | undefined): string | undefined {
  return caller?.kind === 'paired-device' ? caller.deviceId : undefined
}

/** Whether a device's person is one the per-bot rules can hide anything from. */
function limited(deviceId: string | undefined): deviceId is string {
  const user = deviceId ? eductRoleUserOf({ kind: 'paired-device', deviceId }) : undefined
  return Boolean(user && user.role !== 'admin')
}

/** Whether a notice is about a chat (or a bot home) of a bot the device's person may not see. */
export function eductDeviceSeesNotice(deviceId: string | undefined, notice: unknown): boolean {
  if (!limited(deviceId)) {
    return true
  }
  const fields = fieldsOf(notice)
  const sessionId = text(fieldsOf(fields.structuredOrigin).sessionId)
  const home = text(fields.worktreeId)
  const bots = [
    ...(sessionId ? eductBotsOfSession(sessionId) : []),
    ...(home ? [eductAuditBot(null, null, home)?.id] : [])
  ]
  return (
    bots.every((botId) => !botId || eductDeviceSeesBot(deviceId, botId)) &&
    (!sessionId || eductDeviceSeesChat(deviceId, sessionId))
  )
}

/** A room is seen when every bot in it is. */
function seesRoom(deviceId: string | undefined, room: unknown): boolean {
  const fields = fieldsOf(room)
  const members = [
    ...(Array.isArray(fields.members) ? fields.members : []),
    ...(Array.isArray(fields.threads)
      ? fields.threads.flatMap((thread) => {
          const threadMembers = fieldsOf(thread).members
          return Array.isArray(threadMembers) ? threadMembers : []
        })
      : [])
  ]
  return members.every((member) => {
    const botId = text(fieldsOf(member).botId)
    return !botId || eductDeviceSeesBot(deviceId, botId)
  })
}

const FILTERS: Readonly<
  Record<string, { key: string; keeps: (deviceId: string, item: unknown) => boolean }>
> = {
  'bots.list': { key: 'bots', keeps: (deviceId, bot) => seesBotEntry(deviceId, bot) },
  'bots.roster': { key: 'bots', keeps: (deviceId, bot) => seesBotEntry(deviceId, bot) },
  'bots.groups.list': { key: 'groups', keeps: seesRoom },
  'notifications.getMissedSince': { key: 'notifications', keeps: eductDeviceSeesNotice }
}

function seesBotEntry(deviceId: string, bot: unknown): boolean {
  const botId = text(fieldsOf(bot).id)
  return !botId || eductDeviceSeesBot(deviceId, botId)
}

/** `bots.list` keeps facts by bot beside the list: Needs you counts, waits, a paired server's prompts. */
function withoutHiddenBotFacts(
  deviceId: string,
  fields: Record<string, unknown>
): Record<string, unknown> {
  const seen = (botId: string) => eductDeviceSeesBot(deviceId, botId)
  const byBot = (value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([botId]) => seen(botId)))
      : value
  return {
    ...fields,
    ...Object.fromEntries(
      ['needsYou', 'needsYouOthersLast', 'waits']
        .filter((key) => key in fields)
        .map((key) => [key, byBot(fields[key])])
    ),
    ...(Array.isArray(fields.pairedServerAskBotIds)
      ? {
          pairedServerAskBotIds: fields.pairedServerAskBotIds.filter(
            (botId) => typeof botId !== 'string' || seen(botId)
          )
        }
      : {})
  }
}

/** A list method's result, without what the caller's person may not see. */
export function eductFilterResult(
  methodName: string,
  transport: Transport,
  result: unknown
): unknown {
  const filter = FILTERS[methodName]
  const deviceId = filter ? deviceOf(resolveRpcCallerIdentity(transport)) : undefined
  if (!filter || !limited(deviceId) || typeof result !== 'object' || result === null) {
    return result
  }
  const listed: Record<string, unknown> = { ...result }
  const fields = methodName === 'bots.list' ? withoutHiddenBotFacts(deviceId, listed) : listed
  const items = fields[filter.key]
  return Array.isArray(items)
    ? { ...fields, [filter.key]: items.filter((item) => filter.keeps(deviceId, item)) }
    : fields
}

/** For the chats' status stream: whether the device's person may see a chat. */
export function eductListsSession(deviceId: string | undefined): (sessionId: string) => boolean {
  return (sessionId) =>
    !limited(deviceId) ||
    (eductBotsOfSession(sessionId).every((botId) => eductDeviceSeesBot(deviceId, botId)) &&
      eductDeviceSeesChat(deviceId, sessionId))
}
