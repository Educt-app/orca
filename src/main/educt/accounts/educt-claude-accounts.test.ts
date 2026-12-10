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
  eductAccountAnswer,
  eductAccountsFor,
  eductOwnClaudeAccountCall,
  eductOwnClaudeSelected,
  resetEductSignIns
} from './educt-claude-account-views'

const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }
const BIA = { id: 'bia', name: 'Bia', role: 'member' as const }
const ADM = { id: 'adm', name: 'Admin', role: 'admin' as const }
const START = { provider: 'claude' }
let dir: string

function account(id: string, createdAt: number): Record<string, unknown> {
  return { id, email: `${id}@educt.app`, createdAt }
}

function signedIn(flowId: string, accounts: Record<string, unknown>[]): Record<string, unknown> {
  return {
    flowId,
    phase: 'signedIn',
    provider: 'claude',
    claude: { accounts, activeAccountId: null }
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-claude-accounts-'))
  setEductClaudeAccountsFolder(() => dir)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ now: 1_000, toFake: ['Date'] })
})

afterEach(() => {
  resetEductSignIns()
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
  expect(eductAccountsFor(undefined, snapshot)).toBe(snapshot)
})

it("gives the person the account their first sign-in made, from that flow's own answer alone", async () => {
  await bindEductClaudeAccount('bia', 'acc-bia')
  eductAccountAnswer('accounts.hostSignInStart', ANA, START, { flowId: 'f1' })
  // A list shows accounts anyone added; another person's answer for the flow isn't hers.
  const listed = { claude: { accounts: [account('acc-adm', 1_200)], activeAccountId: null } }
  eductAccountAnswer('accounts.list', ANA, {}, listed)
  eductAccountAnswer('accounts.hostSignInWait', BIA, {}, signedIn('f1', [account('acc-z', 1_400)]))
  expect(eductClaudeAccountOf('ana')).toBeNull()
  const made = [account('acc-old', 500), account('acc-adm', 1_200), account('acc-new', 1_500)]
  const shown = eductAccountAnswer('accounts.hostSignInWait', ANA, {}, signedIn('f1', made))
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
  expect(shown).toMatchObject({ claude: { accounts: [account('acc-new', 1_500)] } })
})

it('gives nothing from a sign-in that ended, or whose newest account is older than it', async () => {
  eductAccountAnswer('accounts.hostSignInStart', ANA, START, { flowId: 'f1' })
  eductAccountAnswer('accounts.hostSignInWait', ANA, {}, { flowId: 'f1', phase: 'failed' })
  eductAccountAnswer(
    'accounts.hostSignInWait',
    ANA,
    {},
    signedIn('f1', [account('acc-new', 1_500)])
  )
  expect(eductClaudeAccountOf('ana')).toBeNull()
  eductAccountAnswer('accounts.hostSignInStart', ANA, START, { flowId: 'f2' })
  eductAccountAnswer('accounts.hostSignInWait', ANA, {}, signedIn('f2', [account('acc-old', 500)]))
  expect(eductClaudeAccountOf('ana')).toBeNull()
})

it('gives nothing for a sign-in again to an account', async () => {
  await bindEductClaudeAccount('ana', 'acc-ana')
  const again = { provider: 'claude', accountId: 'acc-ana' }
  eductAccountAnswer('accounts.hostSignInStart', ANA, again, { flowId: 'f2' })
  eductAccountAnswer(
    'accounts.hostSignInWait',
    ANA,
    {},
    signedIn('f2', [account('acc-pool', 1_500)])
  )
  expect(eductClaudeAccountOf('ana')).toBe('acc-ana')
})
