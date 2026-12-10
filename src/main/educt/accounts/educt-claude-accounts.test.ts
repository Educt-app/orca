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
  eductAccountsFor,
  eductClaimSignedInAccount,
  eductOwnClaudeAccountCall
} from './educt-claude-account-views'

const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }
const ADM = { id: 'adm', name: 'Admin', role: 'admin' as const }
let dir: string

function account(id: string, createdAt: number): Record<string, unknown> {
  return {
    id,
    email: `${id}@educt.app`,
    authMethod: 'subscription-oauth',
    createdAt,
    updatedAt: createdAt,
    lastAuthenticatedAt: createdAt
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-claude-accounts-'))
  setEductClaudeAccountsFolder(() => dir)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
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
  setEductClaudeAccountsFolder(() => dir)
  await loadEductClaudeAccounts()
  expect(JSON.parse(readFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), 'utf8'))).toEqual({
    people: {}
  })
})

it('writes nothing over a file it could not read', async () => {
  writeFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), '{ not json')
  await loadEductClaudeAccounts()
  await expect(bindEductClaudeAccount('ana', 'acc-1')).rejects.toThrow('não pôde ser lido')
  expect(readFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), 'utf8')).toBe('{ not json')
})

it('lets a member sign in and remove only their own Claude account', async () => {
  await bindEductClaudeAccount('ana', 'acc-ana')
  expect(eductOwnClaudeAccountCall('accounts.hostSignInStart', { provider: 'claude' }, 'ana')).toBe(
    true
  )
  expect(
    eductOwnClaudeAccountCall(
      'accounts.hostSignInStart',
      { provider: 'claude', accountId: 'acc-ana' },
      'ana'
    )
  ).toBe(true)
  expect(
    eductOwnClaudeAccountCall(
      'accounts.hostSignInStart',
      { provider: 'claude', accountId: 'acc-bia' },
      'ana'
    )
  ).toBe(false)
  expect(eductOwnClaudeAccountCall('accounts.hostSignInStart', { provider: 'codex' }, 'ana')).toBe(
    false
  )
  expect(eductOwnClaudeAccountCall('accounts.removeClaude', { accountId: 'acc-ana' }, 'ana')).toBe(
    true
  )
  expect(eductOwnClaudeAccountCall('accounts.removeClaude', { accountId: 'acc-bia' }, 'ana')).toBe(
    false
  )
  expect(eductOwnClaudeAccountCall('accounts.selectClaude', { accountId: 'acc-ana' }, 'ana')).toBe(
    false
  )
})

it('shows a member their own Claude account alone, and an admin everything', async () => {
  await bindEductClaudeAccount('ana', 'acc-ana')
  const snapshot = {
    claude: {
      accounts: [account('acc-ana', 1), account('acc-bia', 2)],
      activeAccountId: 'acc-bia',
      systemDefaultEmail: 'host@educt.app'
    },
    codex: { accounts: [account('codex-1', 1)], activeAccountId: 'codex-1' }
  }
  expect(eductAccountsFor(ANA, { type: 'ready', snapshot })).toEqual({
    type: 'ready',
    snapshot: {
      claude: { accounts: [account('acc-ana', 1)], activeAccountId: 'acc-ana' },
      codex: { accounts: [], activeAccountId: null }
    }
  })
  expect(eductAccountsFor(ADM, snapshot)).toBe(snapshot)
  expect(eductAccountsFor(undefined, snapshot)).toBe(snapshot)
})

it('gives the person who signed in the newest account no one has', async () => {
  await bindEductClaudeAccount('bia', 'acc-bia')
  const status = {
    phase: 'signedIn',
    provider: 'claude',
    claude: {
      accounts: [account('acc-old', 1), account('acc-bia', 3), account('acc-new', 2)],
      activeAccountId: null
    }
  }
  eductClaimSignedInAccount(ANA, status)
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
  eductClaimSignedInAccount(ANA, { ...status, phase: 'waiting' })
  expect(eductClaudeAccountOf('bia')).toBe('acc-bia')
})
