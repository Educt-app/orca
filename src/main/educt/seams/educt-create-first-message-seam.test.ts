// Educt fork: upstream's agentSession.create handler (the desktop's and a paired client's way to open
// a chat). The new chat's first message reaches the chat host stamped with who typed it, as every
// later send is; upstream hands it over unstamped.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionMutationEnvelope } from '../../../shared/agent-session/agent-session-wire'
import { refuse } from '../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { StructuredAgentSessionFirstMessage } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcResponse } from '../../runtime/rpc/core'
import { structuredAgentSessionCreateIntentFingerprint } from '../../runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create'
import {
  dispatcher,
  hostStub
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc.test-fixture'
import {
  OPERATION,
  SESSION,
  STRUCTURED_CLIENT,
  request
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc-client.test-fixture'
import { setEductAuditTarget } from '../audit/educt-audit'
import { resetEductChatOwners } from '../chats/educt-chat-owners'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

type CreateCall = Parameters<StructuredAgentSessionHost['create']>

const FIRST: StructuredAgentSessionFirstMessage = {
  clientMessageId: 'first-message-1',
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'oi' }] }
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-create-seam-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  setEductAuditTarget(null)
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** The chat host, recording each create; the test ends there, before anything is made. */
function chatHost(): CreateCall[] {
  const created: CreateCall[] = []
  const create: StructuredAgentSessionHost['create'] = async (...call) => {
    created.push(call)
    const reason = { reason: 'requestMalformed' as const }
    return {
      ok: false,
      refusal: refuse('agent_session_operation_invalid', reason, 'Test stops at chat creation.')
    }
  }
  setStructuredAgentSessionHost(Object.assign(hostStub(), { create }))
  return created
}

/** A client's create of a chat that starts on its first message, as a phone or desktop sends it. */
async function createsWithFirstMessage(caller: RpcCallerIdentity): Promise<RpcResponse> {
  const envelope: AgentSessionMutationEnvelope = {
    sessionId: SESSION,
    clientOperationId: OPERATION,
    expectedRuntimeFence: null,
    payloadFingerprint: ''
  }
  const intent = { envelope, worktree: 'id:wt-1', agent: 'codex', firstMessage: FIRST }
  const payloadFingerprint = structuredAgentSessionCreateIntentFingerprint(intent)
  const params = { ...intent, envelope: { ...envelope, payloadFingerprint } }
  const replies: RpcResponse[] = []
  await dispatcher({ teammateChatList: () => null }).dispatchStreamingObjects(
    request('agentSession.create', params),
    (reply) => replies.push(reply),
    { ...STRUCTURED_CLIENT, caller }
  )
  const [reply] = replies
  if (!reply) {
    throw new Error('agentSession.create gave no answer')
  }
  return reply
}

describe('Educt seam: a new chat’s first message', () => {
  it('reaches the host stamped with the person who typed it on a paired device', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const created = chatHost()
    await createsWithFirstMessage(as('bia'))

    expect(created).toHaveLength(1)
    expect(created[0]?.[2]?.firstMessage).toEqual({
      ...FIRST,
      body: {
        ...FIRST.body,
        typedBy: {
          by: 'device',
          deviceId: devices.bia,
          account: 'Bia',
          accountId: 'educt:bia',
          own: false
        }
      }
    })
  })

  it("reaches the host stamped as the host's own when the desktop window creates it", async () => {
    await eductRolesServer(dir)
    const created = chatHost()
    await createsWithFirstMessage({ kind: 'desktop' })

    expect(created[0]?.[2]?.firstMessage?.body).toEqual({ ...FIRST.body, typedBy: { by: 'host' } })
  })
})
