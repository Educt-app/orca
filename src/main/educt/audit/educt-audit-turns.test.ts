import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import type {
  AgentJournalItemBody,
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eductServerWithAna } from '../users/educt-test-server.test-fixture'
import { setEductAuditBots } from './educt-audit'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { eductAuditTurn } from './educt-audit-turns'
import { eductAuditRows, resetEductAudit } from './educt-audit.test-fixture'

const BOT = { id: 'b1', name: 'Revisor' }
const NOW = 1_893_456_000_000
const PUSHED = 'To github.com:educt/app.git\n * [new branch]      feat -> feat\n'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-audit-turns-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Every chat is the bot's, but a worker's.
  setEductAuditBots({
    name: () => null,
    ofSession: (sessionId) => (sessionId.startsWith('worker') ? null : BOT),
    ofWorkspace: () => null
  })
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

function item(
  itemId: string,
  sequence: number,
  body: AgentJournalItemBody,
  turnItemId = 'turn-row'
): AgentJournalRenderItem {
  const turnScope = { kind: 'turn' as const, turnItemId }
  return { itemId, revision: 1, body, sequence, observedAt: NOW, turnScope }
}

function shell(command: string, output: string, state: 'completed' | 'failed' = 'completed') {
  const head = { head: output, byteLength: output.length, digest: 'x', truncated: false }
  return { kind: 'tool-call' as const, name: 'Bash', input: { command }, state, output: head }
}

function message(itemId: string, fields: Partial<AgentJournalMessageItem> = {}, sequence = 1) {
  const words = [{ type: 'text' as const, text: 'abre o PR' }]
  return item(itemId, sequence, { kind: 'message', role: 'user', blocks: words, ...fields })
}

/** The send that opened turn `turn-row`, as the journal keeps it. */
function sent(clientMessageId: string, fields: Partial<AgentJournalSubmission>) {
  const answeredInTurn = { turnItemId: 'turn-row', via: 'start' as const }
  const base = { fence: 1, payloadFingerprint: 'x', dispatchState: 'accepted' as const }
  const times = { providerItemId: null, reason: null, submittedAt: NOW, resolvedAt: NOW }
  return { clientMessageId, ...base, ...times, answeredInTurn, ...fields }
}

/** The stamp the server puts on a message typed on a device bound to `userId`. */
function stamp(deviceId: string, userId = 'ana') {
  return { by: 'device' as const, deviceId, account: 'Ana', accountId: `educt:${userId}` }
}

/** Ana's earlier turn (`turn-0`) in the same chat. */
function earlierTurn(deviceId: string): AgentJournalRenderItem[] {
  const typed = message('msg-0', { typedBy: stamp(deviceId) }, 0)
  const row = { kind: 'turn' as const, turnId: 'turn-0', state: 'completed' as const }
  return [
    { ...typed, turnScope: { kind: 'turn', turnItemId: 'turn-0' } },
    item('turn-0', 1, { ...row, userItemId: 'msg-0' }, 'turn-0')
  ]
}

/** Serves turn `turn-1` to the audit: a push, a pull request, a merge request, a rejected push,
 *  another turn's push, a plain command and a push after the next person's message. A turn no
 *  message opened names its own row, as upstream writes it. A read with `withoutToolOutput` gets no
 *  tool output, as SQLite leaves it. */
function serve(
  opener: AgentJournalRenderItem | null,
  submissions: AgentJournalSubmission[] = [],
  before: AgentJournalRenderItem[] = []
) {
  const turn = { kind: 'turn' as const, turnId: 'turn-1', state: 'completed' as const }
  const mr = 'https://gitlab.com/educt/app/-/merge_requests/3\n'
  const rejected = ' ! [rejected]        main -> main (fetch first)\n'
  const items = [
    ...before,
    ...(opener ? [opener] : []),
    item('push', 2, shell('git push -u origin feat', PUSHED)),
    item('pr', 3, shell('gh pr create --fill', 'https://github.com/educt/app/pull/12\n')),
    item('mr', 3, shell('glab mr create --fill', mr)),
    item('rejected', 4, shell('git push', rejected, 'failed')),
    item('other-turn', 5, shell('git push', PUSHED), 'another-turn-row'),
    item('ls', 6, shell('ls', 'README.md\n')),
    // Names no turn, after the next person's message (whose turn row is not written yet).
    {
      ...item('later-push', 9, shell('git push', PUSHED)),
      turnScope: { kind: 'unknown' as const }
    },
    message('next-msg', {}, 8),
    item('turn-row', 7, { ...turn, userItemId: opener?.itemId ?? 'turn-row' })
  ]
  const withoutOutput = items.map((row) =>
    row.body.kind === 'tool-call' && row.body.output
      ? { ...row, body: { ...row.body, output: { ...row.body.output, head: '' } } }
      : row
  )
  const reads = {
    operationWindow: async (anchors: { withoutToolOutput?: boolean }) => ({
      snapshot: { items: anchors.withoutToolOutput ? withoutOutput : items, submissions }
    }),
    canonicalItemIds: async (ids: readonly string[]) =>
      ids.map((itemId) => ({ itemId, canonicalItemId: itemId }))
  }
  setStructuredAgentSessionHost(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the audit reaches only journalReads(...).
    { journalReads: async () => reads } as unknown as StructuredAgentSessionHost
  )
}

