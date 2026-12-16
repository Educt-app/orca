// Educt fork: the rooms' posts as the running server stores them, for the audit and the role rules.
import type { BotGroup, BotGroupMember, BotGroupMessage } from '../../../shared/bots/bot-group'
import { eductUsersOnNow } from '../users/educt-device-registry'

export type EductRoomPosts = {
  /** The room's group; throws for one that isn't there. */
  get: (groupId: string) => BotGroup
  /** The room whose current member owns a chat, and that member. */
  memberOf: (sessionId: string) => { group: BotGroup; member: BotGroupMember } | null
  operationMessage: (operationId: string) => BotGroupMessage | null
  message: (id: string) => BotGroupMessage | null
  /** A room's newest `limit` lines older than `beforeSequence`, oldest first (a thread's, or the
   *  original room's when `threadId` is absent). */
  roomMessages: (
    groupId: string,
    threadId: string | undefined,
    limit?: number,
    beforeSequence?: number
  ) => BotGroupMessage[]
}

let roomPosts: EductRoomPosts | null = null

/** Set when the server's rooms load. */
export function setEductRoomPosts(next: EductRoomPosts | null): void {
  roomPosts = next
}

export function eductRoomPosts(): EductRoomPosts | null {
  return roomPosts
}

/** The person who posted the request a room line serves: the line, or the post its chain of
 *  hand-offs and mail began at; undefined for a post with no person (an automation's). */
export function eductRoomRequester(line: BotGroupMessage): string | undefined {
  const post = (line.rootRequestId ? roomPosts?.message(line.rootRequestId) : null) ?? line
  return post.author.kind === 'owner' ? post.author.person?.id : undefined
}

/** Whether a person's room post may join the running turn that `opening` asked for, as upstream
 *  lets a follow-up do. With users on, only a post of that turn's own asker: the turn runs on the
 *  asker's Claude account, and anyone else's message waits for it to end. */
export function eductRoomPostJoins(opening: BotGroupMessage, post: BotGroupMessage): boolean {
  if (!eductUsersOnNow()) {
    return true
  }
  const asker = eductRoomRequester(opening)
  return asker !== undefined && asker === eductRoomRequester(post)
}
