// Educt fork: a person's first Claude account becomes theirs as the server's sign-in for it ends.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import {
  EDUCT_CLAUDE_ACCOUNTS_FILENAME,
  bindEductClaudeAccount,
  eductClaudeAccountOf,
  loadEductClaudeAccounts,
  setEductClaudeAccountsFolder
} from './educt-claude-accounts'
import { eductHostSignIn } from './educt-claude-sign-in'

let dir: string
let devices: Record<string, string>
let folders: string[]

const ROUTER = {
  accountHome: (id: string) => `/profiles/${id}/home`,
  accountHomes: () => folders
}

function accounts(...made: [string, number][]) {
  return async () => ({
    claude: { accounts: made.map(([id, createdAt]) => ({ id, createdAt })) }
  })
}

const signIn = (owner: string | undefined, run: () => Promise<object>, accountId?: string) =>
  eductHostSignIn('claude', accountId, owner, run, ROUTER)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'educt-claude-sign-in-'))
  setEductClaudeAccountsFolder(() => dir)
  devices = (await eductRolesServer(dir)).devices
  folders = ['/profiles/acc-srv/home']
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

it('gives the person the account their first sign-in made, by its folder, whatever the clocks say', async () => {
  // The server's account claims a later creation than the new one: its folder was there already.
  await signIn(devices.ana, accounts(['acc-srv', 9_000], ['acc-new', 1_000]))
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
})

it('takes the newest of the folders made since the start', async () => {
  await signIn(
    devices.ana,
    accounts(['acc-srv', 9_000], ['acc-earlier', 1_000], ['acc-new', 2_000])
  )
  expect(eductClaudeAccountOf('ana')).toBe('acc-new')
})

it('gives nothing to no person, for a sign-in again, to a person with an account, or on a failure', async () => {
  const made = accounts(['acc-new', 1_000])
  await signIn('trusted-local:desktop', made)
  await signIn(devices.ana, made, 'acc-srv')
  await eductHostSignIn('codex', undefined, devices.ana, made, ROUTER)
  expect(eductClaudeAccountOf('ana')).toBeNull()
  await expect(
    signIn(devices.ana, () => Promise.reject(new Error('login failed')))
  ).rejects.toThrow('login failed')
  expect(eductClaudeAccountOf('ana')).toBeNull()
  await bindEductClaudeAccount('bia', 'acc-bia')
  await signIn(devices.bia, made)
  expect(eductClaudeAccountOf('bia')).toBe('acc-bia')
})

it('fails the sign-in when its account cannot be given to the person', async () => {
  writeFileSync(join(dir, EDUCT_CLAUDE_ACCOUNTS_FILENAME), '{ not json')
  loadEductClaudeAccounts()
  await expect(signIn(devices.ana, accounts(['acc-new', 1_000]))).rejects.toThrow(
    'não deu para ligá-la a você'
  )
})
