import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { SHARE_BY_ENVELOPE_SESSION } from '../../../shared/bots/bot-share-rpc-methods'
import { setEductAuditBots } from '../audit/educt-audit'
import { eductAfterResult } from '../educt-results'
import { projectSessionTabsForInventoryStream } from '../../runtime/rpc/methods/session-tabs/session-tabs-client-projection'
import { eductDeviceSeesNotice, eductListsSession } from '../roles/educt-bot-lists'
import { PEOPLE, eductRolesServer } from '../roles/educt-roles.test-fixture'
import { eductRoomPageFor } from '../rooms/educt-room-authors'
import {
  EDUCT_CHAT_OWNERS_FILENAME,
  eductChatOwner,
  eductChatOwnersWritten,
  loadEductChatOwners,
  resetEductChatOwners
} from './educt-chat-owners'
import {
  eductChatListFor,
  eductChatRefusal,
  eductClaimChatIn,
  eductClaimNewChat,
  eductClaimOpenedChat,
  eductTabsFor
} from './educt-chat-privacy'

let dir: string

/** The fields a test request names a chat by. */
type ChatFields = { sessionId?: string; chatId?: string; envelope?: { sessionId: string } }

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
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** A server where Ana opened chat `b1-ana` in bot b1's home. */
async function withAnasChat() {
  const server = await eductRolesServer(dir)
  const create = { envelope: { sessionId: 'b1-ana' }, worktree: 'id:folder:home-b1' }
  eductClaimNewChat('agentSession.create', server.as('ana'), create)
  return server
}

describe('Educt private chats', () => {
  it("makes a chat a person opens in a bot's home theirs, and keeps it across a restart", async () => {
    const { as } = await withAnasChat()
    expect(eductChatOwner('b1-ana')).toBe('ana')
    // The first owner stays; a chat outside a bot's home, or opened by no person, is no one's.
    eductClaimNewChat('agentSession.create', as('bia'), {
      envelope: { sessionId: 'b1-ana' },
      worktree: 'folder:home-b1'
    })
    eductClaimNewChat('agentSession.create', as('bia'), {
      envelope: { sessionId: 'repo-chat' },
      worktree: 'path:/repo'
    })
    eductClaimNewChat(
      'agentSession.create',
      { kind: 'desktop' },
      { envelope: { sessionId: 'b1-host' }, worktree: 'folder:home-b1' }
    )
    expect(['b1-ana', 'repo-chat', 'b1-host'].map(eductChatOwner)).toEqual([
      'ana',
      undefined,
      undefined
    ])
    // A launch claims its chat as it opens, by the home it resolved.
    eductClaimChatIn(as('bia'), 'id:folder:home-b1', 'launched')
    eductClaimChatIn(as('bia'), 'id:repo::/src', 'launched-repo')
    expect([eductChatOwner('launched'), eductChatOwner('launched-repo')]).toEqual([
      'bia',
      undefined
    ])
    // An answer naming a chat in a bot's home claims it too, for a home named another way.
    eductClaimOpenedChat('agent.launch', as('bia'), {
      outcome: { kind: 'structured', sessionId: 'b1-bia' }
    })
    eductClaimOpenedChat('agent.launch', as('bia'), {
      outcome: { kind: 'structured', sessionId: 'repo-2' }
    })
    expect([eductChatOwner('b1-bia'), eductChatOwner('repo-2')]).toEqual(['bia', undefined])
    await eductChatOwnersWritten()
    resetEductChatOwners()
    loadEductChatOwners(dir)
    expect([eductChatOwner('b1-ana'), eductChatOwner('b1-bia')]).toEqual(['ana', 'bia'])
    // A file that can't be read leaves every chat shared.
    writeFileSync(join(dir, EDUCT_CHAT_OWNERS_FILENAME), '{ not json')
    loadEductChatOwners(dir)
    expect(eductChatOwner('b1-ana')).toBeUndefined()
  })

  it("answers another person's private chat as not there, to anyone but its owner and an admin", async () => {
    const { as } = await withAnasChat()
    const ask = (who: string, params: ChatFields) =>
      eductChatRefusal({ share: SHARE_BY_ENVELOPE_SESSION }, as(who), params)
    const envelope = { envelope: { sessionId: 'b1-ana' } }
    expect([ask('bia', envelope), ask('rui', envelope)]).toEqual([
      'Chat não encontrado neste servidor.',
      'Chat não encontrado neste servidor.'
    ])
    expect([ask('ana', envelope), ask('adm', envelope)]).toEqual([null, null])
    expect(ask('bia', { sessionId: 'b1-ana' })).toBe('Chat não encontrado neste servidor.')
    expect(ask('bia', { chatId: 'b1-ana' })).toBe('Chat não encontrado neste servidor.')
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
    // The tab stream projects each change for its device before any delta is encoded.
    const change = {
      ...snapshot,
      publicationEpoch: 'e',
      snapshotVersion: 1,
      activeGroupId: 'g1',
      tabs: [
        {
          type: 'agent-session' as const,
          id: 't1',
          title: 'Ana',
          sessionId: 'b1-ana',
          agent: 'claude' as const,
          isActive: true
        },
        {
          type: 'agent-session' as const,
          id: 't2',
          title: 'Bot',
          sessionId: 'b1-main',
          agent: 'claude' as const,
          isActive: false
        }
      ]
    }
    const hosts = { describeClientHostedBrowserPage: () => undefined }
    const streamed = (deviceId: string | undefined) =>
      projectSessionTabsForInventoryStream(change, 'mobile', [], hosts, { deviceId }).tabs.map(
        ({ id }) => id
      )
    expect([streamed(devices.bia), streamed(devices.ana)]).toEqual([['t2'], ['t1', 't2']])
    expect(eductTabsFor(devices.adm, snapshot)).toBe(snapshot)
    const bia = { pairedDeviceId: devices.bia }
    expect(eductAfterResult('session.tabs.listAll', bia, { snapshots: [snapshot] })).toEqual({
      snapshots: [eductTabsFor(devices.bia, snapshot)]
    })
    expect(
      eductChatListFor(devices.bia, { bot: 'Bot', chats: [{ id: 'b1-ana' }, { id: 'b1-main' }] })
    ).toEqual({
      bot: 'Bot',
      chats: [{ id: 'b1-main' }]
    })
    expect(eductAfterResult('bots.chatTree', bia, { chats: [{ chatId: 'b1-ana' }] })).toEqual({
      chats: []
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
    expect(
      texts(eductAfterResult('bots.groups.read', { pairedDeviceId: devices.bia }, page))
    ).toEqual(['oi', 'Ana: tudo bem?', 'oi, gente', 'post de automação'])
  })

  it('leaves a room page as it is while users are off', async () => {
    await eductRolesServer(dir, false)
    expect(eductRoomPageFor(undefined, page)).toBe(page)
  })
})
