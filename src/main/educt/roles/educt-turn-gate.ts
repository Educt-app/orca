// Educt fork: what only who asked for a turn, or an admin, may do to it, checked after the role rules
// (educt-roles.ts) with the chat's journal read. Answering or dismissing an agent's approval or
// question goes to the person of the turn that asked it. Stopping, rewinding, closing or deleting a
// chat and switching its options go to the person of the turn running now; a chat with no turn
// running is anyone's. Switching its agent travels on a send (`targetSelection`), so it waits in the
// queue like any message and never cuts into another person's turn. A bot's `approval` rule can give answering and stopping to any member
// or to an admin alone instead (educt-bot-access.ts). A queued message is its writer's to change, move or send, and
// joins a running turn only of its writer's, unless the bot's `busy` rule lets it join anyone's.
// What stops many chats at once (a workspace, a bot, a room) waits until no other person's turn runs
// on the server. A turn no person is proven for (an agent's, an automation's, several people's) is
// the admin's. Stopping a room is in educt-room-stop.ts.
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductBotOfSession, eductBotPolicy } from './educt-bot-access'
import { eductRoleUserOf } from './educt-roles'
import { eductRoomStopRefusal } from './educt-room-stop'
import {
  eductItemOwner,
  eductOthersRunning,
  eductQueuedAuthor,
  eductRunningTurnOwner
} from './educt-turn-owner'

/** Where a method names what it acts on, and whose it must be. */
type TurnRule = {
  /** Where the method names its chat. */
  sessionAt: 'envelope' | 'params'
  /** The row whose turn must be the caller's: an answered item, a cancelled prompt card. */
  item?: (params: Record<string, unknown>) => unknown
  /** The turn running now must be the caller's (or none run). */
  running?: true
  /** The queued messages that must be the caller's. */
  queued?: (params: Record<string, unknown>) => unknown[]
  /** A decision for the turn (answer the agent, stop it): the bot's `approval` rule says whose. */
  decides?: true
  /** What is refused, after "pode". */
  action: string
}

const itemId = (params: Record<string, unknown>) => params.itemId
const messageId = (params: Record<string, unknown>) => [params.messageId]

const TURN_RULES: Readonly<Record<string, TurnRule>> = {
  'agentSession.respondToApproval': {
    decides: true,
    sessionAt: 'envelope',
    item: itemId,
    action: 'aprovar o pedido do agente'
  },
  'agentSession.respondToQuestion': {
    decides: true,
    sessionAt: 'envelope',
    item: itemId,
    action: 'responder a pergunta do agente'
  },
  // With `prompt` it dismisses one approval or question card; without, it stops the turn.
  'agentSession.cancel': {
    decides: true,
    sessionAt: 'envelope',
    item: (params) => fieldsOf(params.prompt).itemId,
    running: true,
    action: 'parar o turno'
  },
  'agentSession.skipAsyncQuestions': {
    decides: true,
    sessionAt: 'params',
    item: itemId,
    running: true,
    action: 'pular as perguntas do agente'
  },
  'agentSession.rewind': { sessionAt: 'envelope', running: true, action: 'voltar a conversa' },
  // The model, the effort, the permission mode: a turn's own approvals are its person's.
  'agentSession.setOption': {
    sessionAt: 'envelope',
    running: true,
    action: 'mudar as opções do chat'
  },
  'agentSession.close': { sessionAt: 'params', running: true, action: 'fechar o chat' },
  'agentSession.delete': { sessionAt: 'params', running: true, action: 'apagar o chat' },
  'agentSession.queuedMessageSend': {
    sessionAt: 'envelope',
    running: true,
    queued: messageId,
    action: 'mandar a mensagem da fila agora'
  },
  'agentSession.queuedMessagesSendAll': {
    sessionAt: 'envelope',
    running: true,
    queued: (params) => {
      const ids = fieldsOf(params.batch).messageIds
      return Array.isArray(ids) ? ids : [undefined]
    },
    action: 'mandar a fila agora'
  },
  'agentSession.queuedMessageDelete': {
    sessionAt: 'envelope',
    queued: messageId,
    action: 'apagar a mensagem da fila'
  },
  'agentSession.queuedMessageUpdate': {
    sessionAt: 'envelope',
    queued: messageId,
    action: 'editar a mensagem da fila'
  },
  'agentSession.queuedMessageMove': {
    sessionAt: 'envelope',
    queued: messageId,
    action: 'mudar a mensagem de lugar na fila'
  },
  'agentSession.queuedMessageEditHold': {
    sessionAt: 'params',
    queued: messageId,
    action: 'editar a mensagem da fila'
  }
}

