// Educt fork: a chat's or a room's history filtered by who wrote it, from the server's stamp on each
// message and post. A chat keeps whole turns: the person's message and what the agent did for it. The
// pick is this window's, per chat or room, and nothing is filtered until one is made.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { BotGroupMessage } from '../../../../shared/bots/bot-group-schema'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { EDUCT_ACCOUNT_PREFIX } from '../people/educt-me'

/** The author of what was typed in the server's own window, which carries no stamp. */
export const EDUCT_SERVER_AUTHOR = 'educt-server'

/** `name` is null for the server's own window. */
export type EductAuthor = { key: string; name: string | null }
export type EductAuthorScope = { pick: string | null; authors: readonly EductAuthor[] }
type ChatRows = {
  messages: readonly NativeChatMessage[]
  turnKeys: readonly (string | undefined)[]
  structureMessages: readonly NativeChatMessage[] | undefined
}

const EMPTY: EductAuthorScope = { pick: null, authors: [] }
const scopes = new Map<string, EductAuthorScope>()
const listeners = new Set<() => void>()

function change(scope: string, next: Partial<EductAuthorScope>): void {
  scopes.set(scope, { ...(scopes.get(scope) ?? EMPTY), ...next })
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setEductAuthorPick(scope: string, pick: string | null): void {
  change(scope, { pick })
}

function sameAuthors(a: readonly EductAuthor[], b: readonly EductAuthor[]): boolean {
  return (
    a.length === b.length &&
    a.every((author, i) => author.key === b[i]?.key && author.name === b[i]?.name)
  )
}

function publishAuthors(scope: string, authors: readonly EductAuthor[]): void {
  if (!sameAuthors(scopes.get(scope)?.authors ?? [], authors)) {
    change(scope, { authors })
  }
}

/** The pick and the authors present in chat or room `scope`. */
export function useEductAuthorScope(scope: string | null | undefined): EductAuthorScope {
  return useSyncExternalStore(subscribe, () => (scope ? (scopes.get(scope) ?? EMPTY) : EMPTY))
}

function distinct(authors: readonly (EductAuthor | null)[]): EductAuthor[] {
  const seen = new Map<string, EductAuthor>()
  authors.forEach((author) => {
    if (author && !seen.has(author.key)) {
      seen.set(author.key, author)
    }
  })
  return [...seen.values()]
}

function chatAuthorOf(message: NativeChatMessage): EductAuthor | null {
  if (message.role !== 'user') {
    return null
  }
  const { typist } = message
  return typist
    ? { key: typist.accountId, name: typist.name }
    : { key: EDUCT_SERVER_AUTHOR, name: null }
}

/** `rows` with only the turns `pick` opened; as given when its lists don't line up. */
export function eductChatRowsBy<R extends ChatRows>(rows: R, pick: string): R {
  const { messages, turnKeys, structureMessages } = rows
  const opened = structureMessages ?? messages
  if (opened.length !== turnKeys.length || messages.length !== turnKeys.length) {
    return rows
  }
  const kept = new Set<string>()
  opened.forEach((message, index) => {
    const key = turnKeys[index]
    if (key !== undefined && chatAuthorOf(message)?.key === pick) {
      kept.add(key)
    }
  })
  const keep = (_row: unknown, index: number): boolean => {
    const key = turnKeys[index]
    return key !== undefined && kept.has(key)
  }
  return {
    ...rows,
    messages: messages.filter(keep),
    turnKeys: turnKeys.filter(keep),
    structureMessages: structureMessages?.filter(keep)
  }
}

/** A chat's shown rows filtered by its pick, with its authors told to the filter's button. */
export function useEductChatAuthorRows<R extends ChatRows>(
  scope: string | null | undefined,
  rows: R
): R {
  const { pick } = useEductAuthorScope(scope)
  const authors = useMemo(
    () => distinct((rows.structureMessages ?? rows.messages).map(chatAuthorOf)),
    [rows]
  )
  useEffect(() => {
    if (scope) {
      publishAuthors(scope, authors)
    }
  }, [scope, authors])
  return useMemo(() => (pick ? eductChatRowsBy(rows, pick) : rows), [rows, pick])
}

function roomAuthorOf(post: Pick<BotGroupMessage, 'author'>): EductAuthor | null {
  if (post.author.kind !== 'owner') {
    return null
  }
  const { person } = post.author
  return person
    ? { key: `${EDUCT_ACCOUNT_PREFIX}${person.id}`, name: person.name }
    : { key: EDUCT_SERVER_AUTHOR, name: null }
}

/** A room's posts filtered by its pick (a post keeps its bots' turns), its authors told to the button. */
export function useEductRoomAuthorPosts<P extends Pick<BotGroupMessage, 'author'>>(
  scope: string,
  posts: readonly P[]
): readonly P[] {
  const { pick } = useEductAuthorScope(scope)
  const authors = useMemo(() => distinct(posts.map(roomAuthorOf)), [posts])
  useEffect(() => {
    publishAuthors(scope, authors)
  }, [scope, authors])
  return useMemo(
    () => (pick ? posts.filter((post) => roomAuthorOf(post)?.key === pick) : posts),
    [posts, pick]
  )
}

export function resetEductAuthorFiltersForTests(): void {
  scopes.clear()
}
