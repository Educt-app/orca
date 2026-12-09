// Educt fork: who wrote each person's post in a room, as the apps show it. Upstream's app draws every
// person's post as the viewer's own, nameless; a room page goes to a device with each other person's
// post starting with their name ("Ana: ..."). The stored post and what its bots read keep the text.
import type { EductUser } from '../users/educt-users-file'
import { eductUsersOnNow } from '../users/educt-device-registry'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** A room page (`bots.groups.read`) for `viewer`, whose own posts keep their text. */
export function eductRoomPageFor(viewer: EductUser | null | undefined, page: unknown): unknown {
  const fields = fieldsOf(page)
  if (!eductUsersOnNow() || !Array.isArray(fields.messages)) {
    return page
  }
  return {
    ...fields,
    messages: fields.messages.map((message) => {
      const post = fieldsOf(message)
      const author = fieldsOf(post.author)
      const person = fieldsOf(author.person)
      const named =
        author.kind === 'owner' &&
        typeof person.name === 'string' &&
        typeof post.text === 'string' &&
        person.id !== viewer?.id
      return named ? { ...post, text: `${String(person.name)}: ${String(post.text)}` } : message
    })
  }
}
