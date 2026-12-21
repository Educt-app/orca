// Educt fork: what the bots' session wiring adds: the author's line on each person's message, and the
// audit's view of the bots, their chats and their turns.
import type { Bot } from '../../shared/bot-types'
import type { BotLookupIndex } from '../../shared/bots/bot-lookup-index'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { botOfSession } from '../bots/bot-session-tabs'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import { setEductBackgroundRuns } from './accounts/educt-background-runs'
import { setEductAuditBots } from './audit/educt-audit'
import { eductAuditTurn } from './audit/educt-audit-turns'
import { eductWithAuthorLine } from './users/educt-author'

export const eductBotMentions = eductWithAuthorLine

/** Gives the audit the host's bots, by id, by the chat a session is, by their homes and by name. */
export function eductWireBots(
  botById: (botId: string) => Bot | undefined,
  bots: () => readonly Bot[]
): void {
  setEductAuditBots({
    name: (botId) => botById(botId)?.name ?? null,
    ofSession: (sessionId) => botOfSession({ list: () => [...bots()] }, sessionId),
    ofWorkspace: (workspaceKey) => botOfHomeWorkspace(bots(), workspaceKey),
    named: (selector) =>
      bots().find((bot) => bot.id === selector) ??
      bots().find((bot) => bot.name.toLowerCase() === selector.toLowerCase()) ??
      null
  })
}

/** A turn's reply is final: the audit reads the turn now, so an end a later turn supersedes counts. */
export function eductAfterTurnReplied<Rest extends unknown[]>(
  turnReplied: (sessionId: string, turnId: string, ...rest: Rest) => void
): (sessionId: string, turnId: string, ...rest: Rest) => void {
  return (sessionId, turnId, ...rest) => {
    turnReplied(sessionId, turnId, ...rest)
    eductAuditTurn(sessionId, turnId)
  }
}

/** Upstream's bot lookup for the chats host, with the audit reading its bots from the same store. */
export function eductWiredLookup(
  index: (readBots: () => readonly Bot[]) => BotLookupIndex<Bot>,
  readBots: () => readonly Bot[]
): BotLookupIndex<Bot> {
  const lookup = index(readBots)
  eductWireBots((botId) => lookup.byId(botId), readBots)
  return lookup
}

/** Upstream's turn end, then the audit: a call the turn left running in the background has
 *  finished. */
export function eductAfterTurnEnded<Rest extends unknown[]>(
  ended: (sessionId: string, turnId: string, ...rest: Rest) => void
): (sessionId: string, turnId: string, ...rest: Rest) => void {
  return (sessionId, turnId, ...rest) => {
    ended(sessionId, turnId, ...rest)
    eductAuditTurn(sessionId, turnId)
  }
}

/** Upstream's read-only check, which also tells each turn's account choice that a look or a tidy-up
 *  is a bot's background run: Orca opens it with no person, so it runs on the server's account. */
export function eductBackgroundRuns<Mode>(
  readOnlySession: (sessionId: string) => Mode | null
): (sessionId: string) => Mode | null {
  setEductBackgroundRuns((sessionId) => readOnlySession(sessionId) !== null)
  return readOnlySession
}

type TurnContext = NonNullable<StructuredAgentSessionRuntimeDeps['turnContext']>

/** The bots' turn context with the author's line on each message and the audit reading each turn
 *  that ends or replies. Wrapping the finished context keeps upstream's own lines as they are. */
export function eductTurnContext<Context extends TurnContext>(context: Context): Context {
  return {
    ...context,
    ...(context.mentions ? { mentions: eductBotMentions(context.mentions) } : {}),
    ...(context.turnEnded ? { turnEnded: eductAfterTurnEnded(context.turnEnded) } : {}),
    ...(context.turnReplied ? { turnReplied: eductAfterTurnReplied(context.turnReplied) } : {})
  }
}
