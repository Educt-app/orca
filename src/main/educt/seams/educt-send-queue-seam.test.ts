// Educt fork: upstream's agentSession.send handler with educt-users.json on. A person's message
// reaches the chat host with the fork's queue rule: it waits behind a turn someone else opened and
// joins one its sender opened, unless the chat's bot lets messages join anyone's turn (busy: steer).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { StructuredAgentSessionCurrentWork } from '../../native-chat/agent-session-wire/observations/structured-agent-session-current-work'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcResponse } from '../../runtime/rpc/core'
import {
  dispatcher,
  hostStub
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc.test-fixture'
import {
  SESSION,
  STRUCTURED_CLIENT,
  request,
  sendParams
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc-client.test-fixture'
import { setEductAuditBots, setEductAuditTarget } from '../audit/educt-audit'
import { resetEductChatOwners } from '../chats/educt-chat-owners'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

type SendParams = Parameters<StructuredAgentSessionHost['send']>[1]

// 2030-01-01: when the running turn's rows were observed.
const NOW = 1_893_456_000_000
const CURSOR = { epoch: 'epoch-a', sequence: 2 }

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-send-queue-seam-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // The chat is bot `team`'s.
  setEductAuditBots({
    name: () => 'Team',
    ofSession: (sessionId) => (sessionId === SESSION ? { id: 'team', name: 'Team' } : null),
    ofWorkspace: () => null
  })
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  setEductAuditBots(null)
  setEductAuditTarget(null)
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** The chat host, recording what each send hands it and answering as upstream's stub does. */
function chatHost(): SendParams[] {
  const stub = hostStub()
  const answer = stub.send
  const sent: SendParams[] = []
  const send: StructuredAgentSessionHost['send'] = async (caller, params) => {
    sent.push(params)
    return answer(caller, params)
  }
  setStructuredAgentSessionHost(Object.assign(stub, { send, sessionAgent: () => 'codex' }))
  return sent
}

async function sends(caller: RpcCallerIdentity): Promise<RpcResponse | undefined> {
  const replies: RpcResponse[] = []
  await dispatcher().dispatchStreamingObjects(
    request('agentSession.send', sendParams()),
    (reply) => replies.push(reply),
    { ...STRUCTURED_CLIENT, caller }
  )
  return replies[0]
}

/** The chat's work with a turn running, opened by a message the server stamped with `person`. */
function turnOpenedBy(deviceId: string, person: string): StructuredAgentSessionCurrentWork {
  const typedBy = { by: 'device' as const, deviceId, account: person, accountId: `educt:${person}` }
  const opener: AgentJournalRenderItem = {
    itemId: 'msg-1',
    revision: 1,
    sequence: 1,
    observedAt: NOW,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'faz isso' }], typedBy }
  }
  const turn: AgentJournalRenderItem = {
    itemId: 'turn-1',
    revision: 1,
    sequence: 2,
    observedAt: NOW,
    body: { kind: 'turn', turnId: 'turn-1', state: 'running', userItemId: 'msg-1' }
  }
  return new StructuredAgentSessionCurrentWork(
    { cursor: () => CURSOR },
    {
      liveFence: 1,
      allowsObservation: true,
      working: true,
      commandAdmission: { promptPending: false, owesSend: false, handoverOwesSend: false },
      owesAnySend: false,
      owedEnteredSubmissions: [],
      owedSendingSubmissions: [],
      activeTurn: { item: turn, turnId: 'turn-1' },
      activeTurnOpener: opener,
      latestTurn: null,
      actionablePrompts: [],
      restatedSubmissions: [],
      viewKey: 'view-1',
      workViewKey: 'work-1'
    },
    CURSOR
  )
}

describe('Educt seam: a person’s send during a turn', () => {
  it('waits behind a turn someone else opened, and joins one its sender opened', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const sent = chatHost()
    expect(await sends(as('bia'))).toMatchObject({ ok: true })

    const eductQueue = sent[0]?.eductQueue
    expect(eductQueue).toBeTypeOf('function')
    expect(eductQueue?.(turnOpenedBy(devices.ana ?? '', 'ana'))).toBe(true)
    expect(eductQueue?.(turnOpenedBy(devices.bia ?? '', 'bia'))).toBe(false)
  })

  it("waits behind another person's turn even when the chat's bot says busy: steer", async () => {
    const { as } = await eductRolesServer(dir, true, { team: { busy: 'steer' } })
    const sent = chatHost()
    expect(await sends(as('bia'))).toMatchObject({ ok: true })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toHaveProperty('eductQueue')
  })

  it('sends as upstream while users are off', async () => {
    const { as } = await eductRolesServer(dir, false)
    const sent = chatHost()
    expect(await sends(as('bia'))).toMatchObject({ ok: true })

    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('eductQueue')
  })
})
