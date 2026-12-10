// Educt fork: upstream's `notifications.subscribe` stream with educt-users.json on. A notice about a
// chat of a bot a person may not see never reaches that person's device.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StructuredAttentionOrigin } from '../../../shared/agent-session/view/agent-session-attention'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { MobileNotificationDispatchEvent } from '../../runtime/push/notifications/runtime-mobile-notification-controller'
import { NOTIFICATION_METHODS } from '../../runtime/rpc/methods/notifications/notifications'
import { setEductAuditBots } from '../audit/educt-audit'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-notice-seams-'))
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
})

afterEach(() => {
  setEductAuditBots(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function subscribeHandler() {
  for (const method of NOTIFICATION_METHODS) {
    if (method.name === 'notifications.subscribe') {
      return method.handler
    }
  }
  throw new Error('notifications.subscribe is not among the notification methods')
}

function notice(sessionId: string): MobileNotificationDispatchEvent {
  const structuredOrigin: StructuredAttentionOrigin = {
    scope: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'home',
      workspaceKind: 'folder'
    },
    sessionId,
    cause: { kind: 'completion', requestId: `request-${sessionId}` },
    journalCursor: { epoch: 'epoch', sequence: 1 }
  }
  return {
    type: 'notification',
    source: 'agent-task-complete',
    title: 'Done',
    body: 'Agent finished',
    structuredOrigin
  }
}

/** The chats whose notices a device's `notifications.subscribe` stream carries, of the notices the
 *  server dispatches about `sessionIds`. */
async function heardOn(deviceId: string, sessionIds: readonly string[]): Promise<unknown[]> {
  const runtime = new OrcaRuntimeService(null)
  const events: unknown[] = []
  const streaming = subscribeHandler()(
    undefined,
    { runtime, connectionId: 'socket-1', pairedDeviceId: deviceId },
    (event) => events.push(event)
  )
  for (const sessionId of sessionIds) {
    runtime.dispatchMobileNotification(notice(sessionId))
  }
  const subscriptionId = events.map((event) => fieldsOf(event).subscriptionId).find(Boolean)
  if (typeof subscriptionId === 'string') {
    runtime.cleanupSubscription(subscriptionId)
  }
  await streaming
  return events
    .filter((event) => fieldsOf(event).type === 'notification')
    .map((event) => fieldsOf(fieldsOf(event).structuredOrigin).sessionId)
}

describe('Educt notice seams', () => {
  it("leaves a notice about a hidden bot's chat out of the device of who may not see it", async () => {
    const { devices } = await eductRolesServer(dir, true, {
      secret: { others: 'none', access: { ana: 'talk' } }
    })
    const sessions = ['chat-secret', 'chat-open']
    expect(await heardOn(devices.bia, sessions)).toEqual(['chat-open'])
    expect(await heardOn(devices.ana, sessions)).toEqual(['chat-secret', 'chat-open'])
  })

  it("carries a notice about any bot's chat to every device while users are off", async () => {
    const { devices } = await eductRolesServer(dir, false)
    const sessions = ['chat-secret', 'chat-open']
    expect(await heardOn(devices.bia, sessions)).toEqual(['chat-secret', 'chat-open'])
  })
})
