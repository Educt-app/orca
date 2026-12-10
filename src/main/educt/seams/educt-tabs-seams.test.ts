// Educt fork: upstream's tabs stream with educt-users.json on. Each device's tabs leave out another
// person's private chats: the projection drops them, and the inventory stream hands it the device.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { RuntimeMobileSessionTabsResult } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { projectSessionTabsForInventoryStream } from '../../runtime/rpc/methods/session-tabs/session-tabs-client-projection'
import { subscribeSessionTabsInventory } from '../../runtime/rpc/methods/session-tabs/session-tabs-inventory'
import {
  eductChatOwnersWritten,
  eductRecordChatOwner,
  resetEductChatOwners
} from '../chats/educt-chat-owners'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-tabs-seams-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await eductChatOwnersWritten()
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

function chatTab(id: string, sessionId: string): RuntimeMobileSessionTabsResult['tabs'][number] {
  return { type: 'agent-session', id, title: id, sessionId, agent: 'claude', isActive: id === 't1' }
}

/** A bot home's tabs: `t1` is Ana's private chat `b1-ana`, `t2` the bot's shared chat `b1-main`. */
const HOME_TABS: RuntimeMobileSessionTabsResult = {
  worktree: 'folder:home-b1',
  publicationEpoch: 'epoch',
  snapshotVersion: 1,
  activeGroupId: 'g1',
  activeTabId: 't1',
  activeTabType: 'agent-session',
  tabGroups: [{ id: 'g1', tabOrder: ['t1', 't2'], activeTabId: 't1' }],
  tabs: [chatTab('t1', 'b1-ana'), chatTab('t2', 'b1-main')]
}

/** A server whose people each have a device; with users on, `b1-ana` is Ana's private chat. */
async function serverWithAnasChat(usersOn = true) {
  const server = await eductRolesServer(dir, usersOn)
  if (usersOn) {
    eductRecordChatOwner('b1-ana', 'ana')
  }
  return server
}

/** A runtime whose only workspace is the bot home, as the census and the change feed read it. */
class HomeTabsRuntime extends OrcaRuntimeService {
  constructor() {
    super(null)
  }

  override restoreStructuredAgentSessionTabs(): Promise<void> {
    return Promise.resolve()
  }

  override supportsAuthoritativeSessionTabsInventory(): boolean {
    return false
  }

  override async listAllMobileSessionTabsWithChangeSequence(): Promise<{
    snapshots: RuntimeMobileSessionTabsResult[]
    changeSequence: number
  }> {
    return { snapshots: [HOME_TABS], changeSequence: 1 }
  }

  override onMobileSessionTabsChanged(): () => void {
    return () => {}
  }
}

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** The tab ids of the bot home the projection hands a device's tabs stream. */
function projectedTo(deviceId: string): string[] {
  const hosts = { describeClientHostedBrowserPage: () => undefined }
  return projectSessionTabsForInventoryStream(HOME_TABS, 'mobile', [], hosts, {
    deviceId
  }).tabs.map(({ id }) => id)
}

/** The tab ids of the bot home in the census a device's `session.tabs` stream opens with. */
async function censusTo(deviceId: string): Promise<unknown[]> {
  const runtime = new HomeTabsRuntime()
  const events: unknown[] = []
  const context = { runtime, connectionId: 'socket-1', pairedDeviceId: deviceId }
  await subscribeSessionTabsInventory({ ...context, clientKind: 'mobile' }, (event) =>
    events.push(event)
  )
  runtime.cleanupSubscription('session.tabs:socket-1:*')
  const census = fieldsOf(events.find((event) => fieldsOf(event).type === 'snapshots'))
  const [home] = Array.isArray(census.snapshots) ? census.snapshots : []
  const tabs = fieldsOf(home).tabs
  return Array.isArray(tabs) ? tabs.map((tab) => fieldsOf(tab).id) : []
}

describe('Educt tabs seams', () => {
  it("leaves another person's private chat out of the tabs projected for a device", async () => {
    const { devices } = await serverWithAnasChat()
    expect(projectedTo(devices.bia)).toEqual(['t2'])
    expect(projectedTo(devices.ana)).toEqual(['t1', 't2'])
    expect(projectedTo(devices.adm)).toEqual(['t1', 't2'])
  })

  it('projects every chat tab for every device while users are off', async () => {
    const { devices } = await serverWithAnasChat(false)
    expect(projectedTo(devices.bia)).toEqual(['t1', 't2'])
  })

  it("opens each device's tabs stream without another person's private chat", async () => {
    const { devices } = await serverWithAnasChat()
    expect(await censusTo(devices.bia)).toEqual(['t2'])
    expect(await censusTo(devices.ana)).toEqual(['t1', 't2'])
  })

  it('opens every tabs stream with every chat tab while users are off', async () => {
    const { devices } = await serverWithAnasChat(false)
    expect(await censusTo(devices.bia)).toEqual(['t1', 't2'])
  })
})
