import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../shared/bots/bot-group-schema'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { RuntimeClientEvent } from '../../../shared/remote-runtime/session-graph/runtime-client-events'
import { BOTS_PERSISTENT_NEEDS_YOU_CAPABILITY } from '../../../shared/bot-runtime-capabilities'
import type { RpcContext } from '../../runtime/rpc/core'
import { CLIENT_EVENT_METHODS } from '../../runtime/rpc/methods/client-events/client-events'
import { setEductAuditBots } from '../audit/educt-audit'
import {
  eductRecordChatOwner,
  loadEductChatOwners,
  resetEductChatOwners
} from '../chats/educt-chat-owners'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { eductClientEventFor, eductHeardBy } from './educt-client-events'
import { eductRolesServer } from './educt-roles.test-fixture'

let dir: string

/** Bia may not see bot b2. Bot `b<n>`'s chats are `b<n>-...`, its home `folder:home-b<n>`; room
 *  `g-b1` has bot b1 alone, room `g-both` both bots. */
async function server(on = true) {
  // Users off: a folder of its own, with no users file.
  const folder = on ? dir : mkdtempSync(join(dir, 'off-'))
  return eductRolesServer(folder, on, { b2: { access: { bia: 'none' } } })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-events-'))
  const botOf = (key: string, prefix: string) => {
    const id = ['b1', 'b2'].find((bot) => key.startsWith(`${prefix}${bot}`))
    return id ? { id, name: id } : null
  }
  setEductAuditBots({
    name: (botId) => botId,
    ofSession: (sessionId) => botOf(sessionId, ''),
    ofWorkspace: (key) => botOf(key, 'folder:home-')
  })
  const rooms: Record<string, string[]> = { 'g-b1': ['b1'], 'g-both': ['b1', 'b2'] }
  const room = (id: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only a room's id and members.
    ({ id, members: (rooms[id] ?? []).map((botId) => ({ botId })) }) as unknown as BotGroup
  setEductRoomPosts({
    get: room,
    memberOf: () => null,
    operationMessage: () => null,
    message: () => null,
    roomMessages: () => []
  })
  loadEductChatOwners(dir)
})

