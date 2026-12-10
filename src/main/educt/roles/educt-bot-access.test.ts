import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { SHARE_BY_BOT, SHARE_BY_ENVELOPE_SESSION } from '../../../shared/bots/bot-share-rpc-methods'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { setEductAuditBots } from '../audit/educt-audit'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { parseEductUsers } from '../users/educt-users-file'
import { eductBotLevel, eductBotRefusal, eductBotsNamed } from './educt-bot-access'
import { eductDeviceSeesNotice, eductFilterResult, eductListsSession } from './educt-bot-lists'
import { PEOPLE, eductRolesServer, serveChats } from './educt-roles.test-fixture'
import { eductQueueRule } from './educt-send-queue'
import { eductTurnRefusal } from './educt-turn-gate'

let dir: string

/** The fields a test request names its bot, chat, room or item by. */
type RequestFields = {
  bot?: string | { botId: string }
  forBot?: string
  botIds?: string[]
  worktree?: string
  workspaceId?: string
  sessionId?: string
  botId?: string
  groupId?: string
  itemId?: string
  messageId?: string
  envelope?: { sessionId: string }
}

const BOTS = {
  secret: { others: 'none' as const, access: { ana: 'talk' as const } },
  docs: { access: { bia: 'read' as const } },
  strict: { approval: 'admin' as const },
  team: { approval: 'member' as const, busy: 'steer' as const }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-bot-access-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Each bot's own chat is `chat-<bot>`, its home `folder:home-<bot>`.
  setEductAuditBots({
    name: (botId) => botId,
    ofSession: (sessionId) => {
      const botId = sessionId.startsWith('chat-') ? sessionId.slice('chat-'.length) : null
      return botId ? { id: botId, name: botId } : null
    },
    ofWorkspace: (key) => {
      const botId = key.startsWith('folder:home-') ? key.slice('folder:home-'.length) : null
      return botId ? { id: botId, name: botId } : null
    },
    // Each bot's name is its id capitalized: `Secret` is `secret`.
    named: (selector) => {
      const botId = selector.toLowerCase()
      return ['secret', 'docs', 'strict', 'team', 'open'].includes(botId)
        ? { id: botId, name: selector }
        : null
    }
  })
  // A room `g1` with the secret bot and the open one, each in its own member chat.
  const members = [
    { botId: 'secret', sessionId: 'room-secret' },
    { botId: 'open', sessionId: 'room-open' }
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only a room's id and members.
  const group = { id: 'g1', members } as unknown as BotGroup
  setEductRoomPosts({
    get: () => group,
    memberOf: (sessionId) => {
      const member = members.find((entry) => entry.sessionId === sessionId)
      return member ? { group, member } : null
    },
    operationMessage: () => null,
    message: () => null,
    roomMessages: () => []
  })
})

