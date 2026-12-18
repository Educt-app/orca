// Educt fork: which Claude account each turn starts on, from the message the delivery hands over.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { setEductBackgroundRuns } from './educt-background-runs'
import { bindEductClaudeAccount, setEductClaudeAccountsFolder } from './educt-claude-accounts'
import {
  peekMcpAppModelContext,
  setMcpAppModelContext
} from '../../native-chat/mcp-apps/mcp-app-model-context'

const journal = vi.hoisted(() => ({ rows: new Map<string, unknown>(), endedTurns: 0 }))
vi.mock(
  '../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  async (original) => ({
    ...(await original<object>()),
    getStructuredAgentSessionHost: () => ({
      journalReads: async () => ({
        itemDetail: async (id: string) => journal.rows.get(id) ?? null,
        endedTurnCount: async () => journal.endedTurns
      })
    })
  })
)
vi.mock('../../claude-accounts/profiles/routing/claude-profile-installed-router', () => ({
  getClaudeProfileRouter: () => ({
    accountHome: (id: string) => `/homes/${id}`,
    savedAccount: (id: string) => (id === 'acc-gone' ? undefined : { id })
  })
}))

const {
  EDUCT_NO_CLAUDE_ACCOUNT,
  eductClaudeLaunchAccount,
  eductClaudeLaunchPin,
  eductHandingOver,
  eductTurnAccount,
  eductTurnAccountHome,
  resetEductTurnAccounts
} = await import('./educt-turn-accounts')

const ROUTER = {
  accountHome: (id: string) => `/homes/${id}`,
  accountLogin: (id: string) => ({
    email: `${id}@educt.app`,
    organizationUuid: null,
    organizationName: null
  }),
  prepareAccount: async (id: string) => `/homes/${id}`,
  accountUsagePreparation: (id: string) => ({
    configDir: `/homes/${id}`,
    envPatch: { CLAUDE_CONFIG_DIR: `/homes/${id}` },
    provenance: `profile:${id}`
  })
}
let dir: string
let devices: Record<string, string>

function row(id: string, body: Partial<AgentJournalMessageItem>): AgentJournalRenderItem {
  return {
    itemId: agentJournalSubmissionKey(id),
    revision: 1,
    sequence: 1,
    observedAt: 1,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: id }], ...body }
  }
}

function sent(id: string, body: Partial<AgentJournalMessageItem>): AgentJournalSubmission {
  const written = row(id, body)
  journal.rows.set(written.itemId, written)
  return {
    clientMessageId: id,
    fence: 1,
    payloadFingerprint: id,
    dispatchState: 'pending',
    providerItemId: null,
    reason: null,
    submittedAt: 1,
    resolvedAt: null
  }
}

function typedBy(person: string, stamp: string | null = person): Partial<AgentJournalMessageItem> {
  const deviceId = devices[person] ?? ''
  return stamp === null
    ? { typedBy: { by: 'device', deviceId, account: person, own: false } }
    : {
        typedBy: {
          by: 'device',
          deviceId,
          account: person,
          accountId: `educt:${stamp}`,
          own: false
        }
      }
}

const home = (purpose: 'read' | 'identity' = 'read') =>
  eductTurnAccountHome('claude', 'chat', purpose)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'educt-turn-accounts-'))
  setEductClaudeAccountsFolder(() => dir)
  await bindEductClaudeAccount('ana', 'acc-ana')
  await bindEductClaudeAccount('bia', 'acc-bia')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  devices = (await eductRolesServer(dir)).devices
})

