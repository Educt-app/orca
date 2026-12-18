// Educt fork: each person's Claude account, and what a person sees of the server's accounts.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import {
  EDUCT_CLAUDE_ACCOUNTS_FILENAME,
  bindEductClaudeAccount,
  eductClaudeAccountOf,
  loadEductClaudeAccounts,
  setEductClaudeAccountsFolder,
  unbindEductClaudeAccount
} from './educt-claude-accounts'
import {
  eductAccountUsageFor,
  eductAccountsFor,
  eductOwnClaudeAccountCall,
  eductOwnClaudeSelected
} from './educt-claude-account-views'

const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }
const ADM = { id: 'adm', name: 'Admin', role: 'admin' as const }
let dir: string

function account(id: string, createdAt: number): Record<string, unknown> {
  return { id, email: `${id}@educt.app`, createdAt }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-claude-accounts-'))
  setEductClaudeAccountsFolder(() => dir)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ now: 1_000, toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

it('keeps one account per person, and an account on one person', async () => {
  await bindEductClaudeAccount('ana', 'acc-1')
  await bindEductClaudeAccount('ana', 'acc-2')
  await bindEductClaudeAccount('bia', 'acc-2')
  expect(eductClaudeAccountOf('ana')).toBeNull()
  expect(eductClaudeAccountOf('bia')).toBe('acc-2')
  await unbindEductClaudeAccount('acc-2')
  loadEductClaudeAccounts()
  const file = readFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), 'utf8')
  expect(JSON.parse(file)).toEqual({ people: {} })
})

it('writes nothing over a file it could not read', async () => {
  writeFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), '{ not json')
  loadEductClaudeAccounts()
  await expect(bindEductClaudeAccount('ana', 'acc-1')).rejects.toThrow('não pôde ser lido')
  expect(readFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), 'utf8')).toBe('{ not json')
})

it('lets a member sign in for a first account or again to theirs, and remove only theirs', async () => {
  const may = (method: string, params: unknown) => eductOwnClaudeAccountCall(method, params, 'ana')
  expect(may('accounts.hostSignInStart', { provider: 'claude' })).toBe(true)
  await bindEductClaudeAccount('ana', 'acc-ana')
  expect(may('accounts.hostSignInStart', { provider: 'claude' })).toBe(false)
  expect(may('accounts.hostSignInStart', { provider: 'claude', accountId: 'acc-ana' })).toBe(true)
  expect(may('accounts.hostSignInStart', { provider: 'claude', accountId: 'acc-bia' })).toBe(false)
  expect(may('accounts.hostSignInStart', { provider: 'codex' })).toBe(false)
  expect(may('accounts.removeClaude', { accountId: 'acc-ana' })).toBe(true)
  expect(may('accounts.removeClaude', { accountId: 'acc-bia' })).toBe(false)
  expect(may('accounts.selectClaude', { accountId: 'acc-ana' })).toBe(false)
})

it('shows a member their own Claude account and its usage alone, and an admin everything', async () => {
  await bindEductClaudeAccount('ana', 'acc-ana')
  const snapshot = {
    claude: {
      accounts: [account('acc-ana', 1), account('acc-bia', 2)],
      activeAccountId: 'acc-bia',
      activeAccountIdsByRuntime: { host: 'acc-bia' },
      systemDefaultEmail: 'host@educt.app'
    },
    codex: { accounts: [account('codex-1', 1)], activeAccountId: 'codex-1' },
    opencode: { accounts: [account('oc-1', 1)] },
    rateLimits: {
      claude: { usage: 'bia' },
      codex: { usage: 'codex' },
      inactiveClaudeAccounts: [{ accountId: 'acc-ana' }, { accountId: 'acc-bia' }],
      inactiveCodexAccounts: [{ accountId: 'codex-1' }]
    }
  }
  expect(eductAccountsFor(ANA, { type: 'ready', snapshot })).toEqual({
    type: 'ready',
    snapshot: {
      claude: { accounts: [account('acc-ana', 1)], activeAccountId: 'acc-ana' },
      codex: { accounts: [], activeAccountId: null },
      rateLimits: {
        claude: null,
        codex: null,
        inactiveClaudeAccounts: [{ accountId: 'acc-ana' }],
        inactiveCodexAccounts: []
      }
    }
  })
  const delta = {
    type: 'usageDelta',
    updates: [
      { provider: 'claude', accountId: 'acc-ana' },
      { provider: 'claude', accountId: 'acc-bia' },
      { provider: 'claude', accountId: null }
    ]
  }
  expect(eductAccountsFor(ANA, delta)).toEqual({
    type: 'usageDelta',
    updates: [{ provider: 'claude', accountId: 'acc-ana' }]
  })
  // A reading with no account is the selected one's: Ana's only while hers is selected.
  expect(eductAccountsFor(ANA, delta, true)).toEqual({
    type: 'usageDelta',
    updates: [
      { provider: 'claude', accountId: 'acc-ana' },
      { provider: 'claude', accountId: null }
    ]
  })
  expect(eductOwnClaudeSelected(ANA, { type: 'snapshot', snapshot })).toBe(false)
  const anaSelected = { ...snapshot, claude: { ...snapshot.claude, activeAccountId: 'acc-ana' } }
  expect(eductOwnClaudeSelected(ANA, { type: 'snapshot', snapshot: anaSelected })).toBe(true)
  expect(eductOwnClaudeSelected(ANA, delta)).toBeUndefined()
  expect(eductAccountsFor(ADM, snapshot)).toBe(snapshot)
  // v1.4.313's automatic switching state names the paused accounts: a member sees only her own.
  const switching = {
    automaticAccountSwitching: true,
    pausedAccounts: { claude: ['acc-ana', 'acc-bia'], codex: ['codex-1'] }
  }
  const mine = {
    automaticAccountSwitching: true,
    pausedAccounts: { claude: ['acc-ana'], codex: [] }
  }
  expect(eductAccountsFor(ANA, { type: 'switching', switching })).toEqual({
    type: 'switching',
    switching: mine
  })
  expect(eductAccountsFor(ANA, { type: 'switching', switching: null })).toEqual({
    type: 'switching',
    switching: null
  })
  expect(eductAccountsFor(ANA, { type: 'ready', snapshot: {}, switching })).toMatchObject({
    switching: mine
  })
  expect(eductAccountsFor(ADM, { type: 'switching', switching })).toEqual({
    type: 'switching',
    switching
  })
  expect(eductAccountsFor(undefined, snapshot)).toBe(snapshot)
})

it("hides a chat's account usage from a member and a reader, a Claude chat's too", () => {
  // Upstream v1.4.312 answers `/usage` in Claude chats with the account picked on the server.
  const usage = {
    status: 'ok',
    account: { kind: 'managed', email: 'server@educt.app', displayName: 'Server' },
    rateLimits: { provider: 'claude' }
  }
  expect(eductAccountUsageFor(ANA, usage)).toEqual({ status: 'unsupported' })
  expect(eductAccountUsageFor({ ...ANA, role: 'reader' }, usage)).toEqual({ status: 'unsupported' })
  expect(eductAccountUsageFor(ADM, usage)).toBe(usage)
  expect(eductAccountUsageFor(null, usage)).toBe(usage)
})
