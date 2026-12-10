// Educt fork: upstream's `agentSession.subscribeStatus` stream with educt-users.json on. The chats'
// status a device gets leaves out the chats of the bots its person may not see.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../shared/agent-session/agent-session-wire'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionStatusSubscriber } from '../../native-chat/agent-session-wire/observations/structured-agent-session-status-feed-deps'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hostStub } from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc.test-fixture'
import { STRUCTURED_AGENT_SESSION_STATUS_METHODS } from '../../runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-status-stream'
import { setEductAuditBots } from '../audit/educt-audit'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

const CHATS = ['chat-secret', 'chat-open']

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-status-seams-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Bot `secret`'s chat is `chat-secret`; `chat-open` is bot `open`'s.
  setEductAuditBots({
    name: (botId) => botId,
    ofSession: (sessionId) => {
      const botId = sessionId.startsWith('chat-') ? sessionId.slice('chat-'.length) : null
      return botId ? { id: botId, name: botId } : null
    },
    ofWorkspace: () => null
  })
  // The host's own stream carries every chat: a snapshot, then a status of each.
  const host = hostStub()
  vi.spyOn(host, 'subscribeStatus').mockImplementation(
    ({ emit }: StructuredAgentSessionStatusSubscriber) => {
      emit({ type: 'snapshot', sessions: CHATS.map(summary) })
      for (const sessionId of CHATS) {
        emit({ type: 'status', session: summary(sessionId) })
      }
      return () => {}
    }
  )
  setStructuredAgentSessionHost(host)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  setEductAuditBots(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

function summary(sessionId: string): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId: 'home',
    agent: 'claude',
    status: null,
    latestPrompt: '',
    updatedAt: 0
  }
}

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** Each chat a device's status stream carries, as `snapshot:<chat>` or `status:<chat>`. */
async function streamedTo(deviceId: string): Promise<string[]> {
  const runtime = new OrcaRuntimeService(null)
  // No saved tabs to restore before the stream opens.
  vi.spyOn(runtime, 'restoreStructuredAgentSessionTabs').mockResolvedValue(undefined)
  const [method] = STRUCTURED_AGENT_SESSION_STATUS_METHODS
  const events: unknown[] = []
  const context = { runtime, connectionId: `socket-${deviceId}`, pairedDeviceId: deviceId }
  await method.handler(undefined, context, (event) => events.push(event))
  runtime.cleanupSubscription(`agentSession.status:socket-${deviceId}`)
  return events.flatMap((event) => {
    const fields = fieldsOf(event)
    if (fields.type === 'snapshot' && Array.isArray(fields.sessions)) {
      return fields.sessions.map((session) => `snapshot:${String(fieldsOf(session).sessionId)}`)
    }
    return fields.type === 'status' ? [`status:${String(fieldsOf(fields.session).sessionId)}`] : []
  })
}

describe('Educt status seams', () => {
  it("leaves a hidden bot's chats out of the status stream of who may not see it", async () => {
    const { devices } = await eductRolesServer(dir, true, {
      secret: { others: 'none', access: { ana: 'talk' } }
    })
    expect(await streamedTo(devices.bia)).toEqual(['snapshot:chat-open', 'status:chat-open'])
    expect(await streamedTo(devices.ana)).toEqual([
      'snapshot:chat-secret',
      'snapshot:chat-open',
      'status:chat-secret',
      'status:chat-open'
    ])
  })

  it("streams every bot's chats to every device while users are off", async () => {
    const { devices } = await eductRolesServer(dir, false)
    expect(await streamedTo(devices.bia)).toEqual([
      'snapshot:chat-secret',
      'snapshot:chat-open',
      'status:chat-secret',
      'status:chat-open'
    ])
  })
})