afterEach(() => {
  vi.useRealTimers()
  setEductRoomPosts(null)
  setEductBackgroundRuns(() => false)
  resetEductTurnAccounts()
  resetEductAudit()
  journal.rows.clear()
  journal.endedTurns = 0
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

it("starts each turn on the Claude account of whoever's message it is", async () => {
  await eductHandingOver('chat', sent('m1', typedBy('ana')))
  const env: Record<string, string> = {}
  expect(await eductClaudeLaunchAccount(eductTurnAccount('chat'), ROUTER, env)).toEqual({
    route: 'managed',
    accountId: 'acc-ana',
    home: '/homes/acc-ana'
  })
  expect(env.CLAUDE_CONFIG_DIR).toBe('/homes/acc-ana')
  expect(home()).toMatchObject({ path: '/homes/acc-ana' })
  await eductHandingOver('chat', sent('m2', typedBy('bia')))
  expect(home()).toMatchObject({ path: '/homes/acc-bia' })
  expect(eductClaudeLaunchPin(eductTurnAccount('chat'), ROUTER, {})?.CLAUDE_CONFIG_DIR).toBe(
    '/homes/acc-bia'
  )
})

it("carries what an app told the model into its own person's next turn, and no one else's", async () => {
  const told = (): string | undefined => peekMcpAppModelContext('chat')?.text
  const tell = (): void =>
    setMcpAppModelContext('chat', {
      itemId: 'app-1',
      server: 'crm',
      tool: 'board',
      text: 'picked #7'
    })
  await eductHandingOver('chat', sent('m1', typedBy('ana')))
  tell()
  // Ana's own next message still carries it.
  await eductHandingOver('chat', sent('m2', typedBy('ana')))
  expect(told()).toContain('picked #7')
  // Bia's turn runs as Bia: it starts without what Ana's app said.
  await eductHandingOver('chat', sent('m3', typedBy('bia')))
  expect(told()).toBeUndefined()
})

it("runs a 'send all' batch on its device's person, and refuses a message whose device changed hands", async () => {
  await eductHandingOver('chat', sent('batch', typedBy('ana', null)))
  expect(home()).toMatchObject({ path: '/homes/acc-ana' })
  await eductHandingOver('chat', sent('moved', typedBy('ana', 'bia')))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it('refuses the turn of a person with no Claude account, naming no home but to the retire check', async () => {
  await eductHandingOver('chat', sent('m1', typedBy('adm')))
  await expect(eductClaudeLaunchAccount(eductTurnAccount('chat'), ROUTER, {})).rejects.toThrow(
    EDUCT_NO_CLAUDE_ACCOUNT
  )
  expect(home('read')).toBeNull()
  expect(home('identity')).toMatchObject({ path: 'educt:no-claude-account' })
})

it("goes on for the chat's person after a continue the host wrote, and runs none after a restart", async () => {
  await eductHandingOver('chat', sent('m1', typedBy('ana')))
  await eductHandingOver('chat', sent('continue', {}))
  expect(home()).toMatchObject({ path: '/homes/acc-ana' })
  resetEductTurnAccounts()
  await eductHandingOver('chat', sent('continue-2', {}))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it("runs a room post on its first post's person, and none whose first post is gone", async () => {
  const post = (
    id: string,
    rest: { author?: BotGroupMessage['author']; rootRequestId?: string }
  ): BotGroupMessage => ({
    id,
    groupId: 'room',
    sequence: 1,
    author: { kind: 'bot', id: 'bot', name: 'Bot' },
    text: id,
    createdAt: 1,
    turns: [],
    ...rest
  })
  const posts = new Map([
    ['p1', post('p1', { author: { kind: 'owner', person: { id: 'ana', name: 'Ana' } } })]
  ])
  const lines = new Map([
    ['op-1', post('l1', { rootRequestId: 'p1' })],
    ['op-2', post('l2', { rootRequestId: 'gone' })]
  ])
  setEductRoomPosts({
    get: () => {
      throw new Error('no room')
    },
    memberOf: () => null,
    operationMessage: (operation) => lines.get(operation) ?? null,
    message: (id) => posts.get(id) ?? null,
    roomMessages: () => []
  })
  await eductHandingOver('chat', sent('op-1', {}))
  expect(eductTurnAccount('chat')).toEqual({ accountId: 'acc-ana' })
  await eductHandingOver('chat', sent('op-2', {}))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it('launches on a signed-in folder as it is when its refresh runs past the wait, and waits out a first setup', async () => {
  vi.useFakeTimers()
  const stuck = { ...ROUTER, prepareAccount: () => new Promise<string>(() => {}) }
  const launch = eductClaudeLaunchAccount({ accountId: 'acc-ana' }, stuck, {})
  await vi.advanceTimersByTimeAsync(5_000)
  await expect(launch).resolves.toMatchObject({ accountId: 'acc-ana', home: '/homes/acc-ana' })
  const first = { ...stuck, accountLogin: () => null }
  let launched = false
  void eductClaudeLaunchAccount({ accountId: 'acc-ana' }, first, {}).then(() => {
    launched = true
  })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(launched).toBe(false)
})

it('takes an account removed from the server as none', async () => {
  await bindEductClaudeAccount('ana', 'acc-gone')
  await eductHandingOver('chat', sent('m1', typedBy('ana')))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it("leaves the server window's message to upstream", async () => {
  await eductHandingOver('chat', sent('m1', typedBy('ana')))
  await eductHandingOver('chat', sent('server', { typedBy: { by: 'host' } }))
  expect(home()).toBeNull()
  expect(await eductClaudeLaunchAccount(eductTurnAccount('chat'), ROUTER, {})).toBeNull()
})

it("runs Orca's own turn to a bot on the chat's person, and a new bot's first one on the server's", async () => {
  // A new bot's chat: no one has asked in it, and its first turn is Orca's.
  await eductHandingOver('chat', sent('first', { origin: 'bot-created' }))
  expect(eductTurnAccount('chat')).toBeUndefined()
  expect(home('identity')).toBeNull()
  expect(await eductClaudeLaunchAccount(eductTurnAccount('chat'), ROUTER, {})).toBeNull()
  // Once a person has asked, a card's answer or a hand-over goes on on that person's account.
  for (const origin of ['card-answer', 'took-over'] as const) {
    await eductHandingOver('chat', sent(`${origin}-ana`, typedBy('ana')))
    await eductHandingOver('chat', sent(origin, { origin }))
    expect(eductTurnAccount('chat')).toEqual({ accountId: 'acc-ana' })
  }
  // A person with no Claude account doesn't get it on the server's.
  await eductHandingOver('chat', sent('adm', typedBy('adm')))
  await eductHandingOver('chat', sent('card', { origin: 'card-answer' }))
  expect(eductTurnAccount('chat')).toBe('missing')
  // After a restart no one knows the chat's person: Orca's turn has none, a continue doesn't run.
  resetEductTurnAccounts()
  await eductHandingOver('chat', sent('card-2', { origin: 'card-answer' }))
  expect(eductTurnAccount('chat')).toBeUndefined()
  resetEductTurnAccounts()
  await eductHandingOver('chat', sent('continue', {}))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it("runs a bot's look around or tidy-up opening on the server's account, and its continue on the chat's asker", async () => {
  setEductBackgroundRuns((sessionId) => sessionId === 'look')
  // Orca opens it with no person, before any of its turns ended.
  await eductHandingOver('look', sent('look-1', {}))
  expect(eductTurnAccount('look')).toBeUndefined()
  // Its continue goes on for the chat's asker, as in any chat: the server's, then a person's.
  journal.endedTurns = 1
  await eductHandingOver('look', sent('look-continue', {}))
  expect(eductTurnAccount('look')).toBeUndefined()
  await eductHandingOver('look', sent('look-ana', typedBy('ana')))
  expect(eductTurnAccount('look')).toEqual({ accountId: 'acc-ana' })
  await eductHandingOver('look', sent('look-continue-2', {}))
  expect(eductTurnAccount('look')).toEqual({ accountId: 'acc-ana' })
  await eductHandingOver('look', sent('look-adm', typedBy('adm')))
  expect(eductTurnAccount('look')).toBe('missing')
  // After a restart no one knows whose turn a continue goes on: it doesn't run, there either.
  resetEductTurnAccounts()
  await eductHandingOver('look', sent('look-continue-3', {}))
  expect(eductTurnAccount('look')).toBe('missing')
  // A restart before any of its turns ended resumes the opening itself, on the server's account.
  resetEductTurnAccounts()
  journal.endedTurns = 0
  await eductHandingOver('look', sent('look-resume', {}))
  expect(eductTurnAccount('look')).toBeUndefined()
  // Any other chat's message the host wrote has no person, even before a turn ended.
  await eductHandingOver('chat', sent('continue', {}))
  expect(eductTurnAccount('chat')).toBe('missing')
})

it('leaves the launch to upstream while users are off', async () => {
  const off = mkdtempSync(join(tmpdir(), 'educt-turn-accounts-off-'))
  try {
    await eductRolesServer(off, false)
    await eductHandingOver('chat', sent('m1', typedBy('ana')))
    expect(home()).toBeNull()
  } finally {
    removeTreeSync(off)
  }
})
