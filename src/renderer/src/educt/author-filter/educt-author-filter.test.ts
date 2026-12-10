// Educt fork: the chat rows and the room posts an author pick keeps.
import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { EDUCT_SERVER_AUTHOR, eductChatRowsBy, eductRoomPostsBy } from './educt-author-filter'

function row(id: string, role: NativeChatMessage['role'], typist?: string): NativeChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text: id }],
    timestamp: 1,
    source: 'transcript',
    ...(typist ? { typist: { name: typist, accountId: `educt:${typist}`, own: false } } : {})
  }
}

const messages = [
  row('ana-asks', 'user', 'ana'),
  row('agent-answers-ana', 'assistant'),
  row('bia-asks', 'user', 'bia'),
  row('agent-answers-bia', 'assistant'),
  row('server-asks', 'user'),
  row('notice', 'assistant')
]
const turnKeys = ['t1', 't1', 't2', 't2', 't3', undefined]
const ids = (rows: { messages: readonly NativeChatMessage[] }) => rows.messages.map(({ id }) => id)

it("keeps the picked author's turns whole, and the rows of no turn", () => {
  const ana = eductChatRowsBy({ messages, turnKeys, structureMessages: messages }, 'educt:ana')
  expect(ids(ana)).toEqual(['ana-asks', 'agent-answers-ana', 'notice'])
  expect(ana.turnKeys).toEqual(['t1', 't1', undefined])
  expect(ana.structureMessages?.map(({ id }) => id)).toEqual(ids(ana))
})

it("keeps the server window's own turns under its own author", () => {
  const rows = { messages, turnKeys, structureMessages: undefined }
  expect(ids(eductChatRowsBy(rows, EDUCT_SERVER_AUTHOR))).toEqual(['server-asks', 'notice'])
})

it("leaves rows whose lists don't line up as they are", () => {
  const rows = { messages, turnKeys: turnKeys.slice(1), structureMessages: undefined }
  expect(eductChatRowsBy(rows, 'educt:ana')).toBe(rows)
})

it("keeps a room's posts by the picked person, with the bot lines they started", () => {
  const posts = [
    { id: 'p1', author: { kind: 'owner' as const, person: { id: 'ana', name: 'Ana' } } },
    { id: 'b1', author: { kind: 'bot' as const, id: 'scout', name: 'Scout' }, rootRequestId: 'p1' },
    { id: 'p2', author: { kind: 'owner' as const, person: { id: 'bia', name: 'Bia' } } },
    { id: 'b2', author: { kind: 'bot' as const, id: 'scout', name: 'Scout' }, rootRequestId: 'p2' }
  ]
  expect(eductRoomPostsBy(posts, 'educt:ana').map(({ id }) => id)).toEqual(['p1', 'b1'])
})