/** The three rows the served turn writes for `sessionId`: who, how asked, for which bot. */
async function audited(sessionId: string) {
  eductAuditTurn(sessionId, 'turn-1')
  // Read again, as at the turn's reply and then its end: each call is recorded once.
  eductAuditTurn(sessionId, 'turn-1')
  await vi.waitFor(() => expect(eductAuditRows(dir)).toHaveLength(3))
  return eductAuditRows(dir).map(({ action, user_id, bot_name, session_id, at, detail }) => ({
    action,
    user_id,
    bot_name,
    session_id,
    at,
    ...JSON.parse(String(detail))
  }))
}

const who = (rows: Awaited<ReturnType<typeof audited>>) =>
  rows.map(({ user_id, asker }) => [user_id, asker])
const thrice = <T>(value: T): T[] => Array.from({ length: 3 }, () => value)

describe('Educt audit of turn ends', () => {
  it("credits an agent's push and pull request to the person whose message opened the turn", async () => {
    const { deviceId } = await eductServerWithAna(dir)
    serve(message('msg-1', { typedBy: stamp(deviceId) }))
    const row = { user_id: 'ana', bot_name: 'Revisor', session_id: 's1', at: NOW }
    expect(await audited('s1')).toEqual([
      { ...row, action: 'agent.push', branch: 'feat', remote: 'github.com/educt/app' },
      {
        ...row,
        action: 'agent.pr',
        provider: 'github',
        pr: 'https://github.com/educt/app/pull/12'
      },
      {
        ...row,
        action: 'agent.pr',
        provider: 'gitlab',
        pr: 'https://gitlab.com/educt/app/-/merge_requests/3'
      }
    ])
  })

  it.each([
    // The device was bound to someone else since the send, or the stamp is a claim from before.
    {
      name: "the device is no longer the stamped person's",
      session: 'n1',
      user: 'bia',
      asker: 'device'
    },
    // Sent before the users were on: no stamp from the server.
    { name: 'the message has no stamp', session: 'n2', user: null, asker: 'device' }
  ])('names no one when $name', async ({ session, user, asker }) => {
    const { deviceId } = await eductServerWithAna(dir)
    const typedBy = user ? stamp(deviceId, user) : { by: 'device' as const, deviceId }
    serve(message('msg-1', { typedBy }))
    expect(who(await audited(session))).toEqual(thrice([null, asker]))
  })

  it('names no one when another person wrote into the turn while it ran', async () => {
    const { deviceId } = await eductServerWithAna(dir)
    const opener = message(agentJournalSubmissionKey('mine'), { typedBy: stamp(deviceId) })
    const steered = message(agentJournalSubmissionKey('hers'), { typedBy: stamp('d2', 'bia') }, 2)
    const joined = { turnItemId: 'turn-row', via: 'steer' as const }
    serve(opener, [sent('mine', {}), sent('hers', { answeredInTurn: joined })], [steered])
    expect(who(await audited('n3'))).toEqual(thrice([null, 'several']))
  })

  it("names no one when a Stop cut off another person's message that the turn resends", async () => {
    const { deviceId } = await eductServerWithAna(dir)
    // Bia's message, stopped before any turn took it, goes to the agent ahead of Ana's.
    const stopped = message('stopped', { typedBy: stamp('d2', 'bia') }, 0)
    serve(message('msg-1', { typedBy: stamp(deviceId) }), [], [stopped])
    expect(who(await audited('n4'))).toEqual(thrice([null, 'several']))
  })

  it('credits a room turn to who posted, through a hand-off and a queued delivery', async () => {
    await eductServerWithAna(dir)
    const turns = (sessionId: string) => [{ operationId: 'op-1', sessionId }]
    const post = { id: 'post-1', author: { kind: 'owner', person: { id: 'ana', name: 'Ana' } } }
    const handoff = { id: 'line-2', author: { kind: 'bot', id: 'b2' }, rootRequestId: 'post-1' }
    // An automation's post in the room has no person.
    const automation = {
      author: { kind: 'owner' },
      turns: [{ operationId: 'op-9', sessionId: 's2b' }]
    }
    const stored = {
      'op-1': { ...handoff, turns: turns('s2') },
      'post-1': post,
      'op-9': automation
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the audit reads only author, turns and rootRequestId.
    const posts = stored as unknown as Record<string, BotGroupMessage>
    const lookup = (id: string) => posts[id] ?? null
    const get = () => {
      throw new Error('the audit reads no group')
    }
    setEductRoomPosts({
      get,
      memberOf: () => null,
      operationMessage: lookup,
      message: lookup,
      roomMessages: () => []
    })
    // The bot was busy: the delivery waited as a card, and the send that opened the turn has its own
    // client id, carrying the room operation as its queued card's id.
    const opener = message(agentJournalSubmissionKey('card-send'))
    const delivered = (operation: string) => [
      sent('card-send', { queuedMessageId: operation, source: { kind: 'user' } })
    ]
    serve(opener, delivered('op-1'))
    expect(who(await audited('s2'))).toEqual(thrice(['ana', undefined]))
    // The same operation id on a send to another chat is not that room turn.
    eductAuditTurn('elsewhere', 'turn-1')
    await vi.waitFor(() => expect(eductAuditRows(dir)).toHaveLength(6))
    serve(opener, delivered('op-9'))
    eductAuditTurn('s2b', 'turn-1')
    await vi.waitFor(() => expect(eductAuditRows(dir)).toHaveLength(9))
    const rows = eductAuditRows(dir).map(({ user_id, detail }) => [
      user_id,
      JSON.parse(String(detail)).asker
    ])
    expect([rows[3], rows[6]]).toEqual([
      [null, 'other'],
      [null, 'room']
    ])
  })

  it('names no one on a turn the agent opened on its own', async () => {
    const { deviceId } = await eductServerWithAna(dir)
    // A background task's end woke the agent: the turn names its own row. Ana asked the turn before,
    // but nothing proves this one goes on with hers.
    serve(null, [], earlierTurn(deviceId))
    expect(who(await audited('s3'))).toEqual(thrice([null, 'self-opened']))
  })

  it('credits a queued batch to no single person, and a single send that claims to be one to its person', async () => {
    const { deviceId } = await eductServerWithAna(dir)
    // "Send all" keeps only its first card's device, and its cards may be several people's.
    const batch = message(agentJournalSubmissionKey('all-1'), {
      typedBy: { by: 'device', deviceId, own: false }
    })
    serve(batch, [sent('all-1', { queuedMessageId: 'queue-batch:all-1', origin: 'client' })])
    expect(who(await audited('s4'))).toEqual(thrice([null, 'queue-batch']))
    const mine = message(agentJournalSubmissionKey('mine'), { typedBy: stamp(deviceId) })
    serve(mine, [sent('mine', { queuedMessageId: 'queue-batch:x', origin: 'client' })])
    eductAuditTurn('s4b', 'turn-1')
    await vi.waitFor(() => expect(eductAuditRows(dir)).toHaveLength(6))
    expect(eductAuditRows(dir).at(-1)?.user_id).toBe('ana')
  })

  it("names the bot chat that sent a worker its task, and no person, on the worker's push", async () => {
    await eductServerWithAna(dir)
    const sender = (chat: string, relation?: 'coordinator') => ({
      party: { address: `orca_session_id:${chat}`, terminalHandle: null, orcaSessionId: chat },
      name: 'Revisor',
      ...(relation ? { relation } : {})
    })
    const mail = (senders: ReturnType<typeof sender>[]) => {
      const task = { message: 'task', runId: 'r1', taskId: 't1', dispatchId: 'd1' }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the audit reads only the senders' session ids and relation.
      const from = { kind: 'agent', senders, orchestration: task } as unknown as NonNullable<
        AgentJournalMessageItem['from']
      >
      return message('task-1', { from })
    }
    serve(mail([sender('bot-chat', 'coordinator')]))
    const told = (await audited('worker-1')).map(({ user_id, bot_name, asker, fromChat }) => ({
      user_id,
      bot_name,
      asker,
      fromChat
    }))
    expect(told).toEqual(
      thrice({ user_id: null, bot_name: 'Revisor', asker: 'agent-mail', fromChat: 'bot-chat' })
    )
    // Mail from two chats and no coordinator: the push is for neither one alone.
    serve(mail([sender('chat-a'), sender('chat-b')]))
    eductAuditTurn('worker-2', 'turn-1')
    await vi.waitFor(() => expect(eductAuditRows(dir)).toHaveLength(6))
    const last = eductAuditRows(dir).at(-1)
    expect([last?.bot_name, JSON.parse(String(last?.detail)).fromChat]).toEqual([null, undefined])
  })
})
