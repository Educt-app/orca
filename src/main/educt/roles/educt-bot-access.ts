// Educt fork: what each person reaches of each bot, by the `bots` rules in educt-users.json. A request
// reaches a bot by naming it: its id, one of its chats, its home folder, or a room it is in. `none`
// hides the bot: a request naming it answers as for a bot that isn't there, and lists and notices
// leave it out. `read` only shows it. An admin reaches every bot; a reader never talks.
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcMethodShare } from '../../../shared/bots/bot-share-rpc-methods'
import { eductAuditBot } from '../audit/educt-audit'
import { eductRoomPosts } from '../rooms/educt-room-store'
import { eductBotRulesNow } from '../users/educt-device-registry'
import type {
  EductBotApproval,
  EductBotBusy,
  EductBotLevel,
  EductUser
} from '../users/educt-users-file'
import { EDUCT_READER_METHODS } from './educt-reader-methods'
import { eductRoleUserOf } from './educt-roles'

export const EDUCT_BOT_HIDDEN = 'Bot não encontrado neste servidor.'
const READ_ONLY = 'Você só pode ver este bot neste servidor, não mudar nem conversar.'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** How far a person reaches a bot. */
export function eductBotLevel(user: EductUser, botId: string): EductBotLevel {
  if (user.role === 'admin') {
    return 'talk'
  }
  const rules = eductBotRulesNow(botId)
  const level = rules?.access?.[user.id] ?? rules?.others ?? 'talk'
  return user.role === 'reader' && level === 'talk' ? 'read' : level
}

/** A room's bots: its members' and its threads' members'. */
function roomBots(groupId: string): string[] {
  try {
    const group = eductRoomPosts()?.get(groupId)
    return group
      ? [...group.members, ...(group.threads ?? []).flatMap((thread) => thread.members)].map(
          ({ botId }) => botId
        )
      : []
  } catch {
    return []
  }
}

/** A chat's bots: the bot whose home it opens in, or every bot of the room it serves. */
export function eductBotsOfSession(sessionId: string): string[] {
  const bot = eductAuditBot(null, sessionId)?.id
  if (bot) {
    return [bot]
  }
  const room = eductRoomPosts()?.memberOf(sessionId)
  return room ? roomBots(room.group.id) : []
}

/** The bot a chat works for: the one whose home it opens in, or the room member it is. */
export function eductBotOfSession(sessionId: string): string | undefined {
  return eductAuditBot(null, sessionId)?.id ?? eductRoomPosts()?.memberOf(sessionId)?.member.botId
}

/** A bot's policies: who decides for its turns (approvals, answers, stops) and where a message sent
 *  during another person's turn goes. */
export function eductBotPolicy(botId: string | undefined): {
  approval: EductBotApproval
  busy: EductBotBusy
} {
  const rules = botId ? eductBotRulesNow(botId) : null
  return { approval: rules?.approval ?? 'requester', busy: rules?.busy ?? 'queue' }
}

/** The bots a request names: by upstream's share declaration, and by the fields that name one. */
export function eductBotsNamed(
  method: { name: string; share?: RpcMethodShare },
  params: unknown
): string[] {
  const fields = fieldsOf(params)
  const named = new Set<string>()
  const add = (botIds: readonly (string | undefined)[]) =>
    botIds.forEach((botId) => botId && named.add(botId))
  const share = method.share
  if (share && share !== 'not-shared') {
    if (share.kind === 'bot') {
      add([share.botId(params)])
    } else if (share.kind === 'chat') {
      const sessionId = share.sessionId(params)
      add(sessionId ? eductBotsOfSession(sessionId) : [])
    } else if (share.kind === 'bot-folder') {
      const worktree = share.read(params)?.worktree
      add([worktree ? eductAuditBot(null, null, worktree)?.id : undefined])
    }
  }
  add([text(fields.botId)])
  for (const sessionId of [text(fields.sessionId), text(fieldsOf(fields.envelope).sessionId)]) {
    add(sessionId ? eductBotsOfSession(sessionId) : [])
  }
  const groupId = text(fields.groupId)
  if (method.name.startsWith('bots.groups.') && groupId) {
    add(roomBots(groupId))
  }
  return [...named]
}

/** Why the caller may not make this request of the bots it names; null when they may. */
export function eductBotRefusal(
  method: { name: string; share?: RpcMethodShare },
  caller: RpcCallerIdentity | undefined,
  params: unknown
): string | null {
  const user = eductRoleUserOf(caller)
  if (!user || user.role === 'admin') {
    return null
  }
  const levels = eductBotsNamed(method, params).map((botId) => eductBotLevel(user, botId))
  if (levels.includes('none')) {
    return EDUCT_BOT_HIDDEN
  }
  return levels.includes('read') && !EDUCT_READER_METHODS.has(method.name) ? READ_ONLY : null
}

/** Whether a paired device's person may see a bot; true when the rules don't apply. */
export function eductDeviceSeesBot(deviceId: string | undefined, botId: string): boolean {
  const user = deviceId ? eductRoleUserOf({ kind: 'paired-device', deviceId }) : undefined
  return !user || eductBotLevel(user, botId) !== 'none'
}
