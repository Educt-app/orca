import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { SHARE_BY_ENVELOPE_SESSION } from '../../../shared/bots/bot-share-rpc-methods'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { projectSessionTabsForInventoryStream } from '../../runtime/rpc/methods/session-tabs/session-tabs-client-projection'
import { setEductAuditBots } from '../audit/educt-audit'
import { eductAfterResult } from '../educt-results'
import { eductDeviceSeesNotice, eductListsSession } from '../roles/educt-bot-lists'
import { PEOPLE, eductRolesServer } from '../roles/educt-roles.test-fixture'
import { eductRoomPageFor } from '../rooms/educt-room-authors'
import {
  EDUCT_CHAT_OWNERS_FILENAME,
  eductChatOwner,
  eductChatOwnersWritten,
  eductRecordChatOwner,
  loadEductChatOwners,
  resetEductChatOwners
} from './educt-chat-owners'
import {
  eductChatListFor,
  eductChatRefusal,
  eductClaimChatIn,
  eductClaimCreatedChat,
  eductClaimNewChat,
  eductTabsFor,
  eductUserSeesChat
} from './educt-chat-privacy'

let dir: string
/** When a test's create is admitted; a chat founded then is the one it opened. */
const ADMITTED_AT = 5_000

/** The fields a test request names a chat by. */
type ChatFields = {
  sessionId?: string
  chatId?: string
  id?: string
  tabId?: string
  sessionIds?: string[]
  forkFrom?: { sessionId: string; throughItemId: string }
  envelope?: { sessionId: string }
}

/** A room post's author, as the room store keeps it. */
type Author = {
  kind: 'owner' | 'bot'
  person?: { id: string; name: string }
  id?: string
  name?: string
}

/** The texts of a room page's posts. */
function texts(page: unknown): unknown[] {
  const messages =
    typeof page === 'object' && page !== null && 'messages' in page && Array.isArray(page.messages)
      ? page.messages
      : []
  return messages.map((message: unknown) =>
    typeof message === 'object' && message !== null && 'text' in message ? message.text : undefined
  )
}

/** The answer to `method` as the dispatcher hands it to the device's person. */
function after(
  method: string,
  transport: Parameters<typeof eductAfterResult>[1],
  result: unknown,
  params: unknown = {}
): unknown {
  return eductAfterResult({ method: { name: method }, params }, transport, result)
}

/** The chats on the server, founded at `createdAt`, as the chat host's store answers for them;
 *  null: no host yet. */
function chatsOnServer(sessionIds: string[] | null, createdAt = 0) {
  const getConversation = (id: string) => (sessionIds?.includes(id) ? { id, createdAt } : null)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the claim reads only deps.store.getConversation.
  const host = { deps: { store: { getConversation } } } as unknown as StructuredAgentSessionHost
  setStructuredAgentSessionHost(sessionIds ? host : null)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-chats-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Bot b1's chats are `b1-<n>`, its home `folder:home-b1`.
  setEductAuditBots({
    name: () => 'Bot',
    ofSession: (sessionId) => (sessionId.startsWith('b1-') ? { id: 'b1', name: 'Bot' } : null),
    ofWorkspace: (key) => (key === 'folder:home-b1' ? { id: 'b1', name: 'Bot' } : null)
  })
})