/** Methods that stop the chats of a workspace, a bot or a room at once. */
const STOPS_MANY: ReadonlySet<string> = new Set([
  'agentSession.sleepWorkspace',
  'bots.chat.reset',
  'bots.delete',
  'bots.groups.delete',
  'folderWorkspace.delete',
  'projectGroup.delete',
  'repo.rm',
  'worktree.archive',
  'worktree.rm',
  'worktree.sleep'
])

const UNREAD =
  'Não deu para conferir de quem é o trabalho em andamento; tente de novo em instantes.'
const OTHERS_RUNNING =
  'Isso para chats de outras pessoas, e tem turno de outra pessoa rodando agora no servidor. Tente quando terminar, ou peça a um admin.'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

async function turnRefusal(
  rule: TurnRule,
  userId: string,
  params: Record<string, unknown>
): Promise<string | null> {
  const sessionId = text(
    rule.sessionAt === 'envelope' ? fieldsOf(params.envelope).sessionId : params.sessionId
  )
  if (!sessionId) {
    return null
  }
  const policy = eductBotPolicy(eductBotOfSession(sessionId))
  if (rule.queued) {
    for (const id of rule.queued(params)) {
      const queued = text(id)
      if (!queued || (await eductQueuedAuthor(sessionId, queued)) !== userId) {
        return `Só quem escreveu a mensagem da fila, ou um admin, pode ${rule.action}.`
      }
    }
    // A bot whose messages join a running turn takes a queued one into anyone's.
    const running =
      rule.running && policy.busy === 'queue' ? await eductRunningTurnOwner(sessionId) : null
    return running === null || running === userId
      ? null
      : `A mensagem espera na fila: o turno em andamento é de outra pessoa, e só ela ou um admin pode ${rule.action}.`
  }
  // Who decides for the bot's turns, by its approval policy: any member, an admin, or who asked.
  if (rule.decides && policy.approval === 'member') {
    return null
  }
  const item = rule.item ? text(rule.item(params)) : undefined
  const running = rule.running ? await eductRunningTurnOwner(sessionId) : null
  if (rule.decides && policy.approval === 'admin') {
    // A chat with nothing to decide (no question named, no turn running) is anyone's still.
    return item || running !== null ? `Neste bot, só um admin pode ${rule.action}.` : null
  }
  const refused = `Só quem pediu o turno, ou um admin, pode ${rule.action}.`
  if (item && (await eductItemOwner(sessionId, item)) !== userId) {
    return refused
  }
  return running === null || running === userId ? null : refused
}

/** Whether the request stops many chats: a room's roster change does too. */
function stopsMany(method: string, params: Record<string, unknown>): boolean {
  return (
    STOPS_MANY.has(method) ||
    (method === 'bots.groups.update' &&
      (params.botIds !== undefined || params.remoteBots !== undefined))
  )
}

/** The refusal for the caller, read from chats' journals or a room's posts: a Promise when the
 *  method has such a rule and the caller is a member or a reader, null otherwise. */
export function eductTurnRefusal(
  method: string,
  caller: RpcCallerIdentity | undefined,
  params: unknown
): Promise<string | null> | null {
  const user = eductRoleUserOf(caller)
  if (!user || user.role === 'admin') {
    return null
  }
  const fields = fieldsOf(params)
  const rule = TURN_RULES[method]
  const refusal = rule
    ? turnRefusal(rule, user.id, fields)
    : method === 'bots.groups.stop'
      ? eductRoomStopRefusal(user.id, fields)
      : stopsMany(method, fields)
        ? eductOthersRunning(user.id).then((others) => (others ? OTHERS_RUNNING : null))
        : null
  // A read that fails proves no one.
  return refusal?.catch(() => UNREAD) ?? null
}
