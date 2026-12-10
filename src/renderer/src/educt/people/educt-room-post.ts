// Educt fork: another person's room post tagged with them instead of the server's "Ana: " prefix.
import type { BotGroupMessage } from '../../../../shared/bots/bot-group-schema'
import { botGroupOwnerMessageBlocks } from '../../../../shared/bots/bot-group-schema'
import type { PersonTypist } from '../../../../shared/agent-session/journal/agent-journal-typed-by'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { EDUCT_ACCOUNT_PREFIX } from './educt-me'

/** `mine`: this app's accounts; the server leaves their own posts unprefixed. */
export function eductRoomPostRow(
  post: Pick<BotGroupMessage, 'author' | 'text' | 'images'>,
  mine: ReadonlySet<string>
): {
  blocks: NativeChatBlock[]
  typist?: PersonTypist
} {
  const person = post.author.kind === 'owner' ? post.author.person : undefined
  if (!person) {
    return { blocks: botGroupOwnerMessageBlocks(post) }
  }
  const accountId = `${EDUCT_ACCOUNT_PREFIX}${person.id}`
  const prefix = `${person.name}: `
  const prefixed = !mine.has(accountId) && post.text.startsWith(prefix)
  return {
    blocks: botGroupOwnerMessageBlocks(
      prefixed ? { ...post, text: post.text.slice(prefix.length) } : post
    ),
    typist: { name: person.name, accountId, own: false }
  }
}