afterEach(() => {
  setEductAuditBots(null)
  setStructuredAgentSessionHost(null)
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** A server where Ana opened chat `b1-ana` in bot b1's home; `b1-main` is the bot's main chat. */
async function withAnasChat() {
  const server = await eductRolesServer(dir)
  chatsOnServer(['b1-main'])
  const create = { envelope: { sessionId: 'b1-ana' }, worktree: 'id:folder:home-b1' }
  eductClaimNewChat('agentSession.create', server.as('ana'), create)
  return server
}

describe('Educt private chats', () => {
  it("makes a new chat a person opens in a bot's home theirs, and keeps it across a restart", async () => {
    const { as } = await withAnasChat()
    expect(eductChatOwner('b1-ana')).toBe('ana')
    const create = (who: string, sessionId: string, worktree = 'folder:home-b1') =>
      eductClaimNewChat('agentSession.create', as(who), { envelope: { sessionId }, worktree })
    // The first owner stays; a chat outside a bot's home is no one's.
    create('bia', 'b1-ana')
    create('bia', 'repo-chat', 'path:/repo')
    expect(['b1-ana', 'repo-chat'].map(eductChatOwner)).toEqual(['ana', undefined])
    // An id a chat on the server already has is no new chat: the bot's main chat stays shared.
    create('bia', 'b1-main')
    expect(eductChatOwner('b1-main')).toBeUndefined()
    // No person: the server itself, or an agent through a person's pairing.
    eductClaimChatIn({ kind: 'desktop' }, 'folder:home-b1', 'b1-host')
    const agent = {
      kind: 'paired-device' as const,
      deviceId: as('bia').deviceId,
      agent: true as const
    }
    eductClaimChatIn(agent, 'folder:home-b1', 'b1-agent', { fresh: true })
    expect(['b1-host', 'b1-agent'].map(eductChatOwner)).toEqual([undefined, undefined])
    await eductChatOwnersWritten()
    resetEductChatOwners()
    loadEductChatOwners(dir)
    expect(eductChatOwner('b1-ana')).toBe('ana')
  })

  it('claims a launch at once, and a create admitted before the chats were on once it is made', async () => {
    const { as } = await eductRolesServer(dir)
    chatsOnServer(null)
    // A launch's id is the server's: new, claimed before it opens.
    expect(eductClaimChatIn(as('bia'), 'id:folder:home-b1', 'b1-launch', { fresh: true })).toBe(
      'claimed'
    )
    // A client's id waits for the chats: claimed when the create answers, not when it is refused.
    vi.spyOn(Date, 'now').mockReturnValue(ADMITTED_AT)
    const create = { envelope: { sessionId: 'b1-early' }, worktree: 'id:folder:home-b1' }
    expect(eductClaimChatIn(as('ana'), create.worktree, 'b1-early')).toBe('later')
    const answered = (answer: unknown) => {
      chatsOnServer(null)
      eductClaimNewChat('agentSession.create', as('ana'), create)
      chatsOnServer(['b1-early'], ADMITTED_AT)
      eductClaimCreatedChat('agentSession.create', as('ana'), create, answer)
    }
    answered({ ok: false, refusal: {} })
    answered({ ok: false })
    answered({ refusal: {} })
    // A refused create is done with: no later answer, of it or of a send, claims for it.
    eductClaimCreatedChat('agentSession.create', as('ana'), create, {})
    chatsOnServer(null)
    eductClaimNewChat('agentSession.create', as('ana'), create)
    chatsOnServer(['b1-early'], ADMITTED_AT)
    eductClaimCreatedChat('agentSession.send', as('ana'), create, {})
    expect(eductChatOwner('b1-early')).toBeUndefined()
    // The answer goes through the one place every answer to a device takes.
    chatsOnServer(null)
    eductClaimNewChat('agentSession.create', as('ana'), create)
    chatsOnServer(['b1-early'], ADMITTED_AT)
    after(
      'agentSession.create',
      { pairedDeviceId: as('ana').deviceId },
      { sessionId: 'b1-early' },
      create
    )
    expect([eductChatOwner('b1-launch'), eductChatOwner('b1-early')]).toEqual(['bia', 'ana'])
  })

  it("never makes a chat that was already on the server someone's by creating it again", async () => {
    const { as } = await eductRolesServer(dir)
    const create = (sessionId: string) => ({
      envelope: { sessionId },
      worktree: 'id:folder:home-b1'
    })
    // Upstream's create opens a chat by an id that already has one: the bot's main chat, say.
    chatsOnServer(['b1-main'], 1)
    eductClaimNewChat('agentSession.create', as('bia'), create('b1-main'))
    eductClaimCreatedChat('agentSession.create', as('bia'), create('b1-main'), {})
    // Put off before the chats were on, and founded before the create was admitted.
    vi.spyOn(Date, 'now').mockReturnValue(ADMITTED_AT)
    chatsOnServer(null)
    eductClaimNewChat('agentSession.create', as('bia'), create('b1-old'))
    chatsOnServer(['b1-old'], 1)
    eductClaimCreatedChat('agentSession.create', as('bia'), create('b1-old'), {})
    expect(['b1-main', 'b1-old'].map(eductChatOwner)).toEqual([undefined, undefined])
  })

  it('keeps an unreadable owners file as it is, and new owners in memory', async () => {
    await eductRolesServer(dir)
    const file = join(dir, EDUCT_CHAT_OWNERS_FILENAME)
    writeFileSync(file, '{ not json')
    loadEductChatOwners(dir)
    eductRecordChatOwner('b1-new', 'ana')
    await eductChatOwnersWritten()
    expect([eductChatOwner('b1-new'), readFileSync(file, 'utf8')]).toEqual(['ana', '{ not json'])
  })

  it("answers another person's private chat as not there, to anyone but its owner and an admin", async () => {
    const { as } = await withAnasChat()
    const ask = (who: string, params: ChatFields, name = 'agentSession.send') =>
      eductChatRefusal({ name, share: SHARE_BY_ENVELOPE_SESSION }, as(who), params)
    const hidden = 'Chat não encontrado neste servidor.'
    const envelope = { envelope: { sessionId: 'b1-ana' } }
    expect([ask('bia', envelope), ask('rui', envelope)]).toEqual([hidden, hidden])
    expect([ask('ana', envelope), ask('adm', envelope)]).toEqual([null, null])
    const cases: [ChatFields, string][] = [
      [{ sessionId: 'b1-ana' }, 'agentSession.close'],
      [{ chatId: 'b1-ana' }, 'bots.chats.open'],
      [{ id: 'orca_session_id:b1-ana' }, 'agent.read'],
      [{ id: 'b1-ana' }, 'agent.send'],
      [{ tabId: 'structured-agent-session-b1-ana' }, 'session.tabs.close'],
      [{ sessionIds: ['b1-main', 'b1-ana'] }, 'bots.chats.seen'],
      [{ forkFrom: { sessionId: 'b1-ana', throughItemId: 'i' } }, 'agentSession.create']
    ]
    for (const [fields, name] of cases) {
      expect([name, ask('bia', fields, name)]).toEqual([name, hidden])
    }
    // A device bound to no one sees only the shared chats.
    expect([eductUserSeesChat(null, 'b1-ana'), eductUserSeesChat(null, 'b1-main')]).toEqual([
      false,
      true
    ])
    // `id` names a chat only on an agent.* method.
    expect(ask('bia', { id: 'b1-ana' }, 'bots.update')).toBeNull()
    expect(ask('bia', { envelope: { sessionId: 'b1-main' } })).toBeNull()
  })

  it('leaves it out of the tabs, the chat lists, the status and the notices', async () => {
    const { devices } = await withAnasChat()
    const snapshot = {
      worktree: 'folder:home-b1',
      activeTabId: 't1',
      activeTabType: 'agent-session' as const,
      tabs: [
        { type: 'agent-session', id: 't1', sessionId: 'b1-ana' },
        { type: 'agent-session', id: 't2', sessionId: 'b1-main' },
        { type: 'terminal', id: 't3' }
      ],
      tabGroups: [
        { id: 'g1', tabOrder: ['t1', 't2', 't3'], activeTabId: 't1', recentTabIds: ['t1', 't2'] }
      ]
    }
    expect(eductTabsFor(devices.bia, snapshot)).toEqual({
      ...snapshot,
      activeTabId: null,
      activeTabType: null,
      tabs: [snapshot.tabs[1], snapshot.tabs[2]],
      tabGroups: [{ id: 'g1', tabOrder: ['t2', 't3'], activeTabId: null, recentTabIds: ['t2'] }]
    })
    expect(eductTabsFor(devices.ana, snapshot)).toBe(snapshot)
    expect(eductTabsFor(devices.adm, snapshot)).toBe(snapshot)
    // The tab stream projects each change for its device before any delta is encoded.
    const tab = (id: string, sessionId: string) => ({
      type: 'agent-session' as const,
      id,
      title: id,
      sessionId,
      agent: 'claude' as const,
      isActive: false
    })
    const change = {
      ...snapshot,
      publicationEpoch: 'e',
      snapshotVersion: 1,
      activeGroupId: 'g1',
      tabs: [tab('t1', 'b1-ana'), tab('t2', 'b1-main')]
    }
    const hosts = { describeClientHostedBrowserPage: () => undefined }
    const streamed = (deviceId: string | undefined) =>
      projectSessionTabsForInventoryStream(change, 'mobile', [], hosts, { deviceId }).tabs.map(
        ({ id }) => id
      )
    expect([streamed(devices.bia), streamed(devices.ana)]).toEqual([['t2'], ['t1', 't2']])
    const bia = { pairedDeviceId: devices.bia }
    expect(after('session.tabs.listAll', bia, { snapshots: [snapshot] })).toEqual({
      snapshots: [eductTabsFor(devices.bia, snapshot)]
    })
    expect(
      eductChatListFor(devices.bia, { bot: 'Bot', chats: [{ id: 'b1-ana' }, { id: 'b1-main' }] })
    ).toEqual({ bot: 'Bot', chats: [{ id: 'b1-main' }] })
    const tree = { chats: [{ chatId: 'b1-ana' }], workspaceChats: { w1: 'b1-ana', w2: 'b1-main' } }
    expect(after('bots.chatTree', bia, tree)).toEqual({
      chats: [],
      workspaceChats: { w2: 'b1-main' }
    })
    const found = { chats: [{ chatId: 'b1-ana' }] }
    expect(after('bots.chats.search', bia, found)).toEqual({ chats: [] })
    const offers = { sessions: [{ sessionId: 'b1-ana' }, { sessionId: 'b1-main' }], failed: [] }
    expect(after('agentSession.restartResumable', bia, offers)).toEqual({
      sessions: [{ sessionId: 'b1-main' }],
      failed: []
    })
    expect(['b1-ana', 'b1-main'].map(eductListsSession(devices.bia))).toEqual([false, true])
    expect(['b1-ana', 'b1-main'].map(eductListsSession(devices.ana))).toEqual([true, true])
    const notice = { type: 'notification', structuredOrigin: { sessionId: 'b1-ana' } }
    expect([
      eductDeviceSeesNotice(devices.bia, notice),
      eductDeviceSeesNotice(devices.ana, notice)
    ]).toEqual([false, true])
  })
})

describe('Educt room authors', () => {
  const post = (author: Author, text: string) => ({ author, text })
  const page = {
    group: { id: 'g1' },
    messages: [
      post({ kind: 'owner', person: { id: 'bia', name: 'Bia' } }, 'oi'),
      post({ kind: 'owner', person: { id: 'ana', name: 'Ana' } }, 'tudo bem?'),
      post({ kind: 'bot', id: 'b1', name: 'Bot' }, 'oi, gente'),
      post({ kind: 'owner' }, 'post de automação')
    ]
  }

  it("starts each other person's post with their name, for the apps", async () => {
    const { devices } = await eductRolesServer(dir)
    const ana = PEOPLE.find(({ id }) => id === 'ana')
    expect(texts(eductRoomPageFor(ana, page))).toEqual([
      'Bia: oi',
      'tudo bem?',
      'oi, gente',
      'post de automação'
    ])
    const bia = { pairedDeviceId: devices.bia }
    expect(texts(after('bots.groups.read', bia, page))).toEqual([
      'oi',
      'Ana: tudo bem?',
      'oi, gente',
      'post de automação'
    ])
  })

  it('leaves a room page as it is while users are off', async () => {
    await eductRolesServer(dir, false)
    expect(eductRoomPageFor(undefined, page)).toBe(page)
  })
})
