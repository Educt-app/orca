// Educt fork: upstream's push path with educt-users.json on. A phone bound to no one is no push
// target, and a push about a chat of a bot a person may not see never reaches that person's phone.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StructuredAttentionOrigin } from '../../../shared/agent-session/view/agent-session-attention'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { MobileNotificationDispatchEvent } from '../../runtime/push/notifications/runtime-mobile-notification-controller'
import { PushDispatcher } from '../../runtime/push/push-dispatcher'
import type { PushGatewayClient } from '../../runtime/push/push-gateway-client'
import { livePushTargets } from '../../runtime/push/push-target-registry'
import { setEductAuditBots } from '../audit/educt-audit'
import { createEductDeviceRegistry } from '../users/educt-device-registry'
import { writeEductUsers } from '../users/educt-test-server.test-fixture'
import type { EductUser } from '../users/educt-users-file'

// 2030-01-01: the dispatcher reads the clock to drop expired registrations.
const NOW = 1_893_456_000_000
const PEOPLE: EductUser[] = [
  { id: 'ana', name: 'Ana', role: 'member' },
  { id: 'bia', name: 'Bia', role: 'member' }
]

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-push-seams-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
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
  vi.useRealTimers()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** A phone per name, each registered for pushes under its own name. With `bound`, educt-users.json
 *  binds those names' phones to Ana and Bia, and hides bot `secret` from everyone but Ana. */
async function pairedPhones(names: readonly string[], bound: readonly string[] | null) {
  const registry = createEductDeviceRegistry(dir)
  const ids: Record<string, string> = {}
  for (const name of names) {
    const { deviceId } = registry.addDevice(name, 'mobile')
    const filter = { onlyWhenDesktopAway: false }
    registry.setPushRegistration(deviceId, {
      registrationId: name,
      filter,
      expiresAt: NOW + 60_000
    })
    ids[name] = deviceId
  }
  if (bound) {
    const devices = Object.fromEntries(bound.map((name) => [ids[name], name]))
    writeEductUsers(dir, {
      users: PEOPLE,
      devices,
      bots: { secret: { others: 'none', access: { ana: 'talk' } } }
    })
    await registry.refreshUsers()
  }
  return registry
}

/** The phones (by registration) a dispatcher pushes a notice about `sessionId` to. */
function pushedFor(registry: Awaited<ReturnType<typeof pairedPhones>>, sessionId: string) {
  const sent: string[] = []
  const client: Pick<PushGatewayClient, 'send'> = {
    send: async ({ registrationIds }) => {
      sent.push(...registrationIds)
      return {
        ok: true,
        results: registrationIds.map((registrationId) => ({ registrationId, status: 'queued' }))
      }
    }
  }
  const dispatcher = new PushDispatcher({ client, registry })
  dispatcher.start()
  const structuredOrigin: StructuredAttentionOrigin = {
    scope: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'home',
      workspaceKind: 'folder'
    },
    sessionId,
    cause: { kind: 'completion', requestId: 'request-1' },
    journalCursor: { epoch: 'epoch', sequence: 1 }
  }
  const notice: MobileNotificationDispatchEvent = {
    type: 'notification',
    source: 'agent-task-complete',
    title: 'Done',
    body: 'Agent finished',
    desktopAway: true,
    notificationSeq: 1,
    notificationEpoch: 'epoch',
    structuredOrigin
  }
  dispatcher.enqueue(notice)
  dispatcher.stop()
  return sent.sort()
}

describe('Educt push seams', () => {
  it('leaves out of push targets a phone educt-users.json binds to no one', async () => {
    const registry = await pairedPhones(['ana', 'stray'], ['ana'])
    const targets = livePushTargets(registry.listDevices(), NOW).map(
      ({ registration }) => registration.registrationId
    )
    expect(targets).toEqual(['ana'])
  })

  it('keeps every phone with a registration a push target while users are off', async () => {
    const registry = await pairedPhones(['ana', 'stray'], null)
    const targets = livePushTargets(registry.listDevices(), NOW).map(
      ({ registration }) => registration.registrationId
    )
    expect(targets).toEqual(['ana', 'stray'])
  })

  it("never pushes a notice about a hidden bot's chat to the phone of who may not see it", async () => {
    const registry = await pairedPhones(['ana', 'bia'], ['ana', 'bia'])
    expect(pushedFor(registry, 'chat-secret')).toEqual(['ana'])
    expect(pushedFor(registry, 'chat-open')).toEqual(['ana', 'bia'])
  })

  it("pushes a notice about any bot's chat to every phone while users are off", async () => {
    const registry = await pairedPhones(['ana', 'bia'], null)
    expect(pushedFor(registry, 'chat-secret')).toEqual(['ana', 'bia'])
  })
})
