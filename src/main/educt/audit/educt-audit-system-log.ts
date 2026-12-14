// Educt fork: a copy of each audit row on the server's error output (EDUCT.md, Auditoria), when that
// output is journald's: under a systemd service the server's own user can read the lines but cannot
// delete them, and has no process or file in between to stop or swap.
import { fstatSync } from 'node:fs'
import type { EductAuditEntry } from './educt-audit-store'

/** Every copied row starts with this: `journalctl -u <service> -o cat | grep '^\[educt-audit\] '`. */
export const EDUCT_AUDIT_SYSTEM_LOG_PREFIX = '[educt-audit] '

export type EductAuditSystemLog = {
  /** Whether the copy went to journald; false where the error output is anything else. */
  write: (entry: EductAuditEntry) => boolean
}

export function eductAuditSystemLogLine(entry: EductAuditEntry): string {
  return `${EDUCT_AUDIT_SYSTEM_LOG_PREFIX}${JSON.stringify({
    at: new Date(entry.at).toISOString(),
    userId: entry.user?.id ?? null,
    userName: entry.user?.name ?? null,
    deviceId: entry.deviceId,
    botId: entry.bot?.id ?? null,
    botName: entry.bot?.name ?? null,
    sessionId: entry.sessionId,
    action: entry.action,
    detail: entry.detail,
    operation: entry.operation ?? null
  })}\n`
}

/** Whether `fd` is the stream systemd hands to journald, which it names in JOURNAL_STREAM as
 *  `<device>:<inode>`. A terminal, a file or /dev/null is not. */
export function eductIsJournalStream(fd: number, env: NodeJS.ProcessEnv = process.env): boolean {
  const named = env.JOURNAL_STREAM
  if (!named) {
    return false
  }
  try {
    const info = fstatSync(fd, { bigint: true })
    return named === `${info.dev}:${info.ino}`
  } catch {
    return false
  }
}

/** Checked once, when the audit loads. Off under the test runner, as upstream's row cache is, so a
 *  test gets the same answers wherever it runs. */
export function eductAuditSystemLog(
  toJournal: boolean = !process.env.VITEST && eductIsJournalStream(2),
  output: { write: (line: string) => unknown } = process.stderr
): EductAuditSystemLog {
  return {
    write: (entry) => {
      if (!toJournal) {
        return false
      }
      try {
        output.write(eductAuditSystemLogLine(entry))
        return true
      } catch {
        return false
      }
    }
  }
}
