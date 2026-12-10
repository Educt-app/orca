import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { TerminalStreamOpcode } from '../../../shared/terminal/stream/terminal-stream-protocol'
import { ALL_RPC_METHODS } from '../../runtime/rpc/methods/rpc-method-registry'
import { LAZY_INTEGRATION_RPC_METHOD_GROUPS } from '../../runtime/rpc/methods/lazy-integration-rpc-method-groups'
import { eductAccountAnswer, resetEductSignIns } from '../accounts/educt-claude-account-views'
import { setEductAuditTarget } from '../audit/educt-audit'
import { EDUCT_READER_METHODS } from './educt-reader-methods'
import { eductDropsTerminalFrame, eductMayDriveTerminal, eductRoleRefusal } from './educt-roles'
import { eductQueueRule } from './educt-send-queue'
import { eductRolesServer } from './educt-roles.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-roles-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  resetEductSignIns()
  setEductAuditTarget(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe('Educt roles', () => {
  it('lets a reader call only methods upstream registers, with the plain workspace permission', async () => {
    const registered = new Map<string, string>(
      ALL_RPC_METHODS.map(({ name, permission }) => [name, permission])
    )
    for (const group of LAZY_INTEGRATION_RPC_METHOD_GROUPS) {
      for (const { name, permission } of await group.load()) {
        registered.set(name, permission)
      }
    }
    const strays = [...EDUCT_READER_METHODS].filter((name) => registered.get(name) !== 'workspace')
    expect(strays).toEqual([])
  })

  it('applies nothing while users are off, or to the server itself', async () => {
    const { as } = await eductRolesServer(dir, false)
    expect(eductRoleRefusal('accounts.add', 'accounts-admin', as('rui'), {})).toBeNull()
    expect(eductRoleRefusal('accounts.add', 'accounts-admin', { kind: 'desktop' }, {})).toBeNull()
  })

  it("keeps accounts, settings, pairing, bots' credentials and sharing for the admin", async () => {
    const { as } = await eductRolesServer(dir)
    for (const [method, permission] of [
      ['accounts.add', 'accounts-admin'],
      ['settings.set', 'settings-write'],
      ['pairing.createOffer', 'pairing-admin'],
      ['updater.install', 'host-admin'],
      ['orcaAccount.signIn.start', 'workspace'],
      ['orcaAccount.selectOrg', 'workspace'],
      ['bots.composio.setKey', 'workspace'],
      ['bots.tools.signIn.start', 'workspace'],
      ['bots.tools.connect', 'workspace'],
      ['bots.share.publish', 'workspace'],
      ['botShare.provisionPhone', 'workspace'],
      ['bots.offer.lookup', 'workspace'],
      ['mcpServers.add', 'workspace'],
      ['ssh.removeTarget', 'workspace'],
      ['agentSession.approveAutoReviewDenial', 'workspace'],
      ['accounts.antigravityList', 'workspace'],
      ['accounts.listData', 'workspace'],
      ['accounts.deepseekCredentialsStatus', 'workspace']
    ] as const) {
      expect([method, eductRoleRefusal(method, permission, as('ana'), {})]).toEqual([
        method,
        expect.stringContaining('Só um admin')
      ])
      expect(eductRoleRefusal(method, permission, as('adm'), {})).toBeNull()
    }
    // Its own credential is any device's.
    expect(eductRoleRefusal('pairing.registerDeviceKey', 'device-self', as('rui'), {})).toBeNull()
    for (const method of ['accounts.list', 'accounts.subscribe', 'accounts.unsubscribe']) {
      expect(eductRoleRefusal(method, 'workspace', as('ana'), {})).toBeNull()
    }
  })

  it("makes a member wait to add a Claude account while another person's first sign-in runs", async () => {
    const { as } = await eductRolesServer(dir)
    const start = { provider: 'claude' }
    const ana = { id: 'ana', name: 'Ana', role: 'member' as const }
    eductAccountAnswer('accounts.hostSignInStart', ana, start, { flowId: 'f1' })
    expect(
      eductRoleRefusal('accounts.hostSignInStart', 'accounts-admin', as('bia'), start)
    ).toContain('Outra pessoa está entrando')
    expect(
      eductRoleRefusal('accounts.hostSignInStart', 'accounts-admin', as('ana'), start)
    ).toBeNull()
    expect(
      eductRoleRefusal('accounts.hostSignInStart', 'accounts-admin', as('adm'), start)
    ).toBeNull()
  })

  it('lets a member work, and a reader only look', async () => {
    const { as } = await eductRolesServer(dir)
    for (const method of ['terminal.create', 'agentSession.send', 'bots.update', 'git.push']) {
      expect(eductRoleRefusal(method, 'workspace', as('ana'), {})).toBeNull()
      expect(eductRoleRefusal(method, 'workspace', as('rui'), {})).toContain('leitor')
    }
    for (const method of [
      'agentSession.subscribe',
      'terminal.read',
      'bots.list',
      'terminal.multiplex'
    ]) {
      expect(eductRoleRefusal(method, 'workspace', as('rui'), {})).toBeNull()
    }
  })

  it("keeps a reader's view from typing into, resizing or starting a terminal", async () => {
    const { devices } = await eductRolesServer(dir)
    expect(
      [devices.rui, devices.ana, undefined].map((device) => eductMayDriveTerminal(device))
    ).toEqual([false, true, true])
    const opcodes = [
      TerminalStreamOpcode.Input,
      TerminalStreamOpcode.Resize,
      TerminalStreamOpcode.ClaimViewport,
      TerminalStreamOpcode.Ack,
      TerminalStreamOpcode.Unsubscribe
    ]
    expect(opcodes.map((opcode) => eductDropsTerminalFrame(opcode, devices.rui))).toEqual([
      true,
      true,
      true,
      false,
      false
    ])
    expect(opcodes.some((opcode) => eductDropsTerminalFrame(opcode, devices.ana))).toBe(false)
  })

  it("keeps workers and a send into another's running turn for the admin", async () => {
    const { as } = await eductRolesServer(dir)
    for (const method of [
      'orchestration.workerStop',
      'orchestration.gateResolve',
      'orchestration.reset',
      'orchestration.workerTerminalUserInput'
    ]) {
      expect(eductRoleRefusal(method, 'workspace', as('ana'), {})).toContain('worker')
      expect(eductRoleRefusal(method, 'workspace', as('adm'), {})).toBeNull()
    }
    const now = { id: 's1', text: 'para', now: true }
    expect(eductRoleRefusal('agent.send', 'workspace', as('ana'), now)).toContain('--now')
    expect(eductRoleRefusal('agent.send', 'workspace', as('adm'), now)).toBeNull()
    expect(
      eductRoleRefusal('agent.send', 'workspace', as('ana'), { ...now, now: false })
    ).toBeNull()
  })

  it('lets a send join only a running turn its sender opened', async () => {
    const { as, devices } = await eductRolesServer(dir)
    const openedBy = (person: string | null) => {
      const typedBy = {
        by: 'device',
        deviceId: devices[person ?? 'ana'],
        accountId: `educt:${person}`
      }
      const opener = { body: { kind: 'message', typedBy } }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only the opener's typedBy.
      return person === null ? null : (opener as unknown as AgentJournalRenderItem)
    }
    const work = (working: boolean, person: string | null) => ({
      working: () => working,
      activeTurnOpener: () => openedBy(person)
    })
    const bia = eductQueueRule(as('bia'), 's1').eductQueue!
    const ana = eductQueueRule(as('ana'), 's1').eductQueue!
    expect([bia(work(true, 'ana')), ana(work(true, 'ana'))]).toEqual([true, false])
    // A turn no person's message opened (an agent's) holds everyone's message in the queue.
    expect(ana(work(true, null))).toBe(true)
    // With no turn running the send starts one; marked to wait, it still never joins one that
    // starts while it is admitted.
    expect([bia(work(false, 'ana')), bia(null)]).toEqual([true, true])
    // The server's own window waits behind a person's turn, which runs on their Claude account.
    const server = eductQueueRule({ kind: 'desktop' }, 's1').eductQueue
    expect(server?.(work(true, 'ana'))).toBe(true)
    expect(server?.(work(true, null))).toBe(false)
  })
})
