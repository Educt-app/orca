// Educt fork: the chat rows an author pick keeps, and the room posts.
import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { EDUCT_SERVER_AUTHOR, eductChatRowsBy } from './educt-author-filter'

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

it("keeps the picked author's turns whole, and nothing else", () => {
  const rows = { messages, turnKeys, structureMessages: messages }
  const ana = eductChatRowsBy(rows, 'educt:ana')
  expect(ana.messages.map(({ id }) => id)).toEqual(['ana-asks', 'agent-answers-ana'])
  expect(ana.turnKeys).toEqual(['t1', 't1'])
  expect(ana.structureMessages?.map(({ id }) => id)).toEqual(['ana-asks', 'agent-answers-ana'])
})

it("keeps the server window's own turns under its own author", () => {
  const rows = { messages, turnKeys, structureMessages: undefined }
  expect(eductChatRowsBy(rows, EDUCT_SERVER_AUTHOR).messages.map(({ id }) => id)).toEqual([
    'server-asks'
  ])
})

it("leaves rows whose lists don't line up as they are", () => {
  const rows = { messages, turnKeys: turnKeys.slice(1), structureMessages: undefined }
  expect(eductChatRowsBy(rows, 'educt:ana')).toBe(rows)
})
