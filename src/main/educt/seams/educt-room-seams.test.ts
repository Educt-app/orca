// Educt fork: upstream's group rooms with educt-users.json on. A post from a person's device keeps who
// posted it, the members' turns name that person, and a member can't stop a room's work that isn't
// theirs.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import { BotGroupSend } from '../../../shared/bots/bot-group-command-schemas'
import { BotSchema } from '../../../shared/bots/bot-record-schemas'
import { botGroupTurnBody } from '../../bots/bot-group-turn-body'
import { runtimeBotGroups, type BotGroupRuntime } from '../../bots/bot-group-runtime'
import { stopBotGroup } from '../../bots/bot-group-stop'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runWithActiveRpcCaller } from '../../runtime/rpc/callers/active-call'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { BOT_GROUP_METHODS } from '../../runtime/rpc/methods/bot-groups'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer, serveChats } from '../roles/educt-roles.test-fixture'

const ROOM = 'room-1'
const SESSION = 'bot-group-member-scout'
const BOT = BotSchema.parse({
  id: 'bot-0',
  name: 'Scout',
  hostId: 'local',
  folder: 'scout',
  folderWorkspaceId: 'folder:scout',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  createdAt: 1,
  updatedAt: 1
})
const ANA = { id: 'ana', name: 'Ana' }
const POST = '00000000-0000-4000-8000-000000000001'

let dir: string
let db: OrchestrationDb | null = null

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-room-seams-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  db?.close()
  db = null
  removeTreeSync(dir)
})

/** A host with room `room-1`, Scout its one member; no agent session runs, so a turn's delivery
 *  fails and is recorded on its post. */
function roomHost(): BotGroupRuntime {
  const runtime = new OrcaRuntimeService()
  const opened = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = opened
  vi.spyOn(runtime, 'getOrchestrationDb').mockReturnValue(opened)
  vi.spyOn(runtime.bots, 'assertEnabled').mockImplementation(() => {})
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
  vi.spyOn(runtime.bots, 'list').mockReturnValue([BOT])
  vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockRejectedValue(
    new Error('structured_sessions_unavailable')
  )
  const groups = runtimeBotGroups(runtime)
  groups.store.put({
    id: ROOM,
    name: 'Release',
    hostId: 'local',
    revision: 1,
    folder: '/work/release',
    folderWorkspaceId: 'folder:release',
    createdAt: 0,
    members: [{ botId: BOT.id, sessionId: SESSION }],
    replyMode: { kind: 'all' }
  })
  return groups
}

/** People's devices (`ana` and `bia` are members) on a server in its own folder, users on or off. */
async function people(usersOn = true) {
  return (await eductRolesServer(mkdtempSync(join(dir, 'server-')), usersOn)).as
}

type RoomMethods = (typeof BOT_GROUP_METHODS)[number]

function isRoomSend(
  method: RoomMethods
): method is Extract<RoomMethods, { name: 'bots.groups.send' }> {
  return method.name === 'bots.groups.send'
}

/** `bots.groups.send` from `caller`, once the member's turn has failed to start. */
async function postFrom(groups: BotGroupRuntime, caller: RpcCallerIdentity, messageId = POST) {
  const method = BOT_GROUP_METHODS.find(isRoomSend)
  if (!method) {
    throw new Error('bots.groups.send is not registered')
  }
  const params = BotGroupSend.parse({ groupId: ROOM, revision: 1, messageId, text: 'revisa o PR' })
  const { message } = await method.handler(params, { runtime: groups.runtime, caller })
  await settledTurns(groups, message.id)
  return message
}

async function settledTurns(groups: BotGroupRuntime, messageId: string): Promise<void> {
  await vi.waitFor(() =>
    expect(groups.store.message(messageId)?.turns.every((turn) => turn.error)).toBe(true)
  )
  await vi.waitFor(() => expect(groups.deliveries.size).toBe(0))
}

describe("Educt people on upstream's group rooms", () => {
  it("passes the poster's person from bots.groups.send (bot-groups)", async () => {
    const as = await people()
    const groups = roomHost()
    const send = vi.spyOn(groups, 'send')
    await postFrom(groups, as('ana'))
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ person: ANA }))

    // Users off: no person, as upstream.
    const off = await people(false)
    send.mockClear()
    await postFrom(groups, off('ana'), '00000000-0000-4000-8000-000000000002')
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.lastCall?.[1]?.person).toBeUndefined()
  })

  it('keeps the person on the stored post (bot-group-delivery)', async () => {
    const as = await people()
    const groups = roomHost()
    const message = await postFrom(groups, as('ana'))
    expect(message.author).toEqual({ kind: 'owner', person: ANA })
    expect(groups.store.message(message.id)?.author).toEqual({ kind: 'owner', person: ANA })

    // A post with no person (the server's own window) keeps upstream's owner author.
    const window = '00000000-0000-4000-8000-000000000003'
    await groups.send(
      BotGroupSend.parse({ groupId: ROOM, revision: 1, messageId: window, text: 'oi' })
    )
    await settledTurns(groups, window)
    expect(groups.store.message(window)?.author).toEqual({ kind: 'owner' })
  })

  it("names who posted in the member's turn (bot-group-post-label)", async () => {
    const as = await people()
    const groups = roomHost()
    const message = await postFrom(groups, as('ana'))
    const turnText = (post: BotGroupMessage) =>
      botGroupTurnBody({
        message: post,
        original: post,
        botName: BOT.name,
        roomName: 'Release',
        context: ''
      }).blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
    expect(turnText(message).join('\n')).toContain('Original human instruction from "Ana"')

    // A post with no person is the owner's, as upstream.
    const unnamed = turnText({ ...message, author: { kind: 'owner' } }).join('\n')
    expect(unnamed).toContain('Original human instruction')
    expect(unnamed).not.toContain('Original human instruction from')
  })

  it("refuses a member's stop of another person's request in the room's queue (bot-group-stop)", async () => {
    const as = await people()
    const groups = roomHost()
    // No agent runs a turn now: what the stop reaches is Ana's post, its turn not answered yet.
    serveChats({})
    groups.store.append({
      id: POST,
      groupId: ROOM,
      author: { kind: 'owner', person: ANA },
      text: 'revisa o PR',
      createdAt: 10,
      turns: [
        {
          operationId: 'op-1',
          botId: BOT.id,
          botName: BOT.name,
          avatar: null,
          agent: 'claude',
          sessionId: SESSION
        }
      ]
    })
    const stop = (caller: RpcCallerIdentity) =>
      runWithActiveRpcCaller(caller, () => stopBotGroup(groups, ROOM))
    await expect(stop(as('bia'))).rejects.toThrow(
      'Só um admin pode parar trabalho de outra pessoa nesta sala.'
    )
    expect(groups.store.get(ROOM).revision).toBe(1)

    // Users off: the stop cuts the room, as upstream (then finds no agent session to cancel).
    const off = await people(false)
    await expect(stop(off('bia'))).rejects.toThrow('structured_sessions_unavailable')
    expect(groups.store.get(ROOM).revision).toBe(2)
  })
})
