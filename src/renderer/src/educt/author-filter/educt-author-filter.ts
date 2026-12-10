// Educt fork: a chat's or a room's history filtered by who wrote it; the pick is this window's.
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
type RoomPost = Pick<BotGroupMessage, 'id' | 'author' | 'rootRequestId'>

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

/** The pick while its author is still there; a stale pick filters nothing. */
function useLivePick(
  scope: string | null | undefined,
  authors: readonly EductAuthor[]
): string | null {
  const { pick } = useEductAuthorScope(scope)
  return pick !== null && authors.some((author) => author.key === pick) ? pick : null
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

/** A person's message that opens a turn; an agent's, a connector's or an item's is no one's. */
function chatAuthorOf(message: NativeChatMessage, turnKey: string | undefined): EductAuthor | null {
  if (message.role !== 'user' || turnKey === undefined || message.from || message.asker) {
    return null
  }
  if (message.itemOwner) {
    return null
  }
  const { typist } = message
  return typist
    ? { key: typist.accountId, name: typist.name }
    : { key: EDUCT_SERVER_AUTHOR, name: null }
}

function chatAuthorsOf(rows: ChatRows): EductAuthor[] {
  const opened = rows.structureMessages ?? rows.messages
  return distinct(opened.map((message, index) => chatAuthorOf(message, rows.turnKeys[index])))
}

/** `rows` with only the turns `pick` opened, and the rows of no turn (notices, a send on its way);
 *  as given when its lists don't line up. */
export function eductChatRowsBy<R extends ChatRows>(rows: R, pick: string): R {
  const { messages, turnKeys, structureMessages } = rows
  const opened = structureMessages ?? messages
  if (opened.length !== turnKeys.length || messages.length !== turnKeys.length) {
    return rows
  }
  const kept = new Set<string>()
  opened.forEach((message, index) => {
    const key = turnKeys[index]
    if (key !== undefined && chatAuthorOf(message, key)?.key === pick) {
      kept.add(key)
    }
  })
  const keep = (_row: unknown, index: number): boolean => {
    const key = turnKeys[index]
    return key === undefined || kept.has(key)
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
  const authors = useMemo(() => chatAuthorsOf(rows), [rows])
  const pick = useLivePick(scope, authors)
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

/** The picked author's posts, and every bot line their posts started (hand-offs, mail turns). */
export function eductRoomPostsBy<P extends RoomPost>(posts: readonly P[], pick: string): P[] {
  const kept = new Set(posts.filter((post) => roomAuthorOf(post)?.key === pick).map(({ id }) => id))
  return posts.filter((post) => kept.has(post.id) || kept.has(post.rootRequestId ?? ''))
}

/** A room's posts filtered by its pick, with its authors told to the filter's button. */
export function useEductRoomAuthorPosts<P extends RoomPost>(
  scope: string,
  posts: readonly P[]
): readonly P[] {
  const authors = useMemo(() => distinct(posts.map(roomAuthorOf)), [posts])
  const pick = useLivePick(scope, authors)
  useEffect(() => {
    publishAuthors(scope, authors)
  }, [scope, authors])
  return useMemo(() => (pick ? eductRoomPostsBy(posts, pick) : posts), [posts, pick])
}
