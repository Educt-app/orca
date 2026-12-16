// Educt fork: what only who asked for a turn, or an admin, may do to it, checked after the role rules
// (educt-roles.ts) with the chat's journal read. Answering or dismissing an agent's approval or
// question goes to the person of the turn that asked it. Stopping, rewinding, closing or deleting a
// chat and switching its options or its agent go to the person of the turn running now; a chat with
// no turn running is anyone's. An agent switched on a send (`targetSelection`) waits in the queue
// like any message and never cuts into another person's turn. An app an agent opened in the chat
// (an MCP app) calls its tools, reads and speaks to the model through the chat's live process,
// which runs as the person of the chat's newest turn: only that person uses it. A bot's `approval` rule can give answering and stopping to any member
// or to an admin alone instead (educt-bot-access.ts). A queued message is its writer's to change, move or send, and
// joins a running turn only of its writer's, whoever sends it: the turn runs on its person's Claude account.
// What stops many chats at once (a workspace, a bot, a room) waits until no other person's turn runs
// on the server. A turn no person is proven for (an agent's, an automation's, several people's) is
// the admin's. Stopping a room is in educt-room-stop.ts.
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductBotOfSession, eductBotPolicy } from './educt-bot-access'
import { eductUsersOnNow } from '../users/educt-device-registry'
import { eductTurnPerson } from '../accounts/educt-turn-accounts'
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
  /** The chat's live process must be the caller's: it runs as the person of the chat's newest turn,
   *  whoever asked for an earlier one. The bot's `approval` rule doesn't open it. */
  live?: true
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
  'agentSession.setTargetSelection': {
    sessionAt: 'envelope',
    running: true,
    action: 'trocar o agente do chat'
  },
  'agentSession.mcpAppCallTool': {
    sessionAt: 'params',
    live: true,
    action: 'usar o app que o agente abriu'
  },
  'agentSession.mcpAppSetModelContext': {
    sessionAt: 'params',
    live: true,
    action: 'usar o app que o agente abriu'
  },
  'agentSession.mcpAppReadResource': {
    sessionAt: 'params',
    live: true,
    action: 'ler pelo app que o agente abriu'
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

/** Sending queued messages now joins them to the turn running, which runs on its person's Claude
 *  account: each must be that person's, whoever sends it (an admin, the server's own window). */
const JOINS_RUNNING: ReadonlySet<string> = new Set([
  'agentSession.queuedMessageSend',
  'agentSession.queuedMessagesSendAll'
])

const UNREAD =
  'Não deu para conferir de quem é o trabalho em andamento; tente de novo em instantes.'
const JOIN_REFUSED =
  'A mensagem espera na fila: o turno em andamento é de outra pessoa e roda na conta Claude dela.'
const OTHERS_RUNNING =
  'Isso para chats de outras pessoas, e tem turno de outra pessoa rodando agora no servidor. Tente quando terminar, ou peça a um admin.'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function sessionOf(rule: TurnRule, params: Record<string, unknown>): string | undefined {
  return text(
    rule.sessionAt === 'envelope' ? fieldsOf(params.envelope).sessionId : params.sessionId
  )
}

/** Why queued messages may not join the chat's running turn: one isn't its person's, or no person
 *  is proven for the turn. */
async function joinRefusal(
  rule: TurnRule,
  params: Record<string, unknown>
): Promise<string | null> {
  const sessionId = sessionOf(rule, params)
  const running = sessionId ? await eductRunningTurnOwner(sessionId) : null
  if (!sessionId || running === null) {
    return null
  }
  for (const id of rule.queued?.(params) ?? []) {
    const queued = text(id)
    const author = queued ? await eductQueuedAuthor(sessionId, queued) : undefined
    if (running === undefined || author !== running) {
      return JOIN_REFUSED
    }
  }
  return null
}

async function turnRefusal(
  rule: TurnRule,
  userId: string,
  params: Record<string, unknown>
): Promise<string | null> {
  const sessionId = sessionOf(rule, params)
  if (!sessionId) {
    return null
  }
  if (rule.live) {
    return eductTurnPerson(sessionId) === userId
      ? null
      : `Só quem pediu o último turno do chat, ou um admin, pode ${rule.action}.`
  }
  const policy = eductBotPolicy(eductBotOfSession(sessionId))
  if (rule.queued) {
    for (const id of rule.queued(params)) {
      const queued = text(id)
      if (!queued || (await eductQueuedAuthor(sessionId, queued)) !== userId) {
        return `Só quem escreveu a mensagem da fila, ou um admin, pode ${rule.action}.`
      }
    }
    return rule.running ? joinRefusal(rule, params) : null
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
  const fields = fieldsOf(params)
  const rule = TURN_RULES[method]
  if (!user || user.role === 'admin') {
    const joins = rule && JOINS_RUNNING.has(method) && eductUsersOnNow()
    return joins ? joinRefusal(rule, fields).catch(() => UNREAD) : null
  }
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
