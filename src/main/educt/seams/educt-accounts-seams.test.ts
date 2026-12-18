// Educt fork: the account answers and the accounts stream as each person gets them, and the role
// rule that lets a member sign in and remove only their own Claude account.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { HostAccountSignInFlows } from '../../runtime/agent-session/environment/host-account-sign-in-flows'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductAccountsStream } from '../accounts/educt-account-stream'
import {
  bindEductClaudeAccount,
  setEductClaudeAccountsFolder
} from '../accounts/educt-claude-accounts'
import { eductAfterResult } from '../educt-results'
import { eductRoleRefusal } from '../roles/educt-roles'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

let dir: string

const account = (id: string) => ({ id, email: `${id}@educt.app`, createdAt: 1 })
const SNAPSHOT = {
  claude: {
    accounts: [account('acc-ana'), account('acc-bia')],
    activeAccountId: 'acc-bia',
    systemDefaultEmail: 'host@educt.app'
  },
  codex: { accounts: [account('codex-1')], activeAccountId: 'codex-1' }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'educt-accounts-seam-'))
  setEductClaudeAccountsFolder(() => dir)
  await bindEductClaudeAccount('ana', 'acc-ana')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

it("answers accounts.list with only a member's own Claude account, and everything to an admin", async () => {
  const { devices } = await eductRolesServer(dir)
  const listed = (deviceId: string) =>
    eductAfterResult(
      { method: { name: 'accounts.list' }, params: {} },
      { pairedDeviceId: deviceId },
      SNAPSHOT
    )
  expect(listed(devices.ana)).toEqual({
    claude: { accounts: [account('acc-ana')], activeAccountId: 'acc-ana' },
    codex: { accounts: [], activeAccountId: null }
  })
  expect(listed(devices.adm)).toBe(SNAPSHOT)
})

it("answers the host's settings with only a member's own account, and a reader without env values", async () => {
  const { devices } = await eductRolesServer(dir)
  const answer = {
    settings: {
      nativeChatAutoName: true,
      pausedAccounts: { claude: ['acc-ana', 'acc-bia'], codex: ['codex-1'] },
      providerAccountOrder: { claude: ['acc-bia', 'acc-ana'], codex: ['codex-1'] },
      minimaxGroupId: '1234567890',
      agentDefaultEnv: { claude: { ANTHROPIC_API_KEY: 'sk-ant-x' } }
    }
  }
  const read = (method: string, deviceId: string) =>
    eductAfterResult(
      { method: { name: method }, params: null },
      { pairedDeviceId: deviceId },
      answer
    )
  // A member launches agents, so she keeps their environment.
  expect(read('settings.get', devices.ana)).toEqual({
    settings: {
      nativeChatAutoName: true,
      pausedAccounts: { claude: ['acc-ana'], codex: [] },
      providerAccountOrder: { claude: ['acc-ana'], codex: [] },
      minimaxGroupId: '',
      agentDefaultEnv: { claude: { ANTHROPIC_API_KEY: 'sk-ant-x' } }
    }
  })
  expect(read('settings.getAgentLaunch', devices.rui)).toMatchObject({
    settings: { minimaxGroupId: '', agentDefaultEnv: { claude: { ANTHROPIC_API_KEY: '' } } }
  })
  expect(read('settings.get', devices.adm)).toBe(answer)
})

it('lets a member sign in and remove only their own Claude account, and pick no host account', async () => {
  const { as } = await eductRolesServer(dir)
  const refusal = (method: string, params: unknown) =>
    eductRoleRefusal(method, 'accounts-admin', as('ana'), params)
  expect(
    refusal('accounts.hostSignInStart', { provider: 'claude', accountId: 'acc-ana' })
  ).toBeNull()
  expect(refusal('accounts.hostSignInStart', { provider: 'claude' })).toContain('Só um admin')
  expect(refusal('accounts.hostSignInSubmitCode', { flowId: 'f', code: 'c' })).toBeNull()
  expect(refusal('accounts.removeClaude', { accountId: 'acc-ana' })).toBeNull()
  expect(refusal('accounts.removeClaude', { accountId: 'acc-bia' })).toContain('Só um admin')
  expect(refusal('accounts.selectClaude', { accountId: 'acc-ana' })).toContain('Só um admin')
  expect(refusal('accounts.hostSignInStart', { provider: 'codex' })).toContain('Só um admin')
  expect(
    eductRoleRefusal('accounts.hostSignInStart', 'accounts-admin', as('rui'), {
      provider: 'claude'
    })
  ).toContain('Só um admin')
})

it("streams a member's accounts with only their own Claude account", async () => {
  const { as } = await eductRolesServer(dir)
  const events: unknown[] = []
  const handler = eductAccountsStream(
    async (
      _params: null,
      _context: { caller?: ReturnType<typeof as> },
      emit: (event: unknown) => void
    ) => {
      emit({ type: 'ready', snapshot: SNAPSHOT })
    }
  )
  await handler(null, { caller: as('ana') }, (event) => events.push(event))
  expect(JSON.stringify(events)).toContain('acc-ana')
  expect(JSON.stringify(events)).not.toContain('acc-bia')
  expect(JSON.stringify(events)).not.toContain('host@educt.app')
})

it("names the starting device as the sign-in's owner while its login runs", async () => {
  let owner: string | undefined
  const flows: HostAccountSignInFlows = new HostAccountSignInFlows(async () => {
    owner = flows.activeFlow()?.owner
    return {}
  }, 'darwin')
  const { flowId } = flows.start('device-ana', 'claude')
  expect(owner).toBe('device-ana')
  await flows.wait('device-ana', flowId, 0)
})
