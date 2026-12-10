// Educt fork: each person's Claude account (a managed account id), kept in educt-claude-accounts.json.
import { existsSync, readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'

export const EDUCT_CLAUDE_ACCOUNTS_FILENAME = 'educt-claude-accounts.json'
const UNREADABLE =
  'O arquivo de contas (educt-claude-accounts.json) não pôde ser lido; corrija-o e reinicie o servidor.'

/** Person (user id) to their Claude account id. */
type People = Readonly<Record<string, string>>

const FileSchema = lazyZodSchema(() => z.object({ people: z.record(z.string(), z.string()) }))

let folder: () => string = getProfileUserDataPath
let people: People = {}
let unreadable = false
let writes: Promise<unknown> = Promise.resolve()

const path = (): string => join(folder(), EDUCT_CLAUDE_ACCOUNTS_FILENAME)

/** Reads the file, once at server start (before any device signs in) and again after a fix; while
 *  it can't be read, the people's accounts are none and nothing is written over it. */
export function loadEductClaudeAccounts(): void {
  unreadable = false
  people = {}
  if (!existsSync(path())) {
    return
  }
  try {
    people = FileSchema.parse(JSON.parse(readFileSync(path(), 'utf8'))).people
  } catch (error) {
    unreadable = true
    console.error('[educt] the Claude accounts file could not be read:', error)
  }
}

export function eductClaudeAccountOf(userId: string): string | null {
  return people[userId] ?? null
}

/** `userId`'s account while the server still has it; one removed elsewhere (the server window)
 *  counts as none, so its person signs in again. */
export function eductLiveClaudeAccountOf(userId: string): string | null {
  const accountId = eductClaudeAccountOf(userId)
  const router = getClaudeProfileRouter()
  return accountId && (!router || router.savedAccount(accountId)) ? accountId : null
}

export function eductPersonOfClaudeAccount(accountId: string): string | null {
  return Object.keys(people).find((userId) => people[userId] === accountId) ?? null
}

/** `next` kept now, then written whole beside the file and put in its place; refused while the
 *  file can't be read. */
function save(next: People): Promise<void> {
  if (unreadable) {
    return Promise.reject(new Error(UNREADABLE))
  }
  people = next
  const target = path()
  const run = writes.then(async () => {
    const staged = `${target}.${process.pid}.tmp`
    await writeFile(staged, `${JSON.stringify({ people: next }, null, 2)}\n`, { mode: 0o600 })
    await rename(staged, target)
  })
  writes = run.catch(() => {})
  return run
}

/** `accountId` becomes `userId`'s one account, and no one else's (known at once, saved after). */
export function bindEductClaudeAccount(userId: string, accountId: string): Promise<void> {
  const kept = Object.entries(people).filter(([user, id]) => user !== userId && id !== accountId)
  return save({ ...Object.fromEntries(kept), [userId]: accountId })
}

export function unbindEductClaudeAccount(accountId: string): Promise<void> {
  return eductPersonOfClaudeAccount(accountId) === null
    ? Promise.resolve()
    : save(Object.fromEntries(Object.entries(people).filter(([, id]) => id !== accountId)))
}

/** Tests: the file kept in `next()` from now on, read now. */
export function setEductClaudeAccountsFolder(next: () => string): void {
  folder = next
  loadEductClaudeAccounts()
}
