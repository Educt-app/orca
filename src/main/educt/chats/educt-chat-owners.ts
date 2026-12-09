// Educt fork: whose private chat each chat with a bot is, kept in educt-chat-owners.json beside
// educt-users.json. A chat a person opens in a bot's home is theirs: only they and an admin see it.
// A bot's main chat, and a chat an agent or an automation opens, is no one's: everyone with access
// to the bot sees it. Read once when the server starts, kept in memory, written on each new owner.
import { existsSync, readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eductChatId } from '../audit/educt-audit'

export const EDUCT_CHAT_OWNERS_FILENAME = 'educt-chat-owners.json'

let owners = new Map<string, string>()
let path: string | null = null
/** False when the file was there but unreadable: it is left as it is for someone to fix, and new
 *  owners stay in memory until then, never written over the owners it holds. */
let writable = false
let writes: Promise<void> = Promise.resolve()

function parse(raw: string): Map<string, string> {
  const value: unknown = JSON.parse(raw)
  const chats = typeof value === 'object' && value !== null && 'chats' in value ? value.chats : null
  if (typeof chats !== 'object' || chats === null) {
    throw new Error('expected { "chats": { "<chat>": "<user>" } }')
  }
  return new Map(
    Object.entries(chats).flatMap(([chat, user]) =>
      typeof user === 'string' ? [[chat, user]] : []
    )
  )
}

/** Loads the owners for the server in `userDataPath`; a file it can't read leaves none, said once. */
export function loadEductChatOwners(userDataPath: string): void {
  path = join(userDataPath, EDUCT_CHAT_OWNERS_FILENAME)
  owners = new Map()
  writable = false
  try {
    if (existsSync(path)) {
      owners = parse(readFileSync(path, 'utf8'))
    }
    writable = true
  } catch (error) {
    console.error(
      '[educt] the private chats file is unreadable: chats it names are shared, and it is not written over until fixed:',
      error
    )
  }
}

/** The person whose private chat `sessionId` is; undefined for a shared chat. */
export function eductChatOwner(sessionId: string): string | undefined {
  return owners.get(eductChatId(sessionId) ?? sessionId)
}

/** Makes `sessionId` `userId`'s private chat. The first owner a chat gets stays. */
export function eductRecordChatOwner(sessionId: string, userId: string): void {
  const chat = eductChatId(sessionId) ?? sessionId
  if (owners.has(chat) || !path) {
    return
  }
  owners.set(chat, userId)
  if (!writable) {
    return
  }
  const target = path
  const contents = `${JSON.stringify({ chats: Object.fromEntries(owners) }, null, 2)}\n`
  writes = writes
    .then(async () => {
      const temporary = `${target}.${process.pid}.tmp`
      await writeFile(temporary, contents, { mode: 0o600 })
      await rename(temporary, target)
    })
    .catch((error: unknown) => {
      console.error('[educt] failed to save the private chats file:', error)
    })
}

/** Waits for the owners written so far to reach the file. */
export function eductChatOwnersWritten(): Promise<void> {
  return writes
}

/** For tests: forget the server's owners. */
export function resetEductChatOwners(): void {
  owners = new Map()
  path = null
  writable = false
}
