// Educt fork: the audit database, beside orca-devices.json. Who asked for what, when; append-only
// apart from the retention cut when it opens and every 24 hours after.
import { join } from 'node:path'
import SyncDatabase from '../../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'

export const EDUCT_AUDIT_FILENAME = 'educt-audit.sqlite'
/** Rows older than this go when the database opens, and again every 24 hours while it takes rows. */
export const EDUCT_AUDIT_RETENTION_DAYS = 365
const DAY_MS = 86_400_000

export type EductAuditDetail = Record<string, string | number | boolean>

export type EductAuditEntry = {
  at: number
  /** The person, from educt-users.json; null when the action has none (an automation run). */
  user: { id: string; name: string } | null
  deviceId: string | null
  /** The bot it was for; `name` null when only the request's id is known. */
  bot: { id: string; name: string | null } | null
  sessionId: string | null
  /** An RPC method name (`bots.update`), or `agent.push` / `agent.pr` for an agent's own. */
  action: string
  detail: EductAuditDetail | null
  /** What makes a row one action, however often it is told (a client's retry, a turn read twice);
   *  a second row with the same action and operation is not written. */
  operation?: string
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  user_id TEXT,
  user_name TEXT,
  device_id TEXT,
  bot_id TEXT,
  bot_name TEXT,
  session_id TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  operation TEXT
);
CREATE INDEX IF NOT EXISTS audit_at ON audit (at);
CREATE UNIQUE INDEX IF NOT EXISTS audit_operation ON audit (action, operation)
  WHERE operation IS NOT NULL;
`

export function eductAuditPath(userDataPath: string): string {
  return join(userDataPath, EDUCT_AUDIT_FILENAME)
}

export class EductAuditStore {
  private constructor(
    private readonly db: SyncDatabase,
    private prunedAt: number
  ) {}

  /** `path` sits in the server's data folder, which already holds orca-devices.json. */
  static open(path: string, now: number): EductAuditStore {
    const db = new SyncDatabase(path)
    try {
      db.pragma('journal_mode = WAL')
      // A row a crash loses is one action unrecorded; an fsync per row would stall the main thread.
      db.pragma('synchronous = NORMAL')
      db.pragma('busy_timeout = 5000')
      db.exec(SCHEMA)
      hardenSqliteDatabaseFiles(path)
      const store = new EductAuditStore(db, now)
      store.prune(now)
      return store
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** False for a row whose action and operation were already written. */
  append(entry: EductAuditEntry): boolean {
    if (entry.at - this.prunedAt >= DAY_MS) {
      this.prune(entry.at)
    }
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO audit
           (at, user_id, user_name, device_id, bot_id, bot_name, session_id, action, detail, operation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.at,
        entry.user?.id ?? null,
        entry.user?.name ?? null,
        entry.deviceId,
        entry.bot?.id ?? null,
        entry.bot?.name ?? null,
        entry.sessionId,
        entry.action,
        entry.detail ? JSON.stringify(entry.detail) : null,
        entry.operation ?? null
      )
    return Number(result.changes) > 0
  }

  close(): void {
    this.db.close()
  }

  private prune(now: number): void {
    this.db.prepare('DELETE FROM audit WHERE at < ?').run(now - EDUCT_AUDIT_RETENTION_DAYS * DAY_MS)
    this.prunedAt = now
  }
}
