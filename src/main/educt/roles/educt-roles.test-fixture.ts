// A test server with one paired device per person (an admin, two members, a reader), and chats whose
// journals the role rules read.
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createEductDeviceRegistry } from '../users/educt-device-registry'
import { writeEductUsers } from '../users/educt-test-server.test-fixture'
import type { EductUsersFile } from '../users/educt-users-file'

export const PEOPLE = [
  { id: 'adm', name: 'Admin', role: 'admin' as const },
  { id: 'ana', name: 'Ana', role: 'member' as const },
  { id: 'bia', name: 'Bia', role: 'member' as const },
  { id: 'rui', name: 'Rui', role: 'reader' as const }
]

const NOW = 1_893_456_000_000

/** The server in `dir`; `on` false leaves educt-users.json out. `as(id)` is that person's device. */
export async function eductRolesServer(dir: string, on = true, bots?: EductUsersFile['bots']) {
  const registry = createEductDeviceRegistry(dir)
  const devices = Object.fromEntries(
    PEOPLE.map(({ id }) => [id, registry.addDevice(id, 'runtime').deviceId])
  )
  if (on) {
    const bound = Object.fromEntries(PEOPLE.map(({ id }) => [devices[id]!, id]))
    writeEductUsers(dir, { users: PEOPLE, devices: bound, ...(bots ? { bots } : {}) })
    await registry.refreshUsers()
  }
  const as = (id: string) => ({ kind: 'paired-device' as const, deviceId: devices[id]! })
  return { devices, as }
}

function row(
  itemId: string,
  sequence: number,
  body: AgentJournalItemBody,
  turnItemId?: string
): AgentJournalRenderItem {
  const turnScope = turnItemId ? { turnScope: { kind: 'turn' as const, turnItemId } } : {}
  return { itemId, revision: 1, body, sequence, observedAt: NOW, ...turnScope }
}

/** A chat's turn `turnId` (row `row-<turnId>`), opened by a message the server stamped with
 *  `person` typed on `deviceId`, or by no message. */
export type EductTestTurn = {
  turnId: string
  opener: { deviceId: string; person: string } | null
  running?: true
}

/** An approval waiting in turn `turnId`'s row, or in no turn. */
export type EductTestPrompt = { itemId: string; turnId: string | null }

export type EductTestChat = {
  /** The agent works: its running turn, or a send on its way in when no turn is running. */
  working?: true
  turns?: EductTestTurn[]
  prompts?: EductTestPrompt[]
  /** Queued messages by id, with the person the server stamped on each (null: no stamp). */
  queued?: Record<string, { deviceId: string; person: string } | null>
}

function typedBy(by: { deviceId: string; person: string }) {
  return {
    by: 'device' as const,
    deviceId: by.deviceId,
    account: by.person,
    accountId: `educt:${by.person}`
  }
}

function rowsOf(chat: EductTestChat): AgentJournalRenderItem[] {
  const turns = (chat.turns ?? []).flatMap(({ turnId, opener, running }, index) => {
    const at = index * 10
    const turnRow = `row-${turnId}`
    const message = opener
      ? [
          row(
            `msg-${turnId}`,
            at + 1,
            {
              kind: 'message',
              role: 'user',
              blocks: [{ type: 'text', text: 'faz isso' }],
              typedBy: typedBy(opener)
            },
            turnRow
          )
        ]
      : []
    const state = running ? ('running' as const) : ('completed' as const)
    const lifecycle = { kind: 'turn' as const, turnId, state }
    const userItemId = opener ? `msg-${turnId}` : turnRow
    return [...message, row(turnRow, at + 2, { ...lifecycle, userItemId }, turnRow)]
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only an approval's kind and turn.
  const approval = { kind: 'approval' } as AgentJournalItemBody
  const prompts = (chat.prompts ?? []).map(({ itemId, turnId }, index) =>
    row(itemId, 100 + index, approval, turnId ? `row-${turnId}` : undefined)
  )
  return [...turns, ...prompts]
}

/** Serves `chats` by session id; a chat not listed is one no agent runs, with an empty journal. */
export function serveChats(chats: Record<string, EductTestChat>, failReads = false): void {
  const rowsBySession = new Map(Object.entries(chats).map(([id, chat]) => [id, rowsOf(chat)]))
  const reads = (sessionId: string) => {
    const rows = rowsBySession.get(sessionId) ?? []
    return {
      operationWindow: async () => {
        if (failReads) {
          throw new Error('journal unavailable')
        }
        return { snapshot: { items: rows, submissions: [] } }
      },
      canonicalItemIds: async (ids: readonly string[]) =>
        ids.map((itemId) => ({ itemId, canonicalItemId: itemId })),
      historyItems: async (ids: readonly string[]) =>
        ids.map((id) => ({
          key: id,
          canonicalItemId: id,
          item: rows.find(({ itemId }) => itemId === id) ?? null,
          removed: false
        }))
    }
  }
  const currentWork = async (sessionId: string) => {
    const chat = chats[sessionId]
    if (!chat) {
      return null
    }
    const running = chat.turns?.find((turn) => turn.running)
    const item = rowsBySession
      .get(sessionId)
      ?.find(({ itemId }) => itemId === `row-${running?.turnId}`)
    return {
      working: () => chat.working === true,
      activeTurn: () => (running && item ? { item, turnId: running.turnId } : null)
    }
  }
  const conversation = async (sessionId: string) => ({
    journal: {
      queuedMessages: {
        get: async (messageId: string) => {
          const queued = chats[sessionId]?.queued ?? {}
          if (!(messageId in queued)) {
            return null
          }
          const by = queued[messageId]
          const words = [{ type: 'text' as const, text: 'depois' }]
          const body = { kind: 'message' as const, role: 'user' as const, blocks: words }
          return { messageId, body: by ? { ...body, typedBy: typedBy(by) } : body }
        }
      }
    }
  })
  const store = {
    listConversations: () => Object.keys(chats).map((sessionId) => ({ sessionId })),
    getConversation: (sessionId: string) => (sessionId in chats ? { sessionId } : null)
  }
  setStructuredAgentSessionHost(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules reach only currentWork, journalReads, conversation and deps.store.listConversations.
    {
      currentWork,
      conversation,
      deps: { store },
      journalReads: async (id: string) => reads(id)
    } as unknown as StructuredAgentSessionHost
  )
}