afterEach(() => {
  setEductAuditBots(null)
  setEductRoomPosts(null)
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

const NOTICE: RuntimeClientEvent = {
  type: 'botsChanged',
  botIds: ['b1', 'b2'],
  kinds: ['items', 'groups', 'chats'],
  kindBots: { items: ['b1', 'b2'], chats: ['b2'] },
  needsYou: { counts: { b1: 1, b2: 2 }, othersLast: { b1: 5, b2: 6 }, at: 9 },
  itemUids: { b1: ['u1'], b2: ['u2'] },
  groupIds: ['g-b1', 'g-both'],
  receivedGroupIds: ['g-both', 7]
}

describe('Educt client events per person', () => {
  it("leaves a hidden bot's ids, kinds, items, counts and rooms out of a bots notice", async () => {
    const { devices } = await server()
    expect(eductClientEventFor(devices.bia, NOTICE)).toEqual({
      type: 'botsChanged',
      botIds: ['b1'],
      kinds: ['items', 'groups'],
      kindBots: { items: ['b1'], chats: [] },
      needsYou: { counts: { b1: 1 }, othersLast: { b1: 5 }, at: 9 },
      itemUids: { b1: ['u1'] },
      groupIds: ['g-b1'],
      receivedGroupIds: [7]
    })
    // Nothing about the bots Bia sees: no notice. A notice for every bot reaches her as it is.
    const hiddenOnly: RuntimeClientEvent[] = [
      { type: 'botsChanged', botIds: ['b2'] },
      { type: 'botsChanged', kinds: ['chats'], kindBots: { chats: ['b2'] } }
    ]
    expect(hiddenOnly.map((event) => eductClientEventFor(devices.bia, event))).toEqual([null, null])
    const everyBot: RuntimeClientEvent = { type: 'botsChanged', needsYou: { counts: {}, at: 1 } }
    expect(eductClientEventFor(devices.bia, everyBot)).toEqual(everyBot)
  })

  it('passes every event to a person who sees everything, and without users', async () => {
    const { devices } = await server()
    const owned = { type: 'orchestrationSessionWorkersChanged', sessionId: 'b1-ana' } as const
    eductRecordChatOwner('b1-ana', 'ana')
    // As they are: no copy made.
    const events = [NOTICE, owned]
    const passed = events.map((event) => eductClientEventFor(devices.adm, event))
    expect(passed.every((event, index) => event === events[index])).toBe(true)
    expect(eductClientEventFor(devices.ana, NOTICE)).toEqual(NOTICE)
    expect(eductClientEventFor(undefined, NOTICE)).toBe(NOTICE)
    const off = await server(false)
    expect(eductClientEventFor(off.devices.bia, NOTICE)).toBe(NOTICE)
  })

  it("drops what is about another person's private chat or a hidden bot's chat or home", async () => {
    const { devices } = await server()
    eductRecordChatOwner('b1-ana', 'ana')
    const heard = (deviceId: string, event: RuntimeClientEvent) =>
      eductClientEventFor(deviceId, event) !== null
    const workers = (sessionId: string): RuntimeClientEvent => ({
      type: 'orchestrationSessionWorkersChanged',
      sessionId
    })
    const draft = (tabId: string): RuntimeClientEvent => ({
      type: 'nativeChatLaunchDraftResolved',
      tabId,
      text: 'rascunho',
      createdAt: 1
    })
    const pr = (worktreeId: string): RuntimeClientEvent => ({
      type: 'pullRequestChanged',
      worktreeId,
      repoId: 'r1',
      branch: 'main'
    })
    const side = (batch: { ptyId: string; worktreeId?: string }): RuntimeClientEvent => ({
      type: 'terminalSideEffects',
      batch: { seq: 1, facts: [], ...batch }
    })
    const events = [
      workers('b1-ana'),
      workers('b2-main'),
      workers('b1-main'),
      draft('structured-agent-session-b1-ana'),
      draft('terminal-1'),
      pr('folder:home-b2'),
      pr('wt-1'),
      side({ ptyId: 'folder:home-b2@@1' }),
      side({ ptyId: 'wt-1@@1', worktreeId: 'folder:home-b2' }),
      side({ ptyId: 'folder:home-b1@@1' })
    ]
    expect(events.map((event) => heard(devices.bia, event))).toEqual([
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true
    ])
    // Every event about a workspace: dropped for a hidden bot's home alone.
    const hidden = 'folder:home-b2'
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only the event's type and worktreeId.
    const metadata = { type: 'workspaceMetadataSet', worktreeId: hidden } as RuntimeClientEvent
    const aboutHome: RuntimeClientEvent[] = [
      metadata,
      {
        type: 'linearLinkedIssueUpdated',
        worktreeId: hidden,
        identifier: 'X-1',
        workspaceId: hidden
      },
      {
        type: 'worktreeTerminalSleepState',
        worktreeId: hidden,
        generation: 1,
        phase: 'started',
        ptyIds: [],
        terminalHandles: []
      }
    ]
    expect(aboutHome.map((event) => heard(devices.bia, event))).toEqual([false, false, false])
    // A shared chat of a hidden bot: its draft doesn't reach her either.
    expect(heard(devices.bia, draft('structured-agent-session-b2-main'))).toBe(false)
    const activate = (worktreeId: string): RuntimeClientEvent => ({
      type: 'activateWorktree',
      repoId: 'r1',
      worktreeId
    })
    expect([activate(hidden), activate('wt-1')].map((event) => heard(devices.bia, event))).toEqual([
      false,
      true
    ])
    // Lists of workspaces leave the hidden home out; one that named it alone doesn't reach her.
    const order = eductClientEventFor(devices.bia, {
      type: 'worktreesChanged',
      repoId: 'r1',
      sortOrders: [
        { worktreeId: hidden, sortOrder: 1 },
        { worktreeId: 'wt-1', sortOrder: 2 }
      ]
    })
    expect(order).toEqual({
      type: 'worktreesChanged',
      repoId: 'r1',
      sortOrders: [{ worktreeId: 'wt-1', sortOrder: 2 }]
    })
    const git = (worktreeIds?: string[]): RuntimeClientEvent => ({
      type: 'gitStatusChanged',
      repoId: 'r1',
      ...(worktreeIds ? { worktreeIds } : {})
    })
    expect(
      [git([hidden]), git([hidden, 'wt-1']), git(), git([])].map((event) =>
        eductClientEventFor(devices.bia, event)
      )
    ).toEqual([null, git(['wt-1']), git(), git([])])
    const plainOrder: RuntimeClientEvent = { type: 'worktreesChanged', repoId: 'r1' }
    expect(eductClientEventFor(devices.bia, plainOrder)).toEqual(plainOrder)
    // The chat's own person hears about it.
    expect(
      [workers('b1-ana'), draft('structured-agent-session-b1-ana')].map((event) =>
        heard(devices.ana, event)
      )
    ).toEqual([true, true])
  })

  it("carries on a device's client-events stream only what its person hears", async () => {
    const { devices } = await server()
    const listeners: ((event: RuntimeClientEvent) => void)[] = []
    const cleanups: (() => void)[] = []
    const runtime = {
      bots: { list: () => [] },
      onClientEvent: (listener: (event: RuntimeClientEvent) => void) => {
        listeners.push(listener)
        return () => {}
      },
      registerSubscriptionCleanup: (_id: string, cleanup: () => void) => cleanups.push(cleanup),
      getClientSettings: () => ({ nativeChatQueueFollowUps: false, nativeChatCiResultLines: false })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stream reads only these fields of its context and runtime.
    const context = {
      runtime,
      connectionId: 'c1',
      clientKind: 'runtime',
      pairedDeviceId: devices.bia,
      caller: { kind: 'paired-device', deviceId: devices.bia },
      clientCapabilities: [BOTS_PERSISTENT_NEEDS_YOU_CAPABILITY]
    } as unknown as RpcContext
    const subscribe = CLIENT_EVENT_METHODS.find(
      (method) => method.name === 'runtime.clientEvents.subscribe'
    )
    const emitted: unknown[] = []
    const streaming = subscribe?.handler({}, context, (event) => emitted.push(event))
    await vi.waitFor(() => expect(cleanups).toHaveLength(1))
    listeners[0]?.({ type: 'botsChanged', botIds: ['b2'] })
    listeners[0]?.({ type: 'botsChanged', botIds: ['b1', 'b2'] })
    cleanups[0]?.()
    await streaming
    const bots = emitted.filter(
      (event) => typeof event === 'object' && event !== null && 'botIds' in event
    )
    expect(bots).toEqual([{ type: 'botsChanged', botIds: ['b1'] }])
  })

  it("keeps only the reads of the chats the person sees in a notice's acknowledgement", async () => {
    const { devices } = await server()
    eductRecordChatOwner('b1-ana', 'ana')
    const read = (sessionId: string) => ({ sessionId, observedCursor: 1 })
    const acknowledged = (sessionIds: string[], workspaceId?: string): RuntimeClientEvent => ({
      type: 'notificationAttentionAcknowledged',
      acknowledgement: {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only the reads' sessionId and the worktree's workspaceId.
        reads: sessionIds.map(read) as never,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as above.
        ...(workspaceId ? { worktree: { workspaceId } as never } : {})
      }
    })
    const readsOf = (event: RuntimeClientEvent | null) =>
      event?.type === 'notificationAttentionAcknowledged'
        ? event.acknowledgement.reads.map((entry) => entry.sessionId)
        : null
    const heard = [
      acknowledged(['b1-main', 'b1-ana', 'b2-main']),
      acknowledged(['b1-ana', 'b2-main']),
      acknowledged([], 'folder:home-b2'),
      acknowledged([], 'folder:home-b1')
    ].map((event) => readsOf(eductClientEventFor(devices.bia, event)))
    expect(heard).toEqual([['b1-main'], null, null, []])
  })

  it('delivers only what the person hears, as they may hear it', async () => {
    const { devices } = await server()
    const delivered: RuntimeClientEvent[] = []
    const deliver = eductHeardBy(devices.bia, (event) => delivered.push(event))
    deliver({ type: 'botsChanged', botIds: ['b2'] })
    deliver({ type: 'botsChanged', botIds: ['b1', 'b2'] })
    deliver({ type: 'reposChanged' })
    expect(delivered).toEqual([{ type: 'botsChanged', botIds: ['b1'] }, { type: 'reposChanged' }])
  })
})