afterEach(() => {
  setEductAuditBots(null)
  setEductRoomPosts(null)
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe('Educt access per bot', () => {
  it("reads each bot's rules, and refuses a file whose rules can't be used", () => {
    const base = { users: PEOPLE, devices: {} }
    const parsed = parseEductUsers(JSON.stringify({ ...base, bots: BOTS }))
    expect(typeof parsed === 'string' ? parsed : parsed.bots).toEqual(BOTS)
    for (const [bots, error] of [
      [{ b: { access: { zé: 'talk' } } }, 'unknown user'],
      [{ b: { access: { ana: 'admin' } } }, 'must be one of none, read, talk'],
      [{ b: { others: 'all' } }, 'others must be one of'],
      [{ b: { approval: 'anyone' } }, 'approval must be one of requester, member, admin'],
      [{ b: { busy: 'drop' } }, 'busy must be one of queue, steer'],
      [[], '"bots" is not an object']
    ] as const) {
      expect(parseEductUsers(JSON.stringify({ ...base, bots }))).toContain(error)
    }
  })

  it("reaches a bot as its rules say, within the person's role", () => {
    const level = (id: string, botId: string) =>
      eductBotLevel(
        PEOPLE.find((person) => person.id === id)!,
        botId
      )
    return eductRolesServer(dir, true, BOTS).then(() => {
      expect(['adm', 'ana', 'bia', 'rui'].map((id) => level(id, 'secret'))).toEqual([
        'talk',
        'talk',
        'none',
        'none'
      ])
      expect(['ana', 'bia', 'rui'].map((id) => level(id, 'docs'))).toEqual(['talk', 'read', 'read'])
      expect(['ana', 'rui'].map((id) => level(id, 'open'))).toEqual(['talk', 'read'])
    })
  })

  it('finds the bots a request names: by id, chat, home folder or room', () => {
    const named = (
      share: Parameters<typeof eductBotsNamed>[0]['share'],
      name: string,
      params: RequestFields
    ) => eductBotsNamed({ name, share }, params).toSorted()
    expect(named(SHARE_BY_BOT, 'bots.chats', { botId: 'docs' })).toEqual(['docs'])
    expect(
      named(SHARE_BY_ENVELOPE_SESSION, 'agentSession.send', {
        envelope: { sessionId: 'chat-docs' }
      })
    ).toEqual(['docs'])
    expect(named('not-shared', 'bots.update', { botId: 'secret' })).toEqual(['secret'])
    expect(
      named('not-shared', 'agentSession.cancel', { envelope: { sessionId: 'room-open' } })
    ).toEqual(['open', 'secret'])
    expect(named('not-shared', 'bots.groups.send', { groupId: 'g1' })).toEqual(['open', 'secret'])
    expect(named('not-shared', 'terminal.list', {})).toEqual([])
    // By name or a field that names a bot, a home in any spelling, a roster a room would take.
    expect(named('not-shared', 'bots.chats.open', { bot: 'Secret' })).toEqual(['secret'])
    expect(named('not-shared', 'bots.items.add', { forBot: 'Docs' })).toEqual(['docs'])
    expect(named('not-shared', 'automation.create', { bot: { botId: 'team' } })).toEqual(['team'])
    expect(named('not-shared', 'files.read', { worktree: 'id:folder:home-secret' })).toEqual([
      'secret'
    ])
    expect(
      named('not-shared', 'agentSession.sleepWorkspace', { workspaceId: 'folder:home-docs' })
    ).toEqual(['docs'])
    expect(named('not-shared', 'bots.groups.create', { botIds: ['secret', 'open'] })).toEqual([
      'open',
      'secret'
    ])
  })

  it('hides a bot from who may not see it, and keeps it read-only for who only reads', async () => {
    const { as } = await eductRolesServer(dir, true, BOTS)
    const ask = (who: string, name: string, params: RequestFields) =>
      eductBotRefusal({ name, share: SHARE_BY_BOT }, as(who), params)
    expect(ask('bia', 'bots.chats', { botId: 'secret' })).toBe('Bot não encontrado neste servidor.')
    expect([
      ask('ana', 'bots.update', { botId: 'secret' }),
      ask('adm', 'bots.update', { botId: 'secret' })
    ]).toEqual([null, null])
    expect(ask('bia', 'bots.update', { botId: 'docs' })).toContain('só pode ver este bot')
    expect(ask('bia', 'bots.chats', { botId: 'docs' })).toBeNull()
    // A room is reached through all its bots.
    expect(
      eductBotRefusal({ name: 'bots.groups.send', share: 'not-shared' }, as('bia'), {
        groupId: 'g1'
      })
    ).toBe('Bot não encontrado neste servidor.')
    expect(ask('bia', 'bots.update', { botId: 'open' })).toBeNull()
  })

  it('leaves out of lists and notices the bots the device may not see', async () => {
    const { devices } = await eductRolesServer(dir, true, BOTS)
    const bia = { pairedDeviceId: devices.bia }
    const listed = { bots: [{ id: 'secret' }, { id: 'open' }], botsEnabled: true }
    expect(eductFilterResult('bots.list', bia, listed)).toEqual({
      bots: [{ id: 'open' }],
      botsEnabled: true
    })
    expect(eductFilterResult('bots.list', { pairedDeviceId: devices.ana }, listed)).toEqual(listed)
    expect(eductFilterResult('bots.list', undefined, listed)).toEqual(listed)
    const facts = {
      bots: [{ id: 'open' }],
      needsYou: { secret: 2, open: 1 },
      needsYouOthersLast: { secret: 1 },
      waits: { secret: [{ label: 'deploy' }], open: [] },
      pairedServerAskBotIds: ['secret', 'open']
    }
    expect(eductFilterResult('bots.list', bia, facts)).toEqual({
      bots: [{ id: 'open' }],
      needsYou: { open: 1 },
      needsYouOthersLast: {},
      waits: { open: [] },
      pairedServerAskBotIds: ['open']
    })
    const rooms = {
      groups: [
        { id: 'g1', members: [{ botId: 'secret' }] },
        { id: 'g2', members: [{ botId: 'open' }] }
      ]
    }
    expect(eductFilterResult('bots.groups.list', bia, rooms)).toEqual({ groups: [rooms.groups[1]] })
    const notices = [
      { type: 'notification', structuredOrigin: { sessionId: 'chat-secret' } },
      { type: 'notification', worktreeId: 'folder:home-secret' },
      { type: 'notification', structuredOrigin: { sessionId: 'room-open' } },
      { type: 'notification', title: 'Terminal' }
    ]
    const missed = eductFilterResult('notifications.getMissedSince', bia, {
      notifications: notices
    })
    expect(missed).toEqual({ notifications: [notices[3]] })
    expect(notices.map((notice) => eductDeviceSeesNotice(devices.ana, notice))).toEqual([
      true,
      true,
      true,
      true
    ])
    expect(['chat-secret', 'chat-open', 'room-open'].map(eductListsSession(devices.bia))).toEqual([
      false,
      true,
      false
    ])
  })

  it("follows each bot's approval and busy policies", async () => {
    const { as, devices } = await eductRolesServer(dir, true, BOTS)
    const ana = { deviceId: devices.ana!, person: 'ana' }
    const running = {
      working: true as const,
      turns: [{ turnId: 't1', opener: ana, running: true as const }]
    }
    serveChats({
      'chat-team': {
        ...running,
        prompts: [{ itemId: 'ask', turnId: 't1' }],
        queued: { 'q-bia': { deviceId: devices.bia!, person: 'bia' } }
      },
      'chat-strict': { ...running, prompts: [{ itemId: 'ask', turnId: 't1' }] },
      'chat-idle': {}
    })
    const turn = (who: string, method: string, sessionId: string, extra: RequestFields = {}) =>
      eductTurnRefusal(method, as(who), { envelope: { sessionId }, ...extra })
    // Any member decides for the team bot's turns; `busy: steer` no longer lets a message join
    // another person's turn, which runs on that person's Claude account.
    expect(
      await turn('bia', 'agentSession.respondToApproval', 'chat-team', { itemId: 'ask' })
    ).toBeNull()
    expect(await turn('bia', 'agentSession.cancel', 'chat-team')).toBeNull()
    expect(
      await turn('bia', 'agentSession.queuedMessageSend', 'chat-team', { messageId: 'q-bia' })
    ).toContain('espera na fila')
    expect(eductQueueRule(as('bia'), 'chat-team')).toHaveProperty('eductQueue')
    // The approval rule is for answers and stops: deleting or rewinding stays with who asked.
    expect(
      await eductTurnRefusal('agentSession.delete', as('bia'), { sessionId: 'chat-team' })
    ).toContain('Só quem pediu o turno')
    expect(await turn('bia', 'agentSession.rewind', 'chat-team')).toContain('Só quem pediu o turno')
    expect(eductQueueRule(as('bia'), 'chat-strict').eductQueue).toBeDefined()
    // Only an admin decides for the strict bot's: not even who asked.
    expect(await turn('ana', 'agentSession.cancel', 'chat-strict')).toContain(
      'Neste bot, só um admin'
    )
    expect(
      await turn('ana', 'agentSession.respondToApproval', 'chat-strict', { itemId: 'ask' })
    ).toContain('Neste bot, só um admin')
    expect(turn('adm', 'agentSession.cancel', 'chat-strict')).toBeNull()
    // Rewinding is no decision for the turn: who asked still may, under any approval rule.
    expect(await turn('ana', 'agentSession.rewind', 'chat-strict')).toBeNull()
  })
})
