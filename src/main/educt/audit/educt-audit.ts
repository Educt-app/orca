// Educt fork: the one door to the audit database. It writes only while educt-users.json is on, and a
// failed write is logged and never fails the action it records. On Linux each new row is copied to
// journald as well (educt-audit-system-log.ts), which the server's own user cannot delete.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { EductAuditStore, eductAuditPath, type EductAuditEntry } from './educt-audit-store'
import { eductAuditSystemLog, type EductAuditSystemLog } from './educt-audit-system-log'

/** `systemLog` replaces the server's copy to the system log; tests pass their own. */
type AuditTarget = {
  userDataPath: string
  usersOn: () => boolean
  systemLog?: EductAuditSystemLog
}

const systemLog = eductAuditSystemLog()

let target: AuditTarget | null = null
let store: EductAuditStore | null = null
let lastProblem: string | null = null
/** After a failed open, the next try waits this long: each try is a sync open on the main thread. */
const REOPEN_AFTER_MS = 60_000
let reopenAt = 0
/** The server's bots, for rows that know only a bot id or a chat. */
export type EductAuditBots = {
  name: (botId: string) => string | null
  ofSession: (sessionId: string) => { id: string; name: string } | null
  /** The bot whose home a workspace key (`folder:<id>`) is: a chat not created yet has no session. */
  ofWorkspace: (workspaceKey: string) => { id: string; name: string } | null
  /** The bot a request names by its id or its name (any case), as upstream's `botNamed` reads it. */
  named?: (selector: string) => { id: string; name: string } | null
}

let bots: EductAuditBots | null = null

/** Set by the running server's pairing registry; null while none is up. The database opens on the
 *  first row, so a server without users never creates it. */
export function setEductAuditTarget(next: AuditTarget | null): void {
  try {
    store?.close()
  } catch (error) {
    console.error('[educt] failed to close the audit database:', error)
  }
  store = null
  reopenAt = 0
  target = next
}

export function setEductAuditBots(next: EductAuditBots | null): void {
  bots = next
}

/** The bot a row is for, by its id, its chat or the home its chat opens in; a failed lookup leaves
 *  the row without a name or bot. */
export function eductAuditBot(
  botId: string | null,
  sessionId: string | null,
  workspaceKey: string | null = null
): { id: string; name: string | null } | null {
  try {
    if (botId) {
      return { id: botId, name: bots?.name(botId) ?? null }
    }
    const bot =
      (sessionId ? bots?.ofSession(sessionId) : null) ??
      (workspaceKey ? bots?.ofWorkspace(workspaceKey) : null) ??
      null
    return bot ? { id: bot.id, name: bot.name } : null
  } catch {
    return botId ? { id: botId, name: null } : null
  }
}

/** The chat a session is, as rows name it: the conversation's /clear root, which a clear keeps, so
 *  one id finds a chat's rows from before and after it. */
export function eductChatId(sessionId: string | null): string | null {
  try {
    return sessionId && isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  } catch {
    return sessionId
  }
}

export function eductAuditOn(): boolean {
  return target !== null && target.usersOn()
}

/** Whether the row is recorded, in the database or in the system log; a caller tries again only when
 *  it is in neither. `at` defaults to now; an agent's push keeps the time its call started. The system
 *  log gets every row but one the database already has, even when the database fails. */
export function eductAudit(entry: Omit<EductAuditEntry, 'at'> & { at?: number }): boolean {
  const to = target
  if (!to || !to.usersOn()) {
    return false
  }
  const now = Date.now()
  const row = { ...entry, sessionId: eductChatId(entry.sessionId), at: entry.at ?? now }
  const written = writeRow(to, row, now)
  const copied = written !== 'repeated' && (to.systemLog ?? systemLog).write(row)
  return written !== 'failed' || copied
}

function writeRow(
  to: AuditTarget,
  row: EductAuditEntry,
  now: number
): 'added' | 'repeated' | 'failed' {
  if (!store && now < reopenAt) {
    return 'failed'
  }
  try {
    store ??= EductAuditStore.open(eductAuditPath(to.userDataPath), now)
    const added = store.append(row)
    lastProblem = null
    return added ? 'added' : 'repeated'
  } catch (error) {
    // A database moved, deleted or broken under the server opens again after the wait.
    try {
      store?.close()
    } catch {
      // Already unusable; the next open replaces it.
    }
    store = null
    reopenAt = now + REOPEN_AFTER_MS
    report(String(error))
    return 'failed'
  }
}

// Once per distinct problem: a database that keeps failing does not repeat it on every action.
function report(problem: string): void {
  if (problem === lastProblem) {
    return
  }
  lastProblem = problem
  console.error(
    `[educt] failed to write the audit log; the action went ahead unrecorded: ${problem}`
  )
}

/** The bot a request names by its id or its name; null when none has it. */
export function eductNamedBot(selector: string): { id: string; name: string } | null {
  try {
    return bots?.named?.(selector) ?? null
  } catch {
    return null
  }
}
