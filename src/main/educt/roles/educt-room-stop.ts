// Educt fork: stopping a room (or one bot in it) cancels what its members are running and cuts every
// request they haven't answered yet, back to each one's last stop. A member stops only when all of
// that is theirs: each running turn serves them (educt-turn-owner.ts), and each request not answered
// yet, a remote member's ask among them, came from a post of theirs.
import {
  botGroupRemoteKey,
  botGroupRoom,
  type BotGroupMember,
  type BotGroupMessage
} from '../../../shared/bots/bot-group'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductRoomPosts, eductRoomRequester, type EductRoomPosts } from '../rooms/educt-room-store'
import { eductBotPolicy } from './educt-bot-access'
import { eductRoleUserOf } from './educt-roles'
import { eductRunningTurnOwner } from './educt-turn-owner'

const PAGE = 500
/** Lines read back to the members' last stop; past this many the room's work can't be told. */
const MAX_LINES = 5000
/** Upstream's stop marks a remote member's asks on this many newest lines. */
const REMOTE_ASK_LINES = 40

const OTHERS = 'Só um admin pode parar trabalho de outra pessoa nesta sala.'
const ADMIN_ONLY = 'Nesta sala, só um admin pode parar esse bot.'
const UNKNOWN =
  'Não deu para conferir de quem é o trabalho desta sala; só um admin pode parar agora.'

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** A local member's request on `line` that the stop cuts or cancels: no reply, error or revoke yet. */
function waitsOn(line: BotGroupMessage, member: BotGroupMember): boolean {
  return (
    (line.rootSequence ?? line.sequence) > (member.stoppedThroughSequence ?? 0) &&
    line.turns.some(
      (turn) =>
        turn.sessionId === member.sessionId &&
        turn.reply === undefined &&
        !turn.error &&
        !turn.revoked
    )
  )
}

/** The lines with a request the stop reaches; undefined when there are too many to read. Pages come
 *  oldest first, each before the oldest line of the page read before it. */
function unansweredLines(
  posts: EductRoomPosts,
  room: { groupId: string; threadId: string | undefined; botId: string | undefined },
  members: readonly BotGroupMember[]
): BotGroupMessage[] | undefined {
  const cutoff = Math.min(...members.map((member) => member.stoppedThroughSequence ?? 0))
  const found: BotGroupMessage[] = []
  let before = Number.MAX_SAFE_INTEGER
  for (let read = 0; read < MAX_LINES; read += PAGE) {
    const page = posts.roomMessages(room.groupId, room.threadId, PAGE, before)
    page.forEach((line, index) => {
      const remote =
        read === 0 &&
        index >= page.length - REMOTE_ASK_LINES &&
        line.remoteAsks?.some(
          (ask) =>
            !ask.reply && !ask.stopped && (!room.botId || botGroupRemoteKey(ask) === room.botId)
        )
      if (remote || members.some((member) => waitsOn(line, member))) {
        found.push(line)
      }
    })
    const oldest = page[0]
    if (!oldest || page.length < PAGE || oldest.sequence <= cutoff) {
      return found
    }
    before = oldest.sequence
  }
  return undefined
}

export async function eductRoomStopRefusal(
  userId: string,
  params: Record<string, unknown>
): Promise<string | null> {
  const groupId = text(params.groupId)
  const threadId = text(params.threadId)
  const botId = text(params.botId)
  const posts = eductRoomPosts()
  if (!groupId) {
    return null
  }
  if (!posts) {
    return UNKNOWN
  }
  let members: BotGroupMember[]
  try {
    members = botGroupRoom(posts.get(groupId), threadId).members
  } catch {
    // A room that isn't there: the stop itself refuses it.
    return null
  }
  const stopping = members.filter((member) => !botId || member.botId === botId)
  // The stopped bots' approval policies: any member's call, an admin's, or who asked's.
  const policies = stopping.map((member) => eductBotPolicy(member.botId).approval)
  if (policies.length > 0 && policies.every((policy) => policy === 'member')) {
    return null
  }
  const lines = unansweredLines(posts, { groupId, threadId, botId }, stopping)
  if (lines === undefined) {
    return UNKNOWN
  }
  const owners = await Promise.all(
    stopping.map((member) => eductRunningTurnOwner(member.sessionId))
  )
  const running = owners.filter((owner) => owner !== null)
  if (policies.includes('admin')) {
    // A room with nothing in flight is anyone's to stop still.
    return lines.length > 0 || running.length > 0 ? ADMIN_ONLY : null
  }
  return lines.some((line) => eductRoomRequester(line) !== userId) ||
    running.some((owner) => owner !== userId)
    ? OTHERS
    : null
}

/** Asked again inside the room's own queue, where no post lands before the cut: throws a member's
 *  refusal, as the stop's own failure. */
export async function eductRecheckRoomStop(
  caller: RpcCallerIdentity | undefined,
  room: { groupId: string; botId?: string; threadId?: string }
): Promise<void> {
  const user = eductRoleUserOf(caller)
  if (!user || user.role === 'admin') {
    return
  }
  let refusal: string | null
  try {
    refusal = await eductRoomStopRefusal(user.id, { ...room })
  } catch {
    refusal = UNKNOWN
  }
  if (refusal) {
    throw new Error(refusal)
  }
}
