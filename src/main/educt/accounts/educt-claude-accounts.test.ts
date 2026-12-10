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
  eductClaudeSignInHeldFor,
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

it('gives the person the account their first sign-in made, once, from whatever they are sent next', async () => {
  await bindEductClaudeAccount('bia', 'acc-bia')
  eductAccountAnswer('accounts.hostSignInStart', ANA, { provider: 'claude' }, { flowId: 'f1' })
  // Their device was away when the sign-in finished; the next account list they get carries it.
  const listed = {
    claude: {
      accounts: [account('acc-old', 500), account('acc-bia', 2_000), account('acc-new', 1_500)],
      activeAccountId: null
    }
  }
  const shown = eductAccountAnswer('accounts.list', ANA, {}, listed)
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
  expect(shown).toMatchObject({ claude: { accounts: [account('acc-new', 1_500)] } })
  eductAccountAnswer('accounts.hostSignInWait', ANA, {}, signedIn('f1', [account('acc-x', 3_000)]))
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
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

it('holds one first-account sign-in at a time, until it ends or its person stops following it', () => {
  const held = (userId: string, params: unknown = START) =>
    eductClaudeSignInHeldFor('accounts.hostSignInStart', params, userId)
  eductAccountAnswer('accounts.hostSignInStart', ANA, START, { flowId: 'f1' })
  expect(held('bia')).toBe(true)
  expect(held('ana')).toBe(false)
  // Signing in again to an account adds none.
  expect(held('bia', { provider: 'claude', accountId: 'acc-bia' })).toBe(false)
  eductAccountAnswer('accounts.hostSignInWait', ANA, {}, { flowId: 'f1', phase: 'failed' })
  expect(held('bia')).toBe(false)
  eductAccountAnswer('accounts.hostSignInStart', BIA, START, { flowId: 'f2' })
  vi.setSystemTime(Date.now() + 9 * 60_000)
  eductAccountAnswer('accounts.hostSignInWait', BIA, {}, { flowId: 'f2', phase: 'waiting' })
  vi.setSystemTime(Date.now() + 9 * 60_000)
  expect(held('ana')).toBe(true)
  vi.setSystemTime(Date.now() + 2 * 60_000)
  expect(held('ana')).toBe(false)
  eductAccountAnswer('accounts.hostSignInStart', BIA, START, { flowId: 'f3' })
  eductAccountAnswer('accounts.hostSignInCancel', BIA, { flowId: 'f3' }, {})
  expect(held('ana')).toBe(false)
})

it("frees the slot when anyone else adds a Claude account, so it isn't the waiting person's", () => {
  eductAccountAnswer('accounts.hostSignInStart', ANA, START, { flowId: 'f1' })
  eductAccountAnswer('accounts.addClaudeFromConfigDir', ADM, {}, {})
  const listed = { claude: { accounts: [account('acc-adm', 2_000)], activeAccountId: null } }
  eductAccountAnswer('accounts.list', ANA, {}, listed)
  expect(eductClaudeAccountOf('ana')).toBeNull()
  expect(eductClaudeSignInHeldFor('accounts.hostSignInStart', START, 'bia')).toBe(false)
})
