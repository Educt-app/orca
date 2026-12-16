import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { BotGroup, BotGroupMessage } from '../../../shared/bots/bot-group'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { eductRecheckRoomStop } from './educt-room-stop'
import { eductTurnRefusal } from './educt-turn-gate'
import { eductRolesServer, serveChats } from './educt-roles.test-fixture'

let dir: string
/** Whose turn is the chat's newest: the person its live process runs as. */
const live = vi.hoisted((): { person: string | null } => ({ person: null }))

vi.mock('../accounts/educt-turn-accounts', async (original) => ({
  ...(await original<object>()),
  eductTurnPerson: () => live.person
}))

beforeEach(() => {
  live.person = null
  dir = mkdtempSync(join(tmpdir(), 'educt-turn-gate-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  setEductRoomPosts(null)
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

const OWN = 'Só quem pediu o turno, ou um admin'

describe('Educt turn rules', () => {
  it("leaves a running turn's stop, rewind and close for who asked for it", async () => {
    const { as, devices } = await eductRolesServer(dir)
    serveChats({
      s1: {
        working: true,
        turns: [{ turnId: 't1', opener: { deviceId: devices.ana!, person: 'ana' }, running: true }]
      }
    })
    const envelope = { envelope: { sessionId: 's1' } }
    for (const [method, params] of [
      ['agentSession.cancel', envelope],
      ['agentSession.rewind', envelope],
      ['agentSession.setOption', envelope],
      ['agentSession.setTargetSelection', envelope],
      ['agentSession.close', { sessionId: 's1' }],
      ['agentSession.delete', { sessionId: 's1' }]
    ] as const) {
      expect([method, await eductTurnRefusal(method, as('bia'), params)]).toEqual([
        method,
        expect.stringContaining(OWN)
      ])
      expect(await eductTurnRefusal(method, as('ana'), params)).toBeNull()
      // An admin and the rules' other methods take no read at all.
      expect(eductTurnRefusal(method, as('adm'), params)).toBeNull()
    }
    expect(eductTurnRefusal('agentSession.send', as('bia'), envelope)).toBeNull()
  })

  it('leaves a chat with no turn running to anyone, and one no person is proven for to the admin', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const ana = { deviceId: devices.ana!, person: 'ana' }
    serveChats({
      idle: { turns: [{ turnId: 't1', opener: ana }] },
      agents: { working: true, turns: [{ turnId: 't2', opener: null, running: true }] },
      starting: { working: true, turns: [{ turnId: 't3', opener: ana }] },
      // The device that typed it is Bia's now: the stamp proves no one.
      rebound: {
        working: true,
        turns: [{ turnId: 't4', opener: { deviceId: devices.bia!, person: 'ana' }, running: true }]
      }
    })
    const cancel = (sessionId: string) =>
      eductTurnRefusal('agentSession.cancel', as('bia'), { envelope: { sessionId } })
    expect(await cancel('idle')).toBeNull()
    expect(await cancel('not-open')).toBeNull()
    for (const sessionId of ['agents', 'starting', 'rebound']) {
      expect([sessionId, await cancel(sessionId)]).toEqual([
        sessionId,
        expect.stringContaining(OWN)
      ])
    }
  })

  it("gives an approval or a question to its own turn's person, after that turn ended too", async () => {
    const { as, devices } = await eductRolesServer(dir)
    serveChats({
      s1: {
        turns: [{ turnId: 't1', opener: { deviceId: devices.ana!, person: 'ana' } }],
        prompts: [
          { itemId: 'ask-1', turnId: 't1' },
          { itemId: 'ask-thread', turnId: null }
        ]
      }
    })
    const answer = (method: string, who: string, itemId: string) =>
      eductTurnRefusal(method, as(who), { envelope: { sessionId: 's1' }, itemId })
    for (const method of ['agentSession.respondToApproval', 'agentSession.respondToQuestion']) {
      expect(await answer(method, 'ana', 'ask-1')).toBeNull()
      expect(await answer(method, 'bia', 'ask-1')).toContain(OWN)
      // One no turn asked, or that isn't there, proves no one.
      expect(await answer(method, 'ana', 'ask-thread')).toContain(OWN)
      expect(await answer(method, 'ana', 'missing')).toContain(OWN)
    }
    // Dismissing the card, or skipping the agent's questions through it, is its person's too.
    const prompt = { itemId: 'ask-1', expectedRevision: 1 }
    const cancel = (who: string) =>
      eductTurnRefusal('agentSession.cancel', as(who), { envelope: { sessionId: 's1' }, prompt })
    expect([await cancel('ana'), await cancel('bia')]).toEqual([null, expect.stringContaining(OWN)])
    const skip = (who: string) =>
      eductTurnRefusal('agentSession.skipAsyncQuestions', as(who), {
        sessionId: 's1',
        itemId: 'ask-1'
      })
    expect([await skip('ana'), await skip('bia')]).toEqual([null, expect.stringContaining(OWN)])
  })

  it("leaves an app in the chat to the person of the chat's newest turn, whoever drew it", async () => {
    const { as, devices } = await eductRolesServer(dir)
    // Ana's turn drew the app; Bia asked for the turn after it, so the live process is hers.
    serveChats({
      s1: {
        turns: [{ turnId: 't1', opener: { deviceId: devices.ana!, person: 'ana' } }],
        prompts: [{ itemId: 'app-1', turnId: 't1' }]
      }
    })
    const app = { sessionId: 's1', itemId: 'app-1' }
    for (const method of [
      'agentSession.mcpAppCallTool',
      'agentSession.mcpAppSetModelContext',
      'agentSession.mcpAppReadResource'
    ]) {
      live.person = 'bia'
      expect([method, await eductTurnRefusal(method, as('bia'), app)]).toEqual([method, null])
      expect([method, await eductTurnRefusal(method, as('ana'), app)]).toEqual([
        method,
        expect.stringContaining('Só quem pediu o último turno do chat')
      ])
      // No person's turn yet (or an agent's): no member's.
      live.person = null
      expect([method, await eductTurnRefusal(method, as('bia'), app)]).toEqual([
        method,
        expect.stringContaining('Só quem pediu o último turno do chat')
      ])
      expect(eductTurnRefusal(method, as('adm'), app)).toBeNull()
    }
    // The app's own document is what the chat already shows.
    expect(eductTurnRefusal('agentSession.mcpAppDocument', as('ana'), app)).toBeNull()
  })

  it("leaves a queued message to its writer, and out of another person's running turn", async () => {
    const { as, devices } = await eductRolesServer(dir)
    const ana = { deviceId: devices.ana!, person: 'ana' }
    const bia = { deviceId: devices.bia!, person: 'bia' }
    serveChats({
      idle: { queued: { 'q-ana': ana, 'q-bia': bia, 'q-agent': null } },
      busy: {
        working: true,
        turns: [{ turnId: 't1', opener: bia, running: true }],
        queued: { 'q-ana': ana }
      }
    })
    const act = (method: string, sessionId: string, messageId: string) =>
      eductTurnRefusal(method, as('ana'), { envelope: { sessionId }, messageId })
    for (const method of [
      'agentSession.queuedMessageDelete',
      'agentSession.queuedMessageUpdate',
      'agentSession.queuedMessageMove',
      'agentSession.queuedMessageSend'
    ]) {
      expect(await act(method, 'idle', 'q-ana')).toBeNull()
      for (const other of ['q-bia', 'q-agent', 'q-missing']) {
        expect([method, other, await act(method, 'idle', other)]).toEqual([
          method,
          other,
          expect.stringContaining('Só quem escreveu a mensagem')
        ])
      }
    }
    const hold = { sessionId: 'idle', messageId: 'q-bia', editId: 'e1', action: 'renew' }
    expect(await eductTurnRefusal('agentSession.queuedMessageEditHold', as('ana'), hold)).toContain(
      'Só quem escreveu'
    )
    // Her own message waits for Bia's turn to end.
    expect(await act('agentSession.queuedMessageSend', 'busy', 'q-ana')).toContain(
      'A mensagem espera na fila'
    )
    const all = (messageIds: string[]) =>
      eductTurnRefusal('agentSession.queuedMessagesSendAll', as('ana'), {
        envelope: { sessionId: 'idle' },
        batch: { revision: 'r', messageIds }
      })
    expect(await all(['q-ana', 'q-bia'])).toContain('Só quem escreveu')
  })

  it("keeps anyone's queued message out of another person's running turn, the admin's too", async () => {
    const { as, devices } = await eductRolesServer(dir)
    const ana = { deviceId: devices.ana!, person: 'ana' }
    const bia = { deviceId: devices.bia!, person: 'bia' }
    serveChats({
      busy: {
        working: true,
        turns: [{ turnId: 't1', opener: bia, running: true }],
        queued: { 'q-ana': ana, 'q-bia': bia }
      }
    })
    const send = (caller: Parameters<typeof eductTurnRefusal>[1], messageId: string) =>
      eductTurnRefusal('agentSession.queuedMessageSend', caller, {
        envelope: { sessionId: 'busy' },
        messageId
      })
    for (const caller of [as('adm'), { kind: 'desktop' as const }]) {
      expect(await send(caller, 'q-ana')).toContain('roda na conta Claude dela')
      expect(await send(caller, 'q-bia')).toBeNull()
    }
    expect(
      await eductTurnRefusal('agentSession.queuedMessageDelete', as('adm'), {
        envelope: { sessionId: 'busy' },
        messageId: 'q-ana'
      })
    ).toBeNull()
  })

  it("holds back what stops many chats while another person's turn runs on the server", async () => {
    const { as, devices } = await eductRolesServer(dir)
    const bia = { deviceId: devices.bia!, person: 'bia' }
    serveChats({
      quiet: {},
      busy: { working: true, turns: [{ turnId: 't1', opener: bia, running: true }] }
    })
    for (const method of [
      'agentSession.sleepWorkspace',
      'worktree.rm',
      'bots.delete',
      'bots.groups.delete'
    ]) {
      expect([method, await eductTurnRefusal(method, as('ana'), {})]).toEqual([
        method,
        expect.stringContaining('tem turno de outra pessoa rodando')
      ])
      expect(await eductTurnRefusal(method, as('bia'), {})).toBeNull()
    }
    // A room's roster change stops its leaving bots; its name doesn't.
    const update = (params: { groupId: string; botIds?: string[]; name?: string }) =>
      eductTurnRefusal('bots.groups.update', as('ana'), params)
    expect(await update({ groupId: 'g1', botIds: ['b1'] })).toContain('tem turno de outra pessoa')
    expect(update({ groupId: 'g1', name: 'Sala' })).toBeNull()
  })

  it('refuses when the journal cannot be read', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const ana = { deviceId: devices.ana!, person: 'ana' }
    serveChats(
      { s1: { working: true, turns: [{ turnId: 't1', opener: ana, running: true }] } },
      true
    )
    expect(
      await eductTurnRefusal('agentSession.cancel', as('ana'), { envelope: { sessionId: 's1' } })
    ).toContain('Não deu para conferir')
  })
})

describe('Educt room stop', () => {
  const MEMBERS = [
    { botId: 'b1', sessionId: 'm1', stoppedThroughSequence: 2 },
    { botId: 'b2', sessionId: 'm2' }
  ]

  /** A post by `person` at `sequence`, with a turn per member session in `turns` (true: answered). */
  function post(sequence: number, person: string, turns: Record<string, boolean>) {
    return {
      id: `p${sequence}`,
      sequence,
      author: { kind: 'owner', person: { id: person, name: person } },
      turns: Object.entries(turns).map(([sessionId, done]) => ({
        sessionId,
        botId: `b${sessionId.slice(1)}`,
        ...(done ? { reply: 'feito' } : {})
      }))
    }
  }

  function room(lines: object[]) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only members, sequences, authors, turns and remote asks.
    const group = { id: 'g1', members: MEMBERS } as unknown as BotGroup
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as above.
    const all = lines as unknown as BotGroupMessage[]
    setEductRoomPosts({
      get: () => group,
      memberOf: () => null,
      operationMessage: () => null,
      message: () => null,
      // As the store reads them: the newest `limit` lines before `before`, oldest first.
      roomMessages: (_groupId, _threadId, limit = 40, before = Number.MAX_SAFE_INTEGER) =>
        all
          .filter(({ sequence }) => sequence < before)
          .toSorted((a, b) => b.sequence - a.sequence)
          .slice(0, limit)
          .toReversed()
    })
  }

  type Server = Awaited<ReturnType<typeof eductRolesServer>>
  const stop = (server: Server, who: string, params: { botId?: string } = {}) =>
    eductTurnRefusal('bots.groups.stop', server.as(who), { groupId: 'g1', ...params })

  it('lets a member stop only work that is all theirs: requests not answered and turns running', async () => {
    const server = await eductRolesServer(dir)
    serveChats({})
    // Newest first. Bia's request to b1 at 2 was cut by b1's last stop; Bia's to b2 is answered.
    room([
      post(4, 'ana', { m1: false, m2: false }),
      post(3, 'bia', { m2: true }),
      post(2, 'bia', { m1: false })
    ])
    expect(await stop(server, 'ana')).toBeNull()
    expect(await stop(server, 'bia')).toContain('Só um admin')
    expect(await stop(server, 'adm')).toBeNull()
  })

  it("weighs one bot's requests alone, and a remote member's unanswered ask", async () => {
    const server = await eductRolesServer(dir)
    serveChats({})
    const remote = { environmentId: 'e1', botId: 'r1', requestId: 'q1', state: 'sent' }
    room([
      post(5, 'ana', { m2: false }),
      { ...post(4, 'bia', {}), remoteAsks: [remote] },
      post(3, 'bia', { m1: false })
    ])
    expect(await stop(server, 'ana', { botId: 'b2' })).toBeNull()
    expect(await stop(server, 'ana', { botId: 'b1' })).toContain('Só um admin')
    expect(await stop(server, 'ana', { botId: 'remote:e1:r1' })).toContain('Só um admin')
  })

  it("follows the stopped bots' approval policies", async () => {
    // Bia's request is in flight on both bots.
    const lines = [post(4, 'bia', { m1: false, m2: false })]
    const both = await eductRolesServer(dir, true, {
      b1: { approval: 'member' },
      b2: { approval: 'member' }
    })
    serveChats({})
    room(lines)
    expect(await stop(both, 'ana')).toBeNull()
    const strict = await eductRolesServer(dir, true, { b2: { approval: 'admin' } })
    expect(await stop(strict, 'bia')).toContain('Nesta sala, só um admin')
    expect(await stop(strict, 'bia', { botId: 'b2' })).toContain('Nesta sala, só um admin')
    // A room with nothing in flight is anyone's to stop.
    room([post(4, 'bia', { m1: true, m2: true })])
    expect(await stop(strict, 'ana')).toBeNull()
  })

  it('reads a long room page by page, and remote asks on its newest lines alone', async () => {
    const server = await eductRolesServer(dir)
    serveChats({})
    const remote = { environmentId: 'e1', botId: 'r1', requestId: 'q1', state: 'sent' }
    const quiet = (sequence: number) => post(sequence, 'ana', {})
    const lines: object[] = Array.from({ length: 1200 }, (_, index) => quiet(1200 - index))
    // Bia's request to b2 long ago, still unanswered: m2 was never stopped.
    lines[1199] = post(1, 'bia', { m2: false })
    room(lines)
    expect(await stop(server, 'ana', { botId: 'b2' })).toContain('Só um admin')
    // An old remote ask is past what the stop marks; one on the newest lines is not.
    lines[1199] = { ...quiet(1), remoteAsks: [remote] }
    room(lines)
    expect(await stop(server, 'ana', { botId: 'remote:e1:r1' })).toBeNull()
    lines[0] = { ...quiet(1200), author: post(1200, 'bia', {}).author, remoteAsks: [remote] }
    room(lines)
    expect(await stop(server, 'ana', { botId: 'remote:e1:r1' })).toContain('Só um admin')
  })

  it('checks a stop again inside the room, where it throws the refusal', async () => {
    const server = await eductRolesServer(dir)
    serveChats({})
    room([post(4, 'bia', { m2: false })])
    await expect(eductRecheckRoomStop(server.as('ana'), { groupId: 'g1' })).rejects.toThrow(
      'Só um admin'
    )
    await expect(eductRecheckRoomStop(server.as('bia'), { groupId: 'g1' })).resolves.toBeUndefined()
    await expect(
      eductRecheckRoomStop({ kind: 'desktop' }, { groupId: 'g1' })
    ).resolves.toBeUndefined()
  })

  it("refuses a member while another person's turn runs in a member's chat", async () => {
    const server = await eductRolesServer(dir)
    room([])
    const bia = { deviceId: server.devices.bia!, person: 'bia' }
    serveChats({ m2: { working: true, turns: [{ turnId: 't1', opener: bia, running: true }] } })
    expect(await stop(server, 'ana')).toContain('Só um admin')
    expect(await stop(server, 'bia')).toBeNull()
  })

  it("refuses a member when the room's posts can't be read", async () => {
    const server = await eductRolesServer(dir)
    serveChats({})
    expect(await stop(server, 'ana')).toContain('Não deu para conferir')
  })
})
