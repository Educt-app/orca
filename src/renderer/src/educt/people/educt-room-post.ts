// Educt fork: a person's post in a room as the Educt app draws it. The server puts "Ana: " before
// another person's post for apps that can't name an author (educt-room-authors.ts); this app takes it
// out and tags the post with the person instead, as a chat message typed by them. The viewer's own
// post comes without the prefix, and its tag is hidden as theirs (`useEductOtherTypist`).
import type { BotGroupMessage } from '../../../../shared/bots/bot-group-schema'
import { botGroupOwnerMessageBlocks } from '../../../../shared/bots/bot-group-schema'
import type { PersonTypist } from '../../../../shared/agent-session/journal/agent-journal-typed-by'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { EDUCT_ACCOUNT_PREFIX } from './educt-me'

export function eductRoomPostRow(post: Pick<BotGroupMessage, 'author' | 'text' | 'images'>): {
  blocks: NativeChatBlock[]
  typist?: PersonTypist
} {
  const person = post.author.kind === 'owner' ? post.author.person : undefined
  if (!person) {
    return { blocks: botGroupOwnerMessageBlocks(post) }
  }
  const prefix = `${person.name}: `
  const text = post.text.startsWith(prefix) ? post.text.slice(prefix.length) : post.text
  return {
    blocks: botGroupOwnerMessageBlocks({ ...post, text }),
    typist: { name: person.name, accountId: `${EDUCT_ACCOUNT_PREFIX}${person.id}`, own: false }
  }
}
