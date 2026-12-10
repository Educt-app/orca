// Educt fork: upstream's agent-launch chat surface (the phone's and the CLI's way to open a chat). A
// chat a person opens in a bot's home is theirs before it opens, and its first message reaches the
// chat host stamped with who typed it. With users off the chat stays no one's, as upstream.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { refuse } from '../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { StructuredAgentSessionFirstMessage } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { defineMethod, type RpcResponse } from '../../runtime/rpc/core'
import { agentLaunchSurfaceFactory } from '../../runtime/rpc/methods/agent-launch/agent-launch-surfaces'
import {
  dispatcher,
  hostStub
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc.test-fixture'
import {
  STRUCTURED_CLIENT,
  request
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc-client.test-fixture'
import { setEductAuditBots, setEductAuditTarget } from '../audit/educt-audit'
import { eductChatOwner, resetEductChatOwners } from '../chats/educt-chat-owners'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

/** What the host is asked to create: the call, and the chat's owner as it was asked. */
type Created = { call: Parameters<StructuredAgentSessionHost['create']>; owner: string | undefined }

const FIRST: StructuredAgentSessionFirstMessage = {
  clientMessageId: 'first-message-1',
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'oi' }] }
}

// A launch of a codex chat in bot b1's home, run on the caller's own request context.
const LAUNCH = defineMethod({
  name: 'eductSeam.launchChat',
  permission: 'workspace',
  share: 'not-shared',
  params: null,
  handler: (_params, context) =>
    agentLaunchSurfaceFactory(context).createStructuredSession({
      worktreeId: 'folder:home-b1',
      agent: 'codex',
      firstMessage: FIRST
    })
})

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-launch-seam-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Bot b1's home is `folder:home-b1`.
  setEductAuditBots({
    name: () => 'Bot',
    ofSession: () => null,
    ofWorkspace: (key) => (key === 'folder:home-b1' ? { id: 'b1', name: 'Bot' } : null)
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

/** The chat host, recording each create; the launch ends there, before anything is made. */
function chatHost(): Created[] {
  const created: Created[] = []
  const create: StructuredAgentSessionHost['create'] = async (...call) => {
    created.push({ call, owner: eductChatOwner(call[1].envelope.sessionId) })
    const reason = { reason: 'requestMalformed' as const }
    return {
      ok: false,
      refusal: refuse('agent_session_operation_invalid', reason, 'Test stops at chat creation.')
    }
  }
  setStructuredAgentSessionHost(Object.assign(hostStub(), { create }))
  return created
}

async function launches(caller: RpcCallerIdentity): Promise<RpcResponse | undefined> {
  const replies: RpcResponse[] = []
  const runtime = { ensureStructuredAgentSessionHost: async () => {}, teammateChatList: () => null }
  await dispatcher(runtime, [LAUNCH]).dispatchStreamingObjects(
    request(LAUNCH.name, undefined),
    (reply) => replies.push(reply),
    { ...STRUCTURED_CLIENT, caller }
  )
  return replies[0]
}

describe('Educt seam: a chat launched from a phone or the CLI', () => {
  it("is the person's own before it opens, when they open it in a bot's home", async () => {
    const { as } = await eductRolesServer(dir)
    const created = chatHost()
    await launches(as('bia'))

    expect(created).toHaveLength(1)
    expect(created[0]?.owner).toBe('bia')
  })

  it('starts on a first message stamped with the person who typed it', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const created = chatHost()
    await launches(as('bia'))

    expect(created[0]?.call[2]?.firstMessage?.body).toEqual({
      ...FIRST.body,
      typedBy: {
        by: 'device',
        deviceId: devices.bia,
        account: 'Bia',
        accountId: 'educt:bia',
        own: false
      }
    })
  })

  it("is no one's while users are off, as upstream", async () => {
    const { as } = await eductRolesServer(dir, false)
    const created = chatHost()
    await launches(as('bia'))

    expect(created).toHaveLength(1)
    expect(created[0]?.owner).toBeUndefined()
  })
})
